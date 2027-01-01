/**
 * A `files` map whose inline entries pass the inline threshold: its weight counted as the platform
 * counts it, its inline entries sent by hash after the blobs the organization lacks are uploaded,
 * its hash entries passed through and never read, through `prepareFilesMap` and the calls taking a
 * map, `writeDraft` and its signal, a run, a crate route and a blob dropped since the check —
 * against a fetch that plays the API and its storage.
 */
import { createHash } from "node:crypto";

import { buildProblem } from "mthds/protocol";
import type { MethodFiles } from "mthds/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PipelexApiClient } from "../src/client.js";
import { RequestArgumentError } from "../src/errors.js";
import {
  INLINE_TREE_MAX_BYTES,
  decodeCanonicalBase64,
  inlineEntriesBytes,
  inlineMapBytes,
} from "../src/method-trees.js";

const BASE_URL = "http://localhost:8081";
const STORAGE = "https://app-bucket.s3.amazonaws.com";
const MAIN = 'domain = "receipts"\nmain_pipe = "review_receipt"\n';
const HELD = { sha256: "8f".repeat(32), size: 5 };
const OTHER_HELD = { sha256: "a1".repeat(32), size: 70_000 };
const BINARY = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]);
const ENCODER = new TextEncoder();

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256")
    .update(typeof bytes === "string" ? ENCODER.encode(bytes) : bytes)
    .digest("hex");
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A text of `length` ASCII characters, so its inline entry weighs `length` plus its quotes. */
function text(length: number, fill = "x"): string {
  return fill.repeat(length);
}

interface PlatformOptions {
  blobStore?: boolean;
  limits?: unknown;
  /** The blobs the organization already holds, which `POST /v1/blobs/missing` leaves out. */
  held?: readonly string[];
  /** The answer to the `n`th request on `path`, or `undefined` for the default one. */
  route?: (path: string, n: number) => Response | undefined;
}

interface Call {
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly body: unknown;
}

/** Play the API and its storage, and record what was asked. */
function playPlatform(options: PlatformOptions = {}) {
  const api: Call[] = [];
  const uploads: { url: string; bytes: Uint8Array }[] = [];
  const counts = new Map<string, number>();
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      if (!url.startsWith(BASE_URL)) {
        uploads.push({ url, bytes: new Uint8Array(init.body as Uint8Array) });
        return new Response(null, { status: 200 });
      }
      const parsed = new URL(url);
      const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      api.push({
        method: String(init.method ?? "GET"),
        path: parsed.pathname,
        query: parsed.search,
        body,
      });
      const n = (counts.get(parsed.pathname) ?? 0) + 1;
      counts.set(parsed.pathname, n);
      const scripted = options.route?.(parsed.pathname, n);
      if (scripted !== undefined) return scripted;
      if (parsed.pathname === "/v1/version") {
        const version: Record<string, unknown> = {
          protocol_version: "1",
          runner_version: "0.80.0",
          blob_store: options.blobStore ?? true,
        };
        if (options.limits !== undefined) version.limits = options.limits;
        return jsonResponse(200, version);
      }
      if (parsed.pathname === "/v1/blobs/missing") {
        const { blobs } = body as { blobs: { sha256: string; size: number }[] };
        const held = new Set(options.held ?? []);
        const missing = blobs
          .filter((blob) => !held.has(blob.sha256))
          .map((blob) => ({
            ...blob,
            upload: { method: "PUT", url: `${STORAGE}/blobs/${blob.sha256}`, headers: {} },
          }));
        return jsonResponse(200, { missing });
      }
      if (parsed.pathname === "/v1/methods/m1/draft") return jsonResponse(200, METHOD);
      if (parsed.pathname === "/v1/start") {
        return jsonResponse(202, { pipeline_run_id: "run-1", state: "STARTED", created_at: "t0" });
      }
      if (parsed.pathname === "/v1/pipe-io") {
        return jsonResponse(200, { is_valid: false, validation_errors: [], message: "not loaded" });
      }
      return jsonResponse(404, { detail: "Not Found" });
    },
  );
  return {
    api,
    uploads,
    paths: () => api.map((call) => `${call.method} ${call.path}`),
    body: (path: string, nth = 1) => api.filter((call) => call.path === path)[nth - 1]?.body,
  };
}

const METHOD = {
  method_id: "m1",
  org_id: "org_1",
  created_by_user_id: "user_1",
  name: "Receipts",
  description: null,
  input_data: null,
  created_at: "2026-10-17T10:00:00Z",
  updated_at: "2026-10-17T10:00:00Z",
  draft_digest: null,
  latest_version: null,
  latest_published: null,
};

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

/**
 * A map of `MAIN`, two held files and one large text, its text sized so its inline entries weigh
 * exactly `weight` bytes as the platform counts them.
 */
function mixedMapWeighing(weight: number): MethodFiles {
  const shape = (length: number): MethodFiles => ({
    "main.mthds": MAIN,
    "helper.py": HELD,
    "data/notes.md": text(length),
    "data/big.bin": OTHER_HELD,
  });
  const overhead = inlineEntriesBytes(shape(0));
  return shape(weight - overhead);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the weight of a files map's inline entries", () => {
  it("is the whole map's for a map with no hash entry", () => {
    const files: MethodFiles = { "main.mthds": MAIN, "logo.png": { base64: "iVBORw==" } };
    expect(inlineEntriesBytes(files)).toBe(inlineMapBytes(files));
  });

  it("leaves out each hash entry from its key to the end of its value, keeping its comma", () => {
    const files: MethodFiles = { "main.mthds": MAIN, "helper.py": HELD, "é.md": "é" };
    const whole = ENCODER.encode(JSON.stringify(files)).length;
    const held = ENCODER.encode(`"helper.py":${JSON.stringify(HELD)}`).length;
    expect(inlineEntriesBytes(files)).toBe(whole - held);
    // One byte per hash entry over the inline entries' own map: the comma beside it.
    expect(inlineEntriesBytes(files)).toBe(inlineMapBytes({ "main.mthds": MAIN, "é.md": "é" }) + 1);
  });

  it("counts an object holding both sha256 and base64 as inline, as the platform reads it", () => {
    const files = {
      "a.bin": { sha256: "8f".repeat(32), base64: "AA==" },
    } as unknown as MethodFiles;
    expect(inlineEntriesBytes(files)).toBe(inlineMapBytes(files));
  });
});

describe("canonical Base64", () => {
  it.each([
    ["", new Uint8Array()],
    ["AA==", new Uint8Array([0])],
    ["AAA=", new Uint8Array([0, 0])],
    ["iVBORw==", new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
  ])("decodes %j", (encoded, bytes) => {
    expect(decodeCanonicalBase64(encoded)).toEqual(bytes);
  });

  it.each(["A", "AB=", "AB=A", "AQ==\n", "AB==", "A===", "a-b_", "AA==" + "AA"])(
    "refuses %j",
    (encoded) => {
      expect(decodeCanonicalBase64(encoded)).toBeUndefined();
    },
  );
});

describe("prepareFilesMap", () => {
  it("answers a map whose inline entries weigh exactly 256 KiB as given, with no request", async () => {
    const platform = playPlatform();
    const files = mixedMapWeighing(INLINE_TREE_MAX_BYTES);
    expect(inlineEntriesBytes(files)).toBe(INLINE_TREE_MAX_BYTES);

    expect(await makeClient().prepareFilesMap(files)).toBe(files);
    expect(platform.api).toEqual([]);
    expect(platform.uploads).toEqual([]);
  });

  it("sends the inline entries by hash one byte past 256 KiB, the held ones passed through", async () => {
    const platform = playPlatform();
    const files = mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1);
    const notes = files["data/notes.md"] as string;

    const sent = await makeClient().prepareFilesMap(files);

    expect(sent).toEqual({
      "main.mthds": { sha256: sha256(MAIN), size: ENCODER.encode(MAIN).length },
      "helper.py": HELD,
      "data/notes.md": { sha256: sha256(notes), size: notes.length },
      "data/big.bin": OTHER_HELD,
    });
    // The map's own order, and the held entries as the very objects given.
    expect(Object.keys(sent)).toEqual(Object.keys(files));
    expect(sent["helper.py"]).toBe(files["helper.py"]);
    expect(platform.paths()).toEqual(["GET /v1/version", "POST /v1/blobs/missing"]);
    // Only the inline entries are asked for and uploaded, never the held ones.
    const asked = platform.body("/v1/blobs/missing") as Record<string, unknown>;
    expect(asked).toEqual({
      blobs: expect.arrayContaining([
        { sha256: sha256(MAIN), size: ENCODER.encode(MAIN).length },
        { sha256: sha256(notes), size: notes.length },
      ]),
    });
    expect((asked.blobs as unknown[]).length).toBe(2);
    expect(platform.uploads.map((upload) => upload.url).sort()).toEqual(
      [`${STORAGE}/blobs/${sha256(MAIN)}`, `${STORAGE}/blobs/${sha256(notes)}`].sort(),
    );
    const uploadedNotes = platform.uploads.find((upload) => upload.url.endsWith(sha256(notes)));
    expect(sha256(uploadedNotes!.bytes)).toBe(sha256(notes));
  });

  it("uploads only the blobs the organization lacks", async () => {
    const platform = playPlatform({ held: [sha256(MAIN)] });
    const files = mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1);

    await makeClient().prepareFilesMap(files);

    expect(platform.uploads.map((upload) => upload.url)).toEqual([
      `${STORAGE}/blobs/${sha256(files["data/notes.md"] as string)}`,
    ]);
  });

  it("decodes a Base64 entry and sends its bytes by hash", async () => {
    const platform = playPlatform();
    const files: MethodFiles = {
      "logo.png": { base64: Buffer.from(BINARY).toString("base64") },
      "data/notes.md": text(INLINE_TREE_MAX_BYTES),
    };

    const sent = await makeClient().prepareFilesMap(files);

    expect(sent["logo.png"]).toEqual({ sha256: sha256(BINARY), size: BINARY.length });
    const upload = platform.uploads.find((entry) => entry.url.endsWith(sha256(BINARY)));
    expect(upload?.bytes).toEqual(BINARY);
  });

  it("leaves an entry it cannot read as bytes as given, for the platform to refuse", async () => {
    playPlatform();
    const files = {
      "odd.bin": { base64: "AB==" },
      "lone.md": "\uD800",
      "data/notes.md": text(INLINE_TREE_MAX_BYTES),
    } as MethodFiles;

    const sent = await makeClient().prepareFilesMap(files);

    expect(sent["odd.bin"]).toEqual({ base64: "AB==" });
    expect(sent["lone.md"]).toBe("\uD800");
    expect(sent["data/notes.md"]).toEqual({
      sha256: sha256(text(INLINE_TREE_MAX_BYTES)),
      size: INLINE_TREE_MAX_BYTES,
    });
  });

  it("answers a heavy map as given when the platform keeps no blob store", async () => {
    const platform = playPlatform({ blobStore: false });
    const files = mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1);

    expect(await makeClient().prepareFilesMap(files)).toBe(files);
    expect(platform.paths()).toEqual(["GET /v1/version"]);
  });

  it("answers a map of hash entries alone as given, whatever its size, with no request", async () => {
    const platform = playPlatform();
    const files: MethodFiles = {};
    for (let index = 0; index < 4_000; index += 1) files[`f${index}.py`] = HELD;
    expect(JSON.stringify(files).length).toBeGreaterThan(INLINE_TREE_MAX_BYTES);

    expect(await makeClient().prepareFilesMap(files)).toBe(files);
    expect(platform.api).toEqual([]);
  });

  it("asks the blob route under the read scope given", async () => {
    const platform = playPlatform();

    await makeClient().prepareFilesMap(mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1), {
      readScope: "org_2",
    });

    const asked = platform.api.find((call) => call.path === "/v1/blobs/missing");
    expect(asked?.query).toBe("?read_scope=org_2");
  });

  it("forgets a stale handshake on the blob route's 404 and prepares once more", async () => {
    const platform = playPlatform({
      route: (path, n) =>
        path === "/v1/blobs/missing" && n === 1
          ? jsonResponse(404, { detail: "Not Found" })
          : undefined,
    });

    const sent = await makeClient().prepareFilesMap(mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1));

    expect(sent["main.mthds"]).toEqual({ sha256: sha256(MAIN), size: ENCODER.encode(MAIN).length });
    expect(platform.paths()).toEqual([
      "GET /v1/version",
      "POST /v1/blobs/missing",
      "GET /v1/version",
      "POST /v1/blobs/missing",
    ]);
  });

  it("stops at an aborted signal before any request", async () => {
    const platform = playPlatform();
    const controller = new AbortController();
    controller.abort(new Error("stopped"));

    const err = await makeClient()
      .prepareFilesMap(mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1), { signal: controller.signal })
      .catch((thrown: unknown) => thrown);

    expect(err).toBe(controller.signal.reason);
    expect(platform.api).toEqual([]);
  });

  it.each([null, [], "main.mthds", 3])("refuses %j, which is not a map", async (files) => {
    playPlatform();
    const err = await makeClient()
      .prepareFilesMap(files as unknown as MethodFiles)
      .catch((thrown: unknown) => thrown);
    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as RequestArgumentError).problem?.params).toMatchObject({
      argument: "files",
      reason: "not_a_map",
    });
  });
});

describe("the calls taking a files map", () => {
  it("writeDraft sends a heavy map's inline entries by hash", async () => {
    const platform = playPlatform();
    const files = mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1);

    await makeClient().writeDraft("m1", { files });

    const saved = (platform.body("/v1/methods/m1/draft") as { files: MethodFiles }).files;
    expect(saved).toEqual(await makeClient().prepareFilesMap(files));
    expect(saved["helper.py"]).toEqual(HELD);
  });

  it("writeDraft sends a small map as given with no handshake", async () => {
    const platform = playPlatform();
    const files: MethodFiles = { "main.mthds": MAIN, "helper.py": HELD };

    await makeClient().writeDraft("m1", { files });

    expect(platform.paths()).toEqual(["PUT /v1/methods/m1/draft"]);
    expect((platform.body("/v1/methods/m1/draft") as { files: MethodFiles }).files).toEqual(files);
  });

  it("writeDraft posts a heavy list given as files as it came, for the server to refuse", async () => {
    const platform = playPlatform();
    const files = [text(INLINE_TREE_MAX_BYTES + 1), "z"] as unknown as MethodFiles;

    await makeClient().writeDraft("m1", { files });

    expect(platform.paths()).toEqual(["PUT /v1/methods/m1/draft"]);
    expect((platform.body("/v1/methods/m1/draft") as { files: unknown }).files).toEqual(files);
    expect(platform.uploads).toEqual([]);
  });

  it("writeDraft refuses a map JSON cannot write as the caller's argument, sending nothing", async () => {
    const platform = playPlatform();
    const cycle: Record<string, unknown> = { base64: "AA==" };
    cycle.self = cycle;
    const files = { "main.mthds": MAIN, "a.bin": cycle } as unknown as MethodFiles;

    await expect(makeClient().writeDraft("m1", { files })).rejects.toBeInstanceOf(
      RequestArgumentError,
    );
    expect(platform.api).toEqual([]);
  });

  it("writeDraft stops at its signal, and nothing is written", async () => {
    const controller = new AbortController();
    const platform = playPlatform({
      route: (path) => {
        if (path === "/v1/version") controller.abort(new Error("stopped"));
        return undefined;
      },
    });

    const err = await makeClient()
      .writeDraft(
        "m1",
        { files: mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1) },
        { signal: controller.signal },
      )
      .catch((thrown: unknown) => thrown);

    expect(err).toBe(controller.signal.reason);
    expect(platform.paths()).toEqual(["GET /v1/version"]);
  });

  it("start sends a heavy map by hash", async () => {
    const platform = playPlatform();
    const files = mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1);

    await makeClient().start({ files, pipe_code: "review_receipt" });

    const body = platform.body("/v1/start") as { files: MethodFiles };
    expect(body.files["main.mthds"]).toEqual({
      sha256: sha256(MAIN),
      size: ENCODER.encode(MAIN).length,
    });
    expect(body.files["data/big.bin"]).toEqual(OTHER_HELD);
  });

  it("a crate route asks the blob route under its read scope", async () => {
    const platform = playPlatform();

    await makeClient().pipeIo({
      files: mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1),
      read_scope: "org_2",
    });

    expect(platform.api.find((call) => call.path === "/v1/blobs/missing")?.query).toBe(
      "?read_scope=org_2",
    );
    const body = platform.body("/v1/pipe-io") as { files: MethodFiles };
    expect(body.files["helper.py"]).toEqual(HELD);
  });

  it("uploads again a blob of an inline entry a refusal names as missing, and sends once more", async () => {
    const files = mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1);
    const notes = files["data/notes.md"] as string;
    const platform = playPlatform({
      route: (path, n) =>
        path === "/v1/start" && n === 1
          ? jsonResponse(
              422,
              buildProblem(
                "request.blobs_missing",
                { missing_blobs: [sha256(notes)] },
                { status: 422 },
              ),
            )
          : undefined,
    });

    await makeClient().start({ files, pipe_code: "review_receipt" });

    expect(platform.paths().filter((path) => path === "POST /v1/start")).toHaveLength(2);
    expect(platform.uploads.filter((upload) => upload.url.endsWith(sha256(notes)))).toHaveLength(2);
  });

  it("answers a refusal naming a held entry's blob as it came, never reading it", async () => {
    const platform = playPlatform({
      route: (path) =>
        path === "/v1/start"
          ? jsonResponse(
              422,
              buildProblem(
                "request.blobs_missing",
                { missing_blobs: [HELD.sha256] },
                { status: 422 },
              ),
            )
          : undefined,
    });

    const err = await makeClient()
      .start({ files: mixedMapWeighing(INLINE_TREE_MAX_BYTES + 1), pipe_code: "review_receipt" })
      .catch((thrown: unknown) => thrown);

    expect(err).toMatchObject({ status: 422 });
    expect(platform.paths().filter((path) => path === "POST /v1/start")).toHaveLength(1);
    expect(platform.paths().filter((path) => path === "POST /v1/blobs/missing")).toHaveLength(1);
    expect(platform.uploads.some((upload) => upload.url.endsWith(HELD.sha256))).toBe(false);
  });
});
