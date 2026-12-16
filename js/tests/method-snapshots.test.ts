/**
 * A method's snapshot (`createMethodSnapshot`): the route and the selector it takes, the link it
 * answers, what is thrown, and the link kept out of every error, against a mocked fetch. The
 * type-level assertions bite in `npm run typecheck:test`, which `make check` runs.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError } from "../src/errors.js";
import type { MethodSnapshotLink, MethodSnapshotOptions } from "../src/index.js";
import { problemResponse } from "./helpers/problems.js";

const BASE_URL = "http://localhost:8081";
const METHOD_ID = "mt_receipts01";
const TOKEN = "fixture-snapshot-token";

const LINK: MethodSnapshotLink = {
  url: `${BASE_URL}/v1/public/method-snapshots?token=${TOKEN}`,
  expires_at: "2026-12-16T11:00:00Z",
  method_id: `${METHOD_ID}@3`,
};

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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
  vi.useRealTimers();
});

describe("createMethodSnapshot", () => {
  it("types the call and the link it answers", () => {
    expectTypeOf<PipelexApiClient["createMethodSnapshot"]>().toEqualTypeOf<
      (methodId: string, options?: MethodSnapshotOptions) => Promise<MethodSnapshotLink>
    >();
    expectTypeOf<MethodSnapshotLink>().toEqualTypeOf<{
      url: string;
      expires_at: string;
      method_id: string;
    }>();
  });

  it.each([METHOD_ID, `${METHOD_ID}@3`, `${METHOD_ID}@draft`])(
    "POSTs %s in the path with no body, and answers the link as it came",
    async (selector) => {
      const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, LINK));

      const link = await makeClient().createMethodSnapshot(selector);

      expect(spy).toHaveBeenCalledTimes(1);
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      // The `@` of a selector travels as itself, not as `%40`.
      expect(url).toBe(`${BASE_URL}/v1/methods/${selector}/snapshots`);
      expect(new Request(url).url).toBe(url);
      expect(init.method).toBe("POST");
      expect(init.body).toBeUndefined();
      expect(link).toEqual(LINK);
    },
  );

  it.each([
    ["a method never published", METHOD_ID, 409, "pipelex.catalog.not_published", undefined],
    ["an unknown method", METHOD_ID, 404, "pipelex.catalog.not_found", { resource: "method" }],
    [
      "a version never published",
      `${METHOD_ID}@9`,
      404,
      "pipelex.catalog.not_found",
      { resource: "version" },
    ],
    ["a caller who does not build the method", METHOD_ID, 403, "auth.forbidden", undefined],
    ["a malformed suffix", `${METHOD_ID}@0`, 422, "pipelex.catalog.selector_invalid", undefined],
    ["a method that does not load", METHOD_ID, 422, "method.invalid", undefined],
    [
      "a snapshot too large for its link",
      METHOD_ID,
      422,
      "method.package_invalid",
      { reason: "snapshot_too_large", limit: 9830400 },
    ],
  ])("throws the platform's refusal of %s", async (_name, selector, status, code, params) => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(problemResponse(code, status, params === undefined ? {} : { params }));

    const err = await failureOf(() => makeClient().createMethodSnapshot(selector));

    // The platform judges the selector: the client sends even a malformed suffix.
    expect(spy.mock.calls[0]?.[0]).toBe(`${BASE_URL}/v1/methods/${selector}/snapshots`);
    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).status).toBe(status);
    expect((err as ApiResponseError).code).toBe(code);
    expect((err as ApiResponseError).problem.params).toEqual(params);
  });

  it.each([
    ["no url", { ...LINK, url: undefined, href: LINK.url }, "url"],
    ["no expires_at", { ...LINK, expires_at: undefined }, "expires_at"],
    ["a method_id that is not a string", { ...LINK, method_id: 3 }, "method_id"],
  ])(
    "refuses an answer with %s as one it cannot read, its link redacted",
    async (_name, body, member) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, body));

      const err = await failureOf(() => makeClient().createMethodSnapshot(METHOD_ID));

      expect(err).toBeInstanceOf(ApiResponseError);
      expect((err as ApiResponseError).code).toBe("client.response_unreadable");
      expect((err as Error).message).toBe(
        `API POST /v1/methods/${METHOD_ID}/snapshots answered 201 with a snapshot link whose ` +
          `\`${member}\` is not a string`,
      );
      expect((err as ApiResponseError).responseBody).not.toContain(TOKEN);
    },
  );

  it("waits past the platform's 27-second deadline for its answer", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
        setTimeout(() => resolve(jsonResponse(201, LINK)), 28_000);
      });
    });

    const pending = makeClient().createMethodSnapshot(METHOD_ID);
    const settled = expect(pending).resolves.toEqual(LINK);
    await vi.advanceTimersByTimeAsync(28_000);

    await settled;
  });

  it("passes the caller's signal to the request, its reason thrown untouched", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
      });
    });
    const controller = new AbortController();
    const reason = new Error("the caller moved on");

    const pending = failureOf(() =>
      makeClient().createMethodSnapshot(METHOD_ID, { signal: controller.signal }),
    );
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    controller.abort(reason);

    expect(await pending).toBe(reason);
  });
});
