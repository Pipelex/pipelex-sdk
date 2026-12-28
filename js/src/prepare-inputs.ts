/**
 * `prepareInputs` — signature-driven input preparation. Reads the target pipe's
 * declared inputs from the **input-form descriptor** `POST /v1/pipe-io` returns,
 * interprets the caller's inputs top-down against it, uploads the file-bearing
 * values, and returns rewritten inputs (canonical content carrying
 * `pipelex-storage://` in `url`) plus one upload record per prepared asset.
 *
 * The method is named the same three ways every other method-taking operation
 * takes it — its tree (a `directory`, `contents`, a listed `tree` or the `files`
 * map), a `method_ref` address, or a stored `method_id` — exactly one per call.
 * All three reach `POST /v1/pipe-io`: the tree as the `files` map `pipeIo` sends,
 * an address resolved on the runner and an id on the platform. The route also SELECTS the pipe: the caller's qualified
 * `pipe_ref`, else the method's own entry pipe, and the ref it answers with is
 * the one prepared. It runs no dry run, so preparing inputs costs one static load.
 *
 * Per input, the caller may submit EITHER the **compact** value (a bare source /
 * canonical `{url}` content) OR the explicit `{ concept, content }` envelope —
 * its `content` is interpreted exactly as the compact value would be, and the
 * envelope is preserved on output (the `concept` annotation rides through; the
 * runtime accepts it — see `pipelex`'s `input_shaper.py` `_is_explicit` /
 * `input_normalizer.py`).
 *
 * **The descriptor is the classifier, never the value's shape.** `input_form`
 * (the MTHDS standard's artifact) states the kind at every depth — `document` /
 * `image` / `audio` mark a file position, `object` recurses through `fields`, `list`
 * through `item`, everything else passes through. That is what makes an
 * OPTIONAL nested file field prepare like a required one, and a `text` field
 * merely *named* `url` stay untouched: both were misread while the signature
 * came from the rendered inputs template, whose file signal was a `url`-bearing
 * dict. See `docs/input-preparation.md`, which `pipelex-sdk-python` mirrors case
 * for case.
 */

import type {
  FieldKind,
  FileEntry,
  InputFormItem,
  InputFormTopLevelField,
  MethodFiles,
  MethodTreeSource,
  PipeInputFormDescriptor,
  ProblemItem,
} from "mthds/protocol";
import { isAbsenceDocument } from "mthds/protocol";
import { readProblemItems } from "./problem-items.js";
import { throwIfAborted } from "./runs.js";
import {
  ApiResponseError,
  InputPreparationError,
  InvalidInputValueError,
  MethodLoadError,
  UploadNotAllowedError,
  argumentInvalidProblem,
  responseUnreadableProblem,
} from "./errors.js";
import type {
  CrateRouteOptions,
  PipeIORequest,
  PipeIOResponse,
  PipeIOValidReport,
} from "./models.js";
import { treeShapeFault } from "./method-trees.js";
import type { MethodTreeForm } from "./method-trees.js";
import { nameWithheld, namingWithheld, withheldFilesOf } from "./tree-screen.js";
import type { WithheldFiles } from "./tree-screen.js";
import type { UploadCapableClient, UploadKindOptions, UploadRecord } from "./upload.js";
import { uploadFile, uploadKindFields } from "./upload.js";

const PIPELEX_STORAGE_SCHEME = "pipelex-storage://";
const HTTP_URL_RE = /^https?:\/\//i;

/**
 * Every `kind` the walk handles, in the standard's order, and the only kinds a descriptor may name:
 * any other is refused. It is the walk's own table rather than the `FIELD_KINDS` of whichever
 * `mthds` is installed beside the SDK, so a newer `mthds` defining a new kind, which may be a file
 * kind, cannot reach the walk at run time. Moving the pin onto such an `mthds` stops the build
 * here, where `satisfies` requires every `FieldKind`, and in `resolveNode`'s exhaustive switch.
 */
const WALKED_KINDS = {
  text: true,
  prose: true,
  date: true,
  number: true,
  boolean: true,
  enum: true,
  document: true,
  image: true,
  audio: true,
  object: true,
  list: true,
  unknown: true,
} as const satisfies Record<FieldKind, true>;
const KNOWN_KINDS: ReadonlySet<string> = new Set(Object.keys(WALKED_KINDS));

/**
 * The problem codes of the route's pipe-selection refusals, the only refusals `prepareInputs`
 * turns into an `InputPreparationError`: a ref that names no pipe (`request.pipe_not_found`),
 * several pipes it could mean (`request.pipe_ambiguous`), and no pipe named where the manifest
 * declares no `main_pipe` or, with no manifest, the bundles declare none or several
 * (`request.pipe_unspecified`). They are the run routes' vocabulary too. Every other refusal (a
 * malformed body, an over-limit file, a manifest `main_pipe` that names no single pipe, a fetched
 * package with no `.mthds` file, a stored method with no source) stays an `ApiResponseError`.
 */
const PIPE_SELECTION_CODES: ReadonlySet<string> = new Set([
  "request.pipe_not_found",
  "request.pipe_ambiguous",
  "request.pipe_unspecified",
]);

/** The shared half of the request: the target pipe and the caller's inputs. */
export interface PrepareInputsBase {
  /**
   * The pipe to prepare inputs for, as a QUALIFIED `domain.pipe_code` ref. Omit
   * it and the server picks the method's own entry pipe — see "Pipe selection" in
   * `docs/input-preparation.md`. A bare `pipe_code` is refused before any request:
   * a request names a pipe by its qualified ref, and search is a run-route
   * affordance this helper deliberately does not grow. So is an
   * `alias->domain.pipe_code` ref: the alias names a dependency package's pipe,
   * and preparation covers the method's own pipes.
   */
  pipe_ref?: string;
  /** The caller's inputs (variable name → value), compact or explicit-envelope per input. */
  inputs: Record<string, unknown>;
  /**
   * Stops the preparation between its steps, a file's read and its upload included: once it has
   * aborted, neither the pipe I/O request nor any upload starts, and `prepareInputs` throws the
   * abort. A `tree` or `contents` sent by hash counts its steps too — the version handshake, the
   * blob route, each read and upload of a missing blob — so an abort during the handshake starts
   * none of the rest. A request already sent runs to its end, except a file's upload, which the abort
   * cancels. It is not sent to the server.
   */
  signal?: AbortSignal;
  /**
   * Whether preparation may upload, `true` when omitted. With `false`, a value at a file input
   * that would need an upload — a local path, a `data:` URL, bytes — is refused with an
   * {@link UploadNotAllowedError} naming the input, and nothing is read from disk, decoded or
   * sent to the upload route; `http(s)` URLs and `pipelex-storage://` references pass through as
   * always. It is for a server preparing inputs on a caller's behalf, which must never read a file
   * of its own because the caller named it. It is not sent to the server.
   */
  allowUploads?: boolean;
  /**
   * What every file this preparation uploads is recorded as, sent with each grant request to
   * `POST /v1/upload/grant`: its `kind` and, for a test file, the `method_id` of the method it is for,
   * such as `{ kind: "test", method_id: "mt_abc123" }` for the inputs a build assistant makes to
   * try a method. Omitted, each upload is a person's file (`uploaded`). Its `workspace_id` is the
   * workspace every file goes to, the Default one when omitted: name the workspace the run will
   * live in, since a run reads the files of its own workspace. It is nested so that its
   * `method_id`, the method a test file is for, never reads as the request's own `method_id`
   * selector. It is checked before any request, as `uploadFile` checks it: `kind: "test"` needs a
   * bare `method_id`, only a test file names one, and a `workspace_id` is a non-empty string. A
   * test file the upload route refuses for it is a `TestFileRefusedError`.
   */
  upload?: UploadKindOptions;
}

/**
 * The method's tree, in exactly one of the forms `pipeIo` takes it (see `CrateRequestBase`):
 * `directory`, the method's directory on disk, listed by the `mthds` package's lister (Node only);
 * `contents`, each file's bytes or text by tree path; `tree`, a listed source such as the
 * `MethodTree` the `mthds` package's `listMethodTree` returns; or `files`, the protocol's map of
 * file entries, sent as `prepareFilesMap` prepares it: as given, or past 256 KiB, when the API
 * keeps a blob store, with the entries it can read as bytes by hash. The client sends a
 * `directory`, `contents` or `tree` inline when small and by hash otherwise.
 */
export type PrepareInputsTree = MethodTreeForm;

/** What a published or stored method cannot carry: its tree is its own. */
interface NoTree {
  directory?: never;
  contents?: never;
  tree?: never;
  files?: never;
  dependencies?: never;
}

/**
 * How the method is named — exactly one of the three selectors, each pinning the
 * other two to `never` so a second one is a compile error (the same XOR
 * `ValidateMethodSelector` states for `validate`). All three reach the
 * server: the tree as the `files` map, `method_ref` resolved by the runner,
 * `method_id` resolved by the platform.
 *
 * The tree may bring `dependencies`, the method packages it calls by address, each a
 * map of file entries keyed by its address. The files the closure's steps read, such as a
 * `PipeDocGen` step's `template_file`, are files of the tree like any other. The pipe I/O
 * route loads the closure, and a step whose template file is not in the tree, or a call
 * into a package nothing shipped, makes it fail to load. A published or stored method's
 * tree and packages are its own, so the other two selectors take no `dependencies`.
 */
export type PrepareInputsClosure =
  | (PrepareInputsTree & {
      dependencies?: Record<string, MethodFiles>;
      method_ref?: never;
      method_id?: never;
    })
  | (NoTree & { method_ref: string; method_id?: never })
  | (NoTree & { method_id: string; method_ref?: never });

/** What `prepareInputs` takes: one method selector, the target pipe, the caller's inputs. */
export type PrepareInputsRequest = PrepareInputsBase & PrepareInputsClosure;

/** The result of `prepareInputs`: rewritten inputs (copy-on-write) plus upload records. */
export interface PreparedInputs extends WithheldFiles {
  /** A copy of `inputs` with each file-bearing value rewritten to canonical content carrying `pipelex-storage://` in `url`. */
  inputs: Record<string, unknown>;
  /** One record per uploaded asset, exposing `uri`. Pass-through references (http(s), existing storage URIs) produce no record. */
  uploads: UploadRecord[];
}

/**
 * The client surface `prepareInputs` needs: `requestUploadGrant`, and `pipeIo` as the
 * signature source. Typed as the client's own `pipeIo` signature so
 * `PipelexApiClient` satisfies it structurally.
 */
export interface PrepareCapableClient extends UploadCapableClient {
  pipeIo(request: PipeIORequest, options?: CrateRouteOptions): Promise<PipeIOResponse>;
}

/** Mutable state threaded through one preparation walk. */
interface PrepareContext {
  client: UploadCapableClient;
  signal: AbortSignal | undefined;
  /** False under `allowUploads: false`: every upload-needing value is refused before it is read. */
  allowUploads: boolean;
  /** The kind, method and workspace every upload of the walk is sent with, already checked. */
  uploadAs: UploadKindOptions;
  uploads: UploadRecord[];
  /** Dedup by source identity: same source (string value / bytes reference) uploads once. */
  dedup: Map<unknown, Promise<string>>;
}

/** Strict plain-object test — excludes arrays, `Uint8Array`, `Blob`, and other exotics. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === "[object Object]";
}

/** A trimmed non-empty string, or `undefined` — the "empty is absent" rule. */
function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * A canonical Image/Document/Audio content is a plain object carrying a `url` key.
 * A VALUE-shape helper only: it is consulted at a position the descriptor has
 * already declared a file, never as the signal that one is there.
 */
function isFileContent(node: unknown): node is Record<string, unknown> {
  return isPlainObject(node) && "url" in node;
}

/**
 * The explicit envelope: a plain object whose keys are EXACTLY `concept` and
 * `content`. Matches the runtime's `_is_explicit` (`pipelex`'s
 * `input_shaper.py`): exact keys, not a superset, so a structured-content input
 * that merely happens to carry both fields is not misread as an envelope.
 */
function isExplicitEnvelope(value: unknown): value is { concept: unknown; content: unknown } {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 2 && "concept" in value && "content" in value;
}

/**
 * Where a value sits in the caller's inputs: the input it belongs to, and its path inside that
 * input, `.field` for an object's declared field and `[index]` for a list's element. An explicit
 * envelope adds nothing to the path, since its `content` is the input's value.
 */
interface InputPosition {
  name: string;
  path: string;
}

/** An `InvalidInputValueError` for the value at `at`, whose message the caller words. */
function invalidValueAt(
  at: InputPosition,
  message: string,
  options?: { cause?: unknown },
): InvalidInputValueError {
  return new InvalidInputValueError(message, { inputName: at.name, inputPath: at.path }, options);
}

/**
 * Decode a `data:` URL into bytes plus its MIME type. `at` is where the URL sits, for the
 * error's wording only; the message never quotes the URL, which is the caller's data.
 */
function decodeDataUrl(
  dataUrl: string,
  at: InputPosition,
): { bytes: Uint8Array; contentType: string } {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) {
    throw invalidValueAt(at, `Input "${at.path}" holds a malformed data URL (no comma separator).`);
  }
  const header = dataUrl.slice(5, comma); // strip "data:"
  const payload = dataUrl.slice(comma + 1);
  const isBase64 = /;base64/i.test(header);
  const contentType = header.split(";")[0] || "application/octet-stream";
  // Decoding can throw on a malformed payload — a URIError from percent-decoding,
  // or an InvalidCharacterError from `atob` on bad base64. Surface those as a typed
  // InvalidInputValueError so a bad data URL stays within the preparation contract.
  try {
    if (isBase64) {
      // Decode via atob in every runtime. atob rejects malformed base64 with an
      // InvalidCharacterError — Buffer.from(payload, "base64") does NOT: in Node it
      // silently drops invalid characters and returns truncated/empty bytes, which would
      // upload corrupt content instead of failing the preparation contract. atob is a
      // global in every supported runtime (engines.node >= 22.12).
      return { bytes: base64ToBytes(payload), contentType };
    }
    const text = decodeURIComponent(payload);
    return { bytes: new TextEncoder().encode(text), contentType };
  } catch (cause) {
    throw invalidValueAt(
      at,
      `Input "${at.path}" holds a malformed data URL ` +
        `(${isBase64 ? "invalid base64" : "invalid percent-encoding"}).`,
      { cause },
    );
  }
}

/**
 * Strict cross-runtime base64 decode via `atob` — the single decoder for data-URL
 * payloads in every runtime. `atob` throws an `InvalidCharacterError` on malformed
 * base64, unlike the lenient `Buffer.from(payload, "base64")`, so a bad payload
 * fails the preparation contract instead of yielding truncated/empty bytes.
 */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * A source at a file position, classified once from its type and prefix, never from the file a
 * path names. `resolveFilePosition` reads this one answer: it refuses `unsupported` itself, and
 * under `allowUploads: false` every kind but `reference`, so a source the resolver would upload is
 * a source that guard refuses: a new kind of source is an `UploadNotAllowedKind` or the guard does
 * not compile.
 *
 * - `reference` — a `pipelex-storage://` reference or an http(s) URL, which passes through;
 * - `data_url`, `local_path`, `bytes` — what an upload is needed for;
 * - `unsupported` — a value no file input takes, refused as an `InvalidInputValueError` whether
 *   uploads are allowed or not, before it reaches `resolveSource`.
 */
type FileSource =
  | { kind: "reference"; value: string }
  | { kind: "data_url"; value: string }
  | { kind: "local_path"; value: string }
  | { kind: "bytes"; value: Blob | ArrayBuffer | Uint8Array }
  | { kind: "unsupported"; value: unknown };

/** A source the resolver takes: every kind but `unsupported`, which never reaches it. */
type ResolvableSource = Exclude<FileSource, { kind: "unsupported" }>;

function classifySource(source: unknown): FileSource {
  if (typeof source === "string") {
    if (source.startsWith(PIPELEX_STORAGE_SCHEME) || HTTP_URL_RE.test(source)) {
      return { kind: "reference", value: source };
    }
    if (source.startsWith("data:")) return { kind: "data_url", value: source };
    // Anything else is a local filesystem path — Node only (uploadFile enforces it).
    return { kind: "local_path", value: source };
  }
  if (source instanceof Blob || source instanceof ArrayBuffer || source instanceof Uint8Array) {
    return { kind: "bytes", value: source };
  }
  return { kind: "unsupported", value: source };
}

/**
 * Resolve one classified source to the URL/URI to write, deduped by the caller's value's identity.
 * `at` words a malformed `data:` URL's error; a decode rejected once is handed, cached, to a later
 * position holding the same URL, and is never the one reported, since the walk reports the first
 * failure it meets.
 */
function resolveSource(
  ctx: PrepareContext,
  source: ResolvableSource,
  at: InputPosition,
): Promise<string> {
  const cached = ctx.dedup.get(source.value);
  if (cached !== undefined) return cached;
  const pending = doResolveSource(ctx, source, at);
  ctx.dedup.set(source.value, pending);
  return pending;
}

async function doResolveSource(
  ctx: PrepareContext,
  source: ResolvableSource,
  at: InputPosition,
): Promise<string> {
  switch (source.kind) {
    case "reference":
      return source.value; // already prepared, or a reachable URL — pass through
    case "data_url": {
      const { bytes, contentType } = decodeDataUrl(source.value, at);
      throwIfAborted(ctx.signal);
      const record = await uploadFile(ctx.client, bytes, {
        contentType,
        signal: ctx.signal,
        ...ctx.uploadAs,
      });
      ctx.uploads.push(record);
      return record.uri;
    }
    case "local_path":
    case "bytes": {
      throwIfAborted(ctx.signal);
      const record = await uploadFile(ctx.client, source.value, {
        signal: ctx.signal,
        ...ctx.uploadAs,
      });
      ctx.uploads.push(record);
      return record.uri;
    }
  }
}

/**
 * What a value no file input takes is, in words naming its kind and never its content, for the
 * message that refuses it: `a number`, `null`, `an object with no "url" key`.
 */
function describeUnsupported(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "an array";
  if (isPlainObject(value)) return "url" in value ? "{url} content" : 'an object with no "url" key';
  if (typeof value === "object") return "an object that is neither bytes nor {url} content";
  // An integer past the safe range, as `parseExactJson` reads it: a number to whoever wrote it.
  if (typeof value === "bigint") return "a number";
  return `a ${typeof value}`;
}

/** The forms a file input takes, in the words of the refusal of a value it does not. */
const FILE_FORMS_WITH_UPLOADS =
  ": pass a local path, bytes (a Blob, File, ArrayBuffer or Uint8Array), a data: URL, an http(s) " +
  "URL or a pipelex-storage:// reference, bare or as the url of {url} content.";
/** The same under `allowUploads: false`, word for word `UploadNotAllowedError`'s tail. */
const FILE_FORMS_WITHOUT_UPLOADS =
  ", and this preparation uploads nothing: pass an http(s) URL or a pipelex-storage:// reference " +
  "instead.";

/**
 * Resolve a value known to sit at a file position into canonical content with a rewritten `url`.
 * A value no file input takes is refused here, where its position and the mode are known, and
 * under `allowUploads: false` so is a source that would need an upload, before `resolveSource`
 * could read, decode or upload it.
 */
async function resolveFilePosition(
  ctx: PrepareContext,
  callerValue: unknown,
  at: InputPosition,
): Promise<unknown> {
  const fileContent = isFileContent(callerValue);
  const source = classifySource(fileContent ? callerValue.url : callerValue);
  if (source.kind === "unsupported") {
    const unsupported = describeUnsupported(source.value);
    throw invalidValueAt(
      at,
      `Input "${at.path}" holds ${fileContent ? `{url} content whose url is ${unsupported}` : unsupported}, ` +
        "which no file input takes" +
        (ctx.allowUploads ? FILE_FORMS_WITH_UPLOADS : FILE_FORMS_WITHOUT_UPLOADS),
    );
  }
  if (!ctx.allowUploads && source.kind !== "reference") {
    throw new UploadNotAllowedError({
      inputName: at.name,
      inputPath: at.path,
      valueKind: source.kind,
    });
  }
  const resolved = await resolveSource(ctx, source, at);
  return fileContent ? { ...callerValue, url: resolved } : { url: resolved };
}

/**
 * Descriptor-guided walk, discriminated on the node's `kind`:
 *
 * - `document` / `image` / `audio` — a file position, whatever the value's shape;
 * - `object` — walk the declared `fields` by name; keys the descriptor does not
 *   name are copied through untouched;
 * - `list` — walk `item` against each element, less the gaps of a list declared `X?[]`, absence
 *   documents, which are copied through untouched;
 * - every other kind (`text`, `prose`, `date`, `number`, `boolean`, `enum`,
 *   `unknown`) — pass through at any depth. `unknown` is the standard's escape
 *   hatch for a `Dynamic` / `Composite` input, and it is NOT interpreted: the
 *   signature declares no file there, and uploading by value shape is the defect
 *   this walk removes. A caller with such an input uploads with `uploadFile`
 *   first and passes the storage URI.
 *
 * A caller value whose shape disagrees with the node (a scalar at an `object`, a
 * non-array at a `list`) passes through for the run to reject — preparation never
 * second-guesses the signature.
 *
 * Every node it receives was checked by {@link inputFormFault}: an `object`
 * carries a list of named fields, a `list` carries a node, and every `kind` is one
 * of {@link WALKED_KINDS}, so the walk trusts the descriptor's types without a
 * guard. The switch names every kind, so a kind the standard adds does not
 * compile until the walk decides what it is.
 */
async function resolveNode(
  ctx: PrepareContext,
  node: InputFormItem,
  callerValue: unknown,
  at: InputPosition,
): Promise<unknown> {
  switch (node.kind) {
    case "document":
    case "image":
    case "audio":
      return resolveFilePosition(ctx, callerValue, at);
    case "object": {
      if (!isPlainObject(callerValue)) return callerValue;
      const result: Record<string, unknown> = { ...callerValue };
      for (const field of node.fields) {
        if (Object.hasOwn(callerValue, field.name)) {
          result[field.name] = await resolveNode(ctx, field, callerValue[field.name], {
            name: at.name,
            path: `${at.path}.${field.name}`,
          });
        }
      }
      return result;
    }
    case "list": {
      if (!Array.isArray(callerValue)) return callerValue;
      // One element after another, as the Python SDK walks: each upload's time limit assumes the
      // whole link, so uploads sent at once would share it and could each run out.
      const resolved: unknown[] = [];
      for (const [index, element] of callerValue.entries()) {
        if (node.optional_items === true && isAbsenceDocument(element)) {
          resolved.push(element);
          continue;
        }
        resolved.push(
          await resolveNode(ctx, node.item, element, {
            name: at.name,
            path: `${at.path}[${index}]`,
          }),
        );
      }
      return resolved;
    }
    case "text":
    case "prose":
    case "date":
    case "number":
    case "boolean":
    case "enum":
    case "unknown":
      return callerValue;
    default: {
      // Unreachable: the descriptor was checked against WALKED_KINDS before the walk began.
      const unwalked: never = node;
      throw new InputPreparationError(
        `Cannot prepare inputs: the walk has no arm for the kind ${described((unwalked as { kind: unknown }).kind)}.`,
        { problem: responseUnreadableProblem(200) },
      );
    }
  }
}

/**
 * The method selector, normalized: empty is absent, and exactly one must remain. The tree keeps
 * the `dependencies` sent with it, when there are any.
 */
type ResolvedSelector = Pick<
  PipeIORequest,
  "directory" | "contents" | "tree" | "files" | "dependencies" | "method_ref" | "method_id"
>;

/** A map holding at least one key, or `undefined`: an empty map selects nothing. */
function nonEmptyMap<T>(value: unknown): Record<string, T> | undefined {
  return isPlainObject(value) && Object.keys(value).length > 0
    ? (value as Record<string, T>)
    : undefined;
}

/** How a value that should have been a map is named in a refusal. */
function describeNonMap(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (value instanceof Uint8Array) return "bytes";
  return typeof value;
}

/**
 * Refuse a selector member that is given but is not a map, such as a list, or whose values are not
 * what `isValue` accepts, before any request: read as absent, a list would leave the method
 * unselected, or select another one, without a word.
 */
function refuseNonMap(
  name: string,
  value: unknown,
  holds: string,
  isValue: (entry: unknown) => boolean,
): void {
  if (value === undefined || value === null) return;
  if (!isPlainObject(value)) {
    throw new InputPreparationError(
      `Cannot prepare inputs: \`${name}\` must be ${holds}, got ${describeNonMap(value)}.`,
      { problem: argumentInvalidProblem(name, "not_a_map") },
    );
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!isValue(entry)) {
      throw new InputPreparationError(
        `Cannot prepare inputs: \`${name}\` must be ${holds}, and "${key}" holds ` +
          `${entry === null ? "null" : describeNonMap(entry)}.`,
        { problem: argumentInvalidProblem(name, "entry_mistyped") },
      );
    }
  }
}

/**
 * The caller's `tree`, checked as far as the client reads it before any request: an object with a
 * `files` list holding at least one file, a `digest` string and a `readFile` function. A tree with
 * no file is refused here, since a method tree holds at least one; the client's own check would
 * name `pipeIo()` rather than the preparation.
 */
function checkedTree(value: unknown): MethodTreeSource | undefined {
  if (value === undefined || value === null) return undefined;
  const fault = treeShapeFault(value);
  if (fault !== undefined) {
    throw new InputPreparationError(
      "Cannot prepare inputs: `tree` must be a listed method tree — its `files`, its `digest` and " +
        "a `readFile` — such as the `MethodTree` the client's `listMethodTree` returns, got " +
        `${fault}.`,
      { problem: argumentInvalidProblem("tree", "not_a_tree") },
    );
  }
  const tree = value as MethodTreeSource;
  if (tree.files.length === 0) {
    throw new InputPreparationError(
      "Cannot prepare inputs: `tree` holds no file, and a method tree holds at least one.",
      { problem: argumentInvalidProblem("tree", "empty") },
    );
  }
  return tree;
}

/**
 * Normalize and check the three selectors. Empty is absent (`files: {}`, `contents: {}`,
 * `directory: ""`, `method_ref: ""`, `method_id: "  "`), mirroring the crate routes' rule and the
 * Python `CrateRequestBase` normalisers, and exactly one must remain — the check lives here
 * because this helper is the one that composes the `pipeIo` call. The tree counts as one
 * selector, given in exactly one of `directory`, `contents`, `tree` and `files`, and a `files`
 * that is not a map, such as the retired list of `{ content, source }` items, is refused rather
 * than read as absent; so are a `directory` that is not a string, a `contents` or `dependencies`
 * that is not a map, and a `tree` that is not a listed tree or holds no file. `dependencies`
 * accompany the tree only. The illegal shapes are compile errors for typed callers; this backs
 * them up for untyped (JS) ones with a typed `InputPreparationError`.
 */
function resolveSelector(request: PrepareInputsRequest): ResolvedSelector {
  const raw = request as unknown as Record<string, unknown>;
  const rawFiles = raw["files"];
  if (rawFiles !== undefined && rawFiles !== null && !isPlainObject(rawFiles)) {
    throw new InputPreparationError(
      "Cannot prepare inputs: `files` must be the method's tree as a map from tree path to file " +
        `entry, got ${Array.isArray(rawFiles) ? "a list" : typeof rawFiles}.`,
      { problem: argumentInvalidProblem("files", "not_a_map") },
    );
  }
  refuseNonMap(
    "contents",
    raw["contents"],
    "the method's files as a map from tree path to bytes or text",
    (entry) => typeof entry === "string" || entry instanceof Uint8Array,
  );
  refuseNonMap(
    "dependencies",
    raw["dependencies"],
    "the method packages as a map from package address to its map of file entries",
    isPlainObject,
  );
  const rawDirectory = raw["directory"];
  if (rawDirectory !== undefined && rawDirectory !== null && typeof rawDirectory !== "string") {
    throw new InputPreparationError(
      "Cannot prepare inputs: `directory` must be the method's directory as a path, got " +
        `${describeNonMap(rawDirectory)}.`,
      { problem: argumentInvalidProblem("directory", "not_a_string") },
    );
  }
  const directory =
    typeof rawDirectory === "string" && rawDirectory !== "" ? rawDirectory : undefined;
  const files = nonEmptyMap<FileEntry>(rawFiles);
  const tree = checkedTree(raw["tree"]);
  const contents = nonEmptyMap<Uint8Array | string>(raw["contents"]);
  const dependencies = nonEmptyMap<MethodFiles>(raw["dependencies"]);
  const methodRef = nonEmptyString(raw["method_ref"]);
  const methodId = nonEmptyString(raw["method_id"]);

  const treeForms: string[] = [];
  if (directory !== undefined) treeForms.push("`directory`");
  if (contents !== undefined) treeForms.push("`contents`");
  if (tree !== undefined) treeForms.push("`tree`");
  if (files !== undefined) treeForms.push("`files`");
  if (treeForms.length > 1) {
    throw new InputPreparationError(
      `Cannot prepare inputs: the method's tree was given as ${treeForms.join(" and ")}. Give it ` +
        "in one form — `directory`, `contents`, `tree` or `files`.",
      { problem: argumentInvalidProblem("files", "mutually_exclusive") },
    );
  }
  const given = [...treeForms];
  if (methodRef !== undefined) given.push("`method_ref`");
  if (methodId !== undefined) given.push("`method_id`");

  if (given.length === 0) {
    throw new InputPreparationError(
      "Cannot prepare inputs: no method selector. Supply exactly one of the method's tree " +
        "(`directory`, `contents`, `tree` or `files`), `method_ref` (a published method's address) or " +
        "`method_id` (a stored method's catalog id).",
      { problem: argumentInvalidProblem("files", "nothing_to_prepare") },
    );
  }
  if (given.length > 1) {
    throw new InputPreparationError(
      `Cannot prepare inputs: ${given.join(" and ")} were ${given.length === 2 ? "both" : "all"} ` +
        "given. Supply exactly one method " +
        "selector — the method's tree, `method_ref` or `method_id`.",
      { problem: argumentInvalidProblem("files", "mutually_exclusive") },
    );
  }
  if (treeForms.length === 1) {
    return {
      ...(directory === undefined ? {} : { directory }),
      ...(contents === undefined ? {} : { contents }),
      ...(tree === undefined ? {} : { tree }),
      ...(files === undefined ? {} : { files }),
      ...(dependencies === undefined ? {} : { dependencies }),
    };
  }
  // Beside the other selectors only empty maps pass, as they send nothing.
  const owner = methodRef !== undefined ? "published" : "stored";
  if (dependencies !== undefined) {
    throw new InputPreparationError(
      `Cannot prepare inputs: \`dependencies\` accompany the method's own tree; a ${owner} ` +
        "method's packages are its own.",
      { problem: argumentInvalidProblem("dependencies", "without_a_tree") },
    );
  }
  if (methodRef !== undefined) return { method_ref: methodRef };
  return { method_id: methodId as string };
}

/**
 * Normalize the caller's `pipe_ref` and refuse, before any request, the two
 * spellings preparation cannot honour. Empty is absent, so the route's selection
 * chain decides.
 *
 * - A **bare** `pipe_code` is refused because a request names a pipe by its
 *   qualified ref. The route will refuse it too once the runner's shared
 *   selection enforces that rule; until then it would resolve a bare code across
 *   domains, and preparation does not lean on that fallback.
 * - An **`alias->domain.pipe_code`** ref is refused because the alias names a
 *   dependency package's pipe, and preparation covers the method's own pipes. The run route
 *   takes such a ref; preparation refuses it, and that asymmetry is deliberate.
 */
function normalizePipeRef(raw: unknown): string | undefined {
  const pipeRef = nonEmptyString(raw);
  if (pipeRef === undefined) return undefined;
  if (pipeRef.includes("->")) {
    throw new InputPreparationError(
      `Cannot prepare inputs: \`pipe_ref\` "${pipeRef}" names a dependency package's pipe. ` +
        "Preparation covers the method's own pipes: name one as `domain.pipe_code`.",
      { problem: argumentInvalidProblem("pipe_ref", "dependency_pipe") },
    );
  }
  if (!pipeRef.includes(".")) {
    throw new InputPreparationError(
      `Cannot prepare inputs: \`pipe_ref\` must be qualified (\`domain.pipe_code\`), got the bare ` +
        `"${pipeRef}".`,
      { problem: argumentInvalidProblem("pipe_ref", "not_qualified") },
    );
  }
  return pipeRef;
}

/**
 * Read the caller's `allowUploads`: `true` when omitted, the boolean when given, and refused
 * before any request otherwise. A value of the wrong type is not read as either answer, since
 * reading a stray `"false"` as permission would upload exactly what the caller meant to refuse.
 */
function resolveAllowUploads(raw: unknown): boolean {
  if (raw === undefined) return true;
  if (typeof raw === "boolean") return raw;
  throw new InputPreparationError(
    `Cannot prepare inputs: \`allowUploads\` must be a boolean, got ${raw === null ? "null" : typeof raw}.`,
    { problem: argumentInvalidProblem("allowUploads", "not_a_bool") },
  );
}

/**
 * The request's `upload`, checked once before any request as `uploadFile` checks its own: absent
 * or `null` sends no member, and anything that is not an object of `kind`, `method_id` and
 * `workspace_id` the route would take is an `InputPreparationError` naming the member, such as
 * `upload.kind`.
 */
function resolveUploadAs(raw: unknown): UploadKindOptions {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) {
    throw new InputPreparationError(
      "Cannot prepare inputs: `upload` must be an object of `kind`, `method_id` and " +
        "`workspace_id`, got " +
        `${describeNonMap(raw)}.`,
      { problem: argumentInvalidProblem("upload", "not_upload_kind_options") },
    );
  }
  return uploadKindFields(raw, "Cannot prepare inputs", "upload.");
}

/**
 * Ask `POST /v1/pipe-io` for the pipe and its signature, whatever the selector. The
 * answer, checked by {@link validSignature}, names the files of the method's tree the
 * client kept home.
 *
 * The route runs no dry run and does not refuse a method with pending
 * signatures elsewhere: preparation needs a pipe's DECLARED inputs, and whether
 * the method runs is the run's verdict, not preparation's. The `is_valid: false`
 * arm means the closure does not load, which is a preparation failure. So is a
 * selection the route refuses — an unknown `pipe_ref`, or none for a method whose
 * manifest declares no `main_pipe` or, with no manifest, whose bundles declare none or
 * several — which it answers with a problem of one of {@link PIPE_SELECTION_CODES}; every
 * other failure is re-thrown unchanged.
 */
async function fetchSignature(
  client: PrepareCapableClient,
  selector: ResolvedSelector,
  pipeRef: string | undefined,
  signal: AbortSignal | undefined,
): Promise<PipeIOResponse> {
  const request: PipeIORequest =
    pipeRef === undefined ? { ...selector } : { ...selector, pipe_ref: pipeRef };
  try {
    return await client.pipeIo(request, signal === undefined ? {} : { signal });
  } catch (error) {
    if (error instanceof ApiResponseError && PIPE_SELECTION_CODES.has(error.code)) {
      throw nameWithheld(
        new InputPreparationError(`Cannot prepare inputs: ${error.problem.detail}`, {
          cause: error,
          problem: error.problem,
        }),
        withheldFilesOf(error),
      );
    }
    throw error;
  }
}

/**
 * The valid arm of a pipe I/O answer. The `is_valid: false` arm fails the preparation
 * with a `MethodLoadError`. An answer with no boolean `is_valid` is
 * neither arm, so it fails the preparation with `client.response_unreadable`, as an
 * `input_form` that does not describe the selected pipe does, and one whose
 * descriptor is malformed where the walk reads it.
 */
function validSignature(result: PipeIOResponse): PipeIOValidReport {
  const answer: unknown = result;
  if (!isPlainObject(answer) || typeof answer.is_valid !== "boolean") {
    // An answer with no boolean discriminant is neither arm: the route broke its own contract,
    // which no change to the request fixes.
    throw new InputPreparationError(
      "Cannot prepare inputs: the pipe I/O answer carries no boolean `is_valid`, so it says " +
        "neither that the method loaded nor why it did not.",
      { problem: responseUnreadableProblem(200) },
    );
  }
  if (!answer.is_valid) {
    const errors = readProblemItems(answer.errors);
    throw new MethodLoadError(
      `Cannot prepare inputs: the method signature did not resolve — ${invalidReason(answer, errors)}`,
      {
        errors,
        serverMessage: typeof answer.message === "string" ? answer.message : undefined,
      },
    );
  }
  return result as PipeIOValidReport;
}

/**
 * Why an invalid pipe I/O answer says the closure did not load: its first problem item's `detail`,
 * else its own `message`. Each is read only when it has its declared type, since the answer is the
 * server's, and an answer carrying neither still fails the preparation.
 */
function invalidReason(answer: Record<string, unknown>, errors: readonly ProblemItem[]): string {
  const first = errors[0];
  if (first !== undefined) return first.detail;
  return typeof answer.message === "string" ? answer.message : "the answer gives no reason";
}

/**
 * The descriptor of the pipe the route selected. The route answers a
 * single-pipe request with `input_form` keyed by exactly the `pipe_ref` it
 * resolved, so a missing ref or a missing key is the answer contradicting itself
 * — preparing any other pipe would silently walk the wrong signature. The entry
 * found is then checked whole, by {@link checkedDescriptor}, before it is trusted.
 */
function selectedDescriptor(report: PipeIOValidReport): PipeInputFormDescriptor {
  const pipeRef = nonEmptyString(report.pipe_ref);
  const inputForm: unknown = report.input_form;
  if (pipeRef === undefined || !isPlainObject(inputForm) || !Object.hasOwn(inputForm, pipeRef)) {
    const describedPipes = isPlainObject(inputForm)
      ? Object.keys(inputForm).join(", ") || "none"
      : "none";
    // The route broke its own contract, which no change to the request fixes.
    throw new InputPreparationError(
      `Cannot prepare inputs: the pipe I/O answer selected ${pipeRef === undefined ? "no pipe" : `"${pipeRef}"`}, ` +
        `but its \`input_form\` does not describe it (it describes: ${describedPipes}).`,
      { problem: responseUnreadableProblem(200) },
    );
  }
  return checkedDescriptor(pipeRef, inputForm[pipeRef]);
}

/**
 * The selected entry of `input_form`, checked whole by {@link inputFormFault}
 * before any caller value is read and before anything is uploaded, and refused at
 * its first fault.
 *
 * A malformation is the route breaking its contract, at whatever depth and under
 * whichever input, so it is refused with `client.response_unreadable`. It is
 * never passed through: a node the SDK cannot read may be a file position, and
 * under the default mode passing it through would send the caller's local path to
 * the runner verbatim. A `kind` outside {@link WALKED_KINDS} is refused for the
 * same reason, since it may be a file kind a newer standard defines.
 */
function checkedDescriptor(pipeRef: string, entry: unknown): PipeInputFormDescriptor {
  const found = inputFormFault(entry);
  if (found !== undefined) {
    throw new InputPreparationError(
      `Cannot prepare inputs: the pipe I/O answer's \`input_form\` for "${pipeRef}" ` +
        `is ${found.message}.`,
      { problem: responseUnreadableProblem(200) },
    );
  }
  return entry as PipeInputFormDescriptor;
}

/**
 * Where an input-form entry breaks the shape `prepareInputs` reads, and what was
 * found there.
 */
export interface InputFormFault {
  /** Where, in the entry's own terms (`fields[3].item`, `fields[2].fields[0].kind`); empty for the entry itself. */
  path: string;
  /** What was expected there and what was found. */
  problem: string;
  /** The two in one phrase: `malformed at fields[3].item: expected a node with a string kind, got null`. */
  message: string;
}

/**
 * The first fault of one pipe's input-form entry (`input_form[pipe_ref]`) in
 * document order, or `undefined` when `prepareInputs` can walk it. It checks what
 * the walk reads and only that: the entry is an object whose `fields` is a list;
 * every field, at the top level or in an `object` node, is an object with a string
 * `name`; every node, a field or a `list` node's `item`, has a string `kind` this
 * SDK walks, the standard's vocabulary at the `mthds` it pins; an `object` node's
 * `fields` is a list and a `list` node's `item` is a node; a `list` node's
 * `optional_items`, which lets a gap through, is `true` or left out, and stands only
 * where the standard allows it: a top-level list with no `item_count`, whose
 * `presence` is `plain`. Other members (`concept_ref`, `hints`, …) are not checked. `prepareInputs`
 * refuses an entry with a fault before it uploads anything; a caller that reads an
 * entry itself, to render a form or a template, checks it here first.
 */
export function inputFormFault(entry: unknown): InputFormFault | undefined {
  if (!isPlainObject(entry)) {
    return fault("", `expected an object with a list of fields, got ${described(entry)}`);
  }
  return fieldsFault(entry.fields, "fields", true);
}

function fault(path: string, problem: string): InputFormFault {
  return {
    path,
    problem,
    message: `malformed${path === "" ? "" : ` at ${path}`}: ${problem}`,
  };
}

function fieldsFault(
  fields: unknown,
  path: string,
  isTopLevel: boolean,
): InputFormFault | undefined {
  if (!Array.isArray(fields)) {
    return fault(path, `expected a list of fields, got ${described(fields)}`);
  }
  for (const [index, field] of (fields as unknown[]).entries()) {
    const at = `${path}[${index}]`;
    if (!isPlainObject(field)) {
      return fault(at, `expected a field with a string name and kind, got ${described(field)}`);
    }
    if (typeof field.name !== "string") {
      return fault(`${at}.name`, `expected a string, got ${described(field.name)}`);
    }
    const found = nodeFault(field, at, isTopLevel);
    if (found !== undefined) return found;
  }
  return undefined;
}

function nodeFault(node: unknown, path: string, isTopLevel: boolean): InputFormFault | undefined {
  if (!isPlainObject(node)) {
    return fault(path, `expected a node with a string kind, got ${described(node)}`);
  }
  const kind = node.kind;
  if (typeof kind !== "string") {
    return fault(`${path}.kind`, `expected a string, got ${described(kind)}`);
  }
  if (!KNOWN_KINDS.has(kind)) {
    return fault(
      `${path}.kind`,
      `${described(kind)} is not a kind this version of @pipelex/sdk knows ` +
        `(${[...KNOWN_KINDS].join(", ")}); a newer API may need a newer SDK`,
    );
  }
  if (kind === "object") return fieldsFault(node.fields, `${path}.fields`, false);
  if (kind === "list") {
    return (
      optionalItemsFault(node, `${path}.optional_items`, isTopLevel) ??
      nodeFault(node.item, `${path}.item`, false)
    );
  }
  return undefined;
}

/**
 * The fault of a `list` node's `optional_items`, which lets the walk copy a gap through: the
 * standard writes it as `true` or not at all, and only on the list of an input declared `X?[]`,
 * so at the top level, with no fixed count and the presence `plain`.
 */
function optionalItemsFault(
  node: Record<string, unknown>,
  path: string,
  isTopLevel: boolean,
): InputFormFault | undefined {
  const optionalItems = node.optional_items;
  if (optionalItems === undefined) return undefined;
  if (optionalItems !== true) {
    return fault(path, `expected true or no such member, got ${described(optionalItems)}`);
  }
  if (!isTopLevel) {
    return fault(path, "only the list of the pipe's own input has items that may be absent");
  }
  if (node.item_count !== undefined && node.item_count !== null) {
    return fault(path, "a list with a fixed item_count has no items that may be absent");
  }
  if (node.presence !== undefined && node.presence !== "plain") {
    return fault(path, `expected beside the presence "plain", got ${described(node.presence)}`);
  }
  return undefined;
}

/**
 * A value of the server's answer, described for a message: `null`, `nothing` for
 * an absent member, a string quoted and cut at 40 characters, a number or a
 * boolean as written, else what it is.
 */
function described(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "nothing";
  if (typeof value === "string") {
    return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return "a list";
  if (isPlainObject(value)) return "an object";
  return typeof value;
}

/**
 * Prepare a pipe's inputs: upload local/byte/data-URL assets at the signature's
 * file-bearing positions and return copy-on-write rewritten inputs plus upload
 * records. HTTP(S) URLs and existing `pipelex-storage://` URIs pass through
 * unchanged. All failures are raised before any run is created.
 *
 * A value at a file input that cannot be a file — a value of a type no file input
 * takes, or a `data:` URL that does not decode — throws
 * {@link InvalidInputValueError}, naming the input and where inside it the value
 * sits. With `allowUploads: false`, nothing is read from disk or uploaded: a value
 * that would need either throws {@link UploadNotAllowedError}, naming them too.
 *
 * The pipe and its signature come from one `POST /v1/pipe-io`, whatever the
 * selector — the method's tree, a `method_ref` the runner resolves, or a
 * `method_id` the platform resolves. A `tree` or `contents` too large to send
 * inline goes by hash, and a blob that fails to upload throws
 * `MethodFileTransferError` before the route is asked. A bare or alias-qualified `pipe_ref`, a
 * closure that does not load, and a selection the route refuses (an unknown
 * `pipe_ref`, or none for a method whose manifest declares no `main_pipe` or, with no
 * manifest, whose bundles declare none or several) throw {@link InputPreparationError}. So
 * does an answer that breaks the route's contract, with the problem
 * `client.response_unreadable`: no boolean `is_valid`, an `input_form` that does not describe
 * the selected pipe, or a descriptor that is malformed or names a kind this SDK
 * does not know, which is checked whole before anything is uploaded. Any other
 * failure from the route (a malformed selector, an unknown or foreign-org id, no
 * package at the address, auth, a server fault, a deployment that does not serve
 * the route) surfaces as `ApiResponseError`, unchanged.
 */
export async function prepareInputs(
  client: PrepareCapableClient,
  request: PrepareInputsRequest,
): Promise<PreparedInputs> {
  const selector = resolveSelector(request);
  const pipeRef = normalizePipeRef(request.pipe_ref);
  const allowUploads = resolveAllowUploads((request as { allowUploads?: unknown }).allowUploads);
  const uploadAs = resolveUploadAs((request as { upload?: unknown }).upload);
  throwIfAborted(request.signal);
  const answer = await fetchSignature(client, selector, pipeRef, request.signal);
  return namingWithheld(withheldFilesOf(answer), async () => {
    throwIfAborted(request.signal);
    const report = validSignature(answer);
    const descriptor = selectedDescriptor(report);

    const declared = new Map<string, InputFormTopLevelField>(
      descriptor.fields.map((field) => [field.name, field]),
    );

    const ctx: PrepareContext = {
      client,
      signal: request.signal,
      allowUploads,
      uploadAs,
      uploads: [],
      dedup: new Map(),
    };
    const rewritten: Record<string, unknown> = { ...request.inputs };
    for (const [name, callerValue] of Object.entries(request.inputs)) {
      const field = declared.get(name);
      if (field === undefined) {
        continue; // Not a declared input — pass through untouched, as today.
      }
      if (isExplicitEnvelope(callerValue)) {
        // The caller filled the explicit `{ concept, content }` envelope: walk the
        // inner content against the same node, then re-wrap so the concept
        // annotation rides through to the run (the runtime accepts the envelope).
        const walked = await resolveNode(ctx, field, callerValue.content, { name, path: name });
        rewritten[name] = { ...callerValue, content: walked };
      } else {
        rewritten[name] = await resolveNode(ctx, field, callerValue, { name, path: name });
      }
    }

    return { inputs: rewritten, uploads: ctx.uploads };
  });
}
