/**
 * An app's fixed inputs: the read of the map (`getMethodFixedInputs`), the fix of one input
 * (`fixMethodInput`) and its unfix (`unfixMethodInput`), each answering the whole map, all against
 * a mocked fetch. The type-level assertions bite in `npm run typecheck:test`, which `make check`
 * runs. The Python twin is `python/tests/unit/test_client_method_fixed_inputs.py`.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { ProblemError } from "mthds/protocol";
import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError, RequestArgumentError } from "../src/errors.js";
import type {
  FixedInputValue,
  MethodFixedInput,
  MethodFixedInputs,
  MethodFixedInputsReadOptions,
  MethodFixedInputWriteOptions,
} from "../src/index.js";
import { problemResponse } from "./helpers/problems.js";

const BASE_URL = "http://localhost:8081";
const METHOD_ID = "mt_contracts01";
const FIXED_INPUTS_URL = `${BASE_URL}/v1/methods/${METHOD_ID}/fixed-inputs`;

/** A stored file fixed as a reference input, as the platform serves it. */
const PLAYBOOK: MethodFixedInput = {
  value: {
    concept: "legal.NegotiationPlaybook",
    content: { url: "pipelex-storage://org_1/assets/3f9a.pdf", filename: "Acme playbook.pdf" },
  },
  fixed_by_user_id: "user_1",
  fixed_at: "2026-11-29T10:00:00.000000Z",
};

/** A text fixed as a setting input. */
const LANGUAGE: MethodFixedInput = {
  value: { concept: "Text", content: "fr" },
  fixed_by_user_id: "user_1",
  fixed_at: "2026-11-29T10:02:11.000000Z",
};

/** The map with both inputs fixed, as every route answers it. */
const MAP = {
  method_id: METHOD_ID,
  fixed: { playbook: PLAYBOOK, language: LANGUAGE },
  updated_at: "2026-11-29T10:02:11.000000Z",
};

/** The map of a method nobody ever fixed anything on. */
const EMPTY_MAP = { method_id: METHOD_ID, fixed: {}, updated_at: null };

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** An answer whose body is the JSON text given, for numbers `JSON.stringify` cannot write. */
function textResponse(status: number, text: string): Response {
  return new Response(text, { status, headers: { "Content-Type": "application/json" } });
}

/** The URL, method and raw body of the one fetch call the spy recorded. */
function onlyRequest(spy: ReturnType<typeof vi.spyOn>): {
  url: string;
  method: string;
  text: string | undefined;
} {
  expect(spy).toHaveBeenCalledTimes(1);
  const [url, init] = spy.mock.calls[0] as [string, RequestInit];
  return {
    url,
    method: String(init.method),
    text: typeof init.body === "string" ? init.body : undefined,
  };
}

function headersOf(spy: ReturnType<typeof vi.spyOn>): Record<string, string> {
  return (spy.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
}

async function failureOf(call: () => Promise<unknown>): Promise<unknown> {
  return call().then(
    () => {
      throw new Error("expected the call to fail");
    },
    (thrown: unknown) => thrown,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the fixed-input types", () => {
  it("types each call and the map every one answers", () => {
    expectTypeOf<PipelexApiClient["getMethodFixedInputs"]>().toEqualTypeOf<
      (methodId: string, options?: MethodFixedInputsReadOptions) => Promise<MethodFixedInputs>
    >();
    expectTypeOf<PipelexApiClient["fixMethodInput"]>().toEqualTypeOf<
      (
        methodId: string,
        inputName: string,
        value: FixedInputValue,
        options?: MethodFixedInputWriteOptions,
      ) => Promise<MethodFixedInputs>
    >();
    expectTypeOf<PipelexApiClient["unfixMethodInput"]>().toEqualTypeOf<
      (
        methodId: string,
        inputName: string,
        options?: MethodFixedInputWriteOptions,
      ) => Promise<MethodFixedInputs>
    >();
    expectTypeOf<MethodFixedInputs["fixed"]>().toEqualTypeOf<Record<string, MethodFixedInput>>();
    expectTypeOf<MethodFixedInputs["updated_at"]>().toEqualTypeOf<string | null>();
    // A fixed value is in the run wire's shape, so it goes into a run's inputs as it stands.
    expectTypeOf<MethodFixedInput["value"]>().toEqualTypeOf<FixedInputValue>();
  });
});

describe("getMethodFixedInputs", () => {
  it("GETs the map and answers it, in the order the inputs were first fixed", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));

    const map = await makeClient().getMethodFixedInputs(METHOD_ID);

    const { url, method, text } = onlyRequest(spy);
    expect(url).toBe(FIXED_INPUTS_URL);
    expect(method).toBe("GET");
    expect(text).toBeUndefined();
    expect(map).toEqual(MAP);
    expect(Object.keys(map.fixed)).toEqual(["playbook", "language"]);
  });

  it("answers an empty map, `updated_at` null, for a method nothing was ever fixed on", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EMPTY_MAP));

    const map = await makeClient().getMethodFixedInputs(METHOD_ID);

    expect(map).toEqual(EMPTY_MAP);
  });

  it("reads a missing or non-string `updated_at` as null", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { method_id: METHOD_ID, fixed: {}, updated_at: 7 }),
    );

    const map = await makeClient().getMethodFixedInputs(METHOD_ID);

    expect(map.updated_at).toBeNull();
  });

  it("keeps a member a later platform adds, on the map and on an entry", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, {
        ...MAP,
        revision_hint: 3,
        fixed: { language: { ...LANGUAGE, stale: false } },
      }),
    );

    const map = await makeClient().getMethodFixedInputs(METHOD_ID);

    expect(map).toMatchObject({ revision_hint: 3 });
    expect(map.fixed.language).toEqual({ ...LANGUAGE, stale: false });
  });

  it.each([
    ["is not an object", 7],
    ["has no value", { fixed_by_user_id: "user_1", fixed_at: "t" }],
    ["has a value that is not an object", { ...LANGUAGE, value: "fr" }],
    ["has a value with no concept", { ...LANGUAGE, value: { content: "fr" } }],
    ["has a value with no content", { ...LANGUAGE, value: { concept: "Text" } }],
    ["has no fixed_by_user_id", { value: LANGUAGE.value, fixed_at: "t" }],
    ["has a fixed_at that is not a string", { ...LANGUAGE, fixed_at: 3 }],
  ])("leaves out an entry that %s, keeping the others", async (_name, entry) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...MAP, fixed: { playbook: PLAYBOOK, broken: entry } }),
    );

    const map = await makeClient().getMethodFixedInputs(METHOD_ID);

    expect(map.fixed).toEqual({ playbook: PLAYBOOK });
  });

  it("keeps a value whose content is null, which a concept may take", async () => {
    const entry = { ...LANGUAGE, value: { concept: "Text", content: null } };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...MAP, fixed: { language: entry } }),
    );

    const map = await makeClient().getMethodFixedInputs(METHOD_ID);

    expect(map.fixed.language).toEqual(entry);
  });

  it("reads an integer past the safe range in a value's content as a bigint, digit for digit", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      textResponse(
        200,
        `{"method_id":"${METHOD_ID}","fixed":{"budget":{"value":{"concept":"Number",` +
          `"content":12345678901234567891},"fixed_by_user_id":"user_1","fixed_at":"t"}},` +
          `"updated_at":"t"}`,
      ),
    );

    const map = await makeClient().getMethodFixedInputs(METHOD_ID);

    expect(map.fixed.budget!.value.content).toBe(12345678901234567891n);
  });

  it.each([
    ["no method_id", { fixed: {}, updated_at: null }, "`method_id` is not a string"],
    ["a fixed that is not an object", { ...MAP, fixed: [] }, "`fixed` is not an object"],
    ["no fixed", { method_id: METHOD_ID, updated_at: null }, "`fixed` is not an object"],
  ])("refuses an answer with %s as one it cannot read", async (_name, body, fault) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, body));

    const err = await failureOf(() => makeClient().getMethodFixedInputs(METHOD_ID));

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).problem.code).toBe("client.response_unreadable");
    expect((err as Error).message).toContain(fault);
  });

  it("cancels the read on the caller's signal, its reason propagating untouched", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    );
    const controller = new AbortController();
    const reason = new Error("the page went away");

    const pending = failureOf(() =>
      makeClient().getMethodFixedInputs(METHOD_ID, { signal: controller.signal }),
    );
    controller.abort(reason);

    expect(await pending).toBe(reason);
  });

  it("refuses a suffixed method id before sending anything", async () => {
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await failureOf(() => makeClient().getMethodFixedInputs(`${METHOD_ID}@3`));

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as ProblemError).problem.params).toEqual({
      argument: "method_id",
      reason: "version_suffix",
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown method", 404, "pipelex.catalog.not_found"],
    ["a method being erased", 409, "pipelex.catalog.being_deleted"],
  ])("throws the platform's refusal of %s", async (_name, status, code) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(problemResponse(code, status));

    const err = await failureOf(() => makeClient().getMethodFixedInputs(METHOD_ID));

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).status).toBe(status);
    expect((err as ApiResponseError).problem.code).toBe(code);
  });
});

describe("fixMethodInput", () => {
  it("PUTs the closed `{concept, content}` body on the input's route and answers the map", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));

    const map = await makeClient().fixMethodInput(METHOD_ID, "language", {
      concept: "Text",
      content: "fr",
    });

    const { url, method, text } = onlyRequest(spy);
    expect(url).toBe(`${FIXED_INPUTS_URL}/language`);
    expect(method).toBe("PUT");
    expect(JSON.parse(text!)).toEqual({ concept: "Text", content: "fr" });
    expect(map).toEqual(MAP);
  });

  it("sends only `concept` and `content`, so a value read back from the map can be passed as it is", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));
    const value = { ...PLAYBOOK.value, fixed_at: "t", extra: 1 } as FixedInputValue;

    await makeClient().fixMethodInput(METHOD_ID, "playbook", value);

    expect(JSON.parse(onlyRequest(spy).text!)).toEqual(PLAYBOOK.value);
  });

  it("sends a content of null as null", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));

    await makeClient().fixMethodInput(METHOD_ID, "language", { concept: "Text", content: null });

    expect(onlyRequest(spy).text).toBe('{"concept":"Text","content":null}');
  });

  it("sends a bigint content as its exact digits", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));

    await makeClient().fixMethodInput(METHOD_ID, "budget", {
      concept: "Number",
      content: 12345678901234567891n,
    });

    expect(onlyRequest(spy).text).toBe('{"concept":"Number","content":12345678901234567891}');
  });

  it("encodes the input name as one path segment", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));

    await makeClient().fixMethodInput(METHOD_ID, "a/b", { concept: "Text", content: "x" });

    expect(onlyRequest(spy).url).toBe(`${FIXED_INPUTS_URL}/a%2Fb`);
  });

  it("sends the key as the Idempotency-Key header, never in the body", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));

    await makeClient().fixMethodInput(
      METHOD_ID,
      "language",
      { concept: "Text", content: "fr" },
      { idempotencyKey: "fix-1" },
    );

    expect(headersOf(spy)["Idempotency-Key"]).toBe("fix-1");
    expect(JSON.parse(onlyRequest(spy).text!)).toEqual({ concept: "Text", content: "fr" });
  });

  it("sends no Idempotency-Key header without a key", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, MAP));

    await makeClient().fixMethodInput(
      METHOD_ID,
      "language",
      { concept: "Text", content: "fr" },
      { idempotencyKey: null },
    );

    expect(headersOf(spy)["Idempotency-Key"]).toBeUndefined();
  });

  it("refuses a malformed key before any request, naming what it does", async () => {
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await failureOf(() =>
      makeClient().fixMethodInput(
        METHOD_ID,
        "language",
        { concept: "Text", content: "fr" },
        { idempotencyKey: "" },
      ),
    );

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toContain("Leave it out to fix the input without one.");
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ["a value that is not an object", "fr", "value", "not_an_object"],
    ["a value that is null", null, "value", "not_an_object"],
    ["a value that is an array", [], "value", "not_an_object"],
    ["no concept", { content: "fr" }, "concept", "not_a_string"],
    ["a concept that is not a string", { concept: 3, content: "fr" }, "concept", "not_a_string"],
    ["an empty concept", { concept: "", content: "fr" }, "concept", "empty"],
    ["no content", { concept: "Text" }, "content", "missing"],
    ["a NaN content", { concept: "Number", content: NaN }, "content", "not_finite"],
    [
      "an infinity nested in the content",
      { concept: "Number", content: { rows: [{ total: 1 }, { total: Infinity }] } },
      "content",
      "not_finite",
    ],
    [
      "a negative infinity in a list",
      { concept: "Number", content: [1, -Infinity] },
      "content",
      "not_finite",
    ],
  ])("refuses %s before sending anything", async (_name, value, argument, reason) => {
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await failureOf(() =>
      makeClient().fixMethodInput(METHOD_ID, "language", value as unknown as FixedInputValue),
    );

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as ProblemError).problem.params).toEqual({ argument, reason });
    expect(spy).not.toHaveBeenCalled();
  });

  it("names where the content holds a number that is not finite", async () => {
    const err = await failureOf(() =>
      makeClient().fixMethodInput(METHOD_ID, "budget", {
        concept: "Number",
        content: { rows: [{ total: 1 }, { total: NaN }] },
      }),
    );

    expect((err as Error).message).toContain("at `content.rows[1].total`");
  });

  it.each([
    ["a runner", 403, "auth.forbidden"],
    ["an unknown method", 404, "pipelex.catalog.not_found"],
    ["a method being erased", 409, "pipelex.catalog.being_deleted"],
    ["a map too large for its item", 413, "request.too_large"],
    ["an input name or a body breaking its shape", 422, "request.invalid"],
    ["an address in another organization", 403, "pipelex.org.mismatch"],
    ["a malformed storage address", 422, "pipelex.storage.uri_invalid"],
    ["a url read as a local path", 422, "security.input_url_refused"],
    ["a decoder marker", 422, "pipelex.security.reserved_key"],
    ["a file of a deleted run", 422, "input.reference_not_found"],
    ["a file too large to copy", 422, "input.too_large"],
    ["a map that kept changing under the write", 503, "runtime.unavailable"],
  ])("throws the platform's refusal of %s", async (_name, status, code) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(problemResponse(code, status));

    const err = await failureOf(() =>
      makeClient().fixMethodInput(METHOD_ID, "language", { concept: "Text", content: "fr" }),
    );

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).status).toBe(status);
    expect((err as ApiResponseError).problem.code).toBe(code);
  });

  it("refuses an answer that is not the map as one it cannot read", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { fixed: {} }));

    const err = await failureOf(() =>
      makeClient().fixMethodInput(METHOD_ID, "language", { concept: "Text", content: "fr" }),
    );

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).problem.code).toBe("client.response_unreadable");
  });
});

describe("unfixMethodInput", () => {
  it("DELETEs the input's route with no body and answers the map", async () => {
    const answer = { ...MAP, fixed: { playbook: PLAYBOOK } };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, answer));

    const map = await makeClient().unfixMethodInput(METHOD_ID, "language");

    const { url, method, text } = onlyRequest(spy);
    expect(url).toBe(`${FIXED_INPUTS_URL}/language`);
    expect(method).toBe("DELETE");
    expect(text).toBeUndefined();
    expect(map).toEqual(answer);
  });

  it("answers the map unchanged for an input that was not fixed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EMPTY_MAP));

    const map = await makeClient().unfixMethodInput(METHOD_ID, "language");

    expect(map).toEqual(EMPTY_MAP);
  });

  it("sends the key as the Idempotency-Key header", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EMPTY_MAP));

    await makeClient().unfixMethodInput(METHOD_ID, "language", { idempotencyKey: "unfix-1" });

    expect(headersOf(spy)["Idempotency-Key"]).toBe("unfix-1");
  });

  it("refuses a malformed key before any request, naming what it does", async () => {
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await failureOf(() =>
      makeClient().unfixMethodInput(METHOD_ID, "language", { idempotencyKey: "a b" }),
    );

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toContain("Leave it out to unfix the input without one.");
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ["a runner", 403, "auth.forbidden"],
    ["an unknown method", 404, "pipelex.catalog.not_found"],
    ["a method being erased", 409, "pipelex.catalog.being_deleted"],
    ["an input name that is not snake_case", 422, "request.invalid"],
  ])("throws the platform's refusal of %s", async (_name, status, code) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(problemResponse(code, status));

    const err = await failureOf(() => makeClient().unfixMethodInput(METHOD_ID, "language"));

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).status).toBe(status);
    expect((err as ApiResponseError).problem.code).toBe(code);
  });
});
