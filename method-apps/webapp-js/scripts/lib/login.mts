/**
 * The key the Pipelex login saved, and the key the dev server runs with.
 *
 * `npx -y @pipelex/code-mcp@latest login` saves its key as `PIPELEX_API_KEY` in
 * `~/.pipelex/.env`, or in the `.env` of `PIPELEX_HOME` when that is set, and
 * the Pipelex plugin's tools read that file on every call. The scripts here
 * read it as the last source of the key, after the shell and the env files,
 * so one login serves the tools and this app during local development. The key
 * is handed to the process that uses it and never copied into the project.
 *
 * This is the one reader of that file here, tested against the cases in
 * `fixtures/login-key.json`. It reads the file as `@pipelex/code-mcp`, which writes
 * it, reads it:
 *
 * - **Where it is**: `PIPELEX_HOME`, read from the shell alone (never from an
 *   env file, which a cloned repository can ship), `~` or a leading `~/` (`~\`
 *   on Windows) expanded against the user's home directory; else `.pipelex`
 *   under the user's home directory. A `PIPELEX_HOME` that is neither absolute
 *   nor `~`-prefixed, `~user/…` included, is refused rather than resolved.
 * - **What counts as the file**: a regular file of at most
 *   `MAX_LOGIN_FILE_BYTES`, a symlink followed to its target, parsed with
 *   Node's own `.env` parser, a leading byte-order mark dropped.
 * - **An empty value is no value**, for `PIPELEX_API_KEY`, `PIPELEX_BASE_URL`
 *   and `PIPELEX_HOME` alike.
 * - **The file's `PIPELEX_BASE_URL` comes with the file's key, and with it
 *   alone**, and only when neither the shell nor an env file sets one, so a
 *   development key saved beside a development base URL is not sent to
 *   production.
 * - **The key is for the API it was saved for**, that base URL or else the
 *   default. When an env file of the project names another API, the key is left
 *   out rather than sent there: the project says where it runs, and nobody
 *   said that this key goes with it. A base URL the shell exports is the
 *   person's own choice for this run, and the key is used with it.
 *
 * **The dev server reads it, and nothing else that serves the app does**
 * (`devCredentials`): `npm run dev` and `npm run serve` start `next dev` with the
 * login's key in its environment when neither the shell nor an env file the dev
 * server loads holds one. `npm run start`, `next build` and a deployment read
 * their own environment alone, because a home directory's credentials have no
 * business in a production server.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";

import { DEFAULT_API_BASE_URL } from "@pipelex/sdk";

import { isSameApi } from "./shared.mts";

/** The home directory's name under the user's home, when `PIPELEX_HOME` is not set. */
export const LOGIN_HOME_DIR = ".pipelex";

/** The file in the home directory that holds the saved key. */
export const LOGIN_FILENAME = ".env";

/** A file past this is not the credentials file, and counts as unreadable. */
export const MAX_LOGIN_FILE_BYTES = 1024 * 1024;

export const API_KEY_KEY = "PIPELEX_API_KEY";
export const BASE_URL_KEY = "PIPELEX_BASE_URL";

/** What reading the login's file found. */
export type LoginKeyRead =
  | { status: "key"; file: string; key: string; baseUrl?: string }
  | { status: "no-key" | "missing" | "unreadable"; file: string }
  | { status: "relative-home" };

/** Where the user's home directory is, injected so a test never reads the machine's login. */
export type Homedir = () => string;

/**
 * The command that saves a key, as the person types it on this system: on
 * Windows, `npx.cmd`, which runs in Windows PowerShell 5.1 whatever its
 * execution policy, where a typed `npx` may be refused.
 */
export function loginCommand(platform: NodeJS.Platform = process.platform): string {
  return `${platform === "win32" ? "npx.cmd" : "npx"} -y @pipelex/code-mcp@latest login`;
}

/** The directory that holds the login's file, or `null` for a `PIPELEX_HOME` this reader refuses. */
export function loginHome(
  pipelexHome: string | undefined,
  homedir: Homedir = os.homedir,
): string | null {
  if (!pipelexHome) return path.join(homedir(), LOGIN_HOME_DIR);
  if (pipelexHome === "~") return path.normalize(homedir());
  if (pipelexHome.startsWith("~/") || (path.sep === "\\" && pipelexHome.startsWith("~\\"))) {
    return path.join(homedir(), pipelexHome.slice(2));
  }
  if (path.isAbsolute(pipelexHome)) return path.normalize(pipelexHome);
  return null;
}

/** Read the login's file. Never throws: every failure is a status. */
export function readLoginKey(
  pipelexHome: string | undefined,
  homedir: Homedir = os.homedir,
): LoginKeyRead {
  let home: string | null;
  try {
    home = loginHome(pipelexHome, homedir);
  } catch {
    // `os.homedir()` throws only when the user has no home directory at all.
    return { status: "unreadable", file: path.join("~", LOGIN_HOME_DIR, LOGIN_FILENAME) };
  }
  if (home === null) return { status: "relative-home" };
  const file = path.join(home, LOGIN_FILENAME);
  let text: string;
  try {
    const stats = statSync(file);
    if (!stats.isFile() || stats.size > MAX_LOGIN_FILE_BYTES) return { status: "unreadable", file };
    text = readFileSync(file, "utf-8");
  } catch (error) {
    const missing = (error as { code?: unknown } | null)?.code === "ENOENT";
    return { status: missing ? "missing" : "unreadable", file };
  }
  let values: NodeJS.Dict<string>;
  try {
    values = parseEnv(text.replace(/^\uFEFF/, ""));
  } catch {
    return { status: "unreadable", file };
  }
  const key = values.PIPELEX_API_KEY || undefined;
  if (key === undefined) return { status: "no-key", file };
  return { status: "key", file, key, baseUrl: values.PIPELEX_BASE_URL || undefined };
}

/** A path as a message shows it: `~/…` under the user's home directory, absolute otherwise. */
export function displayPath(file: string, homedir: Homedir = os.homedir): string {
  try {
    const relative = path.relative(homedir(), file);
    const outside = relative === ".." || relative.startsWith(`..${path.sep}`);
    if (relative !== "" && !outside && !path.isAbsolute(relative)) return `~${path.sep}${relative}`;
  } catch {
    // No home directory to abbreviate against.
  }
  return file;
}

// ── The env files the dev server loads ──────────────────────────────────────

/**
 * The env files `next dev` loads, in its order of precedence: the first one
 * assigning a variable sets it, even to an empty value, and the shell wins
 * over all of them.
 */
export const DEV_ENV_FILES: readonly string[] = [
  ".env.development.local",
  ".env.local",
  ".env.development",
  ".env",
];

/** A value the env files set, and the file that sets it, as its name in the project. */
export interface EnvFileValue {
  file: string;
  value: string;
}

/** What the env files set: for each variable, the file that decides it, when it decides a value. */
export interface EnvFilesRead {
  key?: EnvFileValue;
  baseUrl?: EnvFileValue;
}

/**
 * Run in a child process: Next's own loader, `@next/env`, loads the files of
 * the mode it is given, and the result says, for each variable named, the
 * first file assigning it and the value it ends with, references expanded.
 */
const LOAD_ENV_FILES = `
const [loader, dir, mode, ...names] = process.argv.slice(1);
const quiet = { info() {}, error() {} };
const { combinedEnv, loadedEnvFiles } = require(loader).loadEnvConfig(dir, mode === "development", quiet);
const read = {};
for (const name of names) {
  const set = loadedEnvFiles.find((loaded) => Object.prototype.hasOwnProperty.call(loaded.env, name));
  if (set !== undefined) read[name] = { file: set.path, value: combinedEnv[name] ?? "" };
}
process.stdout.write(JSON.stringify(read));
`;

/** Where `@next/env` is: the project's own, else the one beside these scripts. */
function nextEnvLoader(dir: string): string {
  for (const from of [path.join(dir, "package.json"), import.meta.url]) {
    try {
      return createRequire(from).resolve("@next/env");
    } catch {
      // Not installed there: try the next place.
    }
  }
  throw new Error(`cannot find @next/env from ${dir}: run npm install first`);
}

/**
 * Read the key and the base URL the env files in `dir` set, exactly as Next
 * reads them in `mode`: Next's own loader runs on them, in a child process
 * because it writes what it loads into its process's environment and
 * remembers having done so, which would stop a `next dev` started later from
 * loading the files itself. The first file assigning a variable decides it,
 * a reference to another variable is expanded as Next expands it, against
 * `env` and the files, and a value that ends up empty decides it as no value.
 * What `env` itself sets for these two variables is left out, so the answer
 * is what the files say; the shell's precedence over them is the caller's.
 */
export function readEnvFiles(
  dir: string,
  env: NodeJS.ProcessEnv,
  mode: "development" | "production",
): EnvFilesRead {
  const childEnv: NodeJS.ProcessEnv = { ...env };
  // `NODE_ENV=test` would make the loader read the test files instead, and the
  // marker a loader leaves would make it read nothing.
  for (const name of [API_KEY_KEY, BASE_URL_KEY, "NODE_ENV", "__NEXT_PROCESSED_ENV"]) {
    delete childEnv[name];
  }
  const loaded = spawnSync(
    process.execPath,
    ["-e", LOAD_ENV_FILES, nextEnvLoader(dir), dir, mode, API_KEY_KEY, BASE_URL_KEY],
    // Hidden on Windows: a server `npm run serve` started has no console, and
    // a child that asked for none would open a window of its own.
    { env: childEnv, encoding: "utf-8", windowsHide: true },
  );
  if (loaded.error !== undefined || loaded.status !== 0) {
    const reason = loaded.error?.message ?? loaded.stderr.trim();
    throw new Error(`cannot read the env files in ${dir}: ${reason}`);
  }
  const read = JSON.parse(loaded.stdout) as Partial<Record<string, EnvFileValue>>;
  const decided = (name: string): EnvFileValue | undefined => {
    const value = read[name];
    return value === undefined || value.value.trim() === "" ? undefined : value;
  };
  return { key: decided(API_KEY_KEY), baseUrl: decided(BASE_URL_KEY) };
}

// ── The dev server's key ────────────────────────────────────────────────────

/** A value the dev server runs with, and where it comes from. */
export type DevValue = { value: string } & (
  | { source: "shell" }
  | { source: "env-file"; file: string }
  /** `file` is the login's file, as a message shows it. */
  | { source: "login"; file: string }
);

/** The key the login saved, without its value: its file as a message shows it, and the API it is for. */
export interface SavedLogin {
  file: string;
  baseUrl: string;
}

/** The key and base URL `next dev` runs with, and what its environment needs for them. */
export interface DevCredentials {
  /** The key, when anything holds one. */
  key?: DevValue;
  /** The base URL, when anything sets one; otherwise the client's default. */
  baseUrl?: DevValue;
  /** What the dev server's env files set, whatever the shell sets. */
  files: EnvFilesRead;
  /** The login's key, when nothing else holds one, whether it serves or is `withheld`. */
  savedLogin?: SavedLogin;
  /**
   * Set when the login's key is left out because an env file names another API
   * than the one it was saved for: that file, and the base URL it sets.
   */
  withheld?: EnvFileValue;
  /** Why the login gave no key, when nothing else holds one either. */
  loginRead?: Exclude<LoginKeyRead, { status: "key" }>;
  /** What `next dev`'s environment is given on top of this process's: the login's values, when they serve. */
  added: Record<string, string>;
  /**
   * The variables the shell sets blank, which `next dev`'s environment goes
   * without: a blank value is no value here, and Next would otherwise keep it
   * over every env file.
   */
  dropped: string[];
}

/**
 * The key and base URL the local dev server runs with: the shell's, then the
 * env files `next dev` loads from `dir`, then the login's, under the rules at
 * the top of this file. A blank value in the shell is no value, and the dev
 * server's environment drops it so that Next reads it the same way. Only the
 * login's values have to be handed over, in the dev server's environment; the
 * shell's and the env files' reach it on their own.
 */
export function devCredentials(
  env: NodeJS.ProcessEnv,
  dir: string,
  homedir: Homedir = os.homedir,
): DevCredentials {
  const dropped = [API_KEY_KEY, BASE_URL_KEY].filter(
    (name) => env[name] !== undefined && env[name]!.trim() === "",
  );
  const files = readEnvFiles(dir, env, "development");
  const shellBaseUrl = env.PIPELEX_BASE_URL?.trim() ? env.PIPELEX_BASE_URL : undefined;
  const baseUrl: DevValue | undefined =
    shellBaseUrl !== undefined
      ? { source: "shell", value: shellBaseUrl }
      : files.baseUrl !== undefined
        ? { source: "env-file", ...files.baseUrl }
        : undefined;
  const settled = { files, added: {}, dropped };
  if (env.PIPELEX_API_KEY?.trim()) {
    return { ...settled, key: { source: "shell", value: env.PIPELEX_API_KEY }, baseUrl };
  }
  if (files.key !== undefined) {
    return { ...settled, key: { source: "env-file", ...files.key }, baseUrl };
  }
  // The shell's alone: an env file the project ships never says where the login is.
  const read = readLoginKey(env.PIPELEX_HOME || undefined, homedir);
  if (read.status !== "key") return { ...settled, baseUrl, loginRead: read };
  const file = displayPath(read.file, homedir);
  const savedLogin: SavedLogin = { file, baseUrl: read.baseUrl ?? DEFAULT_API_BASE_URL };
  if (baseUrl?.source === "env-file" && !isSameApi(baseUrl.value, savedLogin.baseUrl)) {
    return {
      ...settled,
      baseUrl,
      savedLogin,
      withheld: { file: baseUrl.file, value: baseUrl.value },
    };
  }
  const loginBaseUrl: DevValue | undefined =
    baseUrl === undefined && read.baseUrl !== undefined
      ? { source: "login", file, value: read.baseUrl }
      : undefined;
  return {
    ...settled,
    key: { source: "login", file, value: read.key },
    baseUrl: baseUrl ?? loginBaseUrl,
    savedLogin,
    added: {
      [API_KEY_KEY]: read.key,
      ...(loginBaseUrl !== undefined ? { [BASE_URL_KEY]: loginBaseUrl.value } : {}),
    },
  };
}

/** Why the login's key is left out, for the message that says what to do about it. */
export function withheldReason(login: SavedLogin, withheld: EnvFileValue): string {
  return (
    `the key the login saved in ${login.file} is for ${login.baseUrl}, and ${withheld.file} sets ` +
    `${BASE_URL_KEY}=${withheld.value}, so that key is not sent there`
  );
}
