/**
 * `npm run dev` and `npm run start` — `next dev` and `next start`, bound to
 * `APP_HOST` and `APP_PORT`.
 *
 * The app must not be reachable from the network unless the person says so:
 * its Server Actions run methods with the `PIPELEX_API_KEY` in the server's
 * environment and nothing authenticates the browser calling them, and `next`
 * given no host binds every interface. So the server is always given `-H`,
 * loopback unless `APP_HOST` names another host, and `-p`, 4300 unless
 * `APP_PORT` names another port. A blank value is not given, as in the
 * Makefile, which declares and exports both.
 *
 * This was a shell expansion in `package.json`, `${APP_HOST:-127.0.0.1}`, which
 * npm hands to `cmd.exe` on Windows, where it is not expanded and `next`
 * received it as written. A script reads the environment the same way on every
 * system.
 *
 * `next dev`, and `next dev` alone, is also given the key the Pipelex login
 * saved when neither the shell nor an env file it loads holds one
 * (`devCredentials` in `login.mts`). It is handed over in the environment of the
 * `next` process this script starts, never written into a file, and `next
 * start` is never given it: a production server reads its own environment.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { constants } from "node:os";
import os from "node:os";
import process from "node:process";

import {
  API_KEY_KEY,
  BASE_URL_KEY,
  devCredentials,
  displayPath,
  withheldReason,
  type Homedir,
} from "./login.mts";
import { runsOnWorkflowsAlone } from "./shared.mts";

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = "4300";

export type NextMode = "dev" | "start";

export class RunNextUsageError extends Error {}

/** Whether a word of `next`'s command line names a host or a port, in any form `next` takes. */
export function isHostOrPortOption(word: string): boolean {
  return /^(-H|-p|--hostname(=|$)|--port(=|$))/.test(word.replace(/^["']/, ""));
}

/** The arguments `next` is given for `mode`: the mode, then the host and port the environment names. */
export function nextArgs(
  mode: string,
  env: NodeJS.ProcessEnv,
  rest: readonly string[] = [],
): string[] {
  if (mode !== "dev" && mode !== "start") {
    throw new RunNextUsageError(`usage: run-next.mts dev|start [next's own options]`);
  }
  // `next` takes the last host it is given, so one passed after ours would
  // open the server wherever it says, past every check of APP_HOST.
  const named = rest.find(isHostOrPortOption);
  if (named !== undefined) {
    throw new RunNextUsageError(
      `run-next.mts: ${named} is not taken here: the host is APP_HOST and the port APP_PORT, ` +
        "from the environment",
    );
  }
  const host = env.APP_HOST?.trim() || DEFAULT_HOST;
  const port = env.APP_PORT?.trim() || DEFAULT_PORT;
  return [mode, "-H", host, "-p", port, ...rest];
}

/** What `next` is started with besides this process's environment, and the line saying so. */
export interface NextEnv {
  /** Added to this process's environment for `next` alone. */
  added: Record<string, string>;
  /**
   * Left out of this process's environment for `next`: the blank values the dev
   * server reads as none, or the Pipelex variables an app with no use for them has.
   */
  dropped: string[];
  /** The line printed before `next` starts, when the key needs saying. */
  note?: string;
}

/**
 * What `next` is given for `mode` on top of this process's environment: for
 * `dev`, the login's key when nothing else holds one, read from `dir`'s env
 * files and the login under `devCredentials`' rules, without the blank values
 * the shell sets; for `start`, nothing, and nothing taken away.
 */
export function nextEnv(
  mode: NextMode,
  env: NodeJS.ProcessEnv,
  dir: string,
  homedir: Homedir = os.homedir,
): NextEnv {
  if (mode !== "dev") return { added: {}, dropped: [] };
  // An app whose methods all run as Mistral workflows calls the Pipelex API for
  // nothing, so its server is given neither the login's key nor the shell's.
  if (runsOnWorkflowsAlone(dir)) {
    return {
      added: {},
      dropped: [API_KEY_KEY, BASE_URL_KEY].filter((name) => env[name] !== undefined),
    };
  }
  const credentials = devCredentials(env, dir, homedir);
  const { added, dropped } = credentials;
  const key = credentials.key;
  if (key?.source === "login") {
    return {
      added,
      dropped,
      note:
        "run-next: no PIPELEX_API_KEY in the shell or the env files, so the dev server runs on " +
        `the key the login saved in ${key.file}` +
        (credentials.baseUrl?.source === "login"
          ? ", with the PIPELEX_BASE_URL saved beside it"
          : "") +
        ". It is read when the dev server starts: restart it once a key of your own is in " +
        ".env.local. A production server needs a key of its own.",
    };
  }
  const { savedLogin, withheld } = credentials;
  if (savedLogin !== undefined && withheld !== undefined) {
    return {
      added,
      dropped,
      note:
        `run-next: ${withheldReason(savedLogin, withheld)}: the dev server starts without a key. ` +
        `Put a PIPELEX_API_KEY for ${withheld.value} in .env.local and restart it.`,
    };
  }
  const read = credentials.loginRead;
  if (key === undefined && read?.status === "relative-home") {
    return {
      added,
      dropped,
      note:
        "run-next: no PIPELEX_API_KEY in the shell or the env files, and PIPELEX_HOME is neither " +
        "absolute nor ~-prefixed, so the login's key is not read: the dev server starts without a key.",
    };
  }
  if (key === undefined && read?.status === "unreadable") {
    return {
      added,
      dropped,
      note:
        "run-next: no PIPELEX_API_KEY in the shell or the env files, and the login's file, " +
        `${displayPath(read.file, homedir)}, cannot be read: the dev server starts without a key.`,
    };
  }
  return { added, dropped };
}

/** `next`'s environment: this process's, with `extra`'s values dropped and added. */
export function childEnv(env: NodeJS.ProcessEnv, extra: NextEnv): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = { ...env };
  for (const name of extra.dropped) delete child[name];
  return { ...child, ...extra.added };
}

/** Where `next`'s own command lives, in this project's `node_modules`. */
export function nextBin(): string {
  return createRequire(import.meta.url).resolve("next/dist/bin/next");
}

/**
 * Run `next` with Node, as its own process, and end as it ends. A signal sent
 * to this process alone, rather than to its group, is passed on to `next`; one
 * sent to the group, as a terminal's Ctrl-C or serve's stop, reaches `next`
 * twice, which `next` takes once (its `handleSessionStop` returns at once when
 * a stop is under way).
 * The process is hidden on Windows, so a server started in the background
 * opens no window. `homedir` and `bin`, the user's home directory and the
 * `next` command, are a test's to substitute.
 */
export async function runNext(
  argv: readonly string[],
  { homedir = os.homedir, bin }: { homedir?: Homedir; bin?: string } = {},
): Promise<number> {
  let args: string[];
  try {
    args = nextArgs(argv[0] ?? "", process.env, argv.slice(1));
  } catch (error) {
    if (!(error instanceof RunNextUsageError)) throw error;
    console.error(error.message);
    return 2;
  }
  // `next` loads its env files from the directory it starts in, which is this one.
  const extra = nextEnv(args[0] as NextMode, process.env, process.cwd(), homedir);
  if (extra.note !== undefined) console.log(extra.note);
  const child = spawn(process.execPath, [bin ?? nextBin(), ...args], {
    stdio: "inherit",
    windowsHide: true,
    env: childEnv(process.env, extra),
  });
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  const forward = (signal: NodeJS.Signals) => {
    child.kill(signal);
  };
  for (const signal of signals) process.on(signal, forward);
  return new Promise<number>((resolve) => {
    child.on("error", (error) => {
      console.error(`run-next: could not run next: ${error.message}`);
      resolve(1);
    });
    child.on("exit", (code, signal) => {
      for (const each of signals) process.off(each, forward);
      resolve(exitCodeOf(code, signal));
    });
  });
}

/**
 * The exit code a shell gives a process that ended so: its own code, or 128
 * plus the number of the signal that ended it, as 137 for SIGKILL.
 */
export function exitCodeOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  const number = signal === null ? undefined : constants.signals[signal];
  return number === undefined ? 1 : 128 + number;
}
