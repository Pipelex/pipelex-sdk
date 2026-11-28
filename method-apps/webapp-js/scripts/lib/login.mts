/**
 * The key the Pipelex login saved, and the key the dev server runs with.
 *
 * `npx -y @pipelex/mcp@latest login` saves its key as `PIPELEX_API_KEY` in
 * `~/.pipelex/.env`, or in the `.env` of `PIPELEX_HOME` when that is set, and
 * the Pipelex plugin's tools read that file on every call. The scripts here
 * read it as the last source of the key, after the shell and the env files,
 * so one login serves the tools and this app during local development. The key
 * is handed to the process that uses it and never copied into the project.
 *
 * This is the one reader of that file in this directory. The family's
 * initializer reads the same file with a reader of its own, and both suites
 * execute the family's table of cases, whose copy here is
 * `fixtures/login-key.json`; both follow `pipelex-mcp`'s `src/credentials.ts`,
 * which owns the file:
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
 *
 * **The dev server reads it, and nothing else that serves the app does**
 * (`devServerKey`): `npm run dev` and `npm run serve` start `next dev` with the
 * login's key in its environment when neither the shell nor an env file the dev
 * server loads holds one. `npm run start`, `next build` and a deployment read
 * their own environment alone, because a home directory's credentials have no
 * business in a production server.
 */
import { readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";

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
  return `${platform === "win32" ? "npx.cmd" : "npx"} -y @pipelex/mcp@latest login`;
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
    values = parseEnv(text.replace(/^﻿/, ""));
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

/** A value an env file sets, and the file, as its name in the project. */
export interface EnvFileValue {
  file: string;
  value: string;
}

/** What the dev server's env files set: for each variable, the file that decides it, when it sets a value. */
export interface DevEnvFiles {
  key?: EnvFileValue;
  baseUrl?: EnvFileValue;
}

/**
 * Read the key and the base URL the dev server's env files give it, as `next
 * dev` reads them: the files in `DEV_ENV_FILES`' order, the first one assigning
 * a variable deciding it, and an empty value deciding it as no value. Read with
 * Node's `.env` parser and without loading anything into the environment, so a
 * later `next dev` loads the files itself; a file that cannot be read is
 * skipped, as `next dev` skips it.
 */
export function readDevEnvFiles(dir: string): DevEnvFiles {
  const decided = new Map<string, EnvFileValue | null>();
  for (const file of DEV_ENV_FILES) {
    let values: NodeJS.Dict<string>;
    try {
      // Spaces ending a line are dropped first: Node's parser reads `KEY= `
      // followed by a line as that next line's text, where `next dev` reads it
      // as an empty value.
      const text = readFileSync(path.join(dir, file), "utf-8");
      values = parseEnv(text.replace(/^\uFEFF/, "").replace(/[ \t]+(?=\r?$)/gm, ""));
    } catch {
      continue;
    }
    for (const variable of [API_KEY_KEY, BASE_URL_KEY]) {
      const value = values[variable];
      if (decided.has(variable) || value === undefined) continue;
      decided.set(variable, value.trim() === "" ? null : { file, value });
    }
  }
  return {
    key: decided.get(API_KEY_KEY) ?? undefined,
    baseUrl: decided.get(BASE_URL_KEY) ?? undefined,
  };
}

// ── The dev server's key ────────────────────────────────────────────────────

/** Where `next dev`'s key comes from, and what its environment is given. */
export type DevServerKey =
  | { source: "shell" }
  | { source: "env-file"; file: string }
  | {
      source: "login";
      /** The login's file, as a message shows it. */
      file: string;
      /** Whether the login file's base URL is given too: nothing else sets one. */
      baseUrl: boolean;
      /** What `next dev`'s environment is given, on top of this process's. */
      env: Record<string, string>;
    }
  | { source: "none"; read: Exclude<LoginKeyRead, { status: "key" }> };

/**
 * Where the dev server's key comes from: the shell, then the env files `next
 * dev` loads from `dir`, then the key the login saved, under the rules at the
 * top of this file. A blank value in the shell is no value. Only the login's
 * key has to be handed over, in the dev server's environment; the shell's and
 * the env files' reach it on their own.
 */
export function devServerKey(
  env: NodeJS.ProcessEnv,
  dir: string,
  homedir: Homedir = os.homedir,
): DevServerKey {
  if (env.PIPELEX_API_KEY?.trim()) return { source: "shell" };
  const files = readDevEnvFiles(dir);
  if (files.key !== undefined) return { source: "env-file", file: files.key.file };
  // The shell's alone: an env file the project ships never says where the login is.
  const read = readLoginKey(env.PIPELEX_HOME || undefined, homedir);
  if (read.status !== "key") return { source: "none", read };
  const baseUrlSet = Boolean(env.PIPELEX_BASE_URL?.trim()) || files.baseUrl !== undefined;
  const withBaseUrl = !baseUrlSet && read.baseUrl !== undefined;
  return {
    source: "login",
    file: displayPath(read.file, homedir),
    baseUrl: withBaseUrl,
    env: {
      [API_KEY_KEY]: read.key,
      ...(withBaseUrl ? { [BASE_URL_KEY]: read.baseUrl! } : {}),
    },
  };
}
