// @vitest-environment node
//
// Pins where `npm run dev` and `npm run start` listen, which is a safety
// property rather than a convenience: loopback unless the person widens it.
// Both scripts run `scripts/run-next.mts`, which reads `APP_HOST` and
// `APP_PORT` itself, so this holds on every system, Windows included, where npm
// runs a script with `cmd.exe` and a shell's `${APP_HOST:-…}` is not expanded.

import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { childEnv, exitCodeOf, nextArgs, nextBin, nextEnv, runNext } from "./run-next.mts";
import { REPO_ROOT } from "./shared.mts";

const SPAWNS = { timeout: 60_000 };

const scripts = (
  JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf-8")) as {
    scripts: Record<string, string>;
  }
).scripts;

describe("where npm run dev and npm run start listen", () => {
  it("runs both through scripts/run-next.mts, with no shell expansion", () => {
    for (const name of ["dev", "start"] as const) {
      expect(scripts[name]).toBe(`node --experimental-strip-types scripts/run-next.mts ${name}`);
      expect(scripts[name]).not.toContain("$");
    }
  });

  it("binds next to loopback and 4300 unless the environment says otherwise", () => {
    for (const mode of ["dev", "start"]) {
      expect(nextArgs(mode, {})).toEqual([mode, "-H", "127.0.0.1", "-p", "4300"]);
      expect(nextArgs(mode, { APP_HOST: "", APP_PORT: " " })).toEqual([
        mode,
        "-H",
        "127.0.0.1",
        "-p",
        "4300",
      ]);
      expect(nextArgs(mode, { APP_HOST: "0.0.0.0", APP_PORT: "4301" })).toEqual([
        mode,
        "-H",
        "0.0.0.0",
        "-p",
        "4301",
      ]);
    }
  });

  it("passes next's own options on, after the host and port", () => {
    expect(nextArgs("dev", {}, ["--turbopack"])).toEqual([
      "dev",
      "-H",
      "127.0.0.1",
      "-p",
      "4300",
      "--turbopack",
    ]);
  });

  it("refuses a host or a port among next's own options, which would win over its own", () => {
    for (const word of ["-H", "-H0.0.0.0", "--hostname", "--hostname=0.0.0.0", "-p", "--port=1"]) {
      expect(() => nextArgs("dev", { APP_HOST: "127.0.0.1" }, [word, "0.0.0.0"]), word).toThrow(
        /is not taken here: the host is APP_HOST and the port APP_PORT/,
      );
    }
    expect(nextArgs("start", {}, ["--keepAliveTimeout", "5"])).toHaveLength(7);
  });

  it("ends as next ended, by its code or 128 plus its signal's number", () => {
    expect(exitCodeOf(0, null)).toBe(0);
    expect(exitCodeOf(3, null)).toBe(3);
    expect(exitCodeOf(null, "SIGINT")).toBe(130);
    expect(exitCodeOf(null, "SIGTERM")).toBe(143);
    expect(exitCodeOf(null, "SIGKILL")).toBe(137);
    expect(exitCodeOf(null, null)).toBe(1);
  });

  it("refuses any other mode", () => {
    expect(() => nextArgs("build", {})).toThrow(/usage: run-next\.mts dev\|start/);
    expect(() => nextArgs("", {})).toThrow(/usage/);
  });

  it("runs the next this project installed", () => {
    expect(nextBin()).toBe(path.join(REPO_ROOT, "node_modules", "next", "dist", "bin", "next"));
  });

  it("says so and exits 2 when run without a mode", SPAWNS, () => {
    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", "scripts/run-next.mts"],
      { cwd: REPO_ROOT, encoding: "utf-8" },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage: run-next.mts dev|start");
  });
});

// The dev server, and the dev server alone, runs on the key the Pipelex login
// saved when nothing else holds one. The precedence itself is `login.test.mts`'s;
// what is pinned here is that `next dev` gets that key in its environment, that
// `next start` never does, and that the script says which key the server runs on.
describe("the key next is started with", () => {
  let root: string;
  let project: string;
  const homedir = (): string => path.join(root, "home");

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "run-next-key-")));
    project = path.join(root, "project");
    mkdirSync(project);
    mkdirSync(path.join(root, "home", ".pipelex"), { recursive: true });
    writeFileSync(
      path.join(root, "home", ".pipelex", ".env"),
      "PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=https://api-dev.example.com\n",
    );
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("gives next dev the login's key when neither the shell nor an env file holds one", () => {
    const extra = nextEnv("dev", {}, project, homedir);
    expect(extra.added).toEqual({
      PIPELEX_API_KEY: "sk-login",
      PIPELEX_BASE_URL: "https://api-dev.example.com",
    });
    expect(extra.note).toContain("the dev server runs on the key the login saved in");
    expect(extra.note).toContain("with the PIPELEX_BASE_URL saved beside it");
    expect(extra.note).toContain("restart it once a key of your own is in .env.local");
    expect(extra.note).not.toContain("sk-login");
  });

  it("drops the blank values the shell sets from next dev's environment, never from next start's", () => {
    const blank = { PIPELEX_API_KEY: " ", PIPELEX_BASE_URL: "" };
    const dev = nextEnv("dev", blank, project, homedir);
    expect(dev.dropped).toEqual(["PIPELEX_API_KEY", "PIPELEX_BASE_URL"]);
    expect(childEnv(blank, dev)).toEqual({
      PIPELEX_API_KEY: "sk-login",
      PIPELEX_BASE_URL: "https://api-dev.example.com",
    });
    writeFileSync(path.join(project, ".env.local"), "PIPELEX_API_KEY=sk-file\n");
    const filed = nextEnv("dev", { PIPELEX_API_KEY: "" }, project, homedir);
    expect(childEnv({ PIPELEX_API_KEY: "", OTHER: "kept" }, filed)).toEqual({ OTHER: "kept" });
    expect(nextEnv("start", blank, project, homedir)).toEqual({ added: {}, dropped: [] });
  });

  it("says why the dev server starts without a key when the login's file cannot be read", () => {
    rmSync(path.join(root, "home", ".pipelex", ".env"));
    mkdirSync(path.join(root, "home", ".pipelex", ".env"));
    expect(nextEnv("dev", {}, project, homedir).note).toContain("cannot be read");
    const relative = nextEnv("dev", { PIPELEX_HOME: "relative/home" }, project, homedir);
    expect(relative.note).toContain("PIPELEX_HOME is neither absolute nor ~-prefixed");
    expect(relative.added).toEqual({});
  });

  it("starts next dev without the login's key on another API an env file names, and says so", () => {
    writeFileSync(path.join(project, ".env.local"), "PIPELEX_BASE_URL=https://api.pipelex.com\n");
    const extra = nextEnv("dev", {}, project, homedir);
    expect(extra.added).toEqual({});
    expect(extra.note).toContain(
      "is for https://api-dev.example.com, and .env.local sets PIPELEX_BASE_URL=https://api.pipelex.com",
    );
    expect(extra.note).toContain("the dev server starts without a key");
    expect(extra.note).not.toContain("sk-login");
  });

  it("gives next dev nothing when the shell or an env file holds a key", () => {
    expect(nextEnv("dev", { PIPELEX_API_KEY: "sk-shell" }, project, homedir)).toEqual({
      added: {},
      dropped: [],
    });
    writeFileSync(path.join(project, ".env.local"), "PIPELEX_API_KEY=sk-file\n");
    expect(nextEnv("dev", {}, project, homedir)).toEqual({ added: {}, dropped: [] });
  });

  it("gives next dev no Pipelex key when every method runs as a Mistral workflow", () => {
    const shell = { PIPELEX_API_KEY: "sk-shell", OTHER: "kept" };
    for (const name of ["one", "two"])
      mkdirSync(path.join(project, "methods", name), { recursive: true });
    writeFileSync(path.join(project, "methods", "README.md"), "");
    writeFileSync(path.join(project, "methods", "one", "workflow.json"), "{}");
    // One method still runs on the Pipelex API, so the server needs the key.
    expect(nextEnv("dev", {}, project, homedir).added).toHaveProperty("PIPELEX_API_KEY");

    writeFileSync(path.join(project, "methods", "two", "workflow.json"), "{}");
    expect(nextEnv("dev", {}, project, homedir)).toEqual({ added: {}, dropped: [] });
    expect(childEnv(shell, nextEnv("dev", shell, project, homedir))).toEqual({ OTHER: "kept" });
  });

  it("never gives next start the login's key, whatever else is missing", () => {
    expect(nextEnv("start", {}, project, homedir)).toEqual({ added: {}, dropped: [] });
  });

  it.each([
    ["dev", "sk-login https://api-dev.example.com"],
    ["start", "none none"],
  ])(
    "starts next %s with that environment, and nothing written in the project",
    SPAWNS,
    async (mode, seen) => {
      // A fake next that records the key and base URL it was started with.
      const fake = path.join(root, "fake-next.mjs");
      const record = path.join(root, "seen.txt");
      writeFileSync(
        fake,
        `import { writeFileSync } from "node:fs";\n` +
          `const env = process.env;\n` +
          `writeFileSync(${JSON.stringify(record)}, ` +
          `(env.PIPELEX_API_KEY ?? "none") + " " + (env.PIPELEX_BASE_URL ?? "none"));\n`,
      );
      vi.stubEnv("PIPELEX_API_KEY", undefined);
      vi.stubEnv("PIPELEX_BASE_URL", undefined);
      vi.stubEnv("PIPELEX_HOME", undefined);
      const cwd = vi.spyOn(process, "cwd").mockReturnValue(project);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        expect(await runNext([mode], { homedir, bin: fake })).toBe(0);
      } finally {
        cwd.mockRestore();
        log.mockRestore();
        vi.unstubAllEnvs();
      }
      expect(readFileSync(record, "utf-8")).toBe(seen);
      expect(process.env.PIPELEX_API_KEY).not.toBe("sk-login");
      expect(readdirSync(project)).toEqual([]);
    },
  );
});
