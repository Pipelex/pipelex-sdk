/**
 * A method snapshot: one JSON file holding the API answers the generator reads,
 * for one saved method at one revision.
 *
 * It takes the place of a method and an API key. `snapshotClient` answers the
 * generator's requests from it, as a second implementation of the client
 * `add-method` and `npm run codegen` are written against, so everything after
 * the answers is the same code: every refusal of an unsafe path, every check of
 * a tree against its lock, every file rendered.
 *
 * The file, in wire-native snake_case:
 *
 * - `format_version`: `1`. Another one is refused, never guessed at.
 * - `method_id`: the selector the method was resolved from, always with its
 *   version (`mt_…@3`) or `@draft`. It is what `method.json` names.
 * - `name`: the method's name in the catalog, and nothing else of its entry.
 * - `codegen`: the whole answer of `POST /v1/codegen`, kind `types`.
 * - `pipe_io`: the whole answer of `POST /v1/pipe-io`, for every pipe and with
 *   the method's `.mthds` files.
 *
 * Whoever builds it resolves the method once and asks both routes about that
 * one revision. The live generator checks that itself by asking `/v1/codegen`
 * twice (`fetchGenerated`); on a snapshot that check compares an answer with
 * itself and proves nothing, so the guarantee is the builder's.
 *
 * A snapshot is read from a file or from a link. A link is followed only to a
 * Pipelex API: a snapshot is code that the project's checks then run, and the
 * API it comes from is where the project later sends its key.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  parseMethodSelector,
  readProblemBody,
  type CodegenValidReport,
  type PipeIOValidReport,
  type ValidateMethodSelector,
} from "@pipelex/sdk";
import { z } from "zod";

import type { AddMethodClient } from "./add-method.mts";
import { describeSelector, isLoopbackHost } from "./shared.mts";

/** The one format this generator reads. */
export const SNAPSHOT_FORMAT_VERSION = 1;

/** The types this template is generated from: the `target` a snapshot's `codegen` must have. */
export const SNAPSHOT_TARGET = "ts-zod";

/** The route a snapshot's link names, after the API's base URL. */
export const SNAPSHOT_PATH = "/v1/public/method-snapshots";

/** The hosted Pipelex APIs: production, and an environment's own, `api-dev` among them. */
const HOSTED_API = /^https:\/\/api(-[a-z]+)?\.pipelex\.com$/;

/** How long a link may take to answer. */
const LINK_TIMEOUT_MS = 60_000;

/** A snapshot that cannot be used, printed as one message and exit 1. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotError";
  }
}

/** One method snapshot, checked. */
export interface MethodSnapshot {
  format_version: typeof SNAPSHOT_FORMAT_VERSION;
  method_id: string;
  name: string;
  codegen: CodegenValidReport;
  pipe_io: PipeIOValidReport & { files: Record<string, string> };
}

/** A snapshot, and where it was read from. */
export interface LoadedSnapshot {
  snapshot: MethodSnapshot;
  /** Where it came from, as a message shows it: never a link's token. */
  shown: string;
  /** The base URL of the API that served it, when it was read from a link. */
  linkBaseUrl?: string;
}

// ── The format ──────────────────────────────────────────────────────────────

/**
 * The fields the generator reads, each checked because nothing else has: an
 * answer the SDK receives is the API's, and this one is a file's. A field it
 * does not read is kept and ignored, as an answer's new field is.
 */
const SNAPSHOT_SCHEMA = z.looseObject({
  method_id: z.string(),
  name: z.string(),
  codegen: z.looseObject({
    is_valid: z.literal(true),
    kind: z.literal("types"),
    target: z.string(),
    crate_fingerprint: z.string().min(1),
    engine_version: z.string(),
    artifacts: z.array(z.looseObject({ path: z.string(), content: z.string() })),
    lock: z.string(),
    lock_filename: z.string(),
  }),
  pipe_io: z.looseObject({
    is_valid: z.literal(true),
    pipe_io_contracts: z.record(z.string(), z.looseObject({})),
    input_form: z.record(z.string(), z.looseObject({})),
    output_form: z.record(z.string(), z.looseObject({})),
    default_pipe_ref: z.string().nullable(),
    pending_signatures: z.array(z.string()),
    is_runnable: z.boolean(),
    files: z.record(z.string(), z.string()),
  }),
});

/** Read a snapshot out of its JSON text, refusing anything this generator cannot use. */
export function parseSnapshot(text: string, shown: string): MethodSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new SnapshotError(`${shown} is not a method snapshot: it is not JSON.`);
  }
  const version =
    typeof parsed === "object" && parsed !== null
      ? (parsed as { format_version?: unknown }).format_version
      : undefined;
  if (version === undefined) {
    throw new SnapshotError(`${shown} is not a method snapshot: it has no format_version.`);
  }
  // Read before anything else: another format may differ in every other field.
  if (version !== SNAPSHOT_FORMAT_VERSION) {
    throw new SnapshotError(
      `${shown} is a method snapshot of format ${JSON.stringify(version)}, and this generator ` +
        `reads format ${SNAPSHOT_FORMAT_VERSION} only. A newer release of the template may read it.`,
    );
  }
  const checked = SNAPSHOT_SCHEMA.safeParse(parsed);
  if (!checked.success) {
    const problems = z.prettifyError(checked.error).split("\n");
    throw new SnapshotError(
      [`${shown} is not a usable method snapshot:`, ...problems.map((line) => `  ${line}`)].join(
        "\n",
      ),
    );
  }
  const { method_id: methodId, codegen } = checked.data;
  if (codegen.target !== SNAPSHOT_TARGET) {
    throw new SnapshotError(
      `${shown} holds ${codegen.target} types, and this template is generated from ` +
        `${SNAPSHOT_TARGET} ones: ask for a snapshot for TypeScript.`,
    );
  }
  let selected: ReturnType<typeof parseMethodSelector>["version"] = null;
  try {
    selected = parseMethodSelector(methodId).version;
  } catch {
    // Refused below with the bare id: neither names one revision.
  }
  if (selected === null) {
    throw new SnapshotError(
      `${shown} names the method ${JSON.stringify(methodId)}, and a method snapshot names a ` +
        'version or the draft ("mt_…@<version>" or "mt_…@draft").',
    );
  }
  return checked.data as unknown as MethodSnapshot;
}

// ── Where it is read from ───────────────────────────────────────────────────

/** Whether `--snapshot` was given a link rather than a file's path. */
export function isSnapshotLink(given: string): boolean {
  return /^https?:\/\//i.test(given);
}

/** A base URL as two of them are compared: no trailing slash, the host in lower case. */
export function normalizedBaseUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/**
 * The base URL of the API a link names, or a refusal.
 *
 * Accepted: a hosted Pipelex API, the API `PIPELEX_BASE_URL` names
 * (`configured`), and the local machine. Plain `http:` is for the local machine
 * alone, whatever `PIPELEX_BASE_URL` says.
 */
export function snapshotLinkBaseUrl(link: string, configured?: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new SnapshotError("--snapshot was given a link that is not a valid URL.");
  }
  const at = `${url.origin}${url.pathname}`;
  if (url.username !== "" || url.password !== "" || !url.pathname.endsWith(SNAPSHOT_PATH)) {
    throw new SnapshotError(
      `${at} is not a method snapshot's link, which is <a Pipelex API>${SNAPSHOT_PATH}?token=…`,
    );
  }
  const baseUrl = `${url.origin}${url.pathname.slice(0, -SNAPSHOT_PATH.length)}`;
  const local = isLoopbackHost(url.hostname);
  const known =
    HOSTED_API.test(baseUrl) ||
    (configured !== undefined && normalizedBaseUrl(configured) === baseUrl);
  if (!local && (!known || url.protocol !== "https:")) {
    throw new SnapshotError(
      `the snapshot's link is on ${baseUrl}, which is not a Pipelex API this project knows. ` +
        "A snapshot is code this project runs, and the API it comes from is where the project " +
        "sends its key, so a link is followed only to a hosted Pipelex API, to the https: API " +
        "PIPELEX_BASE_URL names, or to the local machine.",
    );
  }
  return baseUrl;
}

/**
 * Download a snapshot's text. No key is sent: the link alone opens it, which is
 * also why no message here shows its token. The SDK has no call for it, since
 * the route is public and its client is built around a key.
 */
async function download(link: string, baseUrl: string, fetcher: typeof fetch): Promise<string> {
  let response: Response;
  let text: string;
  try {
    response = await fetcher(link, {
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(LINK_TIMEOUT_MS),
    });
    text = await response.text();
  } catch (error) {
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new SnapshotError(`the snapshot could not be downloaded from ${baseUrl}: ${reason}`);
  }
  if (response.ok) return text;
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new SnapshotError(
      `${baseUrl} answered the snapshot's link with a redirect, which is never followed.`,
    );
  }
  if (response.status === 404 || response.status === 410) {
    throw new SnapshotError(
      `${baseUrl} knows no snapshot at this link: it has expired, which a link does within the ` +
        "hour, or it was not copied whole. Ask for a new snapshot where you got this one, and " +
        "run the command again with its link.",
    );
  }
  let detail: string | undefined;
  try {
    detail = readProblemBody(text)?.detail;
  } catch {
    // An answer that is no problem document has nothing to add to its status.
  }
  throw new SnapshotError(
    `${baseUrl} answered the snapshot's link with HTTP ${response.status}` +
      (detail === undefined ? "." : `: ${detail}`),
  );
}

/** What reading a snapshot depends on. */
export interface LoadSnapshotOptions {
  /** Where a relative file path is resolved from. */
  cwd: string;
  /** `PIPELEX_BASE_URL`, when anything sets it: a link to that API is accepted too. */
  configuredBaseUrl?: string;
  fetcher?: typeof fetch;
}

/** Read the snapshot `--snapshot` names, from a link or from a file. */
export async function loadSnapshot(
  given: string,
  { cwd, configuredBaseUrl, fetcher = fetch }: LoadSnapshotOptions,
): Promise<LoadedSnapshot> {
  if (isSnapshotLink(given)) {
    const linkBaseUrl = snapshotLinkBaseUrl(given, configuredBaseUrl);
    const shown = `the snapshot from ${linkBaseUrl}`;
    const text = await download(given, linkBaseUrl, fetcher);
    return { snapshot: parseSnapshot(text, shown), shown, linkBaseUrl };
  }
  const file = path.resolve(cwd, given);
  let text: string;
  try {
    text = await readFile(file, "utf-8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    throw new SnapshotError(
      code === "ENOENT"
        ? `no snapshot at ${file}. --snapshot takes a method snapshot's file, or its link.`
        : `the snapshot ${file} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { snapshot: parseSnapshot(text, file), shown: file };
}

/**
 * The warning for a snapshot that came from another API than the one this
 * project runs its methods on, where the method would not be found; `null`
 * when they agree, or for a file, which does not say where it came from.
 */
export function otherApiWarning(loaded: LoadedSnapshot, projectBaseUrl: string): string | null {
  const { linkBaseUrl } = loaded;
  if (linkBaseUrl === undefined || normalizedBaseUrl(projectBaseUrl) === linkBaseUrl) return null;
  return (
    `this snapshot came from ${linkBaseUrl}, but this project runs its methods on ` +
    `${projectBaseUrl}, which does not know that method. Set PIPELEX_BASE_URL=${linkBaseUrl} ` +
    "where the project runs, .env.local in local development."
  );
}

// ── The client ──────────────────────────────────────────────────────────────

/**
 * The generator's client, answering from a snapshot: no network and no key.
 *
 * It answers about the snapshot's own method alone. A request naming another is
 * a fault in the caller, and answering it anyway would write one method's code
 * under another's name.
 */
export function snapshotClient(snapshot: MethodSnapshot): AddMethodClient {
  const { method_id: own } = snapshot;
  const assertOwn = (request: ValidateMethodSelector | { method_id?: string }): void => {
    if (request.method_id === own) return;
    throw new SnapshotError(
      `the snapshot holds ${describeSelector({ method_id: own })}, and was asked about another method.`,
    );
  };
  return {
    // Whoever built the snapshot had the API resolve this very selector.
    version: async () => ({ extensions: ["method_id"] }),
    getMethod: async (methodId) => {
      assertOwn({ method_id: methodId === parseMethodSelector(own).method_id ? own : methodId });
      return { name: snapshot.name };
    },
    codegen: async (request) => {
      assertOwn(request);
      return snapshot.codegen;
    },
    pipeIo: async (request) => {
      assertOwn(request);
      return snapshot.pipe_io;
    },
  };
}
