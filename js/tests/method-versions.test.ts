/**
 * A saved method's draft and published versions: the draft write, the rename, the publish and
 * its outcome union, the version reads, the run fields that say which version ran, and the
 * method error codes — all against a mocked fetch.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { ProblemError } from "mthds/protocol";
import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError, RequestArgumentError } from "../src/errors.js";
import type { MethodErrorCode } from "../src/errors.js";
import { ownMethod } from "./helpers/method-reads.js";
import { problemResponse } from "./helpers/problems.js";
import type {
  MethodData,
  MethodDeletionState,
  MethodDetail,
  MethodPublishResult,
  MethodSummary,
  MethodVersionSummary,
  PipelineRun,
  RunDetail,
  RunHistoryItem,
  SavedMethodFile,
} from "../src/product-models.js";
import type { PipelexRunResultStart } from "../src/models.js";
import type { RunPublic } from "../src/runs.js";

const BASE_URL = "http://localhost:8081";
const DIGEST = "sha256:5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47";
const OTHER_DIGEST = "sha256:0d1c2b3a49586776a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f00f1e";
/** A run's `source_digest`, the SHA-256 of the sources it sent as text: 64 hex digits, no prefix. */
const SOURCE_DIGEST = "5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47";

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The URL, method and parsed body of the one fetch call the spy recorded. */
function onlyRequest(spy: ReturnType<typeof vi.spyOn>): {
  url: string;
  method: string;
  body: unknown;
} {
  expect(spy).toHaveBeenCalledTimes(1);
  const [url, init] = spy.mock.calls[0] as [string, RequestInit];
  return {
    url,
    method: String(init.method),
    body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
  };
}

const SUMMARY: MethodVersionSummary = {
  version: 3,
  tree_digest: DIGEST,
  crate_fingerprint: "a1b2c3",
  runner_version: "0.80.0",
  description: "Review a receipt",
  published_at: "2026-10-08T09:00:00+00:00",
  published_by: "user_1",
};

/** The tree's files in tree path order, each with a presigned link to its bytes. */
const FILES: SavedMethodFile[] = [
  {
    path: "helper.py",
    sha256: "8ff436def1451285599a1b1ad70800493b8dcafde2912e1a38345633054e4c26",
    size: 5,
    url: "https://app-bucket.s3.amazonaws.com/org_1/blobs/8ff436def1451285599a1b1ad70800493b8dcafde2912e1a38345633054e4c26?X-Amz-Signature=abc",
    expires_at: "2026-10-08T09:15:00+00:00",
  },
  {
    path: "main.mthds",
    sha256: "16c322ec9ceeb29cf54ef4553f087cba1683c3f20f3bf334e49ccc2ad0ecba3e",
    size: 19,
    url: "https://app-bucket.s3.amazonaws.com/org_1/blobs/16c322ec9ceeb29cf54ef4553f087cba1683c3f20f3bf334e49ccc2ad0ecba3e?X-Amz-Signature=def",
    expires_at: "2026-10-08T09:15:00+00:00",
  },
];

/** A method as the platform serializes it: the draft is named by its tree digest. */
const WIRE_METHOD = {
  method_id: "mt_receipts01",
  org_id: "org_1",
  created_by_user_id: "user_1",
  name: "Receipt review",
  input_data: { total: 1 },
  pipe_output: null,
  description: "Review a receipt",
  created_at: "2026-10-01T09:00:00+00:00",
  updated_at: "2026-10-08T09:00:00.123456+00:00",
  deletion_state: null,
  draft_digest: DIGEST,
  latest_version: 3,
  latest_published: SUMMARY,
};

/** The same method as the SDK hands it back, unchanged. */
const METHOD: MethodData = WIRE_METHOD as MethodData;

/** The method with its draft's files, as `getMethod` reads it. */
const METHOD_DETAIL: MethodDetail = { ...METHOD, files: FILES };

/** A well-formed problem item of an invalid verdict, as the runner lists one. */
const VERDICT_ITEM = {
  code: "method.signature_mismatch",
  detail: "Pipe 'review' has no output.",
  location: { pipe: "review" },
};

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("writeDraft", () => {
  it("PUTs /v1/methods/{id}/draft with the draft and its token, and returns the method", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, WIRE_METHOD));

    const method = await client.writeDraft("mt_receipts01", {
      files: { "main.mthds": "src" },
      input_data: { total: 1 },
      expected_updated_at: "2026-10-08T08:00:00.000001+00:00",
    });

    const req = onlyRequest(spy);
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(`${BASE_URL}/v1/methods/mt_receipts01/draft`);
    expect(req.body).toEqual({
      files: { "main.mthds": "src" },
      input_data: { total: 1 },
      expected_updated_at: "2026-10-08T08:00:00.000001+00:00",
    });
    expect(method).toEqual(METHOD);
    expect(method.updated_at).toBe("2026-10-08T09:00:00.123456+00:00");
    expect(method.draft_digest).toBe(DIGEST);
  });

  it("omits what the caller omitted, and sends an explicit null that clears the form inputs", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(jsonResponse(200, WIRE_METHOD)));
    const files = { "main.mthds": "src", "helper.py": { sha256: FILES[0]!.sha256, size: 5 } };

    await client.writeDraft("mt_receipts01", { files });
    expect(onlyRequest(spy).body).toEqual({ files });

    spy.mockClear();
    await client.writeDraft("mt_receipts01", { files, input_data: null });
    expect(onlyRequest(spy).body).toEqual({ files, input_data: null });
  });

  it("empties the draft with files: null", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { ...WIRE_METHOD, draft_digest: null }));

    const method = await client.writeDraft("mt_receipts01", { files: null });

    expect(onlyRequest(spy).body).toEqual({ files: null });
    expect(method.draft_digest).toBeNull();
  });

  it("refuses a draft that gives no tree before sending anything", async () => {
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await makeClient()
      .writeDraft("mt_receipts01", { input_data: { total: 1 } })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toBe(
      "writeDraft() replaces the draft's whole tree: give it as directory, contents, tree or " +
        "files (files: null empties the draft).",
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("surfaces a stale token as a 409 pipelex.catalog.update_conflict naming the field", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemResponse("pipelex.catalog.update_conflict", 409, {
        detail: "The method was updated since 2026-10-08T08:00:00+00:00.",
        location: { field: "expected_updated_at" },
      }),
    );

    const err = await client
      .writeDraft("mt_receipts01", { files: { "main.mthds": "src" }, expected_updated_at: "t0" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    const refused = err as ApiResponseError;
    expect(refused.status).toBe(409);
    const conflict: MethodErrorCode = "pipelex.catalog.update_conflict";
    expect(refused.code).toBe(conflict);
    expect(refused.problem.location?.field).toBe("expected_updated_at");
    expect((refused as ProblemError).problem).toMatchObject({ domain: "input", retry: "no" });
  });
});

describe("renameMethod", () => {
  it("PATCHes /v1/methods/{id} with the name alone", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { ...WIRE_METHOD, name: "Renamed" }));

    const method = await client.renameMethod("mt_receipts01", { name: "Renamed" });

    const req = onlyRequest(spy);
    expect(req.method).toBe("PATCH");
    expect(req.url).toBe(`${BASE_URL}/v1/methods/mt_receipts01`);
    expect(req.body).toEqual({ name: "Renamed" });
    expect(method.name).toBe("Renamed");
    // A rename moves no token: the platform answers the method's unchanged updated_at.
    expect(method.updated_at).toBe(WIRE_METHOD.updated_at);
  });

  it("sends only the name, whatever else an untyped caller passes", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, WIRE_METHOD));

    await client.renameMethod("mt_receipts01", {
      name: "Renamed",
      files: { "main.mthds": "src" },
    } as unknown as { name: string });

    expect(onlyRequest(spy).body).toEqual({ name: "Renamed" });
  });

  it("sends the name it expects to replace when given one", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, WIRE_METHOD));

    await client.renameMethod("mt_receipts01", {
      name: "Renamed",
      expected_name: "Untitled Method",
    });

    expect(onlyRequest(spy).body).toEqual({ name: "Renamed", expected_name: "Untitled Method" });
  });

  it("throws the platform's 409 naming expected_name when the method was named meanwhile", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemResponse("pipelex.catalog.update_conflict", 409, {
        detail: "Method 'mt_receipts01' is no longer named as the rename expected.",
        location: { field: "expected_name" },
      }),
    );

    const err = await client
      .renameMethod("mt_receipts01", { name: "Renamed", expected_name: "Untitled Method" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    const refused = err as ApiResponseError;
    expect(refused.status).toBe(409);
    expect(refused.code).toBe("pipelex.catalog.update_conflict");
    expect(refused.problem.location?.field).toBe("expected_name");
  });
});

describe("publishMethod", () => {
  it("POSTs the token to /v1/methods/{id}/publish and hands back a published outcome", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse(200, { outcome: "published", version: SUMMARY, method: WIRE_METHOD }),
      );

    const result = await client.publishMethod("mt_receipts01", {
      expected_draft_updated_at: WIRE_METHOD.updated_at,
    });

    const req = onlyRequest(spy);
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`${BASE_URL}/v1/methods/mt_receipts01/publish`);
    expect(req.body).toEqual({ expected_draft_updated_at: WIRE_METHOD.updated_at });
    expect(result).toEqual({ outcome: "published", version: SUMMARY, method: METHOD });
  });

  it("hands back an unchanged outcome with the existing latest version", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { outcome: "unchanged", version: SUMMARY, method: WIRE_METHOD }),
    );

    const result = await client.publishMethod("mt_receipts01", {
      expected_draft_updated_at: WIRE_METHOD.updated_at,
    });

    expect(result.outcome).toBe("unchanged");
    if (result.outcome !== "unchanged") throw new Error("narrowed above");
    expect(result.version.version).toBe(3);
    expect(result.version.tree_digest).toBe(result.method.draft_digest);
  });

  it.each([
    ["invalid", { is_valid: false, errors: [VERDICT_ITEM], message: "bad" }],
    ["not_runnable", { is_valid: true, bundle_blueprint: {} }],
  ] as const)(
    "hands back a refused outcome, reason %s, with the runner's verdict",
    async (reason, validation) => {
      const client = makeClient();
      const message =
        reason === "not_runnable" ? "The draft is valid but does not run yet." : "Invalid.";
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        jsonResponse(200, {
          outcome: "refused",
          reason,
          message,
          validation,
          method: { ...WIRE_METHOD, draft_digest: OTHER_DIGEST },
        }),
      );

      const result = await client.publishMethod("mt_receipts01", {
        expected_draft_updated_at: WIRE_METHOD.updated_at,
      });

      expect(result.outcome).toBe("refused");
      if (result.outcome !== "refused") throw new Error("narrowed above");
      expect(result.reason).toBe(reason);
      expect(result.message).toBe(message);
      expect(result.validation).toEqual(validation);
      expect(result.method.draft_digest).toBe(OTHER_DIGEST);
    },
  );

  /** The answer of a publish the draft's content refused, carrying `validation` as given. */
  function refusedWith(validation: unknown): Response {
    return jsonResponse(200, {
      outcome: "refused",
      reason: "invalid",
      message: "Invalid.",
      ...(validation === undefined ? {} : { validation }),
      method: WIRE_METHOD,
    });
  }

  it("reads a refusal whose invalid verdict lists no errors as one listing none", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      refusedWith({ is_valid: false, message: "Invalid.", is_runnable: false }),
    );

    const result = await makeClient().publishMethod("mt_receipts01", {
      expected_draft_updated_at: WIRE_METHOD.updated_at,
    });

    if (result.outcome !== "refused") throw new Error("expected a refusal");
    if (result.validation.is_valid) throw new Error("expected the invalid arm");
    expect(result.validation.errors).toEqual([]);
  });

  it("keeps only the well-formed items of a refusal's verdict", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      refusedWith({ is_valid: false, errors: [null, { code: 7 }, VERDICT_ITEM] }),
    );

    const result = await makeClient().publishMethod("mt_receipts01", {
      expected_draft_updated_at: WIRE_METHOD.updated_at,
    });

    if (result.outcome !== "refused") throw new Error("expected a refusal");
    if (result.validation.is_valid) throw new Error("expected the invalid arm");
    expect(result.validation.errors).toEqual([VERDICT_ITEM]);
  });

  it.each([
    ["no validation", undefined],
    ["a validation that is not an object", "invalid"],
    ["a validation with no is_valid", { errors: [VERDICT_ITEM] }],
  ])("throws a typed ApiResponseError for a refusal with %s", async (_, validation) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(refusedWith(validation));

    const err = await makeClient()
      .publishMethod("mt_receipts01", { expected_draft_updated_at: "t0" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).message).toBe(
      "API POST /v1/methods/mt_receipts01/publish answered 200 with a publish result whose " +
        "`validation` is not an object",
    );
    expect((err as ProblemError).problem).toMatchObject({
      code: "client.response_unreadable",
      domain: "runtime",
      retry: "no",
    });
  });

  it("narrows on outcome", () => {
    expectTypeOf<Extract<MethodPublishResult, { outcome: "refused" }>>().toHaveProperty("reason");
    expectTypeOf<Extract<MethodPublishResult, { outcome: "published" }>>().toHaveProperty(
      "version",
    );
    expectTypeOf<MethodPublishResult["outcome"]>().toEqualTypeOf<
      "published" | "unchanged" | "refused"
    >();
  });

  it.each([
    ["an outcome it does not know", { outcome: "queued", method: WIRE_METHOD }, "outcome"],
    ["no outcome", { version: SUMMARY, method: WIRE_METHOD }, "outcome"],
    ["no method", { outcome: "published", version: SUMMARY }, "method"],
  ])("throws a typed ApiResponseError for a publish result with %s", async (_, body, member) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, body));

    const err = await client
      .publishMethod("mt_receipts01", { expected_draft_updated_at: "t0" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).message).toContain(
      `API POST /v1/methods/mt_receipts01/publish answered 200 with a publish result whose \`${member}\``,
    );
    expect((err as ProblemError).problem).toMatchObject({ domain: "runtime", retry: "no" });
  });

  it("refuses a call with no token before sending anything", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await client
      .publishMethod("mt_receipts01", {} as unknown as { expected_draft_updated_at: string })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toContain("expected_draft_updated_at");
    expect(spy).not.toHaveBeenCalled();
  });

  it("surfaces a stale token as a 409 pipelex.catalog.update_conflict, publishing nothing", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemResponse("pipelex.catalog.update_conflict", 409, {
        detail: "The draft moved.",
        location: { field: "expected_draft_updated_at" },
      }),
    );

    const err = await client
      .publishMethod("mt_receipts01", { expected_draft_updated_at: "t0" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).code).toBe("pipelex.catalog.update_conflict");
    expect((err as ApiResponseError).problem.location?.field).toBe("expected_draft_updated_at");
  });
});

describe("listMethodVersions", () => {
  it("GETs /v1/methods/{id}/versions and maps the page envelope", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { items: [SUMMARY], next_cursor: "c2" }));

    const page = await client.listMethodVersions("mt_receipts01");

    expect(onlyRequest(spy).url).toBe(`${BASE_URL}/v1/methods/mt_receipts01/versions`);
    expect(page).toEqual({ items: [SUMMARY], nextCursor: "c2" });
  });

  it("forwards limit and cursor, an explicit empty cursor included", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(200, { items: [], next_cursor: null })),
      );

    await client.listMethodVersions("mt_receipts01", { limit: 5, cursor: "c1" });
    expect(onlyRequest(spy).url).toBe(
      `${BASE_URL}/v1/methods/mt_receipts01/versions?limit=5&cursor=c1`,
    );

    spy.mockClear();
    await client.listMethodVersions("mt_receipts01", { cursor: "" });
    expect(onlyRequest(spy).url).toBe(`${BASE_URL}/v1/methods/mt_receipts01/versions?cursor=`);
  });

  it("reads the note of a version the platform published itself, and null on a person's", async () => {
    const copied = {
      ...SUMMARY,
      version: 1,
      note: "Copied from the template Invoices",
    } satisfies MethodVersionSummary;
    const published = { ...SUMMARY, version: 2, note: null } satisfies MethodVersionSummary;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { items: [published, copied, SUMMARY], next_cursor: null }),
    );

    const page = await makeClient().listMethodVersions("mt_receipts01");

    // The last is a version from a platform that predates the field.
    expect(page.items.map((item) => item.note)).toEqual([
      null,
      "Copied from the template Invoices",
      undefined,
    ]);
    expectTypeOf<MethodVersionSummary["note"]>().toEqualTypeOf<string | null | undefined>();
  });

  it("reads a never-published method's empty last page", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { items: [], next_cursor: null }),
    );

    await expect(client.listMethodVersions("mt_receipts01")).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it("throws a typed ApiResponseError on a page it cannot walk", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [SUMMARY] }));

    const err = await client.listMethodVersions("mt_receipts01").catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).message).toBe(
      "API GET /v1/methods/mt_receipts01/versions answered 200 with a page whose " +
        "`next_cursor` is neither a string nor null",
    );
  });
});

describe("getMethodVersion", () => {
  it("GETs /v1/methods/{id}/versions/{n} and reads the version with its files", async () => {
    const client = makeClient();
    const wire = { ...SUMMARY, method_id: "mt_receipts01", files: FILES };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, wire));

    const version = await client.getMethodVersion("mt_receipts01", 3);

    expect(onlyRequest(spy).url).toBe(`${BASE_URL}/v1/methods/mt_receipts01/versions/3`);
    expect(version).toEqual(wire);
    expect(version.files.map((file) => file.path)).toEqual(["helper.py", "main.mthds"]);
  });

  it("surfaces a version stored before methods were trees as the platform's own fault", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemResponse("runtime.unexpected", 500, {
        detail: "Version 3 names no tree.",
        domain: "runtime",
      }),
    );

    const err = await makeClient()
      .getMethodVersion("mt_receipts01", 3)
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).code).toBe("runtime.unexpected");
    expect((err as ProblemError).problem).toMatchObject({ domain: "runtime", retry: "no" });
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "refuses the version %s before sending anything",
    async (version) => {
      const client = makeClient();
      const spy = vi.spyOn(globalThis, "fetch");

      const err = await client
        .getMethodVersion("mt_receipts01", version)
        .catch((thrown: unknown) => thrown);

      expect(err).toBeInstanceOf(RequestArgumentError);
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a zero", 0, "0"],
    ["a numeric string", "3", "string"],
    ["an object with no prototype", Object.create(null) as unknown, "object"],
  ])("refuses %s in the wording every argument refusal has", async (_label, version, got) => {
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await makeClient()
      .getMethodVersion("mt_receipts01", version as number)
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toBe(
      `getMethodVersion() takes a version number, a positive integer; got ${got}.`,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("surfaces an unknown version as a 404 pipelex.catalog.not_found naming a version", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemResponse("pipelex.catalog.not_found", 404, {
        detail: "No version 9.",
        params: { resource: "version" },
      }),
    );

    const err = await client
      .getMethodVersion("mt_receipts01", 9)
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).code).toBe("pipelex.catalog.not_found");
    expect((err as ApiResponseError).problem.params).toEqual({ resource: "version" });
    // A named 404 is the caller's: no retry turns version 9 into one that exists.
    expect((err as ProblemError).problem).toMatchObject({ domain: "input", retry: "no" });
  });

  it.each([
    ["no files", undefined, "is not an array"],
    ["files that are not a list", { "main.mthds": FILES[1] }, "is not an array"],
    [
      "an entry that is not an object",
      ["main.mthds"],
      "holds an entry that is not an object, at [0]",
    ],
    [
      "an entry with no link",
      [{ ...FILES[0], url: undefined }],
      "holds an entry whose `url` is not a string, at [0]",
    ],
    [
      "an entry with a fractional size",
      [FILES[0], { ...FILES[1], size: 1.5 }],
      "holds an entry whose `size` is not a non-negative integer, at [1]",
    ],
  ])("throws a typed ApiResponseError for a version with %s", async (_label, files, fault) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...SUMMARY, method_id: "m1", files }),
    );

    const err = await makeClient()
      .getMethodVersion("m1", 3)
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).message).toBe(
      `API GET /v1/methods/m1/versions/3 answered 200 with a published version whose \`files\` ${fault}`,
    );
    expect((err as ProblemError).problem).toMatchObject({ domain: "runtime", retry: "no" });
  });
});

describe("the method routes take a bare id", () => {
  const SELECTOR = "mt_receipts01@3";
  const calls: [string, (client: PipelexApiClient) => Promise<unknown>][] = [
    ["getMethod", (client) => client.getMethod(SELECTOR)],
    ["writeDraft", (client) => client.writeDraft(SELECTOR, { files: { "main.mthds": "src" } })],
    ["renameMethod", (client) => client.renameMethod(SELECTOR, { name: "Receipts" })],
    [
      "publishMethod",
      (client) => client.publishMethod(SELECTOR, { expected_draft_updated_at: "t" }),
    ],
    ["listMethodVersions", (client) => client.listMethodVersions(SELECTOR)],
    ["getMethodVersion", (client) => client.getMethodVersion(SELECTOR, 3)],
    ["copyMethod", (client) => client.copyMethod(SELECTOR, { destination_org_id: "org_team" })],
    ["deleteMethod", (client) => client.deleteMethod(SELECTOR)],
  ];

  it.each(calls)(
    "%s refuses a suffixed id before sending anything, saying how to read what it names",
    async (_name, call) => {
      const spy = vi.spyOn(globalThis, "fetch");

      const err = await call(makeClient()).catch((thrown: unknown) => thrown);

      expect(err).toBeInstanceOf(RequestArgumentError);
      expect((err as RequestArgumentError).message).toBe(
        '"mt_receipts01@3" carries a version suffix, and the method routes take a bare catalog ' +
          "id: they address the method itself, never one of its versions. Strip the suffix " +
          "with parseMethodSelector, and read a published version with getMethodVersion.",
      );
      expect((err as ProblemError).problem).toMatchObject({ domain: "input", retry: "no" });
      expect(spy).not.toHaveBeenCalled();
    },
  );
});

describe("the run routes' linkage form takes a bare id", () => {
  const INLINE_SOURCES: [string, Record<string, unknown>][] = [
    ["files", { files: { "main.mthds": 'domain = "receipts"' } }],
    ["contents", { contents: { "main.mthds": 'domain = "receipts"' } }],
    ["directory", { directory: "methods/receipts" }],
  ];
  const ROUTES: [string, (client: PipelexApiClient, options: object) => Promise<unknown>][] = [
    ["start", (client, options) => client.start(options)],
    ["execute", (client, options) => client.execute(options)],
  ];
  const cases = ROUTES.flatMap(([route, call]) =>
    INLINE_SOURCES.flatMap(([source, inline]) =>
      ["mt_receipts01@3", "mt_receipts01@draft"].map(
        (selector) => [route, source, selector, call, inline] as const,
      ),
    ),
  );

  it.each(cases)(
    "%s refuses %s beside %s before sending anything",
    async (_route, _source, selector, call, inline) => {
      const spy = vi.spyOn(globalThis, "fetch");

      const err = await call(makeClient(), { ...inline, method_id: selector }).catch(
        (thrown: unknown) => thrown,
      );

      expect(err).toBeInstanceOf(RequestArgumentError);
      expect((err as RequestArgumentError).message).toBe(
        `method_id "${selector}" beside the method's tree is run-history linkage and must be a ` +
          "bare catalog id: the tree is what runs, so a version suffix would claim a version " +
          "that did not. Send the bare id (parseMethodSelector(...).method_id), or drop the " +
          "tree to run the version the selector names.",
      );
      expect((err as ProblemError).problem).toMatchObject({ domain: "input", retry: "no" });
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["files", { files: null }],
    ["directory", { directory: "" }],
  ])(
    "sends a suffixed id beside an absent %s, which carries no tree to link",
    async (_source, empty) => {
      const client = makeClient();
      const spy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(
          jsonResponse(202, { pipeline_run_id: "run-9", state: "STARTED", created_at: "t0" }),
        );

      await client.start({ ...empty, method_id: "mt_receipts01@draft" });

      const body = onlyRequest(spy).body as Record<string, unknown>;
      expect(body.method_id).toBe("mt_receipts01@draft");
      expect(body.files).toBeUndefined();
    },
  );

  it("sends a bare id beside the method's tree, the linkage the history is filed under", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse(202, { pipeline_run_id: "run-9", state: "STARTED", created_at: "t0" }),
      );

    await client.start({ method_id: "mt_receipts01", files: { "main.mthds": "domain = 'x'" } });

    expect(onlyRequest(spy).body).toEqual({
      method_id: "mt_receipts01",
      files: { "main.mthds": "domain = 'x'" },
    });
  });
});

describe("the removed whole-method write", () => {
  it("is gone from the client: the draft write and the rename replace it", () => {
    const client = makeClient();
    expect("updateMethod" in client).toBe(false);
    expectTypeOf<PipelexApiClient>().not.toHaveProperty("updateMethod");
  });
});

describe("the method resource", () => {
  it("types deletion_state on MethodData, optional, as MethodSummary types it", () => {
    expectTypeOf<MethodData["deletion_state"]>().toEqualTypeOf<
      MethodDeletionState | null | undefined
    >();
    expectTypeOf<MethodData["deletion_state"]>().toEqualTypeOf<MethodSummary["deletion_state"]>();
  });

  it("hands back the deletion_state a method read carries", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...WIRE_METHOD, files: FILES, deletion_state: "pending" }),
    );

    const method = ownMethod(await client.getMethod("mt_receipts01"));

    expect(method.deletion_state).toBe("pending");
  });

  it("carries no source field: a method is a tree", () => {
    expectTypeOf<MethodData>().not.toHaveProperty("mthds");
    expectTypeOf<MethodData>().not.toHaveProperty("python");
    expectTypeOf<MethodVersionSummary>().not.toHaveProperty("source_digest");
    expectTypeOf<MethodData["draft_digest"]>().toEqualTypeOf<string | null>();
    expectTypeOf<MethodVersionSummary["tree_digest"]>().toEqualTypeOf<string | null>();
  });
});

describe("getMethod", () => {
  it("GETs /v1/methods/{id} and reads the method with its draft's files", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { ...WIRE_METHOD, files: FILES }));

    const method = ownMethod(await client.getMethod("mt_receipts01"));

    expect(onlyRequest(spy).url).toBe(`${BASE_URL}/v1/methods/mt_receipts01`);
    expect(method).toEqual(METHOD_DETAIL);
    // The draft is unchanged since its latest version: both digests name the same tree.
    expect(method.draft_digest).toBe(method.latest_published?.tree_digest);
  });

  it("reads an empty draft: no files, and no digest", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...WIRE_METHOD, files: [], draft_digest: null }),
    );

    const method = ownMethod(await makeClient().getMethod("mt_receipts01"));

    expect(method.files).toEqual([]);
    expect(method.draft_digest).toBeNull();
  });

  it("throws a typed ApiResponseError for a method read with no files", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, WIRE_METHOD));

    const err = await makeClient()
      .getMethod("mt_receipts01")
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).message).toBe(
      "API GET /v1/methods/mt_receipts01 answered 200 with a stored method whose `files` is not " +
        "an array",
    );
  });

  it("surfaces a draft naming a tree the platform holds no record of as its own fault", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemResponse("runtime.unexpected", 500, {
        detail: "The method names a tree the organization holds no record of.",
        domain: "runtime",
      }),
    );

    const err = await makeClient()
      .getMethod("mt_receipts01")
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ProblemError).problem).toMatchObject({ domain: "runtime", retry: "no" });
  });
});

describe("the method error codes", () => {
  it("names the codes a method caller branches on", () => {
    expectTypeOf<MethodErrorCode>().toEqualTypeOf<
      | "pipelex.catalog.update_conflict"
      | "pipelex.catalog.being_deleted"
      | "pipelex.catalog.not_published"
      | "pipelex.catalog.not_found"
      | "pipelex.org.not_found"
      | "pipelex.catalog.copy_too_large"
    >();
  });

  it("surfaces a never-published bare id's 409 pipelex.catalog.not_published, not retryable", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemResponse("pipelex.catalog.not_published", 409, {
        detail:
          "mt_receipts01 has no published version; run mt_receipts01@draft or publish it first.",
      }),
    );

    const err = await client
      .validate({ method_id: "mt_receipts01" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    const refused = err as ApiResponseError;
    expect(refused.code satisfies string).toBe("pipelex.catalog.not_published");
    expect(refused.problem.detail).toContain("@draft");
    expect((refused as ProblemError).problem).toMatchObject({ domain: "input", retry: "no" });
  });
});

describe("which version a run ran", () => {
  it("types tree_digest and crate_fingerprint on the run detail, optional", () => {
    expectTypeOf<RunDetail["tree_digest"]>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<RunDetail["crate_fingerprint"]>().toEqualTypeOf<string | null | undefined>();
  });

  it("types method_version and source_digest on every run record, optional", () => {
    expectTypeOf<RunPublic["method_version"]>().toEqualTypeOf<
      number | "draft" | null | undefined
    >();
    expectTypeOf<RunPublic["source_digest"]>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<PipelineRun["method_version"]>().toEqualTypeOf<
      number | "draft" | null | undefined
    >();
    expectTypeOf<RunHistoryItem["method_version"]>().toEqualTypeOf<
      number | "draft" | null | undefined
    >();
    expectTypeOf<RunHistoryItem["source_digest"]>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<PipelexRunResultStart["method_version"]>().toEqualTypeOf<
      number | "draft" | null | undefined
    >();
  });

  it("passes a selector through to start untouched, and hands back the ack's method_version", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(202, {
        pipeline_run_id: "run-9",
        state: "STARTED",
        created_at: "t0",
        method_version: 3,
      }),
    );

    const ack = await client.start({ method_id: "mt_receipts01@3" });

    const req = onlyRequest(spy);
    expect(req.url).toBe(`${BASE_URL}/v1/start`);
    expect((req.body as { method_id?: string }).method_id).toBe("mt_receipts01@3");
    expect(ack.method_version).toBe(3);
  });

  it("hands the recorded version and digest back on the run detail and the history", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse(200, {
          pipeline_run_id: "run-1",
          method_id: "mt_receipts01",
          pipe_code: null,
          status: "COMPLETED",
          created_at: "t0",
          method_version: "draft",
          source_digest: SOURCE_DIGEST,
          tree_digest: DIGEST,
          crate_fingerprint: "a1b2c3",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          items: [
            {
              pipeline_run_id: "run-2",
              method_id: "mt_receipts01",
              created_by_user_id: "u1",
              status: "COMPLETED",
              created_at: "t1",
              method_version: 3,
              source_digest: SOURCE_DIGEST,
            },
            {
              pipeline_run_id: "run-3",
              method_id: "mt_receipts01",
              created_by_user_id: "u1",
              status: "FAILED",
              created_at: "t2",
            },
          ],
          next_cursor: null,
        }),
      );

    const detail = await client.getRunDetail("run-1");
    const page = await client.listRuns({ methodId: "mt_receipts01" });

    expect(detail.method_version).toBe("draft");
    expect(detail.source_digest).toBe(SOURCE_DIGEST);
    expect(detail.tree_digest).toBe(DIGEST);
    expect(detail.crate_fingerprint).toBe("a1b2c3");
    expect(page.items[0]?.method_version).toBe(3);
    // A row a platform recorded before versions existed carries neither, and still reads.
    expect(page.items[1]?.method_version).toBeUndefined();
    expect(page.items[1]?.source_digest).toBeUndefined();
  });
});
