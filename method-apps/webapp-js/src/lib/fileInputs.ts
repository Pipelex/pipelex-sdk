import type { PipelineError } from "@/lib/errors";
// The form kernel's headless entry: no React, so the grant action reads the
// same file rule the dropzone does.
import { DOCUMENT_FORMATS, IMAGE_FORMATS, isAcceptedFile } from "@pipelex/mthds-form";
// Type-only, so nothing of the SDK reaches the client bundle through this
// module. The descriptor types are the MTHDS standard's (`mthds/protocol`),
// re-exported by the SDK whose `prepareInputs` walks the same nodes.
import type { InputFormItem, PipeInputFormDescriptor } from "@pipelex/sdk";

/**
 * The rules for a run's file inputs, on both sides of the server boundary.
 *
 * **A file reaches a run as a reference, never as bytes.** The browser sends
 * each file straight to storage the moment it is dropped (Pipelex's, or the
 * bucket a Mistral workflow shares with this app): `useFileInputs`
 * asks the method's Server Action for an upload grant, sends the file with it,
 * and writes the `pipelex-storage://` reference into the form's value. So the
 * bytes cross neither this app's server nor the API gateway, and no request of
 * this app carries more than a file's name, type, size and SHA-256. Two gates
 * follow:
 *
 * - `checkUploadRequest` — what a grant action accepts: a file of a media type
 *   the method takes, by the form kernel's rule, so the action takes what the
 *   dropzone took, no larger than `MAX_FILE_BYTES`, with a well-formed
 *   SHA-256 when it states one. The grant signs the size, and the bytes when
 *   the digest came with them, so storage refuses a file that differs from
 *   them. The type storage records is the one the name's extension implies,
 *   never the declared one.
 * - `checkFileInputs` — what a run action accepts at a file position: a
 *   reference in a closed set of schemes, and nothing else. The security half,
 *   because the SDK's `prepareInputs` resolves an unrecognised string as a
 *   **local filesystem path**; see {@link ALLOWED_FILE_SCHEMES}.
 *
 * Pure: no React, no `process.env`, safe to import from either side.
 */

/**
 * Largest file a file input will send, in bytes: the platform's own limit on one
 * upload (`MAX_UPLOAD_MIB`), which a grant request declaring more is refused
 * with a `413`. That refusal stays the authority. This constant is the early
 * exit that spares the browser a round trip, and the grant action's own check.
 */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/**
 * A refused file: too large, not an accepted type, or not a file that can be
 * sent at all — no name, or nothing in it.
 */
export type FileInputError = {
  kind: "file_too_large" | "unsupported_file_type" | "invalid_file";
  message: string;
};

/**
 * What the browser tells a grant action about a file it is about to upload —
 * the SDK's `UploadDescription`, which `describeUpload` reads off the `File`,
 * and the part of its `UploadGrantInput` that describes a file. The type is the
 * browser's `File.type`, which is empty when the browser does not know it.
 */
export interface UploadRequest {
  filename: string;
  content_type: string;
  size: number;
  /**
   * The SHA-256 of the file's bytes, 64 lowercase hexadecimal digits. With it
   * the platform names the object after its bytes, so a file the organization
   * already holds is answered `stored: true` and never sent again. Optional,
   * because `describeUpload` leaves it out where the browser offers no Web
   * Crypto, which is the case on a page served over plain `http` from a host
   * other than the local one; the grant then names a new object, as it always
   * did.
   */
  sha256?: string;
}

/** Every format the form kernel knows a file input to take. */
const KERNEL_FORMATS = [...DOCUMENT_FORMATS, ...IMAGE_FORMATS];

/**
 * Whether a file of this name and reported type is one the method takes.
 *
 * The rule is the form kernel's dropzone rule, `isAcceptedFile`, over the
 * kernel's formats among `allowedMimes`, so a grant is never refused for a file
 * the dropzone took. A browser does not always report a file's own type: it
 * leaves it empty, reports `application/octet-stream`, or reports one of the
 * other types the kernel lists for a format (`alsoReportedAs`), such as
 * `application/zip` for a `.docx` or `text/plain` for a `.csv`. The kernel
 * then judges the file by its extension, and the platform types the stored
 * file by its extension too. A wrong type that is present is still refused: a
 * `.zip` reported as `application/zip`, or a `notes.pdf` reported as
 * `text/plain`. A type in `allowedMimes` that the kernel has no format for,
 * such as `application/json`, is taken when the browser reports exactly it.
 * A type in `allowedMimes` is taken as reported whatever the extension, as the
 * dropzone takes it: a real file with an unusual name (`Scan 2026.11.25`, a
 * `.jfif` photo) uploads, and the runtime identifies every file from its
 * bytes, so a file that is not what its type claims is refused when the run
 * reads it, never read as the type it claimed.
 */
function acceptsFile(filename: string, type: string, allowedMimes: readonly string[]): boolean {
  if (allowedMimes.includes(type)) return true;
  return isAcceptedFile(kernelFormats(allowedMimes), { name: filename, type });
}

/** The kernel's formats among the types a method takes. */
function kernelFormats(allowedMimes: readonly string[]) {
  return KERNEL_FORMATS.filter((format) => allowedMimes.includes(format.mimeType));
}

/**
 * The type to store an accepted file under: its extension's, when the browser
 * reported none or one of that format's other types, else the one it reported.
 * The platform does this for Pipelex storage; a grant this app signs itself
 * must, or a PDF the browser could not name would be stored as bytes and
 * downloaded where it should open.
 */
export function storedMimeType(
  filename: string,
  type: string,
  allowedMimes: readonly string[],
): string {
  const named = kernelFormats(allowedMimes).find(
    (format) =>
      isAcceptedFile([format], { name: filename, type }) &&
      // With no type, the kernel goes by the extension alone.
      isAcceptedFile([format], { name: filename, type: "" }),
  );
  return named?.mimeType ?? type;
}

/** A SHA-256 as the grant route takes it: 64 lowercase hexadecimal digits. */
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/** Human-readable megabytes, e.g. `8` or `11.4`. */
function mb(bytes: number): string {
  const value = bytes / 1024 / 1024;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * The "too large" rejection, built here so the browser's early exit and the
 * grant action cannot word the same refusal two different ways.
 */
export function fileTooLargeError(bytes: number, maxBytes: number): FileInputError {
  return {
    kind: "file_too_large",
    message: `File is ${mb(bytes)} MB; the limit is ${mb(maxBytes)} MB.`,
  };
}

/**
 * Whether a grant action may ask for a grant for this file. Returns the refusal,
 * or null when the request is acceptable.
 *
 * A Server Action is a public endpoint, so the request is read as untrusted
 * JSON: each field is checked for its type before its value. The browser's own
 * size check is an early exit, not this gate — it is trivially bypassed. A
 * digest is checked only for its form, since this server never holds the bytes
 * it names: storage holds the upload to it.
 */
export function checkUploadRequest(
  request: unknown,
  opts: { allowedMimes: string[]; maxBytes: number },
): FileInputError | null {
  const {
    filename,
    content_type: type,
    size,
    sha256,
  } = (request ?? {}) as Partial<Record<keyof UploadRequest, unknown>>;
  if (typeof filename !== "string" || filename.length === 0) {
    return { kind: "invalid_file", message: "The file has no name." };
  }
  if (typeof type !== "string" || !acceptsFile(filename, type, opts.allowedMimes)) {
    const stated = typeof type === "string" && type.length > 0 ? `"${type}"` : "an unknown type";
    return {
      kind: "unsupported_file_type",
      message: `Unsupported file type ${stated}. Expected: ${opts.allowedMimes.join(", ")}.`,
    };
  }
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) {
    return { kind: "invalid_file", message: "The file is empty." };
  }
  if (size > opts.maxBytes) return fileTooLargeError(size, opts.maxBytes);
  if (sha256 !== undefined && (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256))) {
    return {
      kind: "invalid_file",
      message: "The file's SHA-256 is not 64 lowercase hexadecimal digits.",
    };
  }
  return null;
}

/**
 * `checkUploadRequest`'s refusal as a grant action answers it, or null when the
 * request is acceptable: the one gate in front of every kind of grant.
 */
export function refuseUploadRequest(
  request: unknown,
  opts: { allowedMimes: string[]; maxBytes: number },
): PipelineError | null {
  const refused = checkUploadRequest(request, opts);
  if (refused === null) return null;
  const filename = (request as { filename?: unknown } | null | undefined)?.filename;
  return fileInputErrorToPipelineError(refused, typeof filename === "string" ? filename : "");
}

/**
 * References a file input may carry. A **closed** set, and that is the point.
 *
 * `prepareInputs` resolves any string it does not recognise as a **local
 * filesystem path**, reads it and uploads it (`@pipelex/sdk`'s
 * `prepare-inputs.js` → `readLocalPath`). A Server Action is a public endpoint,
 * so an unconstrained `url` is an arbitrary server-side file read whose contents
 * come back rendered to the caller. `http://` is left out deliberately: nothing
 * in this template needs a cleartext fetch, and the narrower set is the safer
 * default for code adopters copy.
 *
 * What the two schemes mean:
 *
 * - `pipelex-storage://` is a file in this app's own storage scope, which
 *   `prepareInputs` passes through untouched. It is what a dropped file becomes:
 *   the browser uploads it with a grant and the form's value holds its
 *   reference. The URIs are server-generated opaque ids, so this is not
 *   guessable — and a reference obtained from an earlier run round-trips too.
 * - `https://` is the kernel's "Paste a link instead" affordance. Accepting it
 *   means the **runner** fetches that URL server-side, which is the feature —
 *   and it is also why a host that must not reach arbitrary origins wants an
 *   allow-list here rather than a scheme test. Left open in the template
 *   because a plausible allow-list for a template does not exist.
 *
 * `data:` is not in the set. Nothing in this app sends a file inline any more,
 * and a run request carrying bytes is exactly what outgrew the Server Action's
 * body limit once a method took a list of files.
 */
const STORED_FILE_SCHEME = "pipelex-storage://";
const ALLOWED_FILE_SCHEMES = ["https://", STORED_FILE_SCHEME];

/** Strict plain-object test — the SDK's own, so the two walks agree on what an object is. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === "[object Object]";
}

/**
 * The kernel's explicit `{ concept, content }` envelope — exact keys, not a
 * superset, which is the SDK's test (`isExplicitEnvelope`) and the runtime's
 * (`input_shaper.py`'s `_is_explicit`). A structured input that merely happens
 * to carry both fields is not an envelope.
 */
function isExplicitEnvelope(value: unknown): value is { concept: unknown; content: unknown } {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 2 && "concept" in value && "content" in value;
}

/** One file position the descriptor declares, with the source the value put there. */
interface FilePosition {
  /** Dotted, list indices included: `document`, `cvs.1`, `packet.scan`. */
  path: string;
  /** What `prepareInputs` would resolve: `value.url` for `{url}` content, else the value. */
  source: unknown;
}

/**
 * The file positions under one descriptor node, found by walking the
 * DESCRIPTOR — never the value. This is `prepareInputs`'s `resolveNode`, read
 * rather than resolved: `document` / `image` / `audio` is a file position whatever the
 * value's shape, `object` descends the fields it declares (a key the descriptor
 * does not name is copied through untouched by the SDK, so it is not a file
 * position here either), `list` descends `item` against each element, and
 * every other kind passes through at any depth — `unknown` included, which the
 * SDK deliberately does not interpret. A value whose shape disagrees with the
 * node (a scalar at an `object`, a non-array at a `list`) is left to the shape
 * gate and the run.
 *
 * At a file position the source is read the way `resolveFilePosition` reads
 * it: canonical `{url}` content yields its `url`, anything else IS the source.
 */
function collectFilePositions(
  node: InputFormItem,
  value: unknown,
  path: string,
  out: FilePosition[],
): void {
  // An `audio` node, the standard's recording, is a file position as a document
  // is. It is read as a string because the descriptor types this template's SDK
  // carries may predate it; the SDK's `prepareInputs` resolves it as a file.
  if ((node.kind as string) === "audio") {
    out.push({ path, source: isPlainObject(value) && "url" in value ? value["url"] : value });
    return;
  }
  switch (node.kind) {
    case "document":
    case "image": {
      out.push({ path, source: isPlainObject(value) && "url" in value ? value["url"] : value });
      return;
    }
    case "object": {
      if (!isPlainObject(value)) return;
      for (const child of node.fields) {
        if (Object.hasOwn(value, child.name)) {
          collectFilePositions(child, value[child.name], `${path}.${child.name}`, out);
        }
      }
      return;
    }
    case "list": {
      if (!Array.isArray(value)) return;
      value.forEach((entry, index) => {
        collectFilePositions(node.item, entry, `${path}.${index}`, out);
      });
      return;
    }
    default:
      return;
  }
}

/**
 * The scheme gate for the file-bearing inputs in a gated payload. The kernel
 * gate proves the *shape*; this proves what the contract cannot express — that
 * every file position holds a reference this app accepts. The media type and the
 * size were checked when the file's upload grant was asked for, and storage held
 * the file to both, so a run action only ever sees what already passed them.
 *
 * **The descriptor is the classifier, never the value's shape.** The SDK's
 * `prepareInputs` finds the positions it will resolve by walking the method's
 * wire input-form descriptor — `document` / `image` / `audio` at any depth, through
 * `object` fields and `list` items — and this gate walks the same descriptor,
 * so the set of positions it verifies is exactly the set the SDK goes on to
 * read. That is what lets a method take `cvs: list[Document]`, or a file inside
 * a structured concept, without a value heuristic on either side: a `text`
 * field merely *named* `url` is not a file, and a `Document` two levels down
 * is. The earlier shape of this gate read `content.url` one level down and
 * refused anything deeper, because a value walk cannot tell a document string
 * from a text one; the descriptor can.
 *
 * Three properties worth keeping when adapting this:
 *
 * 1. **Refuse by default.** Treating an unfamiliar string as "nothing to check"
 *    is how the local-file read above opens — the absence of bytes to inspect
 *    is not the absence of something to verify.
 * 2. **Keyed on the descriptor, not on an input's name.** Hard-coding
 *    `inputs.document` makes this whole gate return "fine" the day the bundle
 *    renames that input, while codegen carries the rename into the form, the
 *    readiness rules and the wire envelope. The descriptor is regenerated with
 *    them, so a rename moves the gate too.
 * 3. **A file position holds a string, or it is refused.** `prepareInputs`
 *    accepts a *bare source string* at a file position as readily as `{url}`
 *    and resolves the two identically, so both are read here. Anything else
 *    that is present — raw bytes, which the SDK would upload unchecked, or an
 *    object with no `url` — is refused rather than skipped: the verdict rests on this walk,
 *    never on the schema gate in front of it happening to refuse the same
 *    thing. `null` and `undefined` are the one exception, because they are how
 *    an optional file position is left empty, and nothing reads a file for them.
 *
 * `holds` narrows the stored files a run may name. The Pipelex API refuses a
 * reference its key cannot read, so its methods pass none; a Mistral workflow's
 * do (`checkWorkflowFileInputs`).
 *
 * This is the authoritative check, and it runs in the run's Server Action; the
 * browser never runs it.
 */
export function checkFileInputs(
  descriptor: PipeInputFormDescriptor,
  inputs: Record<string, unknown>,
  holds: (storedUri: string) => boolean = () => true,
): PipelineError | null {
  const positions: FilePosition[] = [];
  for (const field of descriptor.fields) {
    if (!Object.hasOwn(inputs, field.name)) continue;
    const value = inputs[field.name];
    // The kernel gate hands over `{ concept, content }` envelopes; the SDK reads
    // the inner content against the same node, and so does this.
    const content = isExplicitEnvelope(value) ? value.content : value;
    collectFilePositions(field, content, field.name, positions);
  }

  for (const { path, source } of positions) {
    if (source === undefined || source === null) continue; // An empty optional position.
    if (typeof source !== "string" || !ALLOWED_FILE_SCHEMES.some((s) => source.startsWith(s))) {
      return {
        kind: "bad_request",
        domain: "input",
        title: "Unsupported file reference",
        message:
          `The "${path}" input must be an uploaded file, an https:// URL, or a ` +
          `pipelex-storage:// reference.`,
        details: `unsupported_scheme: ${path}`,
      };
    }
    if (source.startsWith(STORED_FILE_SCHEME) && !holds(source)) {
      return {
        kind: "bad_request",
        domain: "input",
        title: "File not found",
        message: `The "${path}" input names a stored file this method cannot read. Drop the file again.`,
        details: `outside_storage: ${path}`,
      };
    }
  }
  return null;
}

const FILE_ERROR_TITLES: Record<FileInputError["kind"], string> = {
  file_too_large: "File too large",
  unsupported_file_type: "Unsupported file type",
  invalid_file: "File can't be uploaded",
};

/**
 * Render a `FileInputError` as a `PipelineError` for `<ErrorDisplay>`. The title
 * says "File", not "PDF": the gates are generic over whatever a method declares,
 * and the message underneath already names the type and the limit.
 */
export function fileInputErrorToPipelineError(
  fileError: FileInputError,
  filename: string,
): PipelineError {
  return {
    kind: fileError.kind,
    title: FILE_ERROR_TITLES[fileError.kind],
    message: fileError.message,
    details: `${fileError.kind}: ${filename || "(no filename)"}`,
  };
}
