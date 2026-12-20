/**
 * `npm run create` — turn this template into the app for one method, in one
 * gesture. `make create` runs it for those who have `make`; npm is the command
 * every system runs, Windows included, so everything this gesture runs and
 * every command it names is an npm script.
 *
 * A fresh copy of the template is an app with no method and the template's own
 * name. This gesture takes the method the person has — a bundle path, a catalog
 * id, a published address, or a method snapshot, which needs no key — and leaves the app for it: the method scaffolded
 * by `add-method`, the project named after the method by the bootstrap, an env
 * file naming the base URL the gesture ran against, the design its app was published with, when
 * there is one, and `npm run all` green. The
 * key the gesture runs with is never copied into a file. Everything is decided by
 * this script; nothing asks a question. A value that cannot be derived is a
 * refusal naming the flag that supplies it.
 *
 * The order is the safety story, as it is for `add-method`:
 *
 *  1. **Read-only.** Check this is the un-bootstrapped template, resolve the
 *     key and the base URL (the shell, then the env files, then the key the
 *     Pipelex login saved, as "The login's key" below says), run `add-method`'s read-only half (which fetches the
 *     method once — everything below reads that one fetch), derive the app's
 *     name, title and description from it, plan the env file, and run the
 *     bootstrap with `--dry-run`, which validates every value it will be given.
 *     `--dry-run` stops here.
 *  2. **Write.** `add-method`'s write half first — it removes what it wrote if
 *     it fails, so a failure there leaves the template exactly as it was and
 *     the gesture can simply be run again. Then the published design
 *     (`design.mts`), which never stops the gesture, the bootstrap, the env file,
 *     the lock file re-sync, `npm run all`, and last the bootstrap skill's own
 *     removal, which happens only once the checks are green.
 *
 * The gesture is one-shot, and the template's alone: the bootstrap removes it,
 * with the rest of what only the template needs, from the project it creates.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { DEFAULT_API_BASE_URL, PipelexApiClient } from "@pipelex/sdk";

import {
  AddMethodError,
  BOTH_METHOD_AND_SNAPSHOT,
  METHOD_ARG_FORMS,
  planAddMethod,
  printPlan,
  ReportedFailure,
  resolveDeps,
  respellAcronyms,
  snapshotDeps,
  writeAddMethod,
  type AddMethodDeps,
  type AddMethodPlan,
  type ExplicitCredentials,
} from "./add-method.mts";
import type { CredentialSources } from "./api.mts";
import { wearDesign, type DesignClient } from "./design.mts";
import { methodVocabulary } from "./generate.mts";
import {
  API_KEY_KEY,
  BASE_URL_KEY,
  DEV_ENV_FILES,
  devCredentials,
  displayPath,
  loginCommand,
  readEnvFiles,
  withheldReason,
  type DevValue,
  type Homedir,
  type LoginKeyRead,
  type SavedLogin,
} from "./login.mts";
import { npmCommand, npmInvocation, type NpmInvocation } from "./npm.mts";
import { assertSecureBaseUrl, isSameApi, REPO_ROOT } from "./shared.mts";
import { loadSnapshot, SnapshotError } from "./snapshot.mts";

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;

/** The template's package name: the gesture runs only while `package.json` still says it. */
export const TEMPLATE_NAME = "pipelex-method-webapp-js";

/** The bootstrap script, relative to the repo root. */
export const BOOTSTRAP_SCRIPT = ".claude/skills/bootstrap/scripts/bootstrap.mjs";

/** The bootstrap skill's directory, which the gesture removes once the checks are green. */
export const BOOTSTRAP_DIR = ".claude/skills/bootstrap";

/** The env file the app reads, and the example it is written from. */
export const ENV_FILE = ".env.local";
export const ENV_EXAMPLE = ".env.example";

/** A refusal, printed as one message and exit 1. */
export class CreateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreateError";
  }
}

// ── The command line ────────────────────────────────────────────────────────

/** The parsed command line: a method, or a snapshot of one. */
export interface CreateArgs {
  method?: string;
  /** A method snapshot's link or file, which takes the place of the method and of the key. */
  snapshot?: string;
  /** The package name. Defaults to the method's slug. */
  name?: string;
  title?: string;
  description?: string;
  /** The method's directory name — `add-method`'s `--name`. */
  methodName?: string;
  pipe?: string;
  label?: string;
  /** The Mistral workflow that runs the method — `add-method`'s `--mistral-workflow`. */
  mistralWorkflow?: string;
  authorName?: string;
  authorEmail?: string;
  repoUrl?: string;
  license?: string;
  licenseHolder?: string;
  licenseYear?: string;
  dryRun: boolean;
}

type ValueFlag = Exclude<keyof CreateArgs, "method" | "dryRun">;

/** Every flag that takes a value, and the field it fills. */
const FLAGS: Record<string, ValueFlag> = {
  "--snapshot": "snapshot",
  "--name": "name",
  "--title": "title",
  "--description": "description",
  "--method-name": "methodName",
  "--pipe": "pipe",
  "--label": "label",
  "--mistral-workflow": "mistralWorkflow",
  "--author-name": "authorName",
  "--author-email": "authorEmail",
  "--repo-url": "repoUrl",
  "--license": "license",
  "--license-holder": "licenseHolder",
  "--license-year": "licenseYear",
};

/** The flags passed through to the bootstrap unchanged. */
const BOOTSTRAP_PASSTHROUGH: readonly [ValueFlag, string][] = [
  ["authorName", "--author-name"],
  ["authorEmail", "--author-email"],
  ["repoUrl", "--repo-url"],
  ["license", "--license"],
  ["licenseHolder", "--license-holder"],
  ["licenseYear", "--license-year"],
  ["mistralWorkflow", "--mistral-workflow"],
];

export const USAGE =
  "usage: npm run create -- <path/to/bundle | mt_…[@<version>|@draft] | github.com/owner/repo[/package][@tag] | --snapshot <link or file>> " +
  "[--name <package>] [--title <title>] [--description <text>] [--method-name <dir-name>] " +
  "[--pipe <pipe_code>] [--label <label>] [--mistral-workflow <name>] [--author-name <name>] [--author-email <email>] " +
  "[--repo-url <url>] [--license <mit|proprietary|spdx>] [--license-holder <holder>] " +
  "[--license-year <year>] [--dry-run]";

/**
 * Parse the command line. A blank value counts as not given — `make create
 * TITLE=` is how a person clears a variable, not how they ask for an empty
 * title — and a value that looks like the next flag is refused, as
 * `add-method` refuses it.
 */
export function parseCreateArgs(argv: readonly string[]): CreateArgs {
  const values: Partial<Record<ValueFlag, string>> = {};
  let dryRun = false;
  let method: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg in FLAGS) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new CreateError(`missing value for ${arg}.\n  ${USAGE}`);
      }
      if (value.trim() !== "") values[FLAGS[arg]!] = value.trim();
      i += 1;
    } else if (arg.startsWith("-")) {
      throw new CreateError(`unknown argument ${JSON.stringify(arg)}.\n  ${USAGE}`);
    } else if (method === undefined) {
      method = arg;
    } else {
      throw new CreateError(
        `unexpected second method ${JSON.stringify(arg)} — an app is created for one; ` +
          `add more afterwards with npm run add-method.\n  ${USAGE}`,
      );
    }
  }

  const given = method?.trim() ? method : undefined;
  if (given !== undefined && values.snapshot !== undefined) {
    throw new CreateError(`${BOTH_METHOD_AND_SNAPSHOT}\n  ${USAGE}`);
  }
  if (given === undefined && values.snapshot === undefined) {
    throw new CreateError(
      `no method given — pass ${METHOD_ARG_FORMS}, or --snapshot with a method snapshot.\n  ${USAGE}`,
    );
  }
  return { ...(given === undefined ? {} : { method: given }), ...values, dryRun };
}

// ── The identity ────────────────────────────────────────────────────────────

/** What the bootstrap is told the project is. */
export interface Identity {
  name: string;
  title: string;
  description: string;
}

/** `receipt-review` → `Receipt Review`, the bootstrap's own default for a title. */
export function titleFromName(name: string): string {
  const bare = name.includes("/") ? name.split("/")[1]! : name;
  return bare
    .split(/[-._]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * A description on one line: it lands in `package.json`, the README and a meta
 * tag. Never in `CLAUDE.md` or `AGENTS.md`, which the bootstrap keeps free of
 * method prose.
 */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Derive the app's identity from the method, each value overridable.
 *
 * - **name** — the method's slug, the same one its directory takes.
 * - **title** — the catalog name of a stored method (a person chose it), else
 *   the name title-cased, which is what the bootstrap would choose itself.
 * - **description** — the domain's own description, read from the files the
 *   app runs (for a catalog id, the version its selector names, never the
 *   draft's description the catalog entry carries), else the chosen pipe's,
 *   else a sentence naming the method.
 */
export function deriveIdentity(plan: AddMethodPlan, args: CreateArgs): Identity {
  const name = args.name ?? plan.names.slug;
  const { prose } = plan.fetched.contracts;
  // A title the caller passed, or a catalog name somebody chose, is left
  // exactly as given; only the one derived from the package name is respelled,
  // so `cv-screening` becomes "CV Screening" where the method's own prose says
  // "CVs" rather than the "Cv Screening" a word-by-word title case produces.
  const title =
    present(args.title) ??
    present(plan.catalog?.name) ??
    respellAcronyms(titleFromName(name), methodVocabulary(prose));
  const description =
    present(args.description) ??
    present(prose.description) ??
    present(prose.pipeDescriptions[plan.scaffold.pipe.ref]) ??
    (plan.scaffold.workflow === undefined
      ? `Runs the ${title} method through the Pipelex API.`
      : `Runs the ${title} method on Mistral Workflows.`);
  return { name, title, description };
}

/**
 * A value on one line, or nothing when it is blank: the platform stores an empty
 * name or description as readily as a missing one, and both mean "not given".
 */
function present(value: string | null | undefined): string | undefined {
  const line = oneLine(value ?? "");
  return line === "" ? undefined : line;
}

// ── The login's key ─────────────────────────────────────────────────────────
//
// The key `npx -y @pipelex/code-mcp@latest login` saved, in `~/.pipelex/.env` or
// `PIPELEX_HOME`'s, is the last source of the key, after the shell and the env
// files, read by `login.mts` under the rules written there, which the dev
// server follows too. The gesture uses it for its own requests and never
// copies it into the project: `npm run dev` and `npm run serve` read it again
// when they start, and a production build never does.

/**
 * The refusal when no source holds a key: the login first, then the env files
 * and the shell. When a file only a production build reads holds a key
 * (`productionKeyFile`), the refusal says so first, since moving that key is
 * what the person most likely wants: create seeks the key as `npm run dev`
 * does, and the dev server never opens that file.
 */
export function noKeyMessage(
  read: Exclude<LoginKeyRead, { status: "key" }>,
  homedir: Homedir = os.homedir,
  platform: NodeJS.Platform = process.platform,
  productionKeyFile?: string,
): string {
  const login = `\`${loginCommand(platform)}\``;
  if (productionKeyFile !== undefined) {
    const npm = npmCommand(platform);
    const tail =
      read.status === "relative-home"
        ? "The login's saved key is not read either, because PIPELEX_HOME is neither an absolute " +
          "path nor one starting with ~/."
        : read.status === "unreadable"
          ? `${displayPath(read.file, homedir)}, where the login saves a key, cannot be read either.`
          : `Or run ${login} to save a key in ${displayPath(read.file, homedir)}, which the dev ` +
            "server reads while no env file or shell holds one.";
    return (
      `${API_KEY_KEY} is set only in ${productionKeyFile}, which a production build reads but ` +
      `\`${npm} run dev\` never does, and create seeks the key as the dev server does. Move it to ` +
      ".env or .env.development.local, or export it in your shell for this run: create never " +
      `copies the key into a file. ${tail}`
    );
  }
  const rest =
    `put your own key in ${ENV_FILE} or .env, or export it in your shell for this run: create ` +
    "reads each of them, and never copies the key into a file.";
  if (read.status === "relative-home") {
    return (
      `${API_KEY_KEY} is not set, and the login's saved key is not read because PIPELEX_HOME is ` +
      `neither an absolute path nor one starting with ~/. Fix PIPELEX_HOME and run ${login}, or ${rest}`
    );
  }
  const shown = displayPath(read.file, homedir);
  if (read.status === "unreadable") {
    return (
      `${API_KEY_KEY} is not set, and ${shown}, where the login saves it, cannot be read. Make it ` +
      `a file you can read and run ${login}, or ${rest}`
    );
  }
  return (
    `${API_KEY_KEY} is not set, and no key is saved in ${shown}. Run ${login} to save one there, ` +
    `or ${rest}`
  );
}

/**
 * The warning a run on the login's key prints: the local dev server runs on
 * that key too, but nothing that serves the app in production ever reads it.
 */
export function loginKeyWarning(login: LoginUse, productionKeyFile?: string): string {
  const npm = npmCommand();
  const opening =
    `the key the login saved in ${login.file} served this run, and \`${npm} run dev\` and ` +
    `\`${npm} run serve\` read it again when they start, as long as neither your shell nor an env ` +
    "file they load holds a key. It is never copied into the project, so ";
  if (productionKeyFile !== undefined) {
    return (
      opening +
      `a production build (\`${npm} run build\`, then \`${npm} run start\`) runs on the key ` +
      `${productionKeyFile} holds instead, and a deployment that does not ship ${productionKeyFile} ` +
      `needs a ${API_KEY_KEY} of its own in its environment.`
    );
  }
  return (
    opening +
    `a production build (\`${npm} run build\`, then \`${npm} run start\`) and a deployment need a ` +
    `${API_KEY_KEY} of their own in their environment.`
  );
}

/**
 * The file holding the key when only a production build reads it, else
 * `undefined`: the one case where the dev server and a production build run
 * on different keys, which the messages must say.
 */
export function productionOnlyKeyFile(envFiles: EnvFiles | undefined): string | undefined {
  const file = envFiles?.key;
  return file !== undefined && !devServerReads(file) ? file : undefined;
}

/** Where the key a run uses came from, when it is the login's. */
export interface LoginUse {
  /** The login's file, as a message shows it. */
  file: string;
  /** Whether the base URL is the file's too: neither the shell nor an env file sets one. */
  baseUrl: boolean;
}

// ── The env file ────────────────────────────────────────────────────────────

/** What the shell itself set, read before any env file was loaded. */
export interface ShellEnv {
  baseUrl?: string;
  key?: string;
}

/**
 * The env file that supplies each value: for the base URL, only when the shell
 * did not set it; for the key, whether or not the shell set it, since the key
 * a file holds is the one the project reads once the shell is gone.
 */
export interface EnvFiles {
  baseUrl?: string;
  key?: string;
}

/** What `.env.local` is written with. */
export interface EnvValues {
  /** The base URL the gesture ran against, whatever set it. */
  baseUrl: string;
  /**
   * Leave the base URL out: the run's key is the login's and the shell set no
   * base URL, so the dev server takes the one the login saves beside its key
   * each time it starts, and a line here would pair a later login's key with
   * this run's URL.
   */
  baseUrlFromLogin?: boolean;
  /** The env file that supplies the key, when one does. */
  keyFile?: string;
  /**
   * The run's key is the login's: with a key only a production build reads,
   * the dev server runs on the login's key until that key is moved.
   */
  keyFromLogin?: boolean;
}

/**
 * What the gesture does about `.env.local`. A written file whose key line is
 * empty sets `keyNeeded`, so the closing lines can say where the key goes, and
 * `withheld`, why the login's key will not serve there, when one is saved for
 * another API than the file names.
 */
export type EnvPlan =
  | { action: "keep"; notes: string[] }
  | {
      action: "write";
      content: string;
      notes: string[];
      keyNeeded: boolean;
      withheld?: string;
    };

/** What a run on a method snapshot says about the API its method is on. */
export interface SnapshotEnv {
  /** Where the run's base URL came from, as a message says it. */
  origin: string;
  /** The base URL the dev server runs with before anything is written, when anything sets one. */
  runsOn?: DevValue;
  /** The login, when it saved a key that nothing else stands before. */
  login?: SavedLogin;
}

/** Used when the template's `.env.example` is missing. */
const MINIMAL_ENV = `${BASE_URL_KEY}=${DEFAULT_API_BASE_URL}\n${API_KEY_KEY}=\n`;

/**
 * Set `key=value` in dotenv text: the first line assigning `key` is replaced,
 * every later one is dropped, and the line is appended when there is none — so
 * the result assigns it exactly once, whatever the input did.
 */
export function setEnvLine(text: string, key: string, value: string): string {
  if (/[\r\n]/.test(value)) {
    throw new CreateError(`${key} contains a line break, which an env file cannot hold.`);
  }
  const assigns = new RegExp(`^\\s*(export\\s+)?${key}\\s*=`);
  const lines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  let seen = false;
  const kept: string[] = [];
  for (const line of lines) {
    if (!assigns.test(line)) {
      kept.push(line);
    } else if (!seen) {
      kept.push(`${key}=${value}`);
      seen = true;
    }
  }
  if (!seen) kept.push(`${key}=${value}`);
  return `${kept.join("\n")}\n`;
}

/**
 * The value dotenv text gives `key` on its first assignment, unquoted, or
 * `undefined` when nothing assigns it. Only spaces and tabs are skipped around
 * the `=`, so an empty assignment reads as empty rather than as the next line.
 */
export function envAssignment(text: string, key: string): string | undefined {
  return new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=[ \\t]*(.*)$`, "m")
    .exec(text)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, "");
}

/**
 * Replace every assignment of `key` in dotenv text with one comment line, where
 * the first assignment was, so the file no longer sets it at all.
 */
export function dropEnvLine(text: string, key: string, comment: string): string {
  const assigns = new RegExp(`^\\s*(export\\s+)?${key}\\s*=`);
  const lines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  let seen = false;
  const kept: string[] = [];
  for (const line of lines) {
    if (!assigns.test(line)) {
      kept.push(line);
    } else if (!seen) {
      kept.push(`# ${comment}`);
      seen = true;
    }
  }
  return `${kept.join("\n")}\n`;
}

/** The env files `next dev` reads, `.env.local` among them. */
const DEV_SERVER_ENV_FILES: ReadonlySet<string> = new Set(DEV_ENV_FILES);

/**
 * Whether `npm run dev` reads this env file. The file recorded as holding a key
 * can be `.env.production` or `.env.production.local`, which only a production
 * build reads and the dev server never opens.
 */
export function devServerReads(file: string): boolean {
  return DEV_SERVER_ENV_FILES.has(path.basename(file));
}

/**
 * The URL `npm run dev` will answer on, read from the `APP_HOST` and `APP_PORT`
 * the Makefile exports, with the scripts' own fallbacks for a missing or blank
 * value. A wildcard bind answers on loopback, and an IPv6 address needs
 * brackets. `playwright.config.ts` derives its base URL the same way.
 */
export function appUrl(env: NodeJS.ProcessEnv): string {
  const host = env.APP_HOST?.trim() || "127.0.0.1";
  const port = env.APP_PORT?.trim() || "4300";
  const urlHost =
    host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host;
  return `http://${urlHost}:${port}`;
}

/** Where the dev server can find a key that only a production build reads. */
const DEV_KEY_HINT = `put it in .env or .env.development.local before \`${npmCommand()} run dev\``;

/**
 * The env file, written from the example. `.env.local` is read before every
 * other env file and its first assignment wins even when empty, so it must not
 * assign what another file supplied, or it hides it:
 *
 * - the base URL is always the one the gesture ran against, on exactly one line;
 * - the key is never copied, not even the one the shell exports, which is
 *   whichever key was exported last, often one of another organization: when
 *   another env file supplies a key, the line is left out so that file keeps
 *   supplying it; otherwise the key line is written empty, for the person's
 *   own key.
 */
export function renderEnvFile(example: string | null, values: EnvValues): string {
  let text = values.baseUrlFromLogin
    ? dropEnvLine(
        example ?? MINIMAL_ENV,
        BASE_URL_KEY,
        `${BASE_URL_KEY} is left out so that \`npm run dev\` pairs the login's key with the base ` +
          "URL saved beside it, else the default; a line here would override it.",
      )
    : setEnvLine(example ?? MINIMAL_ENV, BASE_URL_KEY, values.baseUrl);
  if (values.keyFile === undefined) {
    text = setEnvLine(text, API_KEY_KEY, "");
  } else {
    const comment = devServerReads(values.keyFile)
      ? `${API_KEY_KEY} is read from ${values.keyFile}; a line here would override it.`
      : values.keyFromLogin
        ? `${API_KEY_KEY} is read from ${values.keyFile} by a production build only; ` +
          `\`${npmCommand()} run dev\` runs on the login's key until you move it to .env or ` +
          ".env.development.local. A line here would override it."
        : `${API_KEY_KEY} is read from ${values.keyFile} by a production build only — ` +
          `${DEV_KEY_HINT}. A line here would override it.`;
    text = dropEnvLine(text, API_KEY_KEY, comment);
  }
  return text;
}

/**
 * `.env.local` and `.env.example` of a project whose method runs as a Mistral
 * workflow. Neither names a Pipelex variable: the app has no use for one, and
 * `npm run codegen` takes a key from the shell, or from a line added here.
 */
export const WORKFLOW_ENV = `# A Mistral API key of the workspace that holds the workflow this app starts.
# Create one in Mistral Studio. It is not named MISTRAL_API_KEY, which Mistral's
# app hosting reserves.
WORKFLOWS_API_KEY=
# The deployment whose worker runs the workflow, as Mistral Studio names it.
# Empty, Mistral picks the workflow's own.
WORKFLOWS_DEPLOYMENT=
# The S3 bucket the app shares with the workflow's worker, and an AWS key that
# reads and writes it. Needed by a method that takes or produces a file, or
# writes a long text (docs/mistral-workflows.md, "Files").
STORAGE_S3_BUCKET=
STORAGE_S3_REGION=
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
`;

/** Decide what happens to `.env.local` in such a project: an existing file is never touched. */
export function planWorkflowEnvFile(repoRoot: string): EnvPlan {
  if (existsSync(path.join(repoRoot, ENV_FILE))) {
    return {
      action: "keep",
      notes: [
        `${ENV_FILE} exists and is left as it is: the app reads WORKFLOWS_API_KEY, a Mistral API ` +
          "key, from it.",
      ],
    };
  }
  return {
    action: "write",
    content: WORKFLOW_ENV,
    keyNeeded: true,
    notes: [
      `${ENV_FILE} is written with an empty WORKFLOWS_API_KEY line: put a Mistral API key there ` +
        `before \`${npmCommand()} run dev\`.`,
    ],
  };
}

/**
 * Decide what happens to `.env.local`. An existing file is the person's and is
 * never touched — only a disagreement with the shell is worth saying, because
 * the app started without that shell variable will read the file instead.
 * `login` is set when the run's key is the one the login saved, which only the
 * local dev server reads again, so the file still gets an empty key line, for
 * the person's own key. `snapshot` is set when the run read a method snapshot,
 * whose API may be another than the one the project is set to run on, and the
 * method is only known to its own: every setting that would win over what is
 * written here is said, and so is a login's key that is for another API.
 */
export async function planEnvFile(
  repoRoot: string,
  shell: ShellEnv,
  effectiveBaseUrl: string,
  files: EnvFiles = {},
  login?: LoginUse,
  snapshot?: SnapshotEnv,
): Promise<EnvPlan> {
  const envPath = path.join(repoRoot, ENV_FILE);
  const loginNote =
    login === undefined
      ? undefined
      : `The key the login saved in ${login.file} serves this run and is never copied; ` +
        `\`${npmCommand()} run dev\` and \`${npmCommand()} run serve\` read it again while no ` +
        "env file or shell holds a key, and a production build never does.";
  if (existsSync(envPath)) {
    const notes = [`${ENV_FILE} exists and is left as it is.`];
    if (loginNote !== undefined) notes.push(loginNote);
    const fileBase = envAssignment(await readFile(envPath, "utf-8"), BASE_URL_KEY);
    if (shell.baseUrl !== undefined && fileBase !== undefined && fileBase !== shell.baseUrl) {
      notes.push(
        `your shell sets ${BASE_URL_KEY}=${shell.baseUrl}, but ${ENV_FILE} says ${fileBase}: ` +
          "the app reads the file whenever the shell does not set it.",
      );
    }
    if (snapshot !== undefined) {
      const { origin, runsOn } = snapshot;
      const fix = `set ${BASE_URL_KEY}=${effectiveBaseUrl} (${origin}) in`;
      const runsOnUrl = runsOn?.value ?? DEFAULT_API_BASE_URL;
      if (runsOn === undefined && fileBase === "") {
        notes.push(`${ENV_FILE} leaves ${BASE_URL_KEY} empty, which no app can run on: ${fix} it.`);
      } else if (!isSameApi(runsOnUrl, effectiveBaseUrl)) {
        notes.push(
          `the app will run on ${runsOnUrl}, which is not the API its method is on: ${fix} ` +
            (runsOn?.source === "env-file" ? runsOn.file : ENV_FILE) +
            (runsOn?.source === "shell"
              ? ", and start it from a shell that does not set it."
              : "."),
        );
      }
    }
    return { action: "keep", notes };
  }

  const examplePath = path.join(repoRoot, ENV_EXAMPLE);
  const example = existsSync(examplePath) ? await readFile(examplePath, "utf-8") : null;
  const keyFile = files.key;
  // The login's key keeps its own base URL at every start, so none is pinned beside it.
  const baseUrlFromLogin =
    login !== undefined && shell.baseUrl === undefined && files.baseUrl === undefined;
  const content = renderEnvFile(example, {
    baseUrl: effectiveBaseUrl,
    keyFile,
    baseUrlFromLogin,
    keyFromLogin: login !== undefined,
  });
  const baseOrigin =
    snapshot?.origin ??
    (shell.baseUrl !== undefined
      ? "from your shell"
      : files.baseUrl !== undefined
        ? `from ${files.baseUrl}`
        : login?.baseUrl
          ? `from ${login.file}, beside the key the login saved`
          : "the default");
  const keyNote =
    keyFile === undefined
      ? `, and an empty ${API_KEY_KEY} line: put your own key there before \`${npmCommand()} run dev\`` +
        (shell.key !== undefined
          ? ". The key your shell exports is used for this run only, and never copied; while " +
            "a shell exports one, it wins over the file, so start the app from one that does not."
          : loginNote !== undefined
            ? `, or leave it empty to run on the login's key. ${loginNote}`
            : ".")
      : devServerReads(keyFile)
        ? `, and no ${API_KEY_KEY} line: the key stays in ${keyFile}, which a line here would hide.`
        : loginNote !== undefined
          ? `, and no ${API_KEY_KEY} line: the key in ${keyFile} stays there for a production ` +
            `build, from which a line here would hide it. \`${npmCommand()} run dev\` never reads ` +
            `${keyFile} and runs on the login's key; move the key to .env or ` +
            `.env.development.local to run the dev server on it instead. ${loginNote}`
          : `, and no ${API_KEY_KEY} line: the key stays in ${keyFile}, which only a production ` +
            `build reads — ${DEV_KEY_HINT}.`;
  const notes = [
    baseUrlFromLogin
      ? `${ENV_FILE} is written with no ${BASE_URL_KEY} line, so the dev server takes the one the ` +
        `login saves beside its key, else the default (this run: ${effectiveBaseUrl}, ${baseOrigin})${keyNote}`
      : `${ENV_FILE} is written with ${BASE_URL_KEY}=${effectiveBaseUrl} (${baseOrigin})${keyNote}`,
  ];
  // Only a snapshot's link brings a base URL of its own, beside the shell's.
  if (shell.baseUrl !== undefined && !isSameApi(shell.baseUrl, effectiveBaseUrl)) {
    notes.push(
      `your shell sets ${BASE_URL_KEY}=${shell.baseUrl}, which wins over ${ENV_FILE}: start the app ` +
        "from one that does not, or it will not find its method.",
    );
  }
  const runsOn = snapshot?.runsOn;
  if (
    runsOn?.source === "env-file" &&
    DEV_ENV_FILES.indexOf(runsOn.file) < DEV_ENV_FILES.indexOf(ENV_FILE) &&
    !isSameApi(runsOn.value, effectiveBaseUrl)
  ) {
    notes.push(
      `${runsOn.file} sets ${BASE_URL_KEY}=${runsOn.value}, which the dev server reads before ` +
        `${ENV_FILE}: change it there, or the app will not find its method.`,
    );
  }
  const saved = snapshot?.login;
  const withheld =
    saved !== undefined &&
    shell.baseUrl === undefined &&
    !isSameApi(saved.baseUrl, effectiveBaseUrl)
      ? withheldReason(saved, { file: ENV_FILE, value: effectiveBaseUrl })
      : undefined;
  return {
    action: "write",
    content,
    notes,
    keyNeeded: keyFile === undefined,
    ...(withheld === undefined ? {} : { withheld }),
  };
}

// ── The orchestration ───────────────────────────────────────────────────────

/** Runs a command with its output shown, returning its exit status. */
export type RunCommand = (command: string, args: readonly string[], cwd: string) => number;

export interface CreateDeps {
  repoRoot: string;
  /** What the shell set, before any env file was read. */
  shell: ShellEnv;
  /**
   * The env file that supplies each value: the base URL's only when the shell
   * did not set it, the key's whether or not it did.
   */
  envFiles?: EnvFiles;
  /** Set when no shell or env file holds a key, and the run uses the one the login saved. */
  login?: LoginUse;
  /** Set when the run reads a method snapshot. */
  snapshot?: SnapshotEnv;
  /** The client, base URL and bundle-path base `add-method` runs with. */
  addMethod: AddMethodDeps;
  /** The API the published design is read from, or `null` when the run has no key to read it with. */
  design: DesignClient | null;
  run: RunCommand;
  /** How to invoke npm, on every system: `npmInvocation`'s answer. */
  npm: NpmInvocation;
}

/** Refuse anything but the un-bootstrapped template, before any fetch. */
export async function assertTemplate(repoRoot: string): Promise<void> {
  let name: unknown;
  try {
    name = (
      JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf-8")) as {
        name?: unknown;
      }
    ).name;
  } catch {
    throw new CreateError(
      `no readable package.json in ${repoRoot} — run this from the app's root.`,
    );
  }
  if (name !== TEMPLATE_NAME) {
    throw new CreateError(
      `this is not the un-bootstrapped template: package.json names ${JSON.stringify(name)}, ` +
        `not "${TEMPLATE_NAME}". create is one-shot and has already run, or the project was ` +
        "bootstrapped by hand — add a method to it with `npm run add-method` instead.",
    );
  }
  if (!existsSync(path.join(repoRoot, BOOTSTRAP_SCRIPT))) {
    throw new CreateError(
      `${BOOTSTRAP_SCRIPT} is missing, and create runs it to name the project. ` +
        "Restore it from the template, or add the method with `npm run add-method`.",
    );
  }
}

/**
 * The bootstrap's command line for this identity, without `--dry-run`.
 * `methodDir` is the method's directory under `methods/`, the one value from
 * the method that `CLAUDE.md` names; its description and title stay out of it.
 */
export function bootstrapArgs(
  repoRoot: string,
  identity: Identity,
  args: CreateArgs,
  methodDir: string,
): string[] {
  const argv = [
    path.join(repoRoot, BOOTSTRAP_SCRIPT),
    "--root",
    repoRoot,
    "--name",
    identity.name,
    "--title",
    identity.title,
    "--description",
    identity.description,
    "--method-dir",
    methodDir,
    // A created project is not a template, and the template's charter paragraph
    // would steer every later agent session toward maintaining one.
    "--clean",
  ];
  for (const [field, flag] of BOOTSTRAP_PASSTHROUGH) {
    const value = args[field];
    if (value !== undefined) argv.push(flag, value);
  }
  return argv;
}

/**
 * The whole `npm run create` behavior, exit code included. Never throws: a
 * refusal is a printed message and exit 1.
 */
export async function runCreate(argv: readonly string[], deps?: CreateDeps): Promise<number> {
  try {
    return await runCreateInner(argv, deps);
  } catch (error) {
    if (error instanceof ReportedFailure) return EXIT_FAILED;
    if (
      error instanceof CreateError ||
      error instanceof AddMethodError ||
      error instanceof SnapshotError
    ) {
      console.error(`create: ${error.message}`);
      return EXIT_FAILED;
    }
    console.error(`create: ${error instanceof Error ? error.stack : String(error)}`);
    return EXIT_FAILED;
  }
}

/** Run a command inheriting this process's output, and read its exit status. */
export const runInherited: RunCommand = (command, args, cwd) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error !== undefined) {
    console.error(`create: could not run ${command}: ${result.error.message}`);
    return EXIT_FAILED;
  }
  return result.status ?? EXIT_FAILED;
};

/** What a real run reads from outside the project, so a test can substitute each. */
export interface CreateDepsOptions {
  homedir?: Homedir;
  platform?: NodeJS.Platform;
}

/**
 * The deps a real run uses. The run's key and base URL are the ones the app
 * will run on in local development, sought as `npm run dev` seeks them
 * (`devCredentials`): the shell's, else the env files `next dev` loads, read
 * by Next's own loader, else the login's, its base URL only with its key and
 * only when nothing else sets one. The key itself is only ever used for the
 * run, never written, and where it and the base URL came from is handed to
 * every message that names them (`sources`).
 *
 * The file holding a key is recorded whether or not the shell's key serves
 * the run, so the `.env.local` written does not hide it: a key the dev
 * server's files hold, else one only a production build's files hold, which
 * `.env.local` would hide from that build.
 */
export function resolveCreateDeps(
  repoRoot: string = REPO_ROOT,
  { homedir = os.homedir, platform = process.platform }: CreateDepsOptions = {},
): CreateDeps {
  const env = process.env;
  const shell: ShellEnv = {
    // A blank value is no value, as the initializer's preflight and the dev server read it.
    baseUrl: env.PIPELEX_BASE_URL?.trim() ? env.PIPELEX_BASE_URL : undefined,
    key: env.PIPELEX_API_KEY?.trim() || undefined,
  };
  const dev = devCredentials(env, repoRoot, homedir);
  // The dev server's files hold no key, so any production file holding one holds it alone.
  const productionKeyFile =
    dev.files.key === undefined ? readEnvFiles(repoRoot, env, "production").key?.file : undefined;
  if (dev.savedLogin !== undefined && dev.withheld !== undefined) {
    throw new CreateError(
      `${API_KEY_KEY} is not set, and ${withheldReason(dev.savedLogin, dev.withheld)}. Put a key ` +
        `for ${dev.withheld.value} in ${ENV_FILE} or .env, or export it in your shell for this ` +
        `run, or remove that ${BASE_URL_KEY} to run on the login's: create never copies the key ` +
        "into a file.",
    );
  }
  if (dev.key === undefined) {
    throw new CreateError(noKeyMessage(dev.loginRead!, homedir, platform, productionKeyFile));
  }
  const envFiles: EnvFiles = {
    key: dev.files.key?.file ?? productionKeyFile,
    baseUrl: dev.baseUrl?.source === "env-file" ? dev.baseUrl.file : undefined,
  };
  const login: LoginUse | undefined =
    dev.key.source === "login"
      ? { file: dev.key.file, baseUrl: dev.baseUrl?.source === "login" }
      : undefined;
  const credentials: ExplicitCredentials = {
    apiKey: dev.key.value,
    baseUrl: dev.baseUrl?.value ?? DEFAULT_API_BASE_URL,
  };
  const sources = credentialSources(shell, envFiles, login);
  const addMethod = resolveDeps(repoRoot, credentials, sources);
  return {
    repoRoot,
    shell,
    envFiles,
    login,
    addMethod,
    design: new PipelexApiClient(credentials),
    run: runInherited,
    npm: npmInvocation(),
  };
}

/** What a run on a method snapshot reads from outside, so a test can substitute each. */
export interface CreateSnapshotOptions {
  homedir?: Homedir;
  fetcher?: typeof fetch;
}

/**
 * The deps of a run on a method snapshot, which holds the API's answers: no key
 * is sought, and none is asked for.
 *
 * The base URL the app is given is the link's own API. A file does not say
 * which API it came from, so for one it is the base URL a run with a key would
 * use, sought the same way. The login's is written out rather than left for the
 * dev server to pair with the login's key, as it is when that key serves the
 * run: the method is known to one API, whichever login comes next.
 */
export async function resolveSnapshotCreateDeps(
  given: string,
  repoRoot: string = REPO_ROOT,
  { homedir = os.homedir, fetcher }: CreateSnapshotOptions = {},
): Promise<CreateDeps> {
  const env = process.env;
  const dev = devCredentials(env, repoRoot, homedir);
  const productionKeyFile =
    dev.files.key === undefined ? readEnvFiles(repoRoot, env, "production").key?.file : undefined;
  const loaded = await loadSnapshot(given, {
    cwd: env.INIT_CWD ?? process.cwd(),
    configuredBaseUrl: dev.baseUrl?.value,
    fetcher,
  });

  let baseUrl = loaded.linkBaseUrl;
  let origin = "the API the snapshot came from";
  if (baseUrl === undefined) {
    baseUrl = dev.baseUrl?.value ?? DEFAULT_API_BASE_URL;
    origin =
      dev.baseUrl === undefined
        ? "the default"
        : dev.baseUrl.source === "shell"
          ? "from your shell"
          : `from ${dev.baseUrl.file}`;
    try {
      assertSecureBaseUrl(baseUrl);
    } catch (error) {
      throw new CreateError(
        `${error instanceof Error ? error.message : String(error)}\n  It comes ${origin}.`,
      );
    }
  }
  return {
    repoRoot,
    // The shell's key is left out: it serves nothing here, and no message should say it did.
    shell: { baseUrl: env.PIPELEX_BASE_URL?.trim() ? env.PIPELEX_BASE_URL : undefined },
    envFiles: {
      key: dev.files.key?.file ?? productionKeyFile,
      baseUrl: dev.baseUrl?.source === "env-file" ? dev.baseUrl.file : undefined,
    },
    snapshot: { origin, runsOn: dev.baseUrl, login: dev.savedLogin },
    addMethod: snapshotDeps(loaded, { repoRoot, baseUrl }),
    design: null,
    run: runInherited,
    npm: npmInvocation(),
  };
}

/**
 * Where the run's key and base URL came from, as the messages that name them
 * say it: the shell, an env file or the login's file. A base URL nothing set
 * is the default, which has no place to name.
 */
export function credentialSources(
  shell: ShellEnv,
  envFiles: EnvFiles,
  login: LoginUse | undefined,
): CredentialSources {
  const key =
    shell.key !== undefined
      ? "your shell"
      : login !== undefined
        ? `${login.file}, where the login saved it`
        : (envFiles.key ?? ENV_FILE);
  const baseUrl =
    shell.baseUrl !== undefined
      ? "your shell"
      : envFiles.baseUrl !== undefined
        ? envFiles.baseUrl
        : login?.baseUrl
          ? `${login.file}, beside the login's key`
          : undefined;
  return { key, baseUrl };
}

async function runCreateInner(argv: readonly string[], given?: CreateDeps): Promise<number> {
  const args = parseCreateArgs(argv);
  const repoRoot = given?.repoRoot ?? REPO_ROOT;
  await assertTemplate(repoRoot);
  const deps =
    given ??
    (args.snapshot === undefined
      ? resolveCreateDeps(repoRoot)
      : await resolveSnapshotCreateDeps(args.snapshot, repoRoot));
  const { run } = deps;

  // ── Read-only half ──
  const plan = await planAddMethod(
    {
      method: args.method,
      pipe: args.pipe,
      name: args.methodName,
      label: args.label,
      ...(args.mistralWorkflow === undefined ? {} : { mistralWorkflow: args.mistralWorkflow }),
      dryRun: args.dryRun,
    },
    deps.addMethod,
    { nameFlag: "--method-name" },
  );
  const identity = deriveIdentity(plan, args);
  const { workflow } = plan.scaffold;
  const envPlan =
    workflow === undefined
      ? await planEnvFile(
          repoRoot,
          deps.shell,
          deps.addMethod.baseUrl,
          deps.envFiles,
          deps.login,
          deps.snapshot,
        )
      : planWorkflowEnvFile(repoRoot);
  const bootstrap = bootstrapArgs(repoRoot, identity, args, plan.names.slug);

  console.log(`create: ${identity.title}`);
  console.log(`  package:     ${identity.name}`);
  console.log(`  description: ${identity.description}`);
  printPlan(plan);
  for (const warning of plan.warnings) console.log(`\n! ${warning}`);
  if (deps.login !== undefined && workflow === undefined) {
    // A warning, so the initializer repeats it after npm run all fills the tail.
    console.log(`\n! ${loginKeyWarning(deps.login, productionOnlyKeyFile(deps.envFiles))}`);
  }
  for (const note of envPlan.notes) console.log(`  env:    ${note}`);

  console.log("\ncreate: checking the project values with the bootstrap (--dry-run)\n");
  if (run(process.execPath, [...bootstrap, "--dry-run"], repoRoot) !== 0) {
    throw new CreateError(
      "the bootstrap refused these values (see above). Nothing was written; pass the flag " +
        "that fixes it — --name, --title, --description, --method-name, or one of the --author-*, " +
        "--repo-url and --license* flags.",
    );
  }

  const steps = [
    `scaffold the method (${plan.paths.methodDir}/, ${plan.paths.generatedDir}/, the app files, src/methods.ts)`,
    "write the design the app was published with (npm run design)",
    "run the bootstrap with the values above",
    envPlan.action === "write" ? `write ${ENV_FILE}` : `leave ${ENV_FILE} as it is`,
    "re-sync package-lock.json (npm install --package-lock-only)",
    "run the checks (npm run all)",
    `remove ${BOOTSTRAP_DIR}/ once npm run all is green`,
  ];
  if (args.dryRun) {
    console.log("\nWould then:");
    steps.forEach((step, at) => console.log(`  ${at + 1}. ${step}`));
    console.log("\nNothing was written (--dry-run).");
    return EXIT_OK;
  }

  // ── Write half ──
  console.log(`\ncreate: 1/${steps.length} ${steps[0]}`);
  await writeAddMethod(plan, deps.addMethod);

  // A design is never what stops an app from being made: without one it wears the plain look.
  console.log(`\ncreate: 2/${steps.length} ${steps[1]}\n`);
  for (const line of await designLines(deps)) console.log(`  ${line}`);

  console.log(`\ncreate: 3/${steps.length} ${steps[2]}\n`);
  if (run(process.execPath, bootstrap, repoRoot) !== 0) {
    throw new CreateError(
      "the bootstrap failed after the method was added (see above). The slice is in place; " +
        `fix the cause, then run the bootstrap by hand:\n  node ${bootstrap.map(quote).join(" ")}\n` +
        `  then \`${npmCommand()} install --package-lock-only\`, \`${npmCommand()} run all\`, and remove ${BOOTSTRAP_DIR}/.`,
    );
  }

  console.log(`\ncreate: 4/${steps.length} ${steps[3]}`);
  if (envPlan.action === "write") {
    await writeFile(path.join(repoRoot, ENV_FILE), envPlan.content, {
      encoding: "utf-8",
      mode: 0o600,
    });
  }
  if (workflow !== undefined) {
    await writeFile(path.join(repoRoot, ENV_EXAMPLE), WORKFLOW_ENV, "utf-8");
  }

  const remaining = (from: number): string =>
    [
      `${npmCommand()} install --package-lock-only`,
      `${npmCommand()} run all`,
      `then remove ${BOOTSTRAP_DIR}/, once ${npmCommand()} run all is green`,
    ]
      .slice(from)
      .map((line) => `  ${line}`)
      .join("\n");

  console.log(`\ncreate: 5/${steps.length} ${steps[4]}\n`);
  if (run(deps.npm.command, [...deps.npm.args, "install", "--package-lock-only"], repoRoot) !== 0) {
    throw new CreateError(
      "re-syncing package-lock.json failed (see above). The project is created; finish with:\n" +
        remaining(0),
    );
  }

  console.log(`\ncreate: 6/${steps.length} ${steps[5]}\n`);
  if (run(deps.npm.command, [...deps.npm.args, "run", "all"], repoRoot) !== 0) {
    throw new CreateError(
      "npm run all is red (see above). The project is created and nothing is committed; fix the " +
        "cause — never by editing src/generated/ — then finish with:\n" +
        remaining(1),
    );
  }

  console.log(`\ncreate: 7/${steps.length} ${steps[6]}`);
  await rm(path.join(repoRoot, BOOTSTRAP_DIR), { recursive: true, force: true });

  console.log(
    [
      "",
      `create: done — ${identity.title} (${identity.name}) runs ${plan.describe}.`,
      "",
      "Nothing is committed: review with `git status` and `git diff`, then commit.",
      ...(workflow === undefined
        ? closingKeyLines(envPlan, deps.login, deps.envFiles)
        : workflowClosingLines(workflow, plan.carriesFiles)),
      "",
      "Next:",
      ...nextCommands(appUrl(process.env)),
    ].join("\n"),
  );
  return EXIT_OK;
}

/** What became of the published design, in lines: one that cannot be written leaves the plain look. */
async function designLines({ repoRoot, design, addMethod }: CreateDeps): Promise<string[]> {
  const { baseUrl, sources } = addMethod;
  try {
    const worn = await wearDesign({
      repoRoot,
      client: design,
      baseUrl,
      ...(sources === undefined ? {} : { sources }),
    });
    return worn.lines;
  } catch (error) {
    return [
      `The design the app was published with could not be written: ${error instanceof Error ? error.message : String(error)}`,
      `Once that is settled, run \`${npmCommand()} run design\`.`,
    ];
  }
}

/**
 * What create's last lines say about the key the app will run on, when no env
 * file the dev server reads holds one: on the login's, in local development
 * only, or on a key the person puts in `.env.local`. A key is never copied into
 * the project, so a production build needs one of its own, unless a file only
 * it reads holds one, which the dev server then never sees.
 */
export function closingKeyLines(
  envPlan: EnvPlan,
  login: LoginUse | undefined,
  envFiles: EnvFiles | undefined,
): string[] {
  const npm = npmCommand();
  const productionKeyFile = productionOnlyKeyFile(envFiles);
  if (login !== undefined && productionKeyFile !== undefined) {
    return [
      "",
      `\`${npm} run dev\` and \`${npm} run serve\` run on the key the login saved in ${login.file}, ` +
        `read when they start and never copied into the project; they never read ` +
        `${productionKeyFile}. A production build (\`${npm} run build\`, then \`${npm} run start\`) ` +
        `runs on the key ${productionKeyFile} holds, and a deployment that does not ship that file ` +
        `needs a ${API_KEY_KEY} of its own. To run the dev server on that key too, move it to .env ` +
        "or .env.development.local.",
    ];
  }
  if (login !== undefined) {
    return [
      "",
      `\`${npm} run dev\` and \`${npm} run serve\` run on the key the login saved in ${login.file}, ` +
        `read when they start and never copied into the project. A production build ` +
        `(\`${npm} run build\`, then \`${npm} run start\`) and a deployment never read it: give ` +
        `them a ${API_KEY_KEY} of their own in their environment.`,
    ];
  }
  if (envFiles?.key !== undefined || envPlan.action !== "write" || !envPlan.keyNeeded) return [];
  if (envPlan.withheld !== undefined) {
    return [
      "",
      `Put your own ${API_KEY_KEY} in ${ENV_FILE} before \`${npm} run dev\`: ${envPlan.withheld}.`,
    ];
  }
  return [
    "",
    `Put your own ${API_KEY_KEY} in ${ENV_FILE} before \`${npm} run dev\`, or run ` +
      `\`${loginCommand()}\` once and the dev server reads the key it saves: create never ` +
      "copies a key into the project, and while a shell exports one it wins over the file.",
  ];
}

/** The same, for a method that runs as a Mistral workflow: the one key is Mistral's. */
export function workflowClosingLines(workflow: string, carriesFiles: boolean): string[] {
  return [
    "",
    `The app starts the workflow ${workflow} on Mistral, and calls the Pipelex API for nothing while ` +
      `it serves. Put a Mistral API key of the workspace that holds the workflow in ${ENV_FILE}, as ` +
      `WORKFLOWS_API_KEY, before \`${npmCommand()} run dev\`.`,
    ...(carriesFiles
      ? [
          "",
          "The method's files pass through an S3 bucket the app shares with the workflow's worker: " +
            `set STORAGE_S3_BUCKET, STORAGE_S3_REGION and the AWS key in ${ENV_FILE} too ` +
            '(docs/mistral-workflows.md, "Files").',
        ]
      : []),
  ];
}

/**
 * The commands create's last lines name, each with what it does, spelled as a
 * person types npm on `platform`: `npm.cmd` on Windows (`npmCommand`).
 */
export function nextCommands(url: string, platform: NodeJS.Platform = process.platform): string[] {
  const npm = npmCommand(platform);
  const rows = [
    [`${npm} run dev`, url],
    [
      `${npm} run serve`,
      `the same server in the background, proven; ${npm} run serve -- stop stops it`,
    ],
    [`${npm} run add-method -- <method>`, "a second method, as a tab beside the first"],
    [`${npm} run codegen`, "after editing the method, or bumping its tag"],
  ];
  const width = Math.max(...rows.map(([command]) => command.length)) + 2;
  return rows.map(([command, what]) => `  ${command.padEnd(width)}# ${what}`);
}

/** Quote one argument for a line the person may paste into a shell. */
function quote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
}
