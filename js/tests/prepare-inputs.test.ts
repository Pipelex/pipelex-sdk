/**
 * `prepareInputs` — signature-driven input preparation. Cases derive from the
 * behavior both SDKs share (`docs/input-preparation.md`), expressed on the
 * artifact that classifies: the **input-form descriptor** `POST /v1/pipe-io`
 * answers with. A `document` / `image` node marks a file position at any depth,
 * assets are uploaded and rewritten to `pipelex-storage://` in `url`,
 * http(s)/storage references pass through, dedup keys on source identity, and
 * the call is copy-on-write.
 *
 * The fake client records each `pipeIo` request and answers the way the route
 * selects — the requested ref, else the method's entry pipe, else a typed
 * selection `422` — with the selected pipe's descriptor, plus a counting
 * `upload`, so no server or filesystem is involved (except the one path case,
 * which uses a real temp file).
 */

import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  InputForm,
  InputFormField,
  InputFormItem,
  InputFormTopLevelField,
} from "mthds/protocol";
import { prepareInputs } from "../src/prepare-inputs.js";
import { problemDocument } from "./helpers/problems.js";
import type { PrepareCapableClient, PrepareInputsRequest } from "../src/prepare-inputs.js";
import {
  InputPreparationError,
  InvalidInputValueError,
  MethodLoadError,
  RejectedAssetError,
  ApiResponseError,
} from "../src/errors.js";
import type { PipeIORequest, PipeIOResponse, PipeIOValidReport } from "../src/models.js";
import type { UploadGrantInput } from "../src/product-models.js";

// ── Descriptor fixtures ──────────────────────────────────────────────
// One constructor per kind, so a fixture reads as the signature it stands for.

const document = (required = true, extra: Record<string, unknown> = {}): InputFormItem =>
  ({ kind: "document", required, ...extra }) as InputFormItem;
const image = (required = true): InputFormItem => ({ kind: "image", required });
const audio = (required = true, extra: Record<string, unknown> = {}): InputFormItem =>
  ({ kind: "audio", required, ...extra }) as InputFormItem;
const text = (required = true): InputFormItem => ({ kind: "text", required });
const prose = (required = true): InputFormItem => ({ kind: "prose", required });
const unknownKind = (required = true): InputFormItem => ({ kind: "unknown", required });
const object = (fields: InputFormField[], required = true): InputFormItem => ({
  kind: "object",
  required,
  fields,
});
const list = (item: InputFormItem, required = true): InputFormItem => ({
  kind: "list",
  required,
  item,
});

/** A nested field: a node plus the authored name its parent addresses it by. */
function named(name: string, node: InputFormItem): InputFormField {
  return { ...node, name } as InputFormField;
}

/** A top-level field: a named node plus the two pipe-slot facts only this layer carries. */
function topLevel(name: string, node: InputFormItem): InputFormTopLevelField {
  return (
    node.required
      ? { ...node, name, presence: "plain", gating: true }
      : { ...node, name, presence: "optional", gating: false }
  ) as InputFormTopLevelField;
}

/** The descriptor of one pipe, keyed by its qualified ref. */
function form(pipeRef: string, fields: InputFormTopLevelField[]): InputForm {
  return { [pipeRef]: { fields } };
}

// ── The fake client ──────────────────────────────────────────────────

/**
 * The `ApiResponseError` the client raises for a route's non-2xx: a problem document coded `code`,
 * or a bare body when `code` is `undefined`.
 */
function apiError(status: number, code: string | undefined, detail: string): ApiResponseError {
  const body = code === undefined ? { detail } : problemDocument(code, status, { detail });
  return new ApiResponseError(
    `API POST /v1/pipe-io failed (${status}): ${detail}`,
    "http://localhost:8081/v1/pipe-io",
    status,
    "Error",
    JSON.stringify(body),
  );
}

/** The SHA-256 of each one-byte file a test uploads, `[1]` to `[9]`, to the byte it holds. */
const ONE_BYTE_FILES = new Map(
  Array.from({ length: 9 }, (_, index) => [
    createHash("sha256")
      .update(new Uint8Array([index + 1]))
      .digest("hex"),
    index + 1,
  ]),
);

interface FakeClient extends PrepareCapableClient {
  uploadCalls: UploadGrantInput[];
  pipeIoCalls: PipeIORequest[];
}

/** Every field a `PipeIOValidReport` declares beyond the ones a case sets. */
function validReport(overrides: Partial<PipeIOValidReport> = {}): PipeIOValidReport {
  return {
    is_valid: true,
    pipe_ref: "demo.main",
    pipe_io_contracts: {},
    input_form: {},
    output_form: {},
    default_pipe_ref: "demo.main",
    pending_signatures: [],
    is_runnable: true,
    ...overrides,
  };
}

/**
 * A client whose `pipeIo` records its request and selects the way the route does:
 * the requested ref when it names a described pipe, else the method's entry pipe
 * (`defaultPipeRef`, which defaults to the only pipe of a one-pipe method, declared as
 * its `main_pipe`), and a `422` coded `request.pipe_unspecified` when there is neither,
 * or `request.pipe_not_found` for a ref that names no described pipe. It answers with
 * the selected pipe's descriptor alone, keyed by the ref it resolved. Its
 * `upload` counts calls and hands back a deterministic URI.
 */
function makeClient(
  fields: InputFormTopLevelField[] | InputForm,
  overrides: {
    result?: PipeIOResponse;
    error?: unknown;
    defaultPipeRef?: string | null;
    uploadError?: unknown;
  } = {},
): FakeClient {
  const uploadCalls: UploadGrantInput[] = [];
  const pipeIoCalls: PipeIORequest[] = [];
  const inputForm = Array.isArray(fields) ? form("demo.main", fields) : fields;
  const refs = Object.keys(inputForm);
  const defaultPipeRef =
    overrides.defaultPipeRef !== undefined
      ? overrides.defaultPipeRef
      : refs.length === 1
        ? refs[0]!
        : null;
  let counter = 0;
  return {
    uploadCalls,
    pipeIoCalls,
    async pipeIo(request) {
      pipeIoCalls.push(request);
      if (overrides.error !== undefined) throw overrides.error;
      if (overrides.result !== undefined) return overrides.result;
      const selected = request.pipe_ref ?? defaultPipeRef;
      if (selected === null) {
        throw apiError(
          422,
          "request.pipe_unspecified",
          "No `pipe_ref` was given and the closure declares no `main_pipe` — name the pipe explicitly.",
        );
      }
      const descriptor = inputForm[selected];
      if (descriptor === undefined) {
        throw apiError(
          422,
          "request.pipe_not_found",
          `Pipe '${selected}' not found in the submitted closure.`,
        );
      }
      return validReport({
        pipe_ref: selected,
        input_form: { [selected]: descriptor },
        default_pipe_ref: defaultPipeRef,
      });
    },
    async requestUploadGrant(input) {
      if (overrides.uploadError) throw overrides.uploadError;
      counter += 1;
      uploadCalls.push(input);
      // A list's elements upload concurrently, each hashing first, so their grant requests
      // arrive in any order: a one-byte file is named after the byte it holds, which the
      // tests give in the order they expect, and any other file after its arrival.
      const name =
        (input.size === 1 ? ONE_BYTE_FILES.get(input.sha256 ?? "") : undefined) ?? counter;
      return {
        uri: `pipelex-storage://user/assets/${name}.bin`,
        stored: true,
        url: null,
        headers: null,
        expires_at: null,
        max_bytes: 52_428_800,
      };
    },
  };
}

const FILES = { "demo.mthds": 'domain = "demo"' };

// ── The signature call, per selector ─────────────────────────────────

describe("prepareInputs composes one pipeIo call, whatever the selector", () => {
  it("sends the files map verbatim, every entry form and all, with no other key", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const files = {
      "main.mthds": "a",
      "pipes/pipes.mthds": "b",
      "assets/logo.png": { base64: "iVBORw0KGgo=" },
      "data/big.txt": { sha256: "8f".repeat(32), size: 307_200 },
    };

    await prepareInputs(client, { files, inputs: { photo: "https://example.com/p.png" } });

    // No `pipe_ref`, `all_pipes` or `include_files` key: the route selects the entry
    // pipe itself, and one pipe's descriptor is all preparation reads.
    expect(client.pipeIoCalls).toEqual([{ files }]);
  });

  it("hands a directory, a tree or contents to pipeIo as given, which sends it inline or by hash", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const contents = { "main.mthds": 'domain = "demo"', "assets/logo.png": new Uint8Array([1]) };
    const tree = {
      files: [{ path: "main.mthds", size: 15, sha256: "ab".repeat(32) }],
      digest: `sha256:${"cd".repeat(32)}`,
      readFile: () => Promise.resolve(new Uint8Array(0)),
    };

    await prepareInputs(client, { contents, inputs: {} });
    await prepareInputs(client, { tree, inputs: {} });
    await prepareInputs(client, { directory: "methods/demo", inputs: {} });

    expect(client.pipeIoCalls).toEqual([{ contents }, { tree }, { directory: "methods/demo" }]);
  });

  it("sends the dependencies beside the tree", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const dependencies = { "github.com/acme/scoring": { "scoring.mthds": 'domain = "s"' } };

    await prepareInputs(client, { files: FILES, dependencies, inputs: {} });

    expect(client.pipeIoCalls).toEqual([{ files: FILES, dependencies }]);
  });

  it("passes a method_ref straight through, beside the qualified pipe_ref", async () => {
    const client = makeClient([topLevel("photo", image())]);

    await prepareInputs(client, {
      method_ref: "github.com/Pipelex/methods/documents@v0.1.0",
      pipe_ref: "demo.main",
      inputs: {},
    });

    expect(client.pipeIoCalls).toEqual([
      { method_ref: "github.com/Pipelex/methods/documents@v0.1.0", pipe_ref: "demo.main" },
    ]);
  });

  it("passes a method_id straight through — never expanded here", async () => {
    const client = makeClient([topLevel("photo", image())]);

    await prepareInputs(client, { method_id: "mt_abc123", inputs: {} });

    expect(client.pipeIoCalls).toEqual([{ method_id: "mt_abc123" }]);
  });

  it("sends the selector trimmed, and a blank pipe_ref as no pipe_ref at all", async () => {
    const client = makeClient([topLevel("photo", image())]);

    await prepareInputs(client, { method_id: "  mt_abc123 ", pipe_ref: "   ", inputs: {} });

    expect(client.pipeIoCalls).toEqual([{ method_id: "mt_abc123" }]);
  });
});

// ── The behavior matrix, on the descriptor ───────────────────────────

describe("prepareInputs", () => {
  const tempDirs: string[] = [];
  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("uploads a top-level Image scalar given as bytes and rewrites url to a storage URI", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: new Uint8Array([1, 2, 3]) },
    });

    expect(prepared.inputs).toEqual({ photo: { url: "pipelex-storage://user/assets/1.bin" } });
    expect(prepared.uploads).toHaveLength(1);
    expect(prepared.uploads[0]?.uri).toBe("pipelex-storage://user/assets/1.bin");
    expect(client.uploadCalls).toHaveLength(1);
  });

  it("passes an http(s) URL through unchanged with no upload", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: "https://example.com/real.png" },
    });

    expect(prepared.inputs).toEqual({ photo: { url: "https://example.com/real.png" } });
    expect(prepared.uploads).toHaveLength(0);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("passes an existing pipelex-storage:// URI through unchanged", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: "pipelex-storage://user/assets/already.png" },
    });

    expect(prepared.inputs).toEqual({
      photo: { url: "pipelex-storage://user/assets/already.png" },
    });
    expect(prepared.uploads).toHaveLength(0);
  });

  it("decodes and uploads a data: URL", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: "data:image/png;base64,AQIDBA==" },
    });

    expect(prepared.inputs).toEqual({ photo: { url: "pipelex-storage://user/assets/1.bin" } });
    expect(client.uploadCalls).toHaveLength(1);
    expect(client.uploadCalls[0]?.content_type).toBe("image/png");
    expect(client.uploadCalls[0]?.size).toBe(4);
    expect(client.uploadCalls[0]?.sha256).toBe(
      createHash("sha256").update(Buffer.from("AQIDBA==", "base64")).digest("hex"),
    );
  });

  it("uploads each element of a declared-multiple Document input", async () => {
    const client = makeClient([topLevel("exhibits", list(document()))]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { exhibits: [new Uint8Array([1]), new Uint8Array([2])] },
    });

    expect(prepared.inputs).toEqual({
      exhibits: [
        { url: "pipelex-storage://user/assets/1.bin" },
        { url: "pipelex-storage://user/assets/2.bin" },
      ],
    });
    expect(prepared.uploads).toHaveLength(2);
  });

  it("leaves a Text input untouched even when it looks like a path", async () => {
    const client = makeClient([topLevel("question", text())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { question: "notes/summary.txt" },
    });

    expect(prepared.inputs).toEqual({ question: "notes/summary.txt" });
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("uploads only the nested Image field of a structured input, leaving siblings untouched", async () => {
    const client = makeClient([
      topLevel("dossier", object([named("title", text()), named("cover", image())])),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { dossier: { title: "Q3 report", cover: new Uint8Array([7, 7]) } },
    });

    expect(prepared.inputs).toEqual({
      dossier: { title: "Q3 report", cover: { url: "pipelex-storage://user/assets/1.bin" } },
    });
    expect(prepared.uploads).toHaveLength(1);
  });

  it("copies through the keys of a structured input the descriptor does not name", async () => {
    const client = makeClient([topLevel("dossier", object([named("cover", image())]))]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { dossier: { cover: "https://example.com/c.png", note: "kept" } },
    });

    expect(prepared.inputs).toEqual({
      dossier: { cover: { url: "https://example.com/c.png" }, note: "kept" },
    });
  });

  it("does not mistake an inherited prototype member for a caller-supplied field", async () => {
    const client = makeClient([
      topLevel("dossier", object([named("title", text()), named("constructor", image())])),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { dossier: { title: "Q3 report" } },
    });

    expect(prepared.inputs).toEqual({ dossier: { title: "Q3 report" } });
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("dedups by source identity: the same bytes object uploads once", async () => {
    const client = makeClient([topLevel("exhibits", list(document()))]);
    const shared = new Uint8Array([9, 9, 9]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { exhibits: [shared, shared] },
    });

    expect(client.uploadCalls).toHaveLength(1);
    const [first, second] = prepared.inputs.exhibits as { url: string }[];
    expect(first!.url).toBe(second!.url);
  });

  it("is copy-on-write: the caller's inputs object is not mutated", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const original = { photo: new Uint8Array([1, 2, 3]) };

    await prepareInputs(client, { files: FILES, inputs: original });

    expect(original.photo).toBeInstanceOf(Uint8Array);
  });

  it("passes through an input the descriptor does not declare", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: "https://example.com/p.png", stray: "left alone" },
    });

    expect(prepared.inputs.stray).toBe("left alone");
  });

  it("uploads a real local path at a top-level Image input (Node path branch)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "plx-prepare-"));
    tempDirs.push(dir);
    const path = join(dir, "shot.png");
    await writeFile(path, new Uint8Array([1, 2, 3, 4]));
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, { files: FILES, inputs: { photo: path } });

    expect(prepared.inputs).toEqual({ photo: { url: "pipelex-storage://user/assets/1.bin" } });
    expect(client.uploadCalls[0]?.content_type).toBe("image/png");
  });

  it("throws InputPreparationError for an unrecognized value at a file position", async () => {
    const client = makeClient([topLevel("photo", image())]);

    // A plain object that is neither a canonical `{url}` content nor bytes — a realistic
    // caller typo — must surface as a typed error, not a raw TypeError from byte extraction.
    await expect(
      prepareInputs(client, {
        files: FILES,
        inputs: { photo: { mimeType: "image/png", bytes: [1, 2, 3] } },
      }),
    ).rejects.toBeInstanceOf(InvalidInputValueError);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it.each([
    ["a number", 42],
    ["a boolean", true],
    ["null", null],
  ])(
    "throws InvalidInputValueError, the inputs' fault, for %s at a file input",
    async (_, value) => {
      const client = makeClient([topLevel("photo", image())]);

      const err = await prepareInputs(client, { files: FILES, inputs: { photo: value } }).catch(
        (e: unknown) => e,
      );

      expect(err).toBeInstanceOf(InvalidInputValueError);
      expect(err).not.toBeInstanceOf(MethodLoadError);
      expect((err as InvalidInputValueError).code).toBe("input.invalid");
      expect((err as InvalidInputValueError).problem).toMatchObject({
        domain: "input",
        retry: "no",
      });
      expect(client.uploadCalls).toHaveLength(0);
    },
  );

  it("throws InputPreparationError for a malformed data URL instead of a raw decode error", async () => {
    const client = makeClient([topLevel("photo", image())]);

    // Malformed percent-encoding — `decodeURIComponent` would otherwise throw a raw URIError
    // that escapes the typed preparation-error contract.
    await expect(
      prepareInputs(client, { files: FILES, inputs: { photo: "data:text/plain,%ZZ" } }),
    ).rejects.toBeInstanceOf(InvalidInputValueError);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("throws InputPreparationError for a malformed base64 data URL instead of silently uploading truncated bytes", async () => {
    const client = makeClient([topLevel("photo", image())]);

    // Node's `Buffer.from(x, "base64")` is lenient: it silently drops invalid characters and
    // returns truncated/empty bytes, so a malformed base64 payload would upload corrupt content
    // instead of failing the preparation contract. Both runtimes must reject it via `atob`.
    await expect(
      prepareInputs(client, { files: FILES, inputs: { photo: "data:image/png;base64,%%%%" } }),
    ).rejects.toBeInstanceOf(InvalidInputValueError);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("surfaces a rejected-asset error before returning (413 during upload)", async () => {
    const client = makeClient([topLevel("photo", image())], {
      uploadError: new ApiResponseError(
        "HTTP 413",
        "https://api.pipelex.com/v1/upload/grant",
        413,
        "Payload Too Large",
        "too big",
      ),
    });

    await expect(
      prepareInputs(client, { files: FILES, inputs: { photo: new Uint8Array([1]) } }),
    ).rejects.toBeInstanceOf(RejectedAssetError);
  });
});

// ── An invalid value names its input (L-261012-a1ce83) ──────────────

describe("prepareInputs names the input holding a value that cannot be a file", () => {
  /** A descriptor with a file at the top level, in a nested field and in a list. */
  const positions = [
    topLevel("photo", image()),
    topLevel("dossier", object([named("cover", image()), named("attachments", list(document()))])),
  ];

  /** Run a preparation that must fail with an `InvalidInputValueError`, and hand it back. */
  async function invalidValue(
    client: FakeClient,
    inputs: Record<string, unknown>,
  ): Promise<InvalidInputValueError> {
    const err = await prepareInputs(client, { files: FILES, inputs }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidInputValueError);
    return err as InvalidInputValueError;
  }

  it.each([
    ["at the top level", { photo: 42 }, "photo", "photo"],
    ["in a nested field", { dossier: { cover: 42 } }, "dossier", "dossier.cover"],
    [
      "in a list",
      { dossier: { attachments: ["https://a/x.pdf", 42] } },
      "dossier",
      "dossier.attachments[1]",
    ],
    [
      "inside an explicit envelope",
      { photo: { concept: "native.Image", content: 42 } },
      "photo",
      "photo",
    ],
  ])(
    "names the input and the path of a value no file input takes %s",
    async (_, inputs, inputName, inputPath) => {
      const client = makeClient(positions);

      const err = await invalidValue(client, inputs);

      expect(err.inputName).toBe(inputName);
      expect(err.inputPath).toBe(inputPath);
      expect(err.message).toBe(
        `Input "${inputPath}" holds a number, which no file input takes: pass a local path, bytes ` +
          "(a Blob, File, ArrayBuffer or Uint8Array), a data: URL, an http(s) URL or a " +
          "pipelex-storage:// reference, bare or as the url of {url} content.",
      );
      expect(client.uploadCalls).toHaveLength(0);
    },
  );

  it.each([
    ["a number", 42],
    ["a boolean", true],
    ["null", null],
    ["undefined", undefined],
    ["an array", [1, 2]],
    ['an object with no "url" key', { mimeType: "image/png" }],
    ["an object that is neither bytes nor {url} content", new Date(0)],
    ["{url} content whose url is a number", { url: 42 }],
    ["{url} content whose url is {url} content", { url: { url: "https://a/x.png" } }],
  ])("describes %s by its kind", async (described, value) => {
    const client = makeClient(positions);

    const err = await invalidValue(client, { photo: value });

    expect(err.message).toMatch(new RegExp(`^Input "photo" holds ${escapeRegExp(described)}, `));
  });

  it("leaves the caller's data out of the message", async () => {
    const client = makeClient(positions);

    const err = await invalidValue(client, {
      photo: { filename: "contract-acme.pdf", token: "s3cr3t" },
    });

    expect(err.message).not.toContain("contract-acme");
    expect(err.message).not.toContain("s3cr3t");
  });

  it.each([
    ["no comma separator", "data:image/png;base64"],
    ["invalid base64", "data:image/png;base64,%%%%"],
    ["invalid percent-encoding", "data:text/plain,%ZZ"],
  ])(
    "names the position of a malformed data URL (%s), and quotes none of it",
    async (reason, dataUrl) => {
      const client = makeClient(positions);

      const err = await invalidValue(client, { dossier: { attachments: [dataUrl] } });

      expect(err.inputName).toBe("dossier");
      expect(err.inputPath).toBe("dossier.attachments[0]");
      expect(err.message).toBe(
        `Input "dossier.attachments[0]" holds a malformed data URL (${reason}).`,
      );
      expect(err.message).not.toContain("data:");
      expect(err.message).not.toContain("image/png");
      expect(err.message).not.toContain("text/plain");
      expect(client.uploadCalls).toHaveLength(0);
    },
  );

  it.each([
    ["a value no file input takes", 42],
    ["a malformed data URL", "data:image/png;base64"],
  ])("reports the first position of %s met twice in one list", async (_, value) => {
    const client = makeClient(positions);

    const err = await invalidValue(client, {
      dossier: { attachments: ["https://a/x.pdf", value, value] },
    });

    expect(err.inputPath).toBe("dossier.attachments[1]");
  });
});

/** `text` with every character a regular expression gives a meaning to escaped. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ── The two misclassifications the descriptor fixes (L-260826-ddd843) ──

describe("prepareInputs classifies from the descriptor, not the value's shape", () => {
  it("uploads an OPTIONAL nested file field when the caller supplies one", async () => {
    // The required-only inputs template never rendered an optional nested field, so
    // its file position was invisible and the caller's local path travelled to the
    // runner as a literal string. The descriptor states `required: false` and the
    // walk enters it all the same.
    const client = makeClient([
      topLevel("dossier", object([named("body", prose()), named("attachment", document(false))])),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { dossier: { body: "the note", attachment: new Uint8Array([1]) } },
    });

    expect(prepared.inputs).toEqual({
      dossier: { body: "the note", attachment: { url: "pipelex-storage://user/assets/1.bin" } },
    });
    expect(prepared.uploads).toHaveLength(1);
  });

  it("leaves a text field merely NAMED url untouched, path-like value and all", async () => {
    // The template marked a file position by rendering `{url: …}`, which a field
    // named `url` produced whatever its concept — so a text value that looked like a
    // path was read off the caller's disk and uploaded. `kind: "text"` ends that.
    const client = makeClient([
      topLevel("link", object([named("url", text()), named("label", text())])),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { link: { url: "notes/summary.txt", label: "Summary" } },
    });

    expect(prepared.inputs).toEqual({ link: { url: "notes/summary.txt", label: "Summary" } });
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("treats a refining concept as the file it refines, stated by the descriptor", async () => {
    const client = makeClient([
      topLevel(
        "exhibit",
        document(true, { concept_ref: "legal.Exhibit", refines: ["native.Document"] }),
      ),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { exhibit: new Uint8Array([1, 2]) },
    });

    expect(prepared.inputs).toEqual({ exhibit: { url: "pipelex-storage://user/assets/1.bin" } });
  });

  it("uploads an image nested inside a list of structured elements, per element", async () => {
    const client = makeClient([
      topLevel("slides", list(object([named("shot", image()), named("caption", text())]))),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: {
        slides: [
          { shot: new Uint8Array([1]), caption: "one" },
          { shot: new Uint8Array([2]), caption: "two" },
        ],
      },
    });

    expect(prepared.inputs).toEqual({
      slides: [
        { shot: { url: "pipelex-storage://user/assets/1.bin" }, caption: "one" },
        { shot: { url: "pipelex-storage://user/assets/2.bin" }, caption: "two" },
      ],
    });
    expect(prepared.uploads).toHaveLength(2);
  });

  it("does not path-interpret a bare string at an unknown (Dynamic) input", async () => {
    const client = makeClient([topLevel("freeform", unknownKind())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { freeform: "just some text that resembles/a/path" },
    });

    expect(prepared.inputs).toEqual({ freeform: "just some text that resembles/a/path" });
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("leaves a canonical file dict nested inside an unknown input alone — no upload", async () => {
    // DELIBERATE CHANGE from the template walk, which uploaded this by value shape.
    // `unknown` is the standard's escape hatch for a Dynamic / Composite input: the
    // signature declares no file there, and uploading on the strength of a `url` key
    // is exactly the guess this helper stopped making. Such a caller uploads with
    // `uploadFile` first and passes the storage URI — what `docs/input-preparation.md`
    // has always said.
    const client = makeClient([topLevel("data", unknownKind())]);
    const value = { text: "hi", images: [{ url: "/local/photo.png" }] };

    const prepared = await prepareInputs(client, { files: FILES, inputs: { data: value } });

    expect(prepared.inputs).toEqual({ data: value });
    expect(client.uploadCalls).toHaveLength(0);
  });
});

// ── Audio ────────────────────────────────────────────────────────────

describe("prepareInputs at an audio input", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it.each([
    ["call.m4a", "audio/mp4"],
    ["call.mp3", "audio/mpeg"],
    ["call.wav", "audio/wav"],
    ["call.ogg", "audio/ogg"],
  ])(
    "uploads a local %s as %s and rewrites the input to its storage URI",
    async (filename, contentType) => {
      const dir = await mkdtemp(join(tmpdir(), "plx-prepare-"));
      tempDirs.push(dir);
      const path = join(dir, filename);
      await writeFile(path, new Uint8Array([1, 2, 3, 4]));
      const client = makeClient([topLevel("recording", audio())]);

      const prepared = await prepareInputs(client, {
        files: FILES,
        inputs: { recording: path },
      });

      expect(prepared.inputs).toEqual({
        recording: { url: "pipelex-storage://user/assets/1.bin" },
      });
      expect(client.uploadCalls).toHaveLength(1);
      expect(client.uploadCalls[0]?.filename).toBe(filename);
      expect(client.uploadCalls[0]?.content_type).toBe(contentType);
      expect(prepared.uploads[0]?.contentType).toBe(contentType);
    },
  );

  it("uploads a data: URL recording under the type it declares", async () => {
    const client = makeClient([topLevel("recording", audio())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { recording: "data:audio/ogg;base64,AQIDBA==" },
    });

    expect(prepared.inputs).toEqual({ recording: { url: "pipelex-storage://user/assets/1.bin" } });
    expect(client.uploadCalls[0]?.content_type).toBe("audio/ogg");
  });

  it("passes an https recording through and keeps the content's other keys", async () => {
    const client = makeClient([topLevel("recording", audio())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { recording: { url: "https://example.com/call.mp3", title: "Monday call" } },
    });

    expect(prepared.inputs).toEqual({
      recording: { url: "https://example.com/call.mp3", title: "Monday call" },
    });
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("uploads each recording of a list, and one nested in a structured input", async () => {
    const client = makeClient([
      topLevel("calls", list(audio())),
      topLevel("meeting", object([named("recording", audio(false)), named("title", text())])),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: {
        calls: [new Uint8Array([1]), new Uint8Array([2])],
        meeting: { recording: new Uint8Array([3]), title: "Weekly" },
      },
    });

    expect(prepared.inputs).toEqual({
      calls: [
        { url: "pipelex-storage://user/assets/1.bin" },
        { url: "pipelex-storage://user/assets/2.bin" },
      ],
      meeting: { recording: { url: "pipelex-storage://user/assets/3.bin" }, title: "Weekly" },
    });
    expect(client.uploadCalls).toHaveLength(3);
  });

  it("treats a concept refining native.Audio as the recording it refines", async () => {
    const client = makeClient([
      topLevel(
        "voicemail",
        audio(true, { concept_ref: "support.Voicemail", refines: ["native.Audio"] }),
      ),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { voicemail: { concept: "support.Voicemail", content: new Uint8Array([1]) } },
    });

    expect(prepared.inputs).toEqual({
      voicemail: {
        concept: "support.Voicemail",
        content: { url: "pipelex-storage://user/assets/1.bin" },
      },
    });
  });
});

// ── The explicit envelope ────────────────────────────────────────────

describe("prepareInputs with the explicit { concept, content } envelope", () => {
  // The caller may hand back a `{ concept, content }` envelope per input.
  // Preparation unwraps `.content`, walks it against the same descriptor node,
  // then re-wraps — preserving the concept annotation for the run.

  it("uploads an envelope Image whose content is bytes and re-wraps the rewritten content", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: { concept: "demo.Photo", content: new Uint8Array([1, 2, 3]) } },
    });

    expect(prepared.inputs).toEqual({
      photo: { concept: "demo.Photo", content: { url: "pipelex-storage://user/assets/1.bin" } },
    });
    expect(prepared.uploads).toHaveLength(1);
    expect(client.uploadCalls).toHaveLength(1);
  });

  it("passes an envelope http(s) URL through unchanged with no upload", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: {
        photo: { concept: "demo.Photo", content: { url: "https://example.com/real.png" } },
      },
    });

    expect(prepared.inputs).toEqual({
      photo: { concept: "demo.Photo", content: { url: "https://example.com/real.png" } },
    });
    expect(prepared.uploads).toHaveLength(0);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("passes an envelope with an existing pipelex-storage:// URI through unchanged", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: {
        photo: {
          concept: "demo.Photo",
          content: { url: "pipelex-storage://user/assets/already.png" },
        },
      },
    });

    expect(prepared.inputs).toEqual({
      photo: {
        concept: "demo.Photo",
        content: { url: "pipelex-storage://user/assets/already.png" },
      },
    });
    expect(prepared.uploads).toHaveLength(0);
  });

  it("decodes and uploads an envelope data: URL", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: { concept: "demo.Photo", content: "data:image/png;base64,AQIDBA==" } },
    });

    expect(prepared.inputs).toEqual({
      photo: { concept: "demo.Photo", content: { url: "pipelex-storage://user/assets/1.bin" } },
    });
    expect(client.uploadCalls).toHaveLength(1);
    expect(client.uploadCalls[0]?.content_type).toBe("image/png");
  });

  it("leaves an envelope Text input untouched — no upload", async () => {
    const client = makeClient([topLevel("question", text())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { question: { concept: "native.Text", content: "What is in the photo?" } },
    });

    expect(prepared.inputs).toEqual({
      question: { concept: "native.Text", content: "What is in the photo?" },
    });
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("uploads each element of an envelope list-of-Documents and re-wraps the list", async () => {
    const client = makeClient([topLevel("exhibits", list(document()))]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: {
        exhibits: { concept: "demo.Exhibit", content: [new Uint8Array([1]), new Uint8Array([2])] },
      },
    });

    expect(prepared.inputs).toEqual({
      exhibits: {
        concept: "demo.Exhibit",
        content: [
          { url: "pipelex-storage://user/assets/1.bin" },
          { url: "pipelex-storage://user/assets/2.bin" },
        ],
      },
    });
    expect(prepared.uploads).toHaveLength(2);
  });

  it("uploads a list's elements one after another, so no upload shares the link with another", async () => {
    const client = makeClient([topLevel("exhibits", list(document()))]);
    const upload = client.requestUploadGrant.bind(client);
    let inFlight = 0;
    let mostAtOnce = 0;
    client.requestUploadGrant = async (request) => {
      inFlight += 1;
      mostAtOnce = Math.max(mostAtOnce, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      try {
        return await upload(request);
      } finally {
        inFlight -= 1;
      }
    };

    await prepareInputs(client, {
      files: FILES,
      inputs: {
        exhibits: {
          concept: "demo.Exhibit",
          content: [new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])],
        },
      },
    });

    expect(client.uploadCalls).toHaveLength(3);
    expect(mostAtOnce).toBe(1);
  });

  it("uploads only the nested Image field of an envelope structured content, leaving siblings untouched", async () => {
    const client = makeClient([
      topLevel("dossier", object([named("title", text()), named("cover", image())])),
    ]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: {
        dossier: {
          concept: "demo.Dossier",
          content: { title: "Q3 report", cover: new Uint8Array([7, 7]) },
        },
      },
    });

    expect(prepared.inputs).toEqual({
      dossier: {
        concept: "demo.Dossier",
        content: { title: "Q3 report", cover: { url: "pipelex-storage://user/assets/1.bin" } },
      },
    });
    expect(prepared.uploads).toHaveLength(1);
  });

  it("handles a mix of compact and envelope inputs in one call", async () => {
    const client = makeClient([topLevel("photo", image()), topLevel("question", text())]);

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: {
        photo: { concept: "demo.Photo", content: new Uint8Array([1, 2, 3]) },
        question: "What is in the photo?",
      },
    });

    expect(prepared.inputs).toEqual({
      photo: { concept: "demo.Photo", content: { url: "pipelex-storage://user/assets/1.bin" } },
      question: "What is in the photo?",
    });
    expect(prepared.uploads).toHaveLength(1);
  });

  it("is copy-on-write: neither the caller's envelope nor its inner content is mutated", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const bytes = new Uint8Array([1, 2, 3]);
    const original = { photo: { concept: "demo.Photo", content: bytes } };

    await prepareInputs(client, { files: FILES, inputs: original });

    expect(original.photo.content).toBe(bytes);
    expect(original.photo).toEqual({ concept: "demo.Photo", content: bytes });
  });

  it("produces the same rewritten content as the compact call, plus the concept wrapper", async () => {
    const fields = [topLevel("photo", image())];

    const compact = await prepareInputs(makeClient(fields), {
      files: FILES,
      inputs: { photo: "https://example.com/real.png" },
    });
    const envelope = await prepareInputs(makeClient(fields), {
      files: FILES,
      inputs: {
        photo: { concept: "demo.Photo", content: { url: "https://example.com/real.png" } },
      },
    });

    expect((envelope.inputs.photo as { content: unknown }).content).toEqual(compact.inputs.photo);
    expect(envelope.uploads).toEqual(compact.uploads);
  });
});

// ── Pipe selection ───────────────────────────────────────────────────

describe("prepareInputs pipe selection", () => {
  /** Two pipes, each declaring one image input under a name only it carries. */
  const TWO_PIPES: InputForm = {
    ...form("demo.first", [topLevel("first_only", image())]),
    ...form("demo.second", [topLevel("second_only", image())]),
  };

  it("sends an explicit qualified pipe_ref and walks the pipe the route selected", async () => {
    const client = makeClient(TWO_PIPES);

    const prepared = await prepareInputs(client, {
      files: FILES,
      pipe_ref: "demo.second",
      inputs: { first_only: new Uint8Array([1]), second_only: new Uint8Array([2]) },
    });

    expect(client.pipeIoCalls[0]!.pipe_ref).toBe("demo.second");
    // Only `second_only` is declared by `demo.second`; `first_only` passes through.
    expect(prepared.uploads).toHaveLength(1);
    expect(prepared.inputs.first_only).toBeInstanceOf(Uint8Array);
  });

  it("walks the method's entry pipe the route resolved when no pipe_ref is given", async () => {
    // The route's choice — the manifest's `main_pipe`, or, in a method with no manifest, the
    // one `main_pipe` its bundles declare — is the answer. Preparation derives no default of
    // its own.
    const client = makeClient(TWO_PIPES, { defaultPipeRef: "demo.second" });

    const prepared = await prepareInputs(client, {
      method_ref: "github.com/Pipelex/methods/documents",
      inputs: { first_only: new Uint8Array([1]), second_only: new Uint8Array([2]) },
    });

    expect(client.pipeIoCalls[0]).not.toHaveProperty("pipe_ref");
    expect(prepared.uploads).toHaveLength(1);
    expect(prepared.inputs.first_only).toBeInstanceOf(Uint8Array);
  });

  it("walks the ref the route answered with, not the one the request spelled", async () => {
    // A qualified request resolves to itself; the answer's `pipe_ref` is still what
    // keys the descriptor, so preparation reads it rather than the request's spelling.
    const client = makeClient([], {
      result: validReport({
        pipe_ref: "demo.second",
        input_form: form("demo.second", [topLevel("second_only", image())]),
      }),
    });

    const prepared = await prepareInputs(client, {
      files: FILES,
      pipe_ref: "demo.second",
      inputs: { second_only: new Uint8Array([2]) },
    });

    expect(prepared.uploads).toHaveLength(1);
  });

  it("refuses a bare pipe_code before any request", async () => {
    const client = makeClient(TWO_PIPES);

    const failure = prepareInputs(client, { files: FILES, pipe_ref: "second", inputs: {} });

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/qualified/);
    await expect(failure).rejects.toThrow(/"second"/);
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  // Pins the decision, not a regression: an `alias->domain.pipe_code` ref names a
  // DEPENDENCY package's pipe, and preparation covers the method's own pipes — the
  // crate routes do not load an address-based dependency at all. The run route takes
  // such a ref; preparation refuses it, and that asymmetry is deliberate.
  it("refuses an alias-qualified pipe_ref before any request", async () => {
    const client = makeClient(TWO_PIPES);

    const failure = prepareInputs(client, {
      files: FILES,
      pipe_ref: "vendor->demo.second",
      inputs: {},
    });

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/dependency package/);
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it("turns the route's refusal of an unknown pipe_ref into an InputPreparationError", async () => {
    const client = makeClient(TWO_PIPES);

    const failure = prepareInputs(client, {
      files: FILES,
      pipe_ref: "demo.absent",
      inputs: { first_only: new Uint8Array([1]) },
    });

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/Pipe 'demo\.absent' not found/);
    const error = await failure.catch((caught: unknown) => caught);
    expect((error as InputPreparationError).cause).toBeInstanceOf(ApiResponseError);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("turns the route's refusal for want of an entry pipe into an InputPreparationError", async () => {
    // One pipe and no `main_pipe`: the run route has no single-pipe fallback, so a
    // selector-less run is refused, and the route refuses the selection the same way.
    const client = makeClient([topLevel("photo", image())], { defaultPipeRef: null });

    const failure = prepareInputs(client, { files: FILES, inputs: { photo: new Uint8Array([1]) } });

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/declares no `main_pipe`/);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("turns an ambiguous selection into an InputPreparationError carrying the server's candidates", async () => {
    // The route refuses a bare code that several domains define this way. Preparation refuses a
    // bare code itself, before any request, and still reads the code as a refused selection.
    const detail =
      "The pipe code 'main' matches pipes in several domains (alpha.main, beta.main) — " +
      "name the pipe by its qualified ref.";
    const client = makeClient(TWO_PIPES, {
      error: apiError(422, "request.pipe_ambiguous", detail),
    });

    const failure = prepareInputs(client, { files: FILES, inputs: {} });

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/alpha\.main, beta\.main/);
  });

  it("refuses an answer whose input_form does not describe the pipe it selected", async () => {
    // One answer, one pipe: a selected ref the descriptor does not key is the answer
    // contradicting itself, and walking any other pipe would prepare the wrong signature.
    const client = makeClient([], {
      result: validReport({
        pipe_ref: "demo.gone",
        input_form: form("demo.first", [topLevel("first_only", image())]),
      }),
    });

    const failure = prepareInputs(client, { files: FILES, inputs: {} });

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/demo\.gone/);
    await expect(failure).rejects.toThrow(/demo\.first/);
  });

  it("refuses an answer that selected no pipe", async () => {
    // Only `all_pipes` answers a null `pipe_ref`, and preparation never asks for it —
    // so a null here is a server out of contract, not a default to invent.
    const client = makeClient([], {
      result: validReport({
        pipe_ref: null,
        input_form: form("demo.first", [topLevel("first_only", image())]),
      }),
    });

    const failure = prepareInputs(client, { files: FILES, inputs: {} });

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/no pipe/);
  });
});

// ── Verdicts, selectors, and errors ──────────────────────────────────

describe("prepareInputs and the caller's signal", () => {
  it("starts no upload once the signal aborted while the pipe I/O request was in flight", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const controller = new AbortController();
    const answer = client.pipeIo.bind(client);
    client.pipeIo = async (request) => {
      const result = await answer(request);
      controller.abort();
      return result;
    };

    const failure = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: new Uint8Array([1]) },
      signal: controller.signal,
    }).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(DOMException);
    expect(failure).toBe(controller.signal.reason);
    expect(client.pipeIoCalls).toHaveLength(1);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("starts no further upload once the signal aborted during one", async () => {
    const client = makeClient([topLevel("first", image()), topLevel("second", image())]);
    const controller = new AbortController();
    const upload = client.requestUploadGrant.bind(client);
    client.requestUploadGrant = async (request) => {
      const result = await upload(request);
      controller.abort();
      return result;
    };

    const failure = await prepareInputs(client, {
      files: FILES,
      inputs: { first: new Uint8Array([1]), second: new Uint8Array([2]) },
      signal: controller.signal,
    }).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(DOMException);
    expect(failure).toBe(controller.signal.reason);
    expect(client.uploadCalls).toHaveLength(1);
  });

  it("uploads nothing once the signal aborted while a file's bytes were read", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const controller = new AbortController();
    // A Blob whose read outlasts the caller's patience: the abort lands while its bytes are read.
    const slow = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    const read = slow.arrayBuffer.bind(slow);
    slow.arrayBuffer = async () => {
      const bytes = await read();
      controller.abort();
      return bytes;
    };

    const failure = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: slow },
      signal: controller.signal,
    }).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(DOMException);
    expect(failure).toBe(controller.signal.reason);
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("sends nothing when the signal had aborted before the call", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const controller = new AbortController();
    controller.abort();

    const failure = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: new Uint8Array([1]) },
      signal: controller.signal,
    }).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(DOMException);
    expect(failure).toBe(controller.signal.reason);
    expect(client.pipeIoCalls).toHaveLength(0);
  });
});

describe("prepareInputs verdicts and guards", () => {
  it("throws MethodLoadError, carrying the answer's items, when the closure does not resolve", async () => {
    const client = makeClient([], {
      result: {
        is_valid: false,
        message: "MTHDS library could not be resolved",
        errors: [
          {
            code: "method.pipe_type_invalid",
            detail: "unknown pipe type",
            location: { file: "a.mthds" },
          },
          { code: "method.concept_unresolved", detail: "unknown concept" },
        ],
      },
    });

    const err = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: new Uint8Array([1]) },
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(MethodLoadError);
    expect(err).toBeInstanceOf(InputPreparationError);
    expect(err).not.toBeInstanceOf(InvalidInputValueError);
    expect((err as Error).message).toMatch(/unknown pipe type/);
    const load = err as MethodLoadError;
    expect(load.code).toBe("method.invalid");
    expect(load.problem.errors).toEqual([
      {
        code: "method.pipe_type_invalid",
        detail: "unknown pipe type",
        location: { file: "a.mthds" },
      },
      { code: "method.concept_unresolved", detail: "unknown concept" },
    ]);
    expect(load.serverMessage).toBe("MTHDS library could not be resolved");
  });

  it("keeps only the items of a failed load that carry a string code and detail", async () => {
    const client = makeClient([], {
      result: {
        is_valid: false,
        errors: [
          "oops",
          { detail: "no code" },
          { code: "method.syntax", detail: "kept", location: "not a location" },
        ],
      } as unknown as PipeIOResponse,
    });

    const err = await prepareInputs(client, { files: FILES, inputs: {} }).catch((e: unknown) => e);

    // A malformed member is left out of its item rather than costing the caller the fault.
    expect((err as MethodLoadError).problem.errors).toEqual([
      { code: "method.syntax", detail: "kept" },
    ]);
    expect((err as MethodLoadError).serverMessage).toBeUndefined();
  });

  it.each([
    ["no errors", { is_valid: false, message: "bad" }],
    ["a null errors", { is_valid: false, message: "bad", errors: null }],
    ["an empty errors", { is_valid: false, message: "bad", errors: [] }],
    ["a first item that is not an object", { is_valid: false, message: "bad", errors: ["oops"] }],
  ])("reads an invalid answer with %s by its own message", async (_, result) => {
    const client = makeClient([], { result: result as unknown as PipeIOResponse });

    const err = await prepareInputs(client, { files: FILES, inputs: {} }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(InputPreparationError);
    expect((err as Error).message).toBe(
      "Cannot prepare inputs: the method signature did not resolve — bad",
    );
    // The closure does not load: the method must change.
    expect((err as InputPreparationError).code).toBe("method.invalid");
    expect((err as InputPreparationError).problem.errors).toBeUndefined();
  });

  it("still fails an invalid answer that gives no reason at all", async () => {
    const client = makeClient([], {
      result: { is_valid: false, errors: null } as unknown as PipeIOResponse,
    });

    await expect(prepareInputs(client, { files: FILES, inputs: {} })).rejects.toThrow(
      "the method signature did not resolve — the answer gives no reason",
    );
  });

  it.each([
    ["no is_valid at all", {}],
    ["a null is_valid", { is_valid: null, message: "bad" }],
    ["a string is_valid", { is_valid: "false", message: "bad" }],
  ])(
    "refuses a pipe I/O answer with %s as a broken contract, not the caller's",
    async (_, result) => {
      const client = makeClient([], { result: result as unknown as PipeIOResponse });

      const err = await prepareInputs(client, {
        files: FILES,
        inputs: { photo: new Uint8Array([1]) },
      }).catch((e: unknown) => e);

      expect(err).toBeInstanceOf(InputPreparationError);
      expect((err as Error).message).toMatch(/carries no boolean `is_valid`/);
      // The route broke its own contract, which no change to the request fixes.
      expect((err as InputPreparationError).code).toBe("client.response_unreadable");
      expect((err as InputPreparationError).problem).toMatchObject({
        domain: "runtime",
        retry: "no",
      });
      expect(client.uploadCalls).toHaveLength(0);
    },
  );

  it("prepares a pipe whose method still has a pending signature elsewhere", async () => {
    // Preparation needs the pipe's DECLARED inputs; whether the method runs is the
    // run's verdict. The route reports runnability beside the form and refuses nothing.
    const client = makeClient([], {
      result: validReport({
        input_form: form("demo.main", [topLevel("photo", image())]),
        pending_signatures: ["demo.later"],
        is_runnable: false,
      }),
    });

    const prepared = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: new Uint8Array([1]) },
    });

    expect(prepared.uploads).toHaveLength(1);
  });

  it("propagates a request-shape 422 unchanged — only a selection refusal is reclassified", async () => {
    // A package with no `.mthds` file, an over-limit file, a stored method with no
    // source: every such 422 carries a code of its own and stays an `ApiResponseError`,
    // since nothing about the pipe selection failed.
    const shapeError = apiError(
      422,
      "method.package_invalid",
      "Method package 'github.com/o/r' contains no .mthds file.",
    );
    const client = makeClient([topLevel("photo", image())], { error: shapeError });

    await expect(prepareInputs(client, { method_ref: "github.com/o/r", inputs: {} })).rejects.toBe(
      shapeError,
    );
  });

  it("propagates a problem of another code unchanged", async () => {
    const odd = apiError(500, "runtime.unexpected", "unexpected");
    const client = makeClient([topLevel("photo", image())], { error: odd });

    await expect(prepareInputs(client, { files: FILES, inputs: {} })).rejects.toBe(odd);
  });

  it("propagates a no-verdict ApiResponseError from the route unchanged", async () => {
    const notFound = apiError(404, undefined, "no such method");
    const client = makeClient([topLevel("photo", image())], { error: notFound });

    await expect(prepareInputs(client, { method_id: "mt_missing", inputs: {} })).rejects.toBe(
      notFound,
    );
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("rejects a call with no method selector", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      inputs: { photo: "x" },
    } as unknown as PrepareInputsRequest);
    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/method_ref/);
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it("rejects a call carrying two selectors", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      files: FILES,
      method_id: "mt_1",
      inputs: {},
    } as unknown as PrepareInputsRequest);
    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/were both given/);
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it("rejects a call carrying all three selectors", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      files: FILES,
      method_ref: "github.com/Pipelex/methods/documents",
      method_id: "mt_1",
      inputs: {},
    } as unknown as PrepareInputsRequest);
    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(/were all given/);
  });

  it.each([
    ["files", { files: {} }],
    ["contents", { contents: {} }],
  ])("treats empty selectors as absent — an empty %s map is no selector", async (_, empty) => {
    const client = makeClient([topLevel("photo", image())]);

    await expect(
      prepareInputs(client, { ...empty, inputs: {} } as unknown as PrepareInputsRequest),
    ).rejects.toThrow(/no method selector/);
  });

  it("refuses the retired list of files rather than reading it as absent", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      files: [{ content: 'domain = "demo"', source: "demo.mthds" }],
      inputs: {},
    } as unknown as PrepareInputsRequest);

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(
      "Cannot prepare inputs: `files` must be the method's tree as a map from tree path to file " +
        "entry, got a list.",
    );
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it.each([
    [
      "a contents list",
      { contents: [["demo.mthds", 'domain = "demo"']] },
      "`contents` must be the method's files as a map from tree path to bytes or text, got a list.",
    ],
    [
      "a contents value that is neither text nor bytes",
      { contents: { "demo.mthds": 42 } },
      "`contents` must be the method's files as a map from tree path to bytes or text, and " +
        '"demo.mthds" holds number.',
    ],
    [
      "a dependencies list",
      { files: FILES, dependencies: ["github.com/acme/scoring"] },
      "`dependencies` must be the method packages as a map from package address to its map of " +
        "file entries, got a list.",
    ],
    [
      "a dependency that is not a map",
      { files: FILES, dependencies: { "github.com/acme/scoring": "scoring.mthds" } },
      "`dependencies` must be the method packages as a map from package address to its map of " +
        'file entries, and "github.com/acme/scoring" holds string.',
    ],
    [
      "a tree that is a string",
      { tree: "./method" },
      "`tree` must be a listed method tree — its `files`, its `digest` and a `readFile` — such " +
        "as the `MethodTree` the client's `listMethodTree` returns, got string.",
    ],
    [
      "a tree with no listing",
      { tree: { root: "./method" } },
      "`tree` must be a listed method tree — its `files`, its `digest` and a `readFile` — such " +
        "as the `MethodTree` the client's `listMethodTree` returns, got an object without them.",
    ],
    [
      "a tree holding no file",
      {
        tree: {
          files: [],
          digest: `sha256:${"0".repeat(64)}`,
          readFile: () => Promise.resolve(new Uint8Array(0)),
        },
      },
      "`tree` holds no file, and a method tree holds at least one.",
    ],
  ])("refuses %s before any request", async (_, selector, message) => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      ...selector,
      inputs: {},
    } as unknown as PrepareInputsRequest);

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(`Cannot prepare inputs: ${message}`);
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it("hands its signal to pipeIo, which reads it between the tree's steps", async () => {
    const client = makeClient([topLevel("photo", image())]);
    const seen: unknown[] = [];
    const pipeIo = client.pipeIo.bind(client);
    client.pipeIo = (request, options) => {
      seen.push(options);
      return pipeIo(request, options);
    };
    const controller = new AbortController();

    await prepareInputs(client, { files: FILES, inputs: {}, signal: controller.signal });
    await prepareInputs(client, { files: FILES, inputs: {} });

    expect(seen).toEqual([{ signal: controller.signal }, {}]);
  });

  it("refuses the method's tree given in two forms", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      files: FILES,
      contents: { "demo.mthds": 'domain = "demo"' },
      inputs: {},
    } as unknown as PrepareInputsRequest);

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(
      "Cannot prepare inputs: the method's tree was given as `contents` and `files`. Give it in " +
        "one form — `directory`, `contents`, `tree` or `files`.",
    );
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it.each([
    ["method_ref", { method_ref: "github.com/o/r" }, "published"],
    ["method_id", { method_id: "mt_1" }, "stored"],
  ])("refuses dependencies beside a %s, whose packages are its own", async (_, selector, owner) => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      ...selector,
      dependencies: { "github.com/acme/scoring": { "scoring.mthds": 'domain = "s"' } },
      inputs: {},
    } as unknown as PrepareInputsRequest);

    await expect(failure).rejects.toBeInstanceOf(InputPreparationError);
    await expect(failure).rejects.toThrow(
      `Cannot prepare inputs: \`dependencies\` accompany the method's own tree; a ${owner} ` +
        "method's packages are its own.",
    );
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it("refuses a directory that is not a path, before any request", async () => {
    const client = makeClient([topLevel("photo", image())]);

    const failure = prepareInputs(client, {
      directory: ["methods/demo"],
      inputs: {},
    } as unknown as PrepareInputsRequest);

    await expect(failure).rejects.toThrow(
      "Cannot prepare inputs: `directory` must be the method's directory as a path, got a list.",
    );
    expect(client.pipeIoCalls).toHaveLength(0);
  });

  it("treats an empty directory as absent beside another selector", async () => {
    const client = makeClient([topLevel("photo", image())]);

    await prepareInputs(client, {
      directory: "",
      method_id: "mt_1",
      inputs: {},
    } as unknown as PrepareInputsRequest);

    expect(client.pipeIoCalls).toEqual([{ method_id: "mt_1" }]);
  });

  it("treats a blank method_ref and a blank method_id as absent", async () => {
    const client = makeClient([topLevel("photo", image())]);

    await expect(
      prepareInputs(client, { method_ref: "   ", inputs: {} } as unknown as PrepareInputsRequest),
    ).rejects.toThrow(/no method selector/);
    await expect(
      prepareInputs(client, { method_id: "", inputs: {} } as unknown as PrepareInputsRequest),
    ).rejects.toThrow(/no method selector/);
  });

  it("lets an empty selector sit beside a real one without tripping the XOR", async () => {
    const client = makeClient([topLevel("photo", image())]);

    await prepareInputs(client, {
      files: FILES,
      method_id: "",
      inputs: {},
    } as unknown as PrepareInputsRequest);

    expect(client.pipeIoCalls[0]).toEqual({ files: FILES });
  });
});

// ── A malformed descriptor ───────────────────────────────────────────

/**
 * The descriptors both SDKs must refuse, `fixtures/malformed-input-forms.json`: this file is the
 * source, `make shared-files` at the repository's root writes its copy to `python/tests/fixtures/`,
 * and the Python suite feeds the same answers to its own client.
 */
interface MalformedFormCase {
  name: string;
  entry: unknown;
  path: string;
}

const MALFORMED_FORMS = JSON.parse(
  readFileSync(new URL("./fixtures/malformed-input-forms.json", import.meta.url), "utf8"),
) as { pipe_ref: string; answer: PipeIOValidReport; cases: MalformedFormCase[] };

/** The shared well-formed answer, its selected entry replaced by `entry` when one is given. */
function malformedAnswer(entry?: unknown): PipeIOResponse {
  const answer = structuredClone(MALFORMED_FORMS.answer);
  if (entry !== undefined) {
    answer.input_form = { [MALFORMED_FORMS.pipe_ref]: entry } as unknown as InputForm;
  }
  return answer;
}

/** The case of the shared file with this name. */
function malformedCase(name: string): MalformedFormCase {
  const found = MALFORMED_FORMS.cases.find((c) => c.name === name);
  if (found === undefined) throw new Error(`no case named "${name}" in malformed-input-forms.json`);
  return found;
}

/**
 * A value for every input of the shared answer, those at a file position needing an upload (the
 * `note` is prose and passes through), so a check made lazily during the walk would upload the
 * files ahead of a malformed node before refusing it.
 */
function inputsForEveryField(): Record<string, unknown> {
  return {
    doc: new Uint8Array([1]),
    note: "a note",
    dossier: { title: "t", cover: new Uint8Array([2]) },
    pages: [new Uint8Array([3]), new Uint8Array([4])],
  };
}

describe("prepareInputs refuses a malformed descriptor before anything is uploaded", () => {
  it("prepares the shared well-formed answer", async () => {
    const client = makeClient([], { result: malformedAnswer() });

    const prepared = await prepareInputs(client, { files: FILES, inputs: inputsForEveryField() });

    expect(prepared.uploads).toHaveLength(4);
    expect(prepared.inputs).toEqual({
      doc: { url: "pipelex-storage://user/assets/1.bin" },
      note: "a note",
      dossier: { title: "t", cover: { url: "pipelex-storage://user/assets/2.bin" } },
      pages: [
        { url: "pipelex-storage://user/assets/3.bin" },
        { url: "pipelex-storage://user/assets/4.bin" },
      ],
    });
  });

  describe.each([
    ["by default", true],
    ["under allowUploads: false", false],
  ])("%s", (_mode, allowUploads) => {
    it.each(MALFORMED_FORMS.cases.map((c) => [c.name, c] as const))(
      "refuses the answer when %s",
      async (_name, malformed) => {
        const client = makeClient([], { result: malformedAnswer(malformed.entry) });

        const err = await prepareInputs(client, {
          files: FILES,
          inputs: inputsForEveryField(),
          allowUploads,
        }).catch((e: unknown) => e);

        expect(err).toBeInstanceOf(InputPreparationError);
        const message = (err as Error).message;
        const where = malformed.path === "" ? ": " : ` at ${malformed.path}: `;
        expect(message).toContain(
          `the pipe I/O answer's \`input_form\` for "${MALFORMED_FORMS.pipe_ref}" is malformed${where}`,
        );
        // The route broke its own contract, which no change to the request fixes.
        expect((err as InputPreparationError).code).toBe("client.response_unreadable");
        expect(client.uploadCalls).toHaveLength(0);
      },
    );
  });

  it("refuses a malformed node under an input the caller left out", async () => {
    const client = makeClient([], {
      result: malformedAnswer(malformedCase("a list node's item is null").entry),
    });

    const err = await prepareInputs(client, {
      files: FILES,
      inputs: { doc: new Uint8Array([1]) },
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(InputPreparationError);
    expect((err as Error).message).toContain("is malformed at fields[3].item: ");
    expect(client.uploadCalls).toHaveLength(0);
  });

  it("names what it found and, for an unknown kind, the remedy", async () => {
    const nullItem = malformedCase("a list node's item is null");
    const video = malformedCase("a top-level field's kind is not in the vocabulary");

    await expect(
      prepareInputs(makeClient([], { result: malformedAnswer(nullItem.entry) }), {
        files: FILES,
        inputs: {},
      }),
    ).rejects.toThrow(
      'Cannot prepare inputs: the pipe I/O answer\'s `input_form` for "smoke.echo" is malformed ' +
        "at fields[3].item: expected a node with a string kind, got null.",
    );
    await expect(
      prepareInputs(makeClient([], { result: malformedAnswer(video.entry) }), {
        files: FILES,
        inputs: {},
      }),
    ).rejects.toThrow(
      'is malformed at fields[0].kind: "video" is not a kind this version of @pipelex/sdk knows ' +
        "(text, prose, date, number, boolean, enum, document, image, audio, object, list, unknown); " +
        "a newer API may need a newer SDK.",
    );
  });

  it("refuses the first malformation in document order", async () => {
    const entry = structuredClone(
      MALFORMED_FORMS.answer.input_form[MALFORMED_FORMS.pipe_ref],
    ) as unknown as { fields: Record<string, unknown>[] };
    entry.fields[1] = { ...entry.fields[1], kind: "video" };
    entry.fields[3] = { ...entry.fields[3], item: null };
    const client = makeClient([], { result: malformedAnswer(entry) });

    await expect(prepareInputs(client, { files: FILES, inputs: {} })).rejects.toThrow(
      "is malformed at fields[1].kind: ",
    );
  });
});

describe("PrepareInputsRequest is a type-level XOR over the three selectors", () => {
  it("accepts each selector alone and rejects every pair", () => {
    const byFiles: PrepareInputsRequest = { files: FILES, inputs: {} };
    const byContents: PrepareInputsRequest = { contents: FILES, inputs: {} };
    const byRef: PrepareInputsRequest = { method_ref: "github.com/o/r", inputs: {} };
    const byId: PrepareInputsRequest = { method_id: "mt_1", inputs: {} };

    // @ts-expect-error — `files` and `method_ref` are mutually exclusive.
    const filesAndRef: PrepareInputsRequest = {
      files: FILES,
      method_ref: "github.com/o/r",
      inputs: {},
    };
    // @ts-expect-error — `files` and `method_id` are mutually exclusive.
    const filesAndId: PrepareInputsRequest = { files: FILES, method_id: "mt_1", inputs: {} };
    // @ts-expect-error — `method_ref` and `method_id` are mutually exclusive.
    const refAndId: PrepareInputsRequest = {
      method_ref: "github.com/o/r",
      method_id: "mt_1",
      inputs: {},
    };
    // @ts-expect-error — a request must name the method some way.
    const noSelector: PrepareInputsRequest = { inputs: {} };
    // @ts-expect-error — the tree comes in one form.
    const filesAndContents: PrepareInputsRequest = { files: FILES, contents: FILES, inputs: {} };
    // @ts-expect-error — a published method's packages are its own.
    const refAndDependencies: PrepareInputsRequest = {
      method_ref: "github.com/o/r",
      dependencies: { "github.com/acme/scoring": FILES },
      inputs: {},
    };

    expect([
      byFiles,
      byContents,
      byRef,
      byId,
      filesAndRef,
      filesAndId,
      refAndId,
      noSelector,
      filesAndContents,
      refAndDependencies,
    ]).toHaveLength(10);
  });
});

// ── What the uploads are recorded as ─────────────────────────────────

describe("prepareInputs records its uploads as its upload option says", () => {
  it("sends the kind and method with every file it uploads, the selector untouched", async () => {
    const client = makeClient([topLevel("photo", image()), topLevel("scan", document())]);

    await prepareInputs(client, {
      method_id: "mt_abc",
      inputs: { photo: new Uint8Array([1]), scan: "data:application/pdf;base64,JVBERi0=" },
      upload: { kind: "test", method_id: "mt_abc" },
    });

    expect(client.uploadCalls).toHaveLength(2);
    for (const call of client.uploadCalls) {
      expect(call).toMatchObject({ kind: "test", method_id: "mt_abc" });
    }
    expect(client.pipeIoCalls[0]).toEqual({ method_id: "mt_abc" });
  });

  it("sends neither member when the option is omitted", async () => {
    const client = makeClient([topLevel("photo", image())]);

    await prepareInputs(client, { files: FILES, inputs: { photo: new Uint8Array([1]) } });

    expect(Object.keys(client.uploadCalls[0]!).sort()).toEqual([
      "content_type",
      "filename",
      "sha256",
      "size",
    ]);
  });

  it.each([
    ["a test kind naming no method", { kind: "test" }, "`upload.method_id`"],
    ["a method beside no kind", { method_id: "mt_abc" }, "only a test file names a method"],
    ["an unknown kind", { kind: "generated" }, "`upload.kind`"],
    ["a suffixed method", { kind: "test", method_id: "mt_abc@draft" }, "no version suffix"],
    ["an option that is not an object", "test", "`upload` must be an object"],
  ])("refuses %s before any request", async (_case, upload, words) => {
    const client = makeClient([topLevel("photo", image())]);

    const error = await prepareInputs(client, {
      files: FILES,
      inputs: { photo: new Uint8Array([1]) },
      upload,
    } as unknown as PrepareInputsRequest).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InputPreparationError);
    expect((error as Error).message).toContain("Cannot prepare inputs");
    expect((error as Error).message).toContain(words);
    expect(client.pipeIoCalls).toHaveLength(0);
    expect(client.uploadCalls).toHaveLength(0);
  });
});
