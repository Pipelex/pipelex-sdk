// @vitest-environment node
//
// Pins the one reader of the key the Pipelex login saved, against the table of
// cases in `fixtures/login-key.json`, and where the dev server's key comes
// from: the shell, then the env files `next dev` loads, then the login, tabled
// below over a throwaway project and a throwaway home directory, so the
// machine's own login never reaches it.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  type DevCredentials,
  devCredentials,
  displayPath,
  loginCommand,
  MAX_LOGIN_FILE_BYTES,
  readEnvFiles,
  readLoginKey,
} from "./login.mts";
import LOGIN_KEY_CASES from "./fixtures/login-key.json" with { type: "json" };

// ── The table of cases ─────────────────────────────────────────────────────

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
    expect(loginCommand("win32")).toBe("npx.cmd -y @pipelex/code-mcp@latest login");
    expect(loginCommand("darwin")).toBe("npx -y @pipelex/code-mcp@latest login");
  });
});

// ── The dev server's key ────────────────────────────────────────────────────

describe("devCredentials", () => {
  let root: string;
  let project: string;
  const homedir = (): string => path.join(root, "home");
  const loginFile = (): string => displayPath(path.join(root, "home", ".pipelex", ".env"), homedir);
  const sourceOf = (credentials: DevCredentials): string => credentials.key?.source ?? "none";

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
    const credentials = devCredentials({}, project, homedir);
    expect(credentials.key).toEqual({ source: "login", file: loginFile(), value: "sk-login" });
    expect(credentials.baseUrl).toEqual({
      source: "login",
      file: loginFile(),
      value: "https://api-dev.example.com",
    });
    expect(credentials.added).toEqual({
      PIPELEX_API_KEY: "sk-login",
      PIPELEX_BASE_URL: "https://api-dev.example.com",
    });
    expect(credentials.dropped).toEqual([]);
  });

  it("reads the empty key line create writes in .env.local as no key", async () => {
    await saveLogin(LOGIN);
    await envFile(
      ".env.local",
      "PIPELEX_BASE_URL=https://api-dev.example.com/\nPIPELEX_API_KEY=\n",
    );
    const credentials = devCredentials({}, project, homedir);
    expect(sourceOf(credentials)).toBe("login");
    // An env file sets the base URL, so the login's is not given.
    expect(credentials.baseUrl).toEqual({
      source: "env-file",
      file: ".env.local",
      value: "https://api-dev.example.com/",
    });
    expect(credentials.added).toEqual({ PIPELEX_API_KEY: "sk-login" });
  });

  it("never sends the login's key to another API an env file names", async () => {
    await saveLogin(LOGIN);
    await envFile(".env.local", "PIPELEX_BASE_URL=http://localhost:9999\nPIPELEX_API_KEY=\n");
    const credentials = devCredentials({}, project, homedir);
    expect(credentials.key).toBeUndefined();
    expect(credentials.added).toEqual({});
    expect(credentials.withheld).toEqual({ file: ".env.local", value: "http://localhost:9999" });
    expect(credentials.savedLogin).toEqual({
      file: loginFile(),
      baseUrl: "https://api-dev.example.com",
    });

    // A login that saved no base URL is for the default API.
    await saveLogin("PIPELEX_API_KEY=sk-login\n");
    expect(devCredentials({}, project, homedir).key).toBeUndefined();
    await envFile(".env.local", "PIPELEX_BASE_URL=https://api.pipelex.com\n");
    expect(sourceOf(devCredentials({}, project, homedir))).toBe("login");
  });

  it("gives the login's base URL with its key alone, never when the shell sets one", async () => {
    await saveLogin(LOGIN);
    const shell = devCredentials({ PIPELEX_BASE_URL: "https://api.example" }, project, homedir);
    expect(shell.added).toEqual({ PIPELEX_API_KEY: "sk-login" });
    expect(shell.baseUrl).toEqual({ source: "shell", value: "https://api.example" });
  });

  it("reads no login when the shell exports a key", async () => {
    await saveLogin(LOGIN);
    const credentials = devCredentials({ PIPELEX_API_KEY: "sk-shell" }, project, homedir);
    expect(credentials.key).toEqual({ source: "shell", value: "sk-shell" });
    expect(credentials.added).toEqual({});
  });

  it("reads a blank shell value as none, and drops it from the dev server's environment", async () => {
    await saveLogin(LOGIN);
    const blank = devCredentials({ PIPELEX_API_KEY: "  ", PIPELEX_BASE_URL: "" }, project, homedir);
    expect(sourceOf(blank)).toBe("login");
    expect(blank.added.PIPELEX_BASE_URL).toBe("https://api-dev.example.com");
    expect(blank.dropped).toEqual(["PIPELEX_API_KEY", "PIPELEX_BASE_URL"]);
    // Next keeps a blank shell value over every env file; dropped, the file's key serves.
    await envFile(".env.local", "PIPELEX_API_KEY=sk-file\n");
    const filed = devCredentials({ PIPELEX_API_KEY: "" }, project, homedir);
    expect(filed.key).toEqual({ source: "env-file", file: ".env.local", value: "sk-file" });
    expect(filed.dropped).toEqual(["PIPELEX_API_KEY"]);
  });

  it.each([".env.development.local", ".env.local", ".env.development", ".env"])(
    "reads no login when %s holds a key",
    async (name) => {
      await saveLogin(LOGIN);
      await envFile(name, "PIPELEX_API_KEY=sk-file\n");
      const credentials = devCredentials({}, project, homedir);
      expect(credentials.key).toEqual({ source: "env-file", file: name, value: "sk-file" });
      expect(credentials.added).toEqual({});
    },
  );

  it("reads the login when only a production build's file holds a key", async () => {
    await saveLogin(LOGIN);
    await envFile(".env.production", "PIPELEX_API_KEY=sk-prod\n");
    await envFile(".env.production.local", "PIPELEX_API_KEY=sk-prod-local\n");
    expect(sourceOf(devCredentials({}, project, homedir))).toBe("login");
  });

  it("keeps what the files hold beside the shell's key", async () => {
    await envFile(".env.development", "PIPELEX_API_KEY=sk-dev\n");
    const credentials = devCredentials({ PIPELEX_API_KEY: "sk-shell" }, project, homedir);
    expect(credentials.key?.source).toBe("shell");
    expect(credentials.files.key).toEqual({ file: ".env.development", value: "sk-dev" });
  });

  it("reads PIPELEX_HOME from the shell, never from an env file", async () => {
    await mkdir(path.join(root, "elsewhere"));
    await writeFile(path.join(root, "elsewhere", ".env"), "PIPELEX_API_KEY=sk-elsewhere\n");
    await envFile(".env.local", `PIPELEX_HOME=${path.join(root, "elsewhere")}\n`);
    expect(sourceOf(devCredentials({}, project, homedir))).toBe("none");
    const credentials = devCredentials(
      { PIPELEX_HOME: path.join(root, "elsewhere") },
      project,
      homedir,
    );
    expect(credentials.added.PIPELEX_API_KEY).toBe("sk-elsewhere");
  });

  it("says what it found when no source holds a key", () => {
    const credentials = devCredentials({}, project, homedir);
    expect(credentials.key).toBeUndefined();
    expect(credentials.loginRead?.status).toBe("missing");
  });
});

// ── What the env files set, read by Next's own loader ───────────────────────

describe("readEnvFiles", () => {
  let project: string;

  beforeEach(async () => {
    project = realpathSync(await mkdtemp(path.join(tmpdir(), "env-files-")));
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  const envFile = (name: string, content: string) => writeFile(path.join(project, name), content);

  it("follows next dev's precedence: the first file assigning the key decides, even empty", async () => {
    await envFile(".env.development", "PIPELEX_API_KEY=sk-dev\nPIPELEX_BASE_URL=https://dev\n");
    await envFile(".env", "PIPELEX_API_KEY=sk-dotenv\n");
    expect(readEnvFiles(project, {}, "development")).toEqual({
      key: { file: ".env.development", value: "sk-dev" },
      baseUrl: { file: ".env.development", value: "https://dev" },
    });
    await envFile(".env.local", "PIPELEX_API_KEY=\n");
    expect(readEnvFiles(project, {}, "development").key).toBeUndefined();
    // A space after the `=` is still an empty value, never the next line.
    await envFile(".env.local", "PIPELEX_API_KEY= \nPIPELEX_BASE_URL=https://local\n");
    expect(readEnvFiles(project, {}, "development")).toEqual({
      baseUrl: { file: ".env.local", value: "https://local" },
    });
  });

  it("reads a production build's files in production, and never the development ones", async () => {
    await envFile(".env.development", "PIPELEX_API_KEY=sk-dev\n");
    await envFile(".env.production", "PIPELEX_API_KEY=sk-prod\n");
    expect(readEnvFiles(project, {}, "production").key).toEqual({
      file: ".env.production",
      value: "sk-prod",
    });
    expect(readEnvFiles(project, {}, "development").key?.file).toBe(".env.development");
  });

  it("expands a reference as Next does, against the shell and the files", async () => {
    await envFile(".env.local", "PIPELEX_API_KEY=${MY_KEY}\n");
    // Unset, the reference ends up empty, which is no key.
    expect(readEnvFiles(project, {}, "development").key).toBeUndefined();
    expect(readEnvFiles(project, { MY_KEY: "sk-shell-ref" }, "development").key).toEqual({
      file: ".env.local",
      value: "sk-shell-ref",
    });
    // Files are expanded in their order of precedence, so a reference reaches
    // what a file read before it set, and never what a later one sets.
    await envFile(".env", "MY_KEY=sk-later-file\n");
    expect(readEnvFiles(project, {}, "development").key).toBeUndefined();
    await envFile(".env.development.local", "MY_KEY=sk-earlier-file\n");
    expect(readEnvFiles(project, {}, "development").key?.value).toBe("sk-earlier-file");
  });

  it("leaves out what the shell sets for the key and the base URL, and reads the test files never", async () => {
    await envFile(".env.local", "PIPELEX_API_KEY=sk-file\n");
    await envFile(".env.test", "PIPELEX_API_KEY=sk-test\n");
    const read = readEnvFiles(
      project,
      { PIPELEX_API_KEY: "sk-shell", NODE_ENV: "test", __NEXT_PROCESSED_ENV: "true" },
      "development",
    );
    expect(read.key).toEqual({ file: ".env.local", value: "sk-file" });
  });
});
