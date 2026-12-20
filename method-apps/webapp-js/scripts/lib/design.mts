/**
 * `npm run design` — write the design the app was published with into the
 * project, as files of its own under `src/design/`.
 *
 * A design is published with a method's app, in Pipelex Studio. The command asks
 * the API for the one of the app's first method, checks it (`design-export.mts`)
 * and writes its stylesheet, its page shell as a React component
 * (`design-render.mts`), its logos, and its designed form and result pages. From
 * then on the files are the project's: the app reads nothing of them from the
 * API, and a later design reaches it only when the command is run again.
 *
 * The order is the safety story, as it is for `add-method`: everything is read,
 * checked and laid out first, so a design that is refused leaves the project as
 * it was. A file edited since the command last wrote it is left alone and named,
 * unless the command is told to overwrite it. What was last written is told by
 * the digests in `src/design/written.json`, committed with the files.
 *
 * `docs/branding.md` is the reference.
 */
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

import {
  buildResultField,
  fieldsForContract,
  getPipeInputForm,
  getPipeIOContract,
  getPipeOutputForm,
  type InputForm,
  type OutputForm,
  type PipeIOContracts,
  type RunField,
} from "@pipelex/mthds-form";
import { layoutCheck, type Spec } from "@pipelex/mthds-form/generative/headless";
import {
  ApiResponseError,
  DEFAULT_API_BASE_URL,
  parseMethodSelector,
  PipelexApiClient,
} from "@pipelex/sdk";
import ts from "typescript";

import { formatEmitted, pascalCase } from "./add-method.mts";
import { describeRequestFailure, isRouteMissing, type CredentialSources } from "./api.mts";
import {
  checkDesignExport,
  DesignExportError,
  MAX_LOGO_BYTES,
  type CheckedDesignExport,
  type CheckedLayout,
  type CheckedLogo,
} from "./design-export.mts";
import {
  FORM_LAYOUT_FILE,
  logoFilename,
  renderDesign,
  renderShell,
  renderStylesheet,
  RESULT_LAYOUT_FILE,
} from "./design-render.mts";
import {
  devCredentials,
  loginCommand,
  withheldReason,
  type DevValue,
  type Homedir,
} from "./login.mts";
import { npmCommand } from "./npm.mts";
import {
  assertSecureBaseUrl,
  hashSource,
  isLoopbackHost,
  MANIFEST_FILENAME,
  REPO_ROOT,
} from "./shared.mts";

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;

/** Where the design's files are, from the project's root. */
export const DESIGN_DIR = "src/design";

/** The record of what the command last wrote, beside the files. */
export const WRITTEN_FILE = "written.json";

/**
 * Every file the command may write, which is also every file it may remove: the
 * record is a file a person can edit, so a name it holds is never taken as a path.
 */
const DESIGN_FILES: readonly string[] = [
  "Shell.tsx",
  "design.css",
  FORM_LAYOUT_FILE,
  RESULT_LAYOUT_FILE,
  ...["light", "dark"].flatMap((theme) =>
    ["png", "jpg", "webp", "svg"].map((extension) => `logo-${theme}.${extension}`),
  ),
  // Last, since it names the others.
  "design.ts",
];

/** The half of the API client the command needs. */
export type DesignClient = Pick<PipelexApiClient, "getMethodAppDesignExport" | "fetchArtifact">;

export interface DesignDeps {
  repoRoot: string;
  /** `null` when the run has no API key, without which no design can be read. */
  client: DesignClient | null;
  baseUrl: string;
  /** Where the key and the base URL came from, for a failure to name. */
  sources?: CredentialSources;
}

/**
 * What the command found and did. `plain` is an answer, not a failure: there is
 * no published design for this app. `failed` is one that could not be had.
 */
export type DesignOutcome =
  | { status: "worn"; lines: string[] }
  | { status: "plain"; lines: string[] }
  | { status: "failed"; lines: string[] };

/** A reason the app keeps the look it has, with what to do about it. */
class DesignStop extends Error {
  readonly status: "plain" | "failed";
  readonly remedy: string;

  constructor(status: "plain" | "failed", reason: string, remedy: string) {
    super(reason);
    this.name = "DesignStop";
    this.status = status;
    this.remedy = remedy;
  }
}

const STUDIO = "Pipelex Studio (https://app.pipelex.com)";
const again = (): string => `run \`${npmCommand()} run design\` again`;

// ── The app's first method ──────────────────────────────────────────────────

interface FirstMethod {
  /** Its directory under `methods/`. */
  slug: string;
  /** Its catalog id, with no version. */
  methodId: string;
}

/** The first object of the `METHODS` array, as it is written in `src/methods.ts`. */
function firstEntry(source: ts.SourceFile): ts.ObjectLiteralExpression | null | undefined {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!ts.isIdentifier(name) || name.text !== "METHODS" || initializer === undefined) continue;
      if (!ts.isArrayLiteralExpression(initializer)) return undefined;
      const [first] = initializer.elements;
      if (first === undefined) return null;
      return ts.isObjectLiteralExpression(first) ? first : undefined;
    }
  }
  return undefined;
}

function memberOf(entry: ts.ObjectLiteralExpression, member: string): ts.Expression | undefined {
  for (const property of entry.properties) {
    if (ts.isPropertyAssignment(property) && property.name.getText() === member) {
      return property.initializer;
    }
  }
  return undefined;
}

/** Whether a method's directory holds a `method.json` and nothing of the method itself. */
async function readMethodManifest(
  repoRoot: string,
  slug: string,
): Promise<Record<string, unknown> | null> {
  try {
    const text = await readFile(path.join(repoRoot, "methods", slug, MANIFEST_FILENAME), "utf-8");
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * The method whose design the app wears: the first of `src/methods.ts`, by its
 * catalog id. The registry is read as source, since it imports React components
 * Node cannot load: the id is the text of `catalogId`, or the `method_id` of the
 * method's own `method.json`, which is where the scaffold has it read.
 */
export async function readFirstMethod(repoRoot: string): Promise<FirstMethod> {
  const file = path.join(repoRoot, "src", "methods.ts");
  const source = ts.createSourceFile(
    file,
    await readFile(file, "utf-8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const entry = firstEntry(source);
  if (entry === null) {
    throw new DesignStop(
      "plain",
      "This app has no method yet, and a design is published with a method's app",
      `Add the method with \`${npmCommand()} run add-method\`, then ${again()}.`,
    );
  }
  const id = entry && memberOf(entry, "id");
  if (entry === undefined || id === undefined || !ts.isStringLiteralLike(id)) {
    throw new DesignStop(
      "failed",
      "The first entry of METHODS in src/methods.ts could not be read",
      `Write it as \`${npmCommand()} run add-method\` does, an object whose id is a text, then ${again()}.`,
    );
  }
  const slug = id.text;
  const catalogId = memberOf(entry, "catalogId");
  const manifest = /^[a-z0-9-]+$/.test(slug) ? await readMethodManifest(repoRoot, slug) : null;

  if (catalogId === undefined) {
    const where =
      typeof manifest?.method_ref === "string"
        ? "is named by a published package address"
        : "is a bundle kept in this project";
    throw new DesignStop(
      "plain",
      `The app's first method, ${slug}, ${where}, and a design is only published with a method of the Pipelex catalog`,
      `To wear a design, publish the method's app in ${STUDIO}, and add the method to a project by its catalog id, mt_….`,
    );
  }
  const selector = ts.isStringLiteralLike(catalogId) ? catalogId.text : manifest?.method_id;
  try {
    return { slug, methodId: parseMethodSelector(selector as string).method_id };
  } catch {
    throw new DesignStop(
      "failed",
      `The catalog id of the app's first method, ${slug}, could not be read`,
      `Check methods/${slug}/${MANIFEST_FILENAME} and the method's entry in src/methods.ts, then ${again()}.`,
    );
  }
}

// ── The designed pages, against the method the project holds ────────────────

/** One pipe of the method as the page would draw it. */
interface PipeFields {
  ref: string;
  inputs: RunField[];
  result: RunField | null;
}

interface Contracts {
  PIPE_IO_CONTRACTS: PipeIOContracts;
  INPUT_FORM: InputForm;
  OUTPUT_FORM: OutputForm;
}

/**
 * What the generated `contracts.ts` exports. It is compiled here and imported from
 * its text: it imports only types, and Node warns about an ES module it finds in
 * a package that does not say it holds any.
 */
async function readContracts(file: string): Promise<Contracts> {
  const { outputText } = ts.transpileModule(await readFile(file, "utf-8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText, "utf-8").toString("base64")}`;
  return (await import(/* @vite-ignore */ url)) as Contracts;
}

/**
 * The pipes a layout may have been designed for: the one the method's form runs,
 * read from the scaffolded component, or each of the method's when that file no
 * longer says. The page checks the layout again, over the pipe it draws.
 */
async function readPipes(repoRoot: string, slug: string): Promise<PipeFields[]> {
  const contracts = await readContracts(
    path.join(repoRoot, "src", "generated", slug, "contracts.ts"),
  );

  let form = "";
  try {
    form = await readFile(
      path.join(repoRoot, "src", "components", `${pascalCase(slug)}Form.tsx`),
      "utf-8",
    );
  } catch {
    // A form moved or renamed since: every pipe is a candidate.
  }
  const named = /requireInputForm\(\s*INPUT_FORM,\s*"([^"]+)",\s*"([^"]+)"/.exec(form);
  const refs = named
    ? [`${named[1]}.${named[2]}`]
    : Object.keys(contracts.PIPE_IO_CONTRACTS).sort();

  return refs.flatMap((ref) => {
    const at = ref.lastIndexOf(".");
    const [domain, code] = [ref.slice(0, at), ref.slice(at + 1)];
    const contract = getPipeIOContract(contracts.PIPE_IO_CONTRACTS, domain, code);
    const descriptor = getPipeInputForm(contracts.INPUT_FORM, domain, code);
    if (!contract || !descriptor) return [];
    const output = getPipeOutputForm(contracts.OUTPUT_FORM, domain, code);
    const schema = contract.output?.json_schema;
    return [
      {
        ref,
        inputs: fieldsForContract(contract, descriptor),
        result: output?.field && schema ? buildResultField(output, schema) : null,
      },
    ];
  });
}

/** What keeps a designed page from being drawn over the method, or `null` when it fits. */
function misfit(
  layout: CheckedLayout,
  frame: "composer" | "result",
  pipes: readonly PipeFields[],
): string | null {
  let first: string | null = null;
  for (const { inputs, result } of pipes) {
    const descriptor = frame === "composer" ? { inputs } : result === null ? null : { result };
    if (descriptor === null) continue;
    const [problem] = layoutCheck(layout as unknown as Spec, { frame, descriptor }).problems;
    if (problem === undefined) return null;
    first ??= problem;
  }
  return first ?? "the project holds no description of the method to check it against";
}

// ── The files ───────────────────────────────────────────────────────────────

interface Written {
  method_id: string | null;
  method_version: number | null;
  published_at: string | null;
  /** File name → SHA-256 of what the command wrote there. */
  files: Record<string, string>;
  /**
   * The same, of the files a run set out to write. It is there only while a run
   * writes, so a record that still holds it is of a run that was interrupted.
   */
  writing?: Record<string, string>;
}

const WRITTEN_COMMENT =
  "What `npm run design` last wrote here. It compares these digests with the files to leave alone one that was edited since. Commit it, and do not edit it.";

/** A file's digest. A text's is taken over LF line endings, whatever the checkout's are. */
function digestOf(name: string, content: Buffer): string {
  return /\.(?:png|jpg|webp)$/.test(name)
    ? createHash("sha256").update(content).digest("hex")
    : hashSource(content.toString("utf-8"));
}

async function readWritten(dir: string): Promise<Written> {
  const none: Written = { method_id: null, method_version: null, published_at: null, files: {} };
  try {
    const read = JSON.parse(await readFile(path.join(dir, WRITTEN_FILE), "utf-8")) as Written;
    return typeof read?.files === "object" && read.files !== null ? { ...none, ...read } : none;
  } catch {
    return none;
  }
}

/** The text of the record, laid out as Prettier lays out JSON. */
export function renderWritten(written: Written): string {
  return `${JSON.stringify({ comment: WRITTEN_COMMENT, ...written }, null, 2)}\n`;
}

/**
 * Refuse a place that leads out of the project: the design's directory, and each
 * file in it, must be what they look like and not a link to somewhere else.
 */
async function refuseLinks(repoRoot: string): Promise<void> {
  const places = [
    "src",
    DESIGN_DIR,
    ...[...DESIGN_FILES, WRITTEN_FILE].map((n) => `${DESIGN_DIR}/${n}`),
  ];
  for (const place of places) {
    const found = await lstat(path.join(repoRoot, place)).catch(() => null);
    if (found?.isSymbolicLink()) {
      throw new DesignStop(
        "failed",
        `${place} is a symbolic link, and the command writes only inside the project`,
        `Replace the link with a real file or directory, then ${again()}.`,
      );
    }
  }
}

/**
 * Replace one file whole. The new one is written beside it and takes its name at
 * the end, so a run interrupted here leaves the old file or the new one, never a
 * part of one, which the next run would take for an edit.
 */
async function replaceFile(dir: string, name: string, content: string | Buffer): Promise<void> {
  const beside = path.join(dir, `${name}.tmp`);
  // What an interrupted run left there; a link goes too, rather than being followed.
  await rm(beside, { force: true });
  try {
    await writeFile(beside, content, { flag: "wx" });
    await rename(beside, path.join(dir, name));
  } catch (error) {
    await rm(beside, { force: true });
    throw error;
  }
}

interface WriteReport {
  wrote: string[];
  removed: string[];
  kept: string[];
}

/**
 * Write the files, leaving alone each one edited since the command last wrote it.
 *
 * A run can be interrupted between any two steps, so each leaves a project that
 * builds and a record that knows the command's own files: the record first says
 * what is about to be written, `design.ts` follows the files it names, and a
 * file is removed only once no `design.ts` of the command's names it.
 */
async function writeFiles(
  repoRoot: string,
  files: ReadonlyMap<string, Buffer>,
  facts: Omit<Written, "files">,
  overwrite: boolean,
): Promise<WriteReport> {
  const dir = path.join(repoRoot, DESIGN_DIR);
  const before = await readWritten(dir);
  const report: WriteReport = { wrote: [], removed: [], kept: [] };
  await mkdir(dir, { recursive: true });

  const standing = new Map<string, string>();
  for (const name of DESIGN_FILES) {
    const content = await readFile(path.join(dir, name)).catch(() => null);
    if (content !== null) standing.set(name, digestOf(name, content));
  }
  /** The digests the command may itself have left a file with. */
  const own = (name: string): string[] =>
    [before.files, before.writing ?? {}].flatMap((digests) =>
      Object.hasOwn(digests, name) ? [digests[name]!] : [],
    );
  const next = new Map([...files].map(([name, content]) => [name, digestOf(name, content)]));
  const edited = (name: string): boolean => {
    const digest = standing.get(name);
    if (digest === undefined || overwrite || digest === next.get(name)) return false;
    return !own(name).includes(digest);
  };

  const writes = DESIGN_FILES.filter((name) => files.has(name) && !edited(name));
  report.kept = DESIGN_FILES.filter((name) => edited(name) && (files.has(name) || own(name)[0]));
  // Files of the last design that this one does without. An edited `design.ts` may
  // still name one.
  const designKept = report.kept.includes("design.ts");
  const removes = DESIGN_FILES.filter(
    (name) =>
      !files.has(name) && standing.has(name) && own(name)[0] && !edited(name) && !designKept,
  );

  // What each standing file was last written as: itself, unless it was edited since.
  const digests: Record<string, string> = {};
  for (const [name, digest] of standing) {
    const last = own(name).includes(digest) ? digest : own(name)[0];
    if (last !== undefined) digests[name] = last;
  }
  const record = (written: Written) => replaceFile(dir, WRITTEN_FILE, renderWritten(written));
  const writing = Object.fromEntries(writes.map((name) => [name, next.get(name)!]));
  const { method_id, method_version, published_at } = before;
  await record({ method_id, method_version, published_at, files: digests, writing });

  for (const name of writes) {
    await replaceFile(dir, name, files.get(name)!);
    digests[name] = writing[name]!;
    report.wrote.push(name);
  }
  for (const name of removes) {
    await rm(path.join(dir, name));
    delete digests[name];
    report.removed.push(name);
  }
  await record({ ...facts, files: digests });
  return report;
}

// ── Reading the design ──────────────────────────────────────────────────────

/** Whether the bytes are of the type the export says, read from how each type begins. */
function isOfType(bytes: Buffer, type: CheckedLogo["content_type"]): boolean {
  switch (type) {
    case "image/png":
      return bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
    case "image/jpeg":
      return bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
    case "image/webp":
      return (
        bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
        bytes.subarray(8, 12).toString("latin1") === "WEBP"
      );
    case "image/svg+xml":
      return /<svg[\s>]/i.test(bytes.toString("utf-8"));
  }
}

/**
 * Whether the app's build can read an SVG's size, which it does for every
 * picture a module imports and fails without. Next reads the opening tag with
 * patterns and not as XML, so this holds the file to what those patterns take:
 * a `width` and a `height` in numbers, or neither and a `viewBox` of four
 * numbers with spaces between them. A share of the page (`100%`) is no size.
 */
export function hasReadableSize(svg: string): boolean {
  const tag = /<svg\s(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(svg)?.[0];
  if (tag === undefined) return false;
  const value = (pattern: RegExp): string | undefined => pattern.exec(tag)?.[2];
  const width = value(/\swidth=(["'])([^%]+?)\1/);
  const height = value(/\sheight=(["'])([^%]+?)\1/);
  if (width === undefined && height === undefined) {
    const box = value(/\sviewBox=(["'])(.+?)\1/) ?? "";
    return /^-?\d+(?:\.\d+)? -?\d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)?$/.test(box);
  }
  const length = /^\d+(?:\.\d+)?(?:px|pt|mm|cm|in|em)?$/;
  return length.test(width ?? "") && length.test(height ?? "");
}

/**
 * Whether a stored file may be fetched over plain `http:`. Only the local stack
 * hands such links out, whose API and file store both run without TLS on this
 * machine, so it takes an `http:` API on a loopback address.
 */
function allowsHttp(baseUrl: string): boolean {
  const { protocol, hostname } = new URL(baseUrl);
  return protocol === "http:" && isLoopbackHost(hostname);
}

async function readLogo(
  client: DesignClient,
  logo: CheckedLogo,
  allowHttp: boolean,
): Promise<Buffer> {
  const response = await client.fetchArtifact(logo.uri, { maxBytes: MAX_LOGO_BYTES, allowHttp });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > MAX_LOGO_BYTES) {
    throw new DesignExportError("design_export.logos", "hold a logo larger than 1 MB");
  }
  if (createHash("sha256").update(bytes).digest("hex") !== logo.sha256) {
    throw new DesignExportError(
      "design_export.logos",
      "hold a logo whose bytes are not the ones it describes",
    );
  }
  if (!isOfType(bytes, logo.content_type)) {
    throw new DesignExportError(
      "design_export.logos",
      `hold a logo that is not ${logo.content_type}`,
    );
  }
  return bytes;
}

const ROUTE = "GET /v1/methods/{id}/app/design-export";

/** A failed read, as the sentence that says why the app keeps its look. */
function readFailure(error: unknown, methodId: string, deps: DesignDeps): DesignStop {
  if (error instanceof ApiResponseError) {
    if (error.code === "pipelex.catalog.not_found") {
      return new DesignStop(
        "failed",
        `The API at ${deps.baseUrl} does not know the method ${methodId} in the organization of this key`,
        `Use a key of the organization that holds the method (PIPELEX_API_KEY in ${deps.sources?.key ?? ".env.local"}), then ${again()}.`,
      );
    }
    if (error.code === "pipelex.catalog.being_deleted") {
      return new DesignStop(
        "failed",
        `The method ${methodId} is being deleted, and its app's design with it`,
        "Add another method to the app, or restore this one from its files, to wear a design.",
      );
    }
    if (error.code === "auth.forbidden") {
      return new DesignStop(
        "failed",
        `The key in ${deps.sources?.key ?? ".env.local"} may run methods but not read an app's design`,
        `Use the key of a person who may build in the method's workspace, then ${again()}.`,
      );
    }
    if (isRouteMissing(error)) {
      return new DesignStop(
        "failed",
        `The API at ${deps.baseUrl} does not serve published designs`,
        `Check PIPELEX_BASE_URL in ${deps.sources?.baseUrl ?? ".env.local"}, or drop it to use ${DEFAULT_API_BASE_URL}, then ${again()}.`,
      );
    }
  }
  return new DesignStop(
    "failed",
    "The published design could not be read",
    `${describeRequestFailure(error, ROUTE, deps.baseUrl, deps.sources)}\nOnce that is settled, ${again()}.`,
  );
}

interface PublishedDesign {
  design: CheckedDesignExport;
  /** File name → bytes. */
  logos: Map<string, Buffer>;
  /** Whether the design's logos were left out, since the app could not be built with one. */
  logosLeftOut: boolean;
  version: number;
  publishedAt: string;
}

async function readPublishedDesign(methodId: string, deps: DesignDeps): Promise<PublishedDesign> {
  const { client } = deps;
  if (client === null) {
    throw new DesignStop(
      "failed",
      "Reading a published design needs an API key, and this run has none",
      `Put a PIPELEX_API_KEY in .env.local, or run \`${loginCommand()}\`, then run \`${npmCommand()} run design\`.`,
    );
  }
  let answer: Awaited<ReturnType<DesignClient["getMethodAppDesignExport"]>>;
  try {
    answer = await client.getMethodAppDesignExport(methodId);
  } catch (error) {
    throw readFailure(error, methodId, deps);
  }
  if (answer.status === "no_app") {
    throw new DesignStop(
      "plain",
      `The method ${methodId} has no published app, and a design is published with one`,
      `Open the method in ${STUDIO}, click Publish app, then ${again()}.`,
    );
  }
  if (answer.status === "not_exported") {
    throw new DesignStop(
      "plain",
      `The app of the method ${methodId} was last published without its design`,
      `Publish it again in ${STUDIO}, then ${again()}.`,
    );
  }

  const version: unknown = answer.design_export.schema_version;
  if (version !== 1) {
    throw new DesignStop(
      "failed",
      `The design was published in version ${String(version)} of its format, and this project reads version 1`,
      "Take scripts/design.mts and scripts/lib/design*.mts from the newest release of the template " +
        `(https://github.com/Pipelex/pipelex-sdk), then ${again()}.`,
    );
  }
  try {
    let design = checkDesignExport(answer.design_export);
    const logos = new Map<string, Buffer>();
    for (const theme of ["light", "dark"] as const) {
      const logo = design.logos?.[theme] ?? null;
      if (logo !== null)
        logos.set(
          logoFilename(theme, logo),
          await readLogo(client, logo, allowsHttp(deps.baseUrl)),
        );
    }
    // One unreadable logo leaves both out: the other was drawn for its own theme, and
    // the organization's name, which the band then shows, reads in either.
    const logosLeftOut = [...logos].some(
      ([name, bytes]) => name.endsWith(".svg") && !hasReadableSize(bytes.toString("utf-8")),
    );
    if (logosLeftOut) {
      design = { ...design, logos: null };
      logos.clear();
    }
    return {
      design,
      logos,
      logosLeftOut,
      version: answer.method_version,
      publishedAt: answer.published_at,
    };
  } catch (error) {
    if (!(error instanceof DesignExportError)) throw readFailure(error, methodId, deps);
    throw new DesignStop(
      "failed",
      `The published design was refused, and nothing of it was written: ${error.message}`,
      `Publish the app again in ${STUDIO}, then ${again()}.`,
    );
  }
}

// ── The command ─────────────────────────────────────────────────────────────

/**
 * What an app that is given no design keeps, as far as the command can say. It
 * speaks of a design only while `design.ts`, which decides what the app wears,
 * is the one it wrote.
 */
async function standingLook(repoRoot: string): Promise<string> {
  const dir = path.join(repoRoot, DESIGN_DIR);
  const { method_id, files, writing } = await readWritten(dir);
  const design = await readFile(path.join(dir, "design.ts")).catch(() => null);
  if (design === null && method_id === null) return "the template's plain look";
  const asWritten =
    design !== null &&
    writing === undefined &&
    files["design.ts"] === digestOf("design.ts", design);
  if (!asWritten) return "the look it has";
  return method_id === null ? "the template's plain look" : "the design it already wears";
}

/** The lines that say why the app keeps the look it has. */
async function stopped(stop: DesignStop, repoRoot: string): Promise<DesignOutcome> {
  return {
    status: stop.status,
    lines: [
      `${stop.message}, so the app keeps ${await standingLook(repoRoot)}.`,
      ...stop.remedy.split("\n"),
    ],
  };
}

/**
 * Put the published design of the app's first method into the project. It never
 * throws for a design that cannot be had or is refused: the app keeps its look,
 * and the outcome's lines say why and what to do about it.
 */
export async function wearDesign(
  deps: DesignDeps,
  { overwrite = false }: { overwrite?: boolean } = {},
): Promise<DesignOutcome> {
  const { repoRoot } = deps;
  try {
    const method = await readFirstMethod(repoRoot);
    await refuseLinks(repoRoot);
    const { design, logos, logosLeftOut, version, publishedAt } = await readPublishedDesign(
      method.methodId,
      deps,
    );

    const { composer = null, result = null } = design.layouts ?? {};
    const pipes =
      composer === null && result === null ? [] : await readPipes(repoRoot, method.slug);
    const misfits = {
      form: composer === null ? null : misfit(composer, "composer", pipes),
      result: result === null ? null : misfit(result, "result", pipes),
    };
    const form = composer !== null && misfits.form === null ? composer : null;
    const resultPage = result !== null && misfits.result === null ? result : null;

    const files = new Map<string, Buffer>(logos);
    const write = async (name: string, content: string): Promise<void> => {
      const formatted = await formatEmitted(path.join(repoRoot, DESIGN_DIR, name), content);
      files.set(name, Buffer.from(formatted, "utf-8"));
    };
    await write("Shell.tsx", renderShell(design));
    await write("design.css", renderStylesheet(design));
    if (form !== null) await write(FORM_LAYOUT_FILE, JSON.stringify(form));
    if (resultPage !== null) await write(RESULT_LAYOUT_FILE, JSON.stringify(resultPage));
    await write(
      "design.ts",
      renderDesign(design, method.methodId, { form: form !== null, result: resultPage !== null }),
    );

    const { wrote, removed, kept } = await writeFiles(
      repoRoot,
      files,
      { method_id: method.methodId, method_version: version, published_at: publishedAt },
      overwrite,
    );
    const published = publishedAt.slice(0, 10);
    const told = `the design published on ${published} with version ${version} of ${method.methodId}, in the ${design.shell.id} page shell`;
    const lines = [
      kept.includes("design.ts")
        ? `The command wrote ${told}, but the project's own ${DESIGN_DIR}/design.ts, which it left as edited, decides what the app wears.`
        : `The app wears ${told}.`,
    ];
    if (wrote.length > 0) lines.push(`Wrote in ${DESIGN_DIR}/: ${wrote.join(", ")}.`);
    if (removed.length > 0) lines.push(`Removed from ${DESIGN_DIR}/: ${removed.join(", ")}.`);
    if (logosLeftOut) {
      lines.push(
        "The logo was left out, and the band shows the organization's name: its SVG file gives no size the app's build can read.",
        `To wear it, give the file's <svg> tag a viewBox of four numbers, such as viewBox="0 0 200 48", and no width or height, replace the logo in ${STUDIO}, publish the app again, then ${again()}.`,
      );
    }
    for (const [page, problem] of Object.entries(misfits)) {
      if (problem === null) continue;
      lines.push(
        `The designed ${page === "form" ? "form" : "result page"} does not fit the version of the method this project holds, so the plain one is shown: ${problem}`,
        `To wear it, move the project to the published version (methods/${method.slug}/${MANIFEST_FILENAME}, then \`${npmCommand()} run codegen\`), or publish the app again with the version the project holds, then ${again()}.`,
      );
    }
    if (kept.length > 0) {
      lines.push(
        `Left as edited in ${DESIGN_DIR}/: ${kept.join(", ")}. To replace ${kept.length === 1 ? "it" : "them"} with the published design, run \`${npmCommand()} run design -- --overwrite\`.`,
      );
    }
    return { status: "worn", lines };
  } catch (error) {
    if (error instanceof DesignStop) return stopped(error, repoRoot);
    throw error;
  }
}

/**
 * The key and base URL a real run uses, sought as the dev server seeks them: the
 * shell's, then the env files', then the ones the Pipelex login saved. With no
 * key there is no client, and the command says so once it needs one.
 */
export function resolveDesignDeps(
  repoRoot: string = REPO_ROOT,
  homedir: Homedir = os.homedir,
): DesignDeps {
  const dev = devCredentials(process.env, repoRoot, homedir);
  if (dev.savedLogin !== undefined && dev.withheld !== undefined) {
    throw new Error(
      `PIPELEX_API_KEY is not set, and ${withheldReason(dev.savedLogin, dev.withheld)}. ` +
        `Put a key for ${dev.withheld.value} in .env.local.`,
    );
  }
  const baseUrl = dev.baseUrl?.value ?? DEFAULT_API_BASE_URL;
  assertSecureBaseUrl(baseUrl);
  if (dev.key === undefined) return { repoRoot, client: null, baseUrl };
  const place = (from: DevValue): string => (from.source === "shell" ? "your shell" : from.file);
  return {
    repoRoot,
    client: new PipelexApiClient({ apiKey: dev.key.value, baseUrl }),
    baseUrl,
    sources: {
      key: place(dev.key),
      ...(dev.baseUrl === undefined ? {} : { baseUrl: place(dev.baseUrl) }),
    },
  };
}

const USAGE = "usage: npm run design [-- --overwrite]";

/**
 * The whole `npm run design` behavior, exit code included: 0 when the app wears
 * the published design or there is none to wear, 1 when one could not be had.
 */
export async function runDesign(argv: readonly string[], given?: DesignDeps): Promise<number> {
  let overwrite: boolean;
  try {
    overwrite =
      parseArgs({ args: [...argv], options: { overwrite: { type: "boolean" } } }).values
        .overwrite ?? false;
  } catch (error) {
    console.error(`design: ${error instanceof Error ? error.message : String(error)}\n  ${USAGE}`);
    return EXIT_FAILED;
  }
  try {
    const { status, lines } = await wearDesign(given ?? resolveDesignDeps(), { overwrite });
    const print = status === "failed" ? console.error : console.log;
    lines.forEach((line, at) => print(at === 0 ? `design: ${line}` : `  ${line}`));
    return status === "failed" ? EXIT_FAILED : EXIT_OK;
  } catch (error) {
    console.error(`design: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT_FAILED;
  }
}
