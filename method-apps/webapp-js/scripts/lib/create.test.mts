// @vitest-environment node
//
// Pins `npm run create`, which `make create` runs, in two layers, the way `add-method.test.mts` pins
// `add-method`.
//
// The pure helpers are tabled: each turns the method's own report, or the
// shell, into a value the bootstrap or the env file will carry. The
// orchestration runs over a temporary copy of the template with a recorded
// client and a fake command runner, and what it pins is the order: every
// refusal before anything is written, the bootstrap validating its values
// before the method is scaffolded, and the bootstrap skill removed only once
// `npm run all` is green. It reads no make and no shell, so it runs on Windows
// as it does elsewhere.

import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PipelexApiClient } from "@pipelex/sdk";

import { runAddMethod, type AddMethodPlan } from "./add-method.mts";
import {
  appUrl,
  BOOTSTRAP_DIR,
  bootstrapArgs,
  closingKeyLines,
  credentialSources,
  envAssignment,
  deriveIdentity,
  dropEnvLine,
  ENV_FILE,
  loginKeyWarning,
  nextCommands,
  parseCreateArgs,
  devServerReads,
  planEnvFile,
  productionOnlyKeyFile,
  renderEnvFile,
  resolveCreateDeps,
  resolveSnapshotCreateDeps,
  runCreate,
  setEnvLine,
  type CreateDeps,
} from "./create.mts";
import type { DesignClient } from "./design.mts";
import { sampleExport } from "./fixtures/design/sample.mts";
import { devCredentials, displayPath, loginCommand } from "./login.mts";
import { npmCommand } from "./npm.mts";
import { hashSource, REPO_ROOT } from "./shared.mts";
import RECEIPT_REVIEW_CODEGEN from "./fixtures/recorded/receipt-review.codegen.json" with { type: "json" };
import RECEIPT_REVIEW_SNAPSHOT from "./fixtures/recorded/receipt-review.snapshot.json" with { type: "json" };
import RECEIPT_REVIEW_PIPE_IO from "./fixtures/recorded/receipt-review.pipe-io.json" with { type: "json" };
import TEXT_STATS_CODEGEN from "./fixtures/recorded/text-stats.codegen.json" with { type: "json" };
import TEXT_STATS_PIPE_IO from "./fixtures/recorded/text-stats.pipe-io.json" with { type: "json" };

const RECEIPTS_DIR = path.join(
  REPO_ROOT,
  "scripts",
  "lib",
  "fixtures",
  "bundles",
  "receipt-review",
);
const TEXT_STATS_REF = "github.com/Pipelex/methods/text_stats@v0.2.0";
const STORED_ID = "mt_00000000-0000-0000-0000-000000000000";

// ── The command line ────────────────────────────────────────────────────────

describe("parseCreateArgs", () => {
  it("takes the method positionally and every value flag", () => {
    expect(
      parseCreateArgs([
        TEXT_STATS_REF,
        "--name",
        "word-counter",
        "--title",
        "Word Counter",
        "--method-name",
        "counts",
        "--license",
        "proprietary",
        "--skip-checks",
        "--dry-run",
      ]),
    ).toEqual({
      method: TEXT_STATS_REF,
      name: "word-counter",
      title: "Word Counter",
      methodName: "counts",
      license: "proprietary",
      dryRun: true,
      skipChecks: true,
    });
  });

  it("takes a snapshot in a method's place, never beside one", () => {
    expect(parseCreateArgs(["--snapshot", "x.json"])).toEqual({
      snapshot: "x.json",
      dryRun: false,
      skipChecks: false,
    });
    expect(() => parseCreateArgs(["mt_abc", "--snapshot", "x.json"])).toThrow(/pass one/);
    expect(() => parseCreateArgs(["--snapshot", " "])).toThrow(/no method given/);
  });

  it("reads a blank value as not given — `TITLE=` clears, it does not blank the title", () => {
    expect(parseCreateArgs([TEXT_STATS_REF, "--title", "  "])).toEqual({
      method: TEXT_STATS_REF,
      dryRun: false,
      skipChecks: false,
    });
  });

  it.each([
    [[], /no method given/],
    [[TEXT_STATS_REF, "--title", "--dry-run"], /missing value for --title/],
    [[TEXT_STATS_REF, "--force"], /unknown argument/],
    [[TEXT_STATS_REF, STORED_ID], /second method/],
  ])("refuses %j", (argv, message) => {
    expect(() => parseCreateArgs(argv)).toThrow(message);
  });
});

// ── The identity ────────────────────────────────────────────────────────────

/** Just the fields `deriveIdentity` reads. */
function planOf(overrides: {
  slug?: string;
  catalog?: { name: string } | null;
  description?: string | null;
  pipeDescriptions?: Record<string, string>;
}): AddMethodPlan {
  return {
    names: { slug: overrides.slug ?? "receipt-review" },
    catalog: overrides.catalog ?? null,
    scaffold: { pipe: { ref: "receipt_review.review_receipts" } },
    fetched: {
      contracts: {
        prose: {
          description: overrides.description ?? null,
          pipeDescriptions: overrides.pipeDescriptions ?? {},
        },
      },
    },
  } as unknown as AddMethodPlan;
}

describe("deriveIdentity", () => {
  const NONE = { method: "x", dryRun: false, skipChecks: false };

  it("keeps an acronym's capitals in a derived title, where the method spells them", () => {
    // Word-by-word title case made the `cv_screening` domain "Cv Screening".
    expect(
      deriveIdentity(
        planOf({ slug: "cv-screening", description: "Score a batch of CVs against a scorecard." }),
        NONE,
      ).title,
    ).toBe("CV Screening");
  });

  it("leaves a title somebody chose exactly as they wrote it", () => {
    expect(
      deriveIdentity(planOf({ slug: "cv-screening", description: "A batch of CVs." }), {
        ...NONE,
        title: "cv screening",
      }).title,
    ).toBe("cv screening");
  });

  it("falls back to the chosen pipe's description, then to a sentence naming the method", () => {
    expect(
      deriveIdentity(
        planOf({ pipeDescriptions: { "receipt_review.review_receipts": "Summarize each." } }),
        NONE,
      ).description,
    ).toBe("Summarize each.");
    expect(deriveIdentity(planOf({}), NONE).description).toBe(
      "Runs the Receipt Review method through the Pipelex API.",
    );
  });

  it("reads a blank catalog name as not given", () => {
    const plan = planOf({
      catalog: { name: "  " },
      description: "Read receipts.",
    });
    expect(deriveIdentity(plan, NONE)).toEqual({
      name: "receipt-review",
      title: "Receipt Review",
      description: "Read receipts.",
    });
  });

  it("lets every value be overridden, titles an overridden name after it, and keeps a description on one line", () => {
    expect(
      deriveIdentity(planOf({ description: "Read receipts." }), {
        ...NONE,
        name: "@acme/expense_desk.app",
        description: "  Expenses,\n\tchecked,\r\n  twice. ",
      }),
    ).toEqual({
      name: "@acme/expense_desk.app",
      title: "Expense Desk App",
      description: "Expenses, checked, twice.",
    });
  });
});

// ── The env file ────────────────────────────────────────────────────────────

describe("the env file", () => {
  const EXAMPLE = [
    "# Pipelex API endpoint and credentials.",
    "PIPELEX_BASE_URL=https://api.pipelex.com",
    "PIPELEX_API_KEY=",
    "",
    "OTHER_SETTING=1",
    "",
  ].join("\n");

  const DEV = "https://api-dev.pipelex.com";

  it("writes the base URL over the example's line, in place, and the key line empty", () => {
    expect(renderEnvFile(EXAMPLE, { baseUrl: DEV })).toBe(
      [
        "# Pipelex API endpoint and credentials.",
        "PIPELEX_BASE_URL=https://api-dev.pipelex.com",
        "PIPELEX_API_KEY=",
        "",
        "OTHER_SETTING=1",
        "",
      ].join("\n"),
    );
    expect(renderEnvFile(EXAMPLE, { baseUrl: "https://api.pipelex.com" })).toBe(EXAMPLE);
  });

  it("writes no key the example carries, so the person's own key goes there", () => {
    const carrying = EXAMPLE.replace("PIPELEX_API_KEY=", "export PIPELEX_API_KEY=sk-example");
    const written = renderEnvFile(carrying, { baseUrl: DEV });
    expect(written).toContain("\nPIPELEX_API_KEY=\n");
    expect(written).not.toContain("sk-example");
    expect(renderEnvFile(null, { baseUrl: DEV })).toContain("\nPIPELEX_API_KEY=\n");
  });

  it("leaves out a key another env file supplies, so this one does not hide it", () => {
    const written = renderEnvFile(EXAMPLE, { baseUrl: DEV, keyFile: ".env" });
    expect(written).toBe(
      [
        "# Pipelex API endpoint and credentials.",
        `PIPELEX_BASE_URL=${DEV}`,
        "# PIPELEX_API_KEY is read from .env; a line here would override it.",
        "",
        "OTHER_SETTING=1",
        "",
      ].join("\n"),
    );
    expect(written).not.toMatch(/^\s*(export\s+)?PIPELEX_API_KEY\s*=/m);
    expect(dropEnvLine("A=1\nexport A=2\nB=3\n", "A", "gone")).toBe("# gone\nB=3\n");
  });

  it("does not claim the dev server reads a key only a production build reads", async () => {
    expect(devServerReads(".env")).toBe(true);
    expect(devServerReads(".env.development.local")).toBe(true);
    expect(devServerReads(".env.production")).toBe(false);
    expect(devServerReads(".env.production.local")).toBe(false);

    const written = renderEnvFile(EXAMPLE, { baseUrl: DEV, keyFile: ".env.production.local" });
    expect(written).not.toMatch(/^\s*(export\s+)?PIPELEX_API_KEY\s*=/m);
    expect(written).toContain(
      "# PIPELEX_API_KEY is read from .env.production.local by a production build only — " +
        `put it in .env or .env.development.local before \`${npmCommand()} run dev\`.`,
    );

    const root = await mkdtemp(path.join(tmpdir(), "create-env-"));
    try {
      const plan = await planEnvFile(root, {}, DEV, { key: ".env.production.local" });
      const notes = plan.notes.join("\n");
      expect(notes).toContain("which only a production build reads");
      expect(notes).not.toContain("which a line here would hide");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("writes exactly one base URL line, whatever the example held", () => {
    const doubled = `${EXAMPLE}export PIPELEX_BASE_URL=https://elsewhere.example\n`;
    const written = renderEnvFile(doubled, { baseUrl: DEV });
    expect(written.match(/PIPELEX_BASE_URL=/g)).toHaveLength(1);
    expect(written).toContain(`PIPELEX_BASE_URL=${DEV}\n`);

    const none = renderEnvFile("# nothing\n", { baseUrl: DEV });
    expect(none.match(/PIPELEX_BASE_URL=/g)).toHaveLength(1);
    expect(renderEnvFile(null, { baseUrl: DEV })).toContain(`PIPELEX_BASE_URL=${DEV}\n`);
  });

  it("says where each value it writes came from", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "create-env-"));
    try {
      const fromFiles = await planEnvFile(root, {}, DEV, { baseUrl: ".env", key: ".env" });
      expect(fromFiles.action).toBe("write");
      expect(fromFiles.notes.join("\n")).toContain(`PIPELEX_BASE_URL=${DEV} (from .env)`);
      expect(fromFiles.notes.join("\n")).toContain("the key stays in .env");

      if (fromFiles.action !== "write") throw new Error("expected a write");
      expect(fromFiles.keyNeeded).toBe(false);

      const fromShell = await planEnvFile(root, { baseUrl: DEV, key: "sk-1" }, DEV, {});
      const said = fromShell.notes.join("\n");
      expect(said).toContain("(from your shell), and an empty PIPELEX_API_KEY line");
      expect(said).toContain(`put your own key there before \`${npmCommand()} run dev\``);
      expect(said).toContain(
        "The key your shell exports is used for this run only, and never copied;",
      );
      expect(said).toContain("while a shell exports one, it wins over the file");
      if (fromShell.action !== "write") throw new Error("expected a write");
      expect(fromShell.content).toContain("PIPELEX_API_KEY=\n");
      expect(fromShell.content).not.toContain("sk-1");
      expect(fromShell.keyNeeded).toBe(true);

      const nowhere = await planEnvFile(root, {}, DEV, {});
      expect(nowhere.notes.join("\n")).not.toContain("your shell exports");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([".env", ".env.development"])(
    "leaves out the key line when %s supplies a key, even when the shell exports another",
    async (file) => {
      const root = await mkdtemp(path.join(tmpdir(), "create-env-"));
      try {
        const plan = await planEnvFile(root, { baseUrl: DEV, key: "sk-shell" }, DEV, { key: file });
        if (plan.action !== "write") throw new Error("expected a write");
        expect(plan.content).not.toMatch(/^\s*(export\s+)?PIPELEX_API_KEY\s*=/m);
        expect(plan.content).not.toContain("sk-shell");
        expect(plan.keyNeeded).toBe(false);
        expect(plan.notes.join("\n")).toContain(
          `the key stays in ${file}, which a line here would hide`,
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it("reads an empty assignment as empty, never as the line after it", () => {
    expect(envAssignment("PIPELEX_API_KEY=\n\nOTHER_SETTING=1\n", "PIPELEX_API_KEY")).toBe("");
    expect(
      envAssignment("  export PIPELEX_BASE_URL = 'https://a.example'\n", "PIPELEX_BASE_URL"),
    ).toBe("https://a.example");
    expect(envAssignment("OTHER=1\n", "PIPELEX_API_KEY")).toBeUndefined();
  });

  it("refuses a value an env file cannot hold", () => {
    expect(() => setEnvLine(EXAMPLE, "PIPELEX_API_KEY", "a\nb")).toThrow(/line break/);
  });
});

// ── The key a real run reads ────────────────────────────────────────────────

describe("resolveCreateDeps", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "create-deps-"));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it("records the file holding a key even when the shell exports another, and copies neither", async () => {
    await writeFile(path.join(root, ".env"), "PIPELEX_API_KEY=sk-file\n");
    vi.stubEnv("PIPELEX_API_KEY", "sk-shell");
    vi.stubEnv("PIPELEX_BASE_URL", "https://api.example");
    const resolved = resolveCreateDeps(root);
    expect(resolved.shell.key).toBe("sk-shell");
    expect(resolved.envFiles?.key).toBe(".env");

    const plan = await planEnvFile(root, resolved.shell, "https://api.example", resolved.envFiles);
    if (plan.action !== "write") throw new Error("expected a write");
    expect(plan.content).not.toContain("sk-shell");
    expect(plan.content).not.toContain("sk-file");
  });

  // `@next/env` loads the env files once per process and returns that first
  // load ever after, whatever the directory, so the cases below that read the
  // login set the environment's key themselves and pass the env files the
  // plan reads explicitly, rather than rely on files written here.

  /** A home directory of the test's own, so the machine's login never reaches it. */
  function home(): () => string {
    return () => path.join(root, "home");
  }

  async function saveLogin(content: string): Promise<void> {
    await mkdir(path.join(root, "home", ".pipelex"), { recursive: true });
    await writeFile(path.join(root, "home", ".pipelex", ".env"), content);
  }

  it("names the login first when no source holds a key, with the file it looked in", () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_HOME", "");
    const shown = displayPath(path.join(root, "home", ".pipelex", ".env"), home());
    expect(() => resolveCreateDeps(root, { homedir: home(), platform: "linux" })).toThrow(
      `PIPELEX_API_KEY is not set, and no key is saved in ${shown}. Run ` +
        "`npx -y @pipelex/code-mcp@latest login` to save one there, or put your own key in .env.local " +
        "or .env, or export it in your shell for this run: create reads each of them, and never " +
        "copies the key into a file.",
    );
    expect(() => resolveCreateDeps(root, { homedir: home(), platform: "win32" })).toThrow(
      "Run `npx.cmd -y @pipelex/code-mcp@latest login` to save one there",
    );
  });

  it("says a key only a production build's file holds is out of the dev server's reach, when it refuses", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "");
    vi.stubEnv("PIPELEX_HOME", "");
    await writeFile(path.join(root, ".env.production"), "PIPELEX_API_KEY=sk-prod\n");
    const shown = displayPath(path.join(root, "home", ".pipelex", ".env"), home());
    let message = "";
    try {
      resolveCreateDeps(root, { homedir: home(), platform: "linux" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(
      "PIPELEX_API_KEY is set only in .env.production, which a production build reads but " +
        "`npm run dev` never does, and create seeks the key as the dev server does. Move it to " +
        ".env or .env.development.local, or export it in your shell for this run: create never " +
        "copies the key into a file. Or run `npx -y @pipelex/code-mcp@latest login` to save a key in " +
        `${shown}, which the dev server reads while no env file or shell holds one.`,
    );
    expect(message).not.toContain("sk-prod");
    expect(message).not.toContain("is not set");
  });

  it("runs with the key the login saved, last, and its base URL with it, copying neither", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=https://api-dev.example.com\n");
    const resolved = resolveCreateDeps(root, { homedir: home() });
    expect(resolved.addMethod.baseUrl).toBe("https://api-dev.example.com");
    expect(resolved.login?.baseUrl).toBe(true);
    expect(process.env.PIPELEX_API_KEY).toBe("");

    const plan = await planEnvFile(
      root,
      resolved.shell,
      resolved.addMethod.baseUrl,
      {},
      resolved.login,
    );
    if (plan.action !== "write") throw new Error("expected a write");
    expect(plan.content).not.toContain("sk-login");
    expect(plan.content).toContain("\nPIPELEX_API_KEY=\n");
    // No base URL is pinned beside the login's key: a later login's key keeps its own.
    expect(plan.content).not.toMatch(/^\s*PIPELEX_BASE_URL=/m);
    expect(plan.content).toContain("# PIPELEX_BASE_URL is left out");
    expect(plan.keyNeeded).toBe(true);
    const said = plan.notes.join("\n");
    expect(said).toContain(
      `with no PIPELEX_BASE_URL line, so the dev server takes the one the login saves beside its key, else the default (this run: https://api-dev.example.com, from ${resolved.login?.file}, beside the key the login saved)`,
    );
    expect(said).toContain(
      `The key the login saved in ${resolved.login?.file} serves this run and is never copied; ` +
        `\`${npmCommand()} run dev\` and \`${npmCommand()} run serve\` read it again`,
    );
    // A failure names the login's file as where the key and the base URL came from.
    expect(resolved.addMethod.sources).toEqual({
      key: `${resolved.login?.file}, where the login saved it`,
      baseUrl: `${resolved.login?.file}, beside the login's key`,
    });
  });

  it("runs on a key only the dev server's own files hold, with their base URL, never the login's", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=https://api-login.example.com\n");
    await writeFile(
      path.join(root, ".env.development"),
      "PIPELEX_API_KEY=sk-dev\nPIPELEX_BASE_URL=https://api-dev.example.com\n",
    );
    const resolved = resolveCreateDeps(root, { homedir: home() });
    expect(resolved.login).toBeUndefined();
    expect(resolved.addMethod.baseUrl).toBe("https://api-dev.example.com");
    expect(resolved.envFiles?.baseUrl).toBe(".env.development");
    expect(resolved.addMethod.sources?.baseUrl).toBe(".env.development");
    expect(process.env.PIPELEX_API_KEY).toBe("");

    // With no base URL of its own, the default, which the dev server pairs it with too.
    await writeFile(path.join(root, ".env.development"), "PIPELEX_API_KEY=sk-dev\n");
    const bare = resolveCreateDeps(root, { homedir: home() });
    expect(bare.login).toBeUndefined();
    expect(bare.addMethod.baseUrl).not.toBe("https://api-login.example.com");
  });

  it("seeks the key and base URL in the dev server's order, never a production build's", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\n");
    await writeFile(path.join(root, ".env"), "PIPELEX_API_KEY=sk-dotenv\n");
    await writeFile(path.join(root, ".env.development"), "PIPELEX_API_KEY=sk-dev\n");
    await writeFile(
      path.join(root, ".env.production"),
      "PIPELEX_BASE_URL=https://api-prod.example.com\n",
    );
    const both = resolveCreateDeps(root, { homedir: home() });
    // `next dev` reads .env.development before .env, and never .env.production.
    expect(both.envFiles?.key).toBe(".env.development");
    expect(both.addMethod.sources?.key).toBe(".env.development");
    expect(both.addMethod.baseUrl).not.toBe("https://api-prod.example.com");

    // A key only a production build reads leaves the dev server on the login's key, and so the run.
    await rm(path.join(root, ".env"));
    await rm(path.join(root, ".env.development"));
    await writeFile(path.join(root, ".env.production"), "PIPELEX_API_KEY=sk-prod\n");
    const production = resolveCreateDeps(root, { homedir: home() });
    expect(production.login).toBeDefined();
    expect(production.addMethod.sources?.key).toBe(
      `${production.login?.file}, where the login saved it`,
    );
    // Still recorded, so the .env.local written does not hide it from a production build.
    expect(production.envFiles?.key).toBe(".env.production");
  });

  it("names the login's file when the base URL saved there is refused", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=http://api.example.com\n");
    const shown = displayPath(path.join(root, "home", ".pipelex", ".env"), home());
    expect(() => resolveCreateDeps(root, { homedir: home() })).toThrow(
      `PIPELEX_BASE_URL comes from ${shown}, beside the login's key.`,
    );
  });

  it("pairs the login's key with a base URL the shell sets, not the file's", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "https://api.example");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=https://api-dev.example.com\n");
    const resolved = resolveCreateDeps(root, { homedir: home() });
    expect(resolved.addMethod.baseUrl).toBe("https://api.example");
    expect(resolved.login?.baseUrl).toBe(false);
  });

  it("refuses the login's key for another API an env file names, saying what to do", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\n");
    await writeFile(path.join(root, ".env"), "PIPELEX_BASE_URL=https://api.example\n");
    expect(() => resolveCreateDeps(root, { homedir: home() })).toThrow(
      /is for https:\/\/api\.pipelex\.com, and \.env sets PIPELEX_BASE_URL=https:\/\/api\.example[\s\S]*Put a key for https:\/\/api\.example/,
    );
  });

  it("reads a blank key in the shell as no key, as the initializer does, and goes on to the login", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "   ");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\n");
    const resolved = resolveCreateDeps(root, { homedir: home() });
    expect(resolved.shell.key).toBeUndefined();
    expect(resolved.login).toBeDefined();
  });

  it("writes the base URL beside the login's key only when the shell set it", async () => {
    const login = { file: "~/.pipelex/.env", baseUrl: false };
    const plan = await planEnvFile(
      root,
      { baseUrl: "https://api.example" },
      "https://api.example",
      {},
      login,
    );
    if (plan.action !== "write") throw new Error("expected a write");
    expect(plan.content).toMatch(/^PIPELEX_BASE_URL=https:\/\/api\.example$/m);
  });

  it("says the login's key served the run when .env.local exists", async () => {
    const login = { file: "~/.pipelex/.env", baseUrl: false };
    const said = "The key the login saved in ~/.pipelex/.env serves this run and is never copied";
    await writeFile(path.join(root, ".env.local"), "PIPELEX_API_KEY=\n");
    const kept = await planEnvFile(root, {}, "https://api.example", {}, login);
    expect(kept.action).toBe("keep");
    expect(kept.notes.join("\n")).toContain(said);
  });

  it("warns that only the local dev server reads the login's key, in a line the initializer repeats", () => {
    const warning = loginKeyWarning({ file: "~/.pipelex/.env", baseUrl: false });
    expect(warning).toContain(
      `\`${npmCommand()} run dev\` and \`${npmCommand()} run serve\` read it again when they start`,
    );
    expect(warning).toContain("a deployment need a PIPELEX_API_KEY of their own");
    expect(warning).not.toContain("the app does not read");
  });

  it("says one thing when the login's key serves the dev server and a production file holds another", async () => {
    const login = { file: "~/.pipelex/.env", baseUrl: false };
    const npm = npmCommand();
    expect(productionOnlyKeyFile({ key: ".env.production" })).toBe(".env.production");
    expect(productionOnlyKeyFile({ key: ".env" })).toBeUndefined();
    expect(productionOnlyKeyFile(undefined)).toBeUndefined();

    // The warning: production runs on the file's key, not on one still to give it.
    const warning = loginKeyWarning(login, ".env.production");
    expect(warning).toContain(
      `a production build (\`${npm} run build\`, then \`${npm} run start\`) runs on the key ` +
        ".env.production holds instead",
    );
    expect(warning).not.toContain("need a PIPELEX_API_KEY of their own");

    // The plan: the key stays for production, the dev server runs on the login's, moving it is a choice.
    const plan = await planEnvFile(
      root,
      {},
      "https://api.example",
      { key: ".env.production" },
      login,
    );
    if (plan.action !== "write") throw new Error("expected a write");
    const notes = plan.notes.join("\n");
    expect(notes).toContain(
      "the key in .env.production stays there for a production build, from which a line here " +
        `would hide it. \`${npm} run dev\` never reads .env.production and runs on the login's key; ` +
        "move the key to .env or .env.development.local to run the dev server on it instead.",
    );
    expect(notes).not.toContain(`before \`${npm} run dev\``);
    expect(plan.content).not.toMatch(/^\s*(export\s+)?PIPELEX_API_KEY\s*=/m);
    expect(plan.content).toContain(
      "# PIPELEX_API_KEY is read from .env.production by a production build only; " +
        `\`${npm} run dev\` runs on the login's key until you move it to .env or ` +
        ".env.development.local. A line here would override it.",
    );

    // The closing lines: the same account, never asking production for a key it has.
    const [, line] = closingKeyLines(plan, login, { key: ".env.production" });
    expect(line).toContain("they never read .env.production");
    expect(line).toContain("runs on the key .env.production holds");
    expect(line).toContain("move it to .env or .env.development.local");
    expect(line).not.toContain("give them a PIPELEX_API_KEY of their own");
  });

  it("names where the key and the base URL came from, for every failure that names them", () => {
    expect(credentialSources({ key: "k", baseUrl: "u" }, { key: ".env" }, undefined)).toEqual({
      key: "your shell",
      baseUrl: "your shell",
    });
    expect(credentialSources({}, { key: ".env", baseUrl: ".env.local" }, undefined)).toEqual({
      key: ".env",
      baseUrl: ".env.local",
    });
    expect(credentialSources({}, {}, { file: "~/.pipelex/.env", baseUrl: false })).toEqual({
      key: "~/.pipelex/.env, where the login saved it",
      baseUrl: undefined,
    });
  });

  it("reads no login when the shell exports a key", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "sk-shell");
    vi.stubEnv("PIPELEX_HOME", "");
    await saveLogin("PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=https://api-dev.example.com\n");
    const resolved = resolveCreateDeps(root, { homedir: home() });
    expect(resolved.login).toBeUndefined();
    expect(resolved.addMethod.baseUrl).not.toBe("https://api-dev.example.com");
  });
});

// ── Where the app listens ───────────────────────────────────────────────────

describe("appUrl", () => {
  it.each([
    [{}, "http://127.0.0.1:4300"],
    [{ APP_HOST: "", APP_PORT: " " }, "http://127.0.0.1:4300"],
    [{ APP_PORT: "4301" }, "http://127.0.0.1:4301"],
    [{ APP_HOST: "localhost" }, "http://localhost:4300"],
    [{ APP_HOST: "0.0.0.0" }, "http://127.0.0.1:4300"],
    [{ APP_HOST: "::" }, "http://127.0.0.1:4300"],
    [{ APP_HOST: "::1" }, "http://[::1]:4300"],
    [{ APP_HOST: "192.168.1.20" }, "http://192.168.1.20:4300"],
  ])("reads %j as %s", (env, url) => {
    expect(appUrl(env)).toBe(url);
  });
});

// ── The bootstrap's command line ────────────────────────────────────────────

describe("bootstrapArgs", () => {
  it("passes the identity, --clean, and only the pass-through flags that were given", () => {
    const argv = bootstrapArgs(
      "/app",
      { name: "receipt-review", title: "Receipt Review", description: "Read receipts." },
      { method: "x", authorName: "Ada", license: "proprietary", dryRun: false, skipChecks: false },
      "receipt-review",
    );
    expect(argv.slice(1)).toEqual([
      "--root",
      "/app",
      "--name",
      "receipt-review",
      "--title",
      "Receipt Review",
      "--description",
      "Read receipts.",
      "--method-dir",
      "receipt-review",
      "--clean",
      "--author-name",
      "Ada",
      "--license",
      "proprietary",
    ]);
    expect(argv[0]).toBe(path.join("/app", ".claude/skills/bootstrap/scripts/bootstrap.mjs"));
  });
});

// ── The plain look ──────────────────────────────────────────────────────────

it("ships the plain look as the files `npm run design` last wrote, so the first design replaces it", async () => {
  const dir = path.join(REPO_ROOT, "src", "design");
  const written = JSON.parse(await readFile(path.join(dir, "written.json"), "utf-8")) as {
    files: Record<string, string>;
  };
  const names = (await readdir(dir)).filter((name) => name !== "written.json");
  expect(Object.keys(written.files).sort()).toEqual(names.sort());
  for (const name of names) {
    expect(written.files[name], name).toBe(
      hashSource(await readFile(path.join(dir, name), "utf-8")),
    );
  }
});

// ── The orchestration ───────────────────────────────────────────────────────

describe("runCreate", () => {
  let root: string;
  let output: string[];

  /**
   * What the copy of the template leaves behind. This file runs only in the
   * template — the bootstrap removes it, with the gesture, from every project —
   * so the copy is the template as shipped.
   */
  const NOT_COPIED = new Set([".git", "node_modules", ".next", ".env", ".env.local"]);

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "create-"));
    await cp(REPO_ROOT, root, {
      recursive: true,
      filter: (source) => !NOT_COPIED.has(path.relative(REPO_ROOT, source).split(path.sep)[0]!),
    });

    output = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => void output.push(String(line)));
    vi.spyOn(console, "error").mockImplementation(
      (line: unknown) => void output.push(String(line)),
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  function client() {
    return {
      version: vi.fn().mockResolvedValue({ extensions: ["runs", "method_id", "method_ref"] }),
      getMethod: vi
        .fn()
        .mockResolvedValue({ name: "Word statistics", description: "Counts words." }),
      codegen: vi.fn(async (request: { contents?: unknown }) =>
        request.contents === undefined ? TEXT_STATS_CODEGEN : RECEIPT_REVIEW_CODEGEN,
      ),
      pipeIo: vi.fn(async (request: { contents?: unknown }) =>
        request.contents === undefined ? TEXT_STATS_PIPE_IO : RECEIPT_REVIEW_PIPE_IO,
      ),
    } as unknown as Pick<PipelexApiClient, "codegen" | "pipeIo" | "version" | "getMethod"> & {
      codegen: ReturnType<typeof vi.fn>;
    };
  }

  interface Call {
    command: string;
    args: readonly string[];
    /** Whether the method's slice was already on disk when the command ran. */
    sliceWritten: boolean;
  }

  /**
   * A command runner that records each call and answers with a status. The
   * bootstrap is not run for real — its own tests do that — so its effect on
   * `package.json` is imitated, which is what `make create` refuses to repeat.
   */
  function deps(
    statuses: { bootstrap?: number; dryRun?: number; npm?: number; all?: number } = {},
    shell: CreateDeps["shell"] = { baseUrl: "https://api-dev.pipelex.com", key: "sk-test" },
  ): CreateDeps & { calls: Call[] } {
    const calls: Call[] = [];
    const apiClient = client();
    return {
      calls,
      repoRoot: root,
      shell,
      // A real run's base URL is the shell's when the shell sets one.
      addMethod: {
        repoRoot: root,
        cwd: root,
        client: apiClient,
        baseUrl: shell.baseUrl ?? "https://api.example",
      },
      design: null,
      npm: { command: "npm", args: [] },
      run: (command, args) => {
        calls.push({
          command,
          args,
          sliceWritten: existsSync(path.join(root, "src/components/ReceiptReviewForm.tsx")),
        });
        const isBootstrap = args[0]?.endsWith("bootstrap.mjs") ?? false;
        if (isBootstrap && args.includes("--dry-run")) return statuses.dryRun ?? 0;
        if (isBootstrap) return statuses.bootstrap ?? 0;
        if (command === "npm" && args.join(" ") === "run all") return statuses.all ?? 0;
        if (command === "npm") return statuses.npm ?? 0;
        // Nothing else is run: a command create should not run fails it.
        return 127;
      },
    };
  }

  /** Every file of the project, by its path. */
  async function projectFiles(): Promise<Record<string, string>> {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile());
    return Object.fromEntries(
      await Promise.all(
        files.map(async (entry) => {
          const file = path.join(entry.parentPath, entry.name);
          return [path.relative(root, file), await readFile(file, "utf-8")] as const;
        }),
      ),
    );
  }

  const kinds = (calls: Call[]): string[] =>
    calls.map((call) =>
      call.args[0]?.endsWith("bootstrap.mjs")
        ? call.args.includes("--dry-run")
          ? "bootstrap --dry-run"
          : "bootstrap"
        : [call.command, ...call.args].join(" "),
    );

  it("scaffolds, bootstraps, writes the env file, checks, and removes the bootstrap — in that order", async () => {
    const d = deps();
    expect(await runCreate([RECEIPTS_DIR], d)).toBe(0);

    expect(kinds(d.calls)).toEqual([
      "bootstrap --dry-run",
      "bootstrap",
      "npm install --package-lock-only",
      "npm run all",
    ]);
    // The values are checked before anything is written, and the slice is in
    // place before the project is named after it.
    expect(d.calls[0]!.sliceWritten).toBe(false);
    expect(d.calls[1]!.sliceWritten).toBe(true);
    expect(d.calls[1]!.args).toEqual(
      expect.arrayContaining(["--name", "receipt-review", "--title", "Receipt Review"]),
    );
    expect(d.calls[1]!.args).toContain(
      "Read a batch of receipts and list, for each one, who issued it, when, and the total paid.",
    );
    // CLAUDE.md names the method's directory, never its prose.
    expect(d.calls[1]!.args).toEqual(expect.arrayContaining(["--method-dir", "receipt-review"]));

    const env = await readFile(path.join(root, ENV_FILE), "utf-8");
    expect(env).toContain("PIPELEX_BASE_URL=https://api-dev.pipelex.com\n");
    // The shell exports sk-test, and the file never carries it.
    expect(env).toContain("PIPELEX_API_KEY=\n");
    expect(env).not.toContain("sk-test");
    expect(env.match(/PIPELEX_BASE_URL=/g)).toHaveLength(1);
    expect(output.join("\n")).toContain(
      `Put your own PIPELEX_API_KEY in .env.local before \`${npmCommand()} run dev\`, or run ` +
        `\`${loginCommand()}\` once and the dev server reads the key it saves: create never ` +
        "copies a key into the project, and while a shell exports one it wins over the file.",
    );

    expect(existsSync(path.join(root, BOOTSTRAP_DIR))).toBe(false);
    expect(existsSync(path.join(root, "methods/receipt-review/main.mthds"))).toBe(true);
    expect(output.join("\n")).toContain("create: done");
  });

  it("writes the design the app was published with before the checks run", async () => {
    const d = deps();
    const getMethodAppDesignExport = vi.fn().mockResolvedValueOnce({
      status: "available",
      method_id: STORED_ID,
      app_id: "app_1",
      method_version: 3,
      published_at: "2026-12-18T10:00:00Z",
      design_export: sampleExport(),
    });
    d.design = { getMethodAppDesignExport, fetchArtifact: vi.fn() } as unknown as DesignClient;
    const shellFile = path.join(root, "src/design/Shell.tsx");
    let shellChecked = "";
    const { run } = d;
    d.run = (command, args, ...rest) => {
      if (args.join(" ") === "run all") shellChecked = readFileSync(shellFile, "utf-8");
      return run(command, args, ...rest);
    };
    expect(await runCreate([STORED_ID], d), output.join("\n")).toBe(0);

    expect(getMethodAppDesignExport).toHaveBeenCalledWith(STORED_ID);
    expect(shellChecked).toContain('data-app-shell="masthead"');
    expect(await readFile(shellFile, "utf-8")).toBe(shellChecked);
    expect(output.join("\n")).toContain("The app wears the design published on 2026-12-18");
  });

  it("makes the app with the plain look when its design cannot be read, and says why", async () => {
    const d = deps();
    const getMethodAppDesignExport = vi.fn().mockRejectedValueOnce(new Error("no route to host"));
    d.design = { getMethodAppDesignExport, fetchArtifact: vi.fn() } as unknown as DesignClient;
    const before = await readFile(path.join(root, "src/design/Shell.tsx"), "utf-8");
    expect(await runCreate([STORED_ID], d)).toBe(0);

    expect(await readFile(path.join(root, "src/design/Shell.tsx"), "utf-8")).toBe(before);
    expect(output.join("\n")).toMatch(
      /The published design could not be read[^]*keeps the template's plain look/,
    );
    expect(output.join("\n")).toContain("create: done");
  });

  it("writes nothing of a design in a dry run", async () => {
    const d = deps();
    const getMethodAppDesignExport = vi.fn();
    d.design = { getMethodAppDesignExport, fetchArtifact: vi.fn() } as unknown as DesignClient;
    expect(await runCreate([STORED_ID, "--dry-run"], d)).toBe(0);
    expect(getMethodAppDesignExport).not.toHaveBeenCalled();
    expect(output.join("\n")).toContain("write the design the app was published with");
  });

  describe("from a method snapshot", () => {
    const SNAPSHOT = path.join(
      REPO_ROOT,
      "scripts/lib/fixtures/recorded/receipt-review.snapshot.json",
    );
    const LINK = "https://api-dev.pipelex.com/v1/public/method-snapshots?token=secret-token";
    let home: string;

    beforeEach(async () => {
      home = await mkdtemp(path.join(tmpdir(), "create-home-"));
      for (const name of ["PIPELEX_API_KEY", "PIPELEX_BASE_URL", "PIPELEX_HOME"]) {
        vi.stubEnv(name, "");
      }
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      await rm(home, { recursive: true, force: true });
    });

    const fetcher: typeof fetch = async () => Response.json(RECEIPT_REVIEW_SNAPSHOT);

    /** A real run's deps for this snapshot, its commands recorded rather than run. */
    async function snapshotRun(given: string): Promise<CreateDeps & { calls: Call[] }> {
      const { calls, run, npm } = deps();
      const options = { homedir: () => home, fetcher };
      return { ...(await resolveSnapshotCreateDeps(given, root, options)), calls, run, npm };
    }

    it("writes the project the same answers would have written live, byte for byte", async () => {
      const pristine = await mkdtemp(path.join(tmpdir(), "create-pristine-"));
      await cp(root, pristine, { recursive: true });

      const fromSnapshot = await snapshotRun(LINK);
      expect(await runCreate(["--snapshot", LINK], fromSnapshot), output.join("\n")).toBe(0);
      const snapshotProject = await projectFiles();

      await rm(root, { recursive: true, force: true });
      await cp(pristine, root, { recursive: true });
      await rm(pristine, { recursive: true, force: true });
      const live = deps();
      live.addMethod.client = {
        version: async () => ({ extensions: ["method_id"] }),
        getMethod: async () => ({ name: RECEIPT_REVIEW_SNAPSHOT.name }),
        codegen: async () => RECEIPT_REVIEW_SNAPSHOT.codegen,
        pipeIo: async () => RECEIPT_REVIEW_SNAPSHOT.pipe_io,
      } as unknown as CreateDeps["addMethod"]["client"];
      expect(await runCreate([RECEIPT_REVIEW_SNAPSHOT.method_id], live)).toBe(0);

      expect(snapshotProject).toEqual(await projectFiles());
      // The commands, the bootstrap's values among them, are the same too.
      expect(fromSnapshot.calls).toEqual(live.calls);
      expect(snapshotProject[path.join("methods", "receipt-review", "method.json")]).toContain(
        `"method_id": "${STORED_ID}@3"`,
      );
    });

    it("asks for no key, gives the app the link's API, and shows the token nowhere", async () => {
      const d = await snapshotRun(LINK);
      expect(await runCreate(["--snapshot", LINK], d), output.join("\n")).toBe(0);

      const env = await readFile(path.join(root, ENV_FILE), "utf-8");
      expect(env).toContain("PIPELEX_BASE_URL=https://api-dev.pipelex.com\n");
      expect(env).toContain("PIPELEX_API_KEY=\n");
      const said = output.join("\n");
      expect(said).toContain("needs a PIPELEX_API_KEY of the organization that holds it");
      expect(said).not.toContain("secret-token");
      // Every file but this very test, which the copy carries with the scripts.
      const written = Object.entries(await projectFiles()).filter(
        ([file]) => !file.startsWith(`scripts${path.sep}`),
      );
      for (const [file, content] of written) {
        expect(content, file).not.toContain("secret-token");
      }
    });

    it("says so when the shell or an existing env file would run the app on another API", async () => {
      vi.stubEnv("PIPELEX_BASE_URL", "https://api.pipelex.com");
      const shell = await snapshotRun(LINK);
      expect(await runCreate(["--snapshot", LINK, "--dry-run"], shell)).toBe(0);
      expect(output.join("\n")).toContain(
        "your shell sets PIPELEX_BASE_URL=https://api.pipelex.com",
      );

      output.length = 0;
      vi.stubEnv("PIPELEX_BASE_URL", "");
      await writeFile(path.join(root, ENV_FILE), "PIPELEX_BASE_URL=https://api.pipelex.com\n");
      const file = await snapshotRun(LINK);
      expect(await runCreate(["--snapshot", LINK, "--dry-run"], file)).toBe(0);
      expect(output.join("\n")).toContain("the app will run on https://api.pipelex.com");
    });

    it("says so when a file the dev server reads first would run the app on another API", async () => {
      const DEV_LOCAL = ".env.development.local";
      await writeFile(path.join(root, DEV_LOCAL), "PIPELEX_BASE_URL=https://api.pipelex.com\n");
      expect(await runCreate(["--snapshot", LINK, "--dry-run"], await snapshotRun(LINK))).toBe(0);
      expect(output.join("\n")).toContain(
        `${DEV_LOCAL} sets PIPELEX_BASE_URL=https://api.pipelex.com, which the dev server reads before`,
      );

      // Over an existing .env.local too, whichever API that one names.
      output.length = 0;
      await writeFile(path.join(root, ENV_FILE), "PIPELEX_BASE_URL=https://api-dev.pipelex.com\n");
      expect(await runCreate(["--snapshot", LINK, "--dry-run"], await snapshotRun(LINK))).toBe(0);
      expect(output.join("\n")).toContain(
        "the app will run on https://api.pipelex.com, which is not the API its method is on: set " +
          "PIPELEX_BASE_URL=https://api-dev.pipelex.com (the API the snapshot came from) in " +
          `${DEV_LOCAL}.`,
      );
    });

    it("reads an existing env file with the others, as the dev server does", async () => {
      await writeFile(path.join(root, ENV_FILE), "PIPELEX_API_KEY=sk-own\n");
      await writeFile(path.join(root, ".env"), "PIPELEX_BASE_URL=https://api-dev.pipelex.com\n");
      expect(await runCreate(["--snapshot", LINK, "--dry-run"], await snapshotRun(LINK))).toBe(0);
      expect(output.join("\n")).not.toContain("the app will run on");

      await writeFile(path.join(root, ENV_FILE), "PIPELEX_BASE_URL=\n");
      expect(await runCreate(["--snapshot", LINK, "--dry-run"], await snapshotRun(LINK))).toBe(0);
      expect(output.join("\n")).toContain(`${ENV_FILE} leaves PIPELEX_BASE_URL empty`);
    });

    it("add-method knows the API of the login too, for the link and for the warning", async () => {
      await mkdir(path.join(home, ".pipelex"));
      const addMethod = (baseUrl: string, link: string): Promise<number> => {
        output.length = 0;
        writeFileSync(
          path.join(home, ".pipelex", ".env"),
          `PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=${baseUrl}\n`,
        );
        const argv = ["--snapshot", link, "--dry-run"];
        return runAddMethod(argv, undefined, { repoRoot: root, fetcher, homedir: () => home });
      };
      const own = "https://pipelex.example";
      const warning = "this project runs its methods on https://api.pipelex.com";
      expect(await addMethod(own, LINK.replace("https://api-dev.pipelex.com", own))).toBe(0);
      expect(await addMethod("https://api-dev.pipelex.com", LINK)).toBe(0);
      expect(output.join("\n")).not.toContain(warning);
      expect(await addMethod("https://api.pipelex.com", LINK)).toBe(0);
      expect(output.join("\n")).toContain(warning);
    });

    it("says the login's key is not for the link's API, rather than offering it", async () => {
      await mkdir(path.join(home, ".pipelex"));
      const login = path.join(home, ".pipelex", ".env");
      await writeFile(login, "PIPELEX_API_KEY=sk-login\n");
      const d = await snapshotRun(LINK);
      expect(await runCreate(["--snapshot", LINK], d), output.join("\n")).toBe(0);
      const said = output.join("\n");
      expect(said).toContain("is for https://api.pipelex.com, and .env.local sets");
      expect(said).not.toContain("once and the dev server reads the key it saves");
      // What the line says is what the dev server then does with the file as written.
      expect(devCredentials({}, root, () => home).key).toBeUndefined();
    });

    it("gives a file's app the base URL a run with a key would use, the login's included", async () => {
      expect((await snapshotRun(SNAPSHOT)).addMethod.baseUrl).toBe("https://api.pipelex.com");

      await mkdir(path.join(home, ".pipelex"));
      await writeFile(
        path.join(home, ".pipelex", ".env"),
        "PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=https://api-dev.pipelex.com\n",
      );
      const d = await snapshotRun(SNAPSHOT);
      expect(await runCreate(["--snapshot", SNAPSHOT], d)).toBe(0);
      const env = await readFile(path.join(root, ENV_FILE), "utf-8");
      expect(env).toContain("PIPELEX_BASE_URL=https://api-dev.pipelex.com\n");
      expect(env).not.toContain("sk-login");

      vi.stubEnv("PIPELEX_BASE_URL", "http://pipelex.example");
      await expect(snapshotRun(SNAPSHOT)).rejects.toThrow(/plaintext http:[\s\S]*from your shell/);
    });
  });

  it("names a stored method's app after its catalog entry, and describes it with the files it runs", async () => {
    const d = deps();
    // The catalog entry's description is the draft's; the app runs version 3, whose own words
    // arrive with the files the API resolved for the selector.
    expect(await runCreate([`${STORED_ID}@3`], d)).toBe(0);

    const bootstrap = d.calls[1]!.args;
    expect(bootstrap).toEqual(
      expect.arrayContaining(["--name", "word-statistics", "--title", "Word statistics"]),
    );
    const description = bootstrap[bootstrap.indexOf("--description") + 1];
    expect(description).toMatch(/^Deterministic text statistics/);
    expect(bootstrap).not.toContain("Counts words.");
  });

  it("--dry-run checks the values and writes nothing", async () => {
    const d = deps();
    expect(await runCreate([RECEIPTS_DIR, "--dry-run"], d)).toBe(0);

    expect(kinds(d.calls)).toEqual(["bootstrap --dry-run"]);
    expect(existsSync(path.join(root, "methods/receipt-review"))).toBe(false);
    expect(existsSync(path.join(root, ENV_FILE))).toBe(false);
    expect(output.join("\n")).toContain("Nothing was written (--dry-run).");
  });

  it("stops before writing anything when the bootstrap refuses a value", async () => {
    const d = deps({ dryRun: 1 });
    expect(await runCreate([RECEIPTS_DIR, "--name", "Not A Package"], d)).toBe(1);

    expect(kinds(d.calls)).toEqual(["bootstrap --dry-run"]);
    expect(existsSync(path.join(root, "methods/receipt-review"))).toBe(false);
    expect(output.join("\n")).toContain("Nothing was written");
  });

  it("refuses a checkout that is no longer the template, before any fetch", async () => {
    const pkgPath = path.join(root, "package.json");
    const pkg = JSON.parse(await readFile(pkgPath, "utf-8")) as Record<string, unknown>;
    await writeFile(pkgPath, JSON.stringify({ ...pkg, name: "receipt-review" }), "utf-8");
    const d = deps();

    expect(await runCreate([RECEIPTS_DIR], d)).toBe(1);

    expect(d.calls).toEqual([]);
    expect(output.join("\n")).toContain("npm run add-method");
  });

  it("names --method-name when no directory name can be derived", async () => {
    const d = deps();
    expect(await runCreate([RECEIPTS_DIR, "--method-name", "3d"], d)).toBe(1);
    expect(output.join("\n")).toContain("--method-name");
    expect(d.calls).toEqual([]);
  });

  it("leaves an existing env file alone, and says when it disagrees with the shell", async () => {
    await writeFile(path.join(root, ENV_FILE), "PIPELEX_BASE_URL=https://api.pipelex.com\n");
    expect(await runCreate([RECEIPTS_DIR], deps())).toBe(0);

    expect(await readFile(path.join(root, ENV_FILE), "utf-8")).toBe(
      "PIPELEX_BASE_URL=https://api.pipelex.com\n",
    );
    expect(output.join("\n")).toContain("but .env.local says https://api.pipelex.com");
    expect(output.join("\n")).not.toContain("Put your own PIPELEX_API_KEY");
  });

  it("does not hide a key and base URL that came from .env", async () => {
    const d = { ...deps({}, {}), envFiles: { baseUrl: ".env", key: ".env" } };
    expect(await runCreate([RECEIPTS_DIR], d)).toBe(0);

    const env = await readFile(path.join(root, ENV_FILE), "utf-8");
    expect(env).not.toMatch(/^\s*(export\s+)?PIPELEX_API_KEY\s*=/m);
    expect(env).toContain("PIPELEX_BASE_URL=https://api.example\n");
    expect(output.join("\n")).toContain("the key stays in .env");
    expect(output.join("\n")).not.toContain("Put your own PIPELEX_API_KEY");
  });

  it("warns in a line opening with `! ` when the run used the login's key, and copies it nowhere", async () => {
    const d = { ...deps({}, {}), login: { file: "~/.pipelex/.env", baseUrl: false } };
    expect(await runCreate([RECEIPTS_DIR], d)).toBe(0);

    const env = await readFile(path.join(root, ENV_FILE), "utf-8");
    expect(env).toContain("PIPELEX_API_KEY=\n");
    expect(output).toContain(`\n! ${loginKeyWarning(d.login)}`);
    // The closing lines say the dev server runs on it, and production never does.
    const said = output.join("\n");
    expect(said).toContain(
      `\`${npmCommand()} run dev\` and \`${npmCommand()} run serve\` run on the key the login saved in ~/.pipelex/.env, ` +
        "read when they start and never copied into the project. A production build",
    );
    expect(said).not.toContain("Put your own PIPELEX_API_KEY");
  });

  it("--skip-checks writes the same project without npm run all, and says so last", async () => {
    const pristine = await mkdtemp(path.join(tmpdir(), "create-pristine-"));
    try {
      await cp(root, pristine, { recursive: true });
      const checked = deps();
      expect(await runCreate([RECEIPTS_DIR], checked)).toBe(0);
      const withChecks = await projectFiles();
      expect(output.join("\n")).not.toContain("skipped");

      await rm(root, { recursive: true, force: true });
      await cp(pristine, root, { recursive: true });
      output.length = 0;
      const skipped = deps();
      expect(await runCreate([RECEIPTS_DIR, "--skip-checks"], skipped)).toBe(0);

      expect(await projectFiles()).toEqual(withChecks);
      expect(kinds(checked.calls)).toContain("npm run all");
      expect(kinds(skipped.calls)).toEqual(
        kinds(checked.calls).filter((call) => call !== "npm run all"),
      );
      expect(existsSync(path.join(root, BOOTSTRAP_DIR))).toBe(false);
      expect(output.at(-1)).toContain("create: done");
      expect(output.at(-1)).toContain(
        `The checks were skipped (--skip-checks): \`${npmCommand()} run all\` runs them.`,
      );
    } finally {
      await rm(pristine, { recursive: true, force: true });
    }
  });

  it("--skip-checks --dry-run plans no checks", async () => {
    expect(await runCreate([RECEIPTS_DIR, "--skip-checks", "--dry-run"], deps())).toBe(0);
    expect(output.join("\n")).toContain("the checks are skipped: --skip-checks");
    expect(output.join("\n")).not.toContain("npm run all");
  });

  it("--skip-checks leaves npm run all out of what is left after a failure", async () => {
    expect(await runCreate([RECEIPTS_DIR, "--skip-checks"], deps({ npm: 1 }))).toBe(1);
    const printed = output.join("\n");
    expect(printed).toContain(
      `${npmCommand()} install --package-lock-only\n  then remove ${BOOTSTRAP_DIR}/`,
    );
    expect(printed).not.toContain("run all");
  });

  it("keeps the bootstrap and names what is left when npm run all is red", async () => {
    const d = deps({ all: 2 });
    expect(await runCreate([RECEIPTS_DIR], d)).toBe(1);

    expect(existsSync(path.join(root, BOOTSTRAP_DIR))).toBe(true);
    const printed = output.join("\n");
    expect(printed).toContain("npm run all is red");
    expect(printed).toContain(
      `then remove ${BOOTSTRAP_DIR}/, once ${npmCommand()} run all is green`,
    );
    expect(printed).not.toContain(
      `${npmCommand()} install --package-lock-only\n  ${npmCommand()} run all`,
    );
  });
});

describe("the commands create names last", () => {
  it("spells npm as Windows PowerShell 5.1 runs it there, npm.cmd, and as npm elsewhere", () => {
    const url = "http://127.0.0.1:4300";
    expect(nextCommands(url, "win32")).toEqual([
      `  npm.cmd run dev                     # ${url}`,
      "  npm.cmd run serve                   # the same server in the background, proven; npm.cmd run serve -- stop stops it",
      "  npm.cmd run add-method -- <method>  # a second method, as a tab beside the first",
      "  npm.cmd run codegen                 # after editing the method, or bumping its tag",
    ]);
    for (const platform of ["darwin", "linux"] as const) {
      expect(nextCommands(url, platform)).toEqual([
        `  npm run dev                     # ${url}`,
        "  npm run serve                   # the same server in the background, proven; npm run serve -- stop stops it",
        "  npm run add-method -- <method>  # a second method, as a tab beside the first",
        "  npm run codegen                 # after editing the method, or bumping its tag",
      ]);
    }
  });
});
