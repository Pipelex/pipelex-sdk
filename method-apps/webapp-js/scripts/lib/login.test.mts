// @vitest-environment node
//
// Pins the one reader of the key the Pipelex login saved, and where the dev
// server's key comes from. The reader runs the family's table of cases,
// `fixtures/login-key.json`, which the family's initializer runs too, so both
// read the file alike. The dev server's precedence is the shell, then the env
// files `next dev` loads, then the login, tabled below over a throwaway project
// and a throwaway home directory, so the machine's own login never reaches it.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  devServerKey,
  displayPath,
  loginCommand,
  MAX_LOGIN_FILE_BYTES,
  readDevEnvFiles,
  readLoginKey,
} from "./login.mts";
import LOGIN_KEY_CASES from "./fixtures/login-key.json" with { type: "json" };

// ── The family's table of cases ─────────────────────────────────────────────

interface LoginKeyCase {
  name: string;
  pipelex_home?: string;
  file?: string;
  content?: string;
  kind?: string;
  expect: { status: string; key?: string; base_url?: string | null; file?: string };
}

describe("fixtures/login-key.json", () => {
  /** A path of the table, `<root>` and `/` made this run's. */
  const local = (text: string, root: string): string =>
    text.replace("<root>", root).replaceAll("/", path.sep);

  for (const c of LOGIN_KEY_CASES.cases as LoginKeyCase[]) {
    it(c.name, async () => {
      const root = realpathSync(await mkdtemp(path.join(tmpdir(), "login-key-")));
      try {
        await mkdir(path.join(root, "home"));
        if (c.file !== undefined) {
          const file = path.join(root, local(c.file, ""));
          await mkdir(path.dirname(file), { recursive: true });
          if (c.kind === "directory") await mkdir(file);
          else if (c.kind === "over-limit") {
            const line = "PIPELEX_API_KEY=plx_sk_case_large\n";
            await writeFile(file, line.padEnd(MAX_LOGIN_FILE_BYTES + 1, "#"));
          } else await writeFile(file, c.content ?? "");
        }
        const homedir = (): string => path.join(root, "home");
        const pipelexHome = c.pipelex_home === undefined ? undefined : local(c.pipelex_home, root);
        const read = readLoginKey(pipelexHome, homedir);

        expect(read.status).toBe(c.expect.status);
        if (c.expect.file !== undefined && "file" in read) {
          expect(displayPath(read.file, homedir)).toBe(local(c.expect.file, root));
        }
        if (read.status === "key") {
          expect(read.key).toBe(c.expect.key);
          expect(read.baseUrl ?? null).toBe(c.expect.base_url);
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }

  it("spells the login with npx.cmd on Windows and npx elsewhere", () => {
    expect(loginCommand("win32")).toBe("npx.cmd -y @pipelex/mcp@latest login");
    expect(loginCommand("darwin")).toBe("npx -y @pipelex/mcp@latest login");
  });
});

// ── The dev server's key ────────────────────────────────────────────────────

describe("devServerKey", () => {
  let root: string;
  let project: string;
  const homedir = (): string => path.join(root, "home");

  beforeEach(async () => {
    root = realpathSync(await mkdtemp(path.join(tmpdir(), "dev-server-key-")));
    project = path.join(root, "project");
    await mkdir(project);
    await mkdir(path.join(root, "home", ".pipelex"), { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const saveLogin = (content: string) =>
    writeFile(path.join(root, "home", ".pipelex", ".env"), content);
  const envFile = (name: string, content: string) => writeFile(path.join(project, name), content);
  const LOGIN = "PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=https://api-dev.example.com\n";

  it("hands the dev server the login's key, and its base URL, when nothing else sets either", async () => {
    await saveLogin(LOGIN);
    const key = devServerKey({}, project, homedir);
    expect(key).toEqual({
      source: "login",
      file: displayPath(path.join(root, "home", ".pipelex", ".env"), homedir),
      baseUrl: true,
      env: { PIPELEX_API_KEY: "sk-login", PIPELEX_BASE_URL: "https://api-dev.example.com" },
    });
  });

  it("reads the empty key line create writes in .env.local as no key", async () => {
    await saveLogin(LOGIN);
    await envFile(".env.local", "PIPELEX_BASE_URL=https://api.example\nPIPELEX_API_KEY=\n");
    const key = devServerKey({}, project, homedir);
    expect(key.source).toBe("login");
    if (key.source !== "login") return;
    // An env file sets the base URL, so the login's is not given.
    expect(key.baseUrl).toBe(false);
    expect(key.env).toEqual({ PIPELEX_API_KEY: "sk-login" });
  });

  it("gives the login's base URL with its key alone, never when the shell sets one", async () => {
    await saveLogin(LOGIN);
    const key = devServerKey({ PIPELEX_BASE_URL: "https://api.example" }, project, homedir);
    expect(key.source === "login" && key.env).toEqual({ PIPELEX_API_KEY: "sk-login" });
    const blank = devServerKey({ PIPELEX_BASE_URL: " " }, project, homedir);
    expect(blank.source === "login" && blank.baseUrl).toBe(true);
  });

  it("reads no login when the shell exports a key, a blank one being none", async () => {
    await saveLogin(LOGIN);
    expect(devServerKey({ PIPELEX_API_KEY: "sk-shell" }, project, homedir)).toEqual({
      source: "shell",
    });
    expect(devServerKey({ PIPELEX_API_KEY: "  " }, project, homedir).source).toBe("login");
  });

  it.each([".env.development.local", ".env.local", ".env.development", ".env"])(
    "reads no login when %s holds a key",
    async (name) => {
      await saveLogin(LOGIN);
      await envFile(name, "PIPELEX_API_KEY=sk-file\n");
      expect(devServerKey({}, project, homedir)).toEqual({ source: "env-file", file: name });
    },
  );

  it("reads the login when only a production build's file holds a key", async () => {
    await saveLogin(LOGIN);
    await envFile(".env.production", "PIPELEX_API_KEY=sk-prod\n");
    await envFile(".env.production.local", "PIPELEX_API_KEY=sk-prod-local\n");
    expect(devServerKey({}, project, homedir).source).toBe("login");
  });

  it("follows next dev's precedence: the first file assigning the key decides, even empty", async () => {
    await envFile(".env.development", "PIPELEX_API_KEY=sk-dev\nPIPELEX_BASE_URL=https://dev\n");
    await envFile(".env", "PIPELEX_API_KEY=sk-dotenv\n");
    expect(readDevEnvFiles(project)).toEqual({
      key: { file: ".env.development", value: "sk-dev" },
      baseUrl: { file: ".env.development", value: "https://dev" },
    });
    await envFile(".env.local", "PIPELEX_API_KEY=\n");
    expect(readDevEnvFiles(project).key).toBeUndefined();
    // A space after the `=` is still an empty value, never the next line.
    await envFile(".env.local", "PIPELEX_API_KEY= \nPIPELEX_BASE_URL=https://local\n");
    expect(readDevEnvFiles(project)).toEqual({
      baseUrl: { file: ".env.local", value: "https://local" },
    });
  });

  it("reads PIPELEX_HOME from the shell, never from an env file", async () => {
    await mkdir(path.join(root, "elsewhere"));
    await writeFile(path.join(root, "elsewhere", ".env"), "PIPELEX_API_KEY=sk-elsewhere\n");
    await envFile(".env.local", `PIPELEX_HOME=${path.join(root, "elsewhere")}\n`);
    expect(devServerKey({}, project, homedir).source).toBe("none");
    const key = devServerKey({ PIPELEX_HOME: path.join(root, "elsewhere") }, project, homedir);
    expect(key.source === "login" && key.env.PIPELEX_API_KEY).toBe("sk-elsewhere");
  });

  it("says what it found when no source holds a key", () => {
    const key = devServerKey({}, project, homedir);
    expect(key.source === "none" && key.read.status).toBe("missing");
  });
});
