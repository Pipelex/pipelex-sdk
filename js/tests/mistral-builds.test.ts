/**
 * A method's Mistral build (`startMistralBuild`, `getMistralBuild`): the routes and what they are
 * sent, the build in each of its states, what is thrown, and the archive's link kept out of every
 * error, against a mocked fetch. The type-level assertions bite in `npm run typecheck:test`, which
 * `make check` runs.
 */
import type { Problem } from "mthds/protocol";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError, RequestArgumentError } from "../src/errors.js";
import type {
  MistralBuild,
  MistralBuildArchive,
  MistralBuildBuilding,
  MistralBuildFailed,
  MistralBuildReadOptions,
  MistralBuildReady,
  MistralBuildStartOptions,
  MistralBuildState,
} from "../src/index.js";
import { problemDocument, problemResponse } from "./helpers/problems.js";

const BASE_URL = "http://localhost:8081";
const METHOD_ID = "mt_receipts01";
const BUILD_ID = "build-01";
const TOKEN = "fixture-archive-token";

const COMMON = {
  build_id: BUILD_ID,
  method_id: `${METHOD_ID}@3`,
  tree_digest: `sha256:${"a".repeat(64)}`,
  target: "worker_and_app",
  created_at: "2026-12-23T10:00:00Z",
} as const;

const BUILDING: MistralBuildBuilding = { ...COMMON, state: "building" };

const ARCHIVE: MistralBuildArchive = {
  url: `${BASE_URL}/v1/public/mistral-build-archives?token=${TOKEN}`,
  expires_at: "2026-12-23T11:01:00Z",
  sha256: "b".repeat(64),
  size_bytes: 1_360_000,
};

const READY: MistralBuildReady = {
  ...COMMON,
  state: "ready",
  workflow_name: "receipts",
  worker_name: "receipts-worker",
  app_name: "receipts-app",
  storage_required: true,
  providers: ["mistral"],
  archive: ARCHIVE,
};

const WORKER_ONLY: MistralBuildReady = { ...READY, target: "worker", app_name: null };

const FAILED: MistralBuildFailed = {
  ...COMMON,
  state: "failed",
  error: problemDocument("method.invalid", 422, {
    detail: "The method does not validate.",
    retry: "no",
    errors: [
      {
        code: "method.package_invalid",
        title: "Invalid method package",
        detail: "This method cannot be built.",
        params: { reason: "mistral_build_refused" },
      },
    ],
  }) as unknown as Problem,
};

const STATES: [string, MistralBuild][] = [
  ["building", BUILDING],
  ["ready", READY],
  ["ready, for the worker alone", WORKER_ONLY],
  ["failed", FAILED],
];

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function answerWith(response: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

/** A server that holds every request until the client gives it up. */
function holdEveryRequest() {
  return vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
    });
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("MistralBuild", () => {
  it("types both calls, and narrows on the state", () => {
    expectTypeOf<PipelexApiClient["startMistralBuild"]>().toEqualTypeOf<
      (methodId: string, options?: MistralBuildStartOptions) => Promise<MistralBuild>
    >();
    expectTypeOf<PipelexApiClient["getMistralBuild"]>().toEqualTypeOf<
      (buildId: string, options?: MistralBuildReadOptions) => Promise<MistralBuild>
    >();
    expectTypeOf<MistralBuildState>().toEqualTypeOf<"building" | "ready" | "failed">();
    type In<State extends MistralBuildState> = Extract<MistralBuild, { state: State }>;
    expectTypeOf<In<"ready">["archive"]>().toEqualTypeOf<MistralBuildArchive>();
    expectTypeOf<In<"failed">["error"]>().toEqualTypeOf<Problem>();
    expectTypeOf<In<"building">>().not.toHaveProperty("archive");
  });
});

describe("startMistralBuild", () => {
  it.each([METHOD_ID, `${METHOD_ID}@3`, `${METHOD_ID}@draft`])(
    "POSTs %s in the path, with an empty body when no option is given",
    async (selector) => {
      const spy = answerWith(jsonResponse(202, BUILDING));

      const build = await makeClient().startMistralBuild(selector);

      expect(spy).toHaveBeenCalledTimes(1);
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      // The `@` of a selector travels as itself, not as `%40`.
      expect(url).toBe(`${BASE_URL}/v1/methods/${selector}/mistral-builds`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({});
      expect(build).toEqual(BUILDING);
    },
  );

  it("sends the options under their wire names", async () => {
    const spy = answerWith(jsonResponse(202, BUILDING));

    await makeClient().startMistralBuild(METHOD_ID, {
      workflowName: "receipts",
      target: "worker",
      signal: new AbortController().signal,
    });

    const init = spy.mock.calls[0]?.[1];
    expect(JSON.parse(init?.body as string)).toEqual({
      workflow_name: "receipts",
      target: "worker",
    });
  });

  it("answers a finished build of the same content as it came", async () => {
    answerWith(jsonResponse(200, READY));

    expect(await makeClient().startMistralBuild(METHOD_ID)).toEqual(READY);
  });

  it.each([
    ["a method never published", "pipelex.catalog.not_published", 409],
    ["a caller who may not build the method", "auth.forbidden", 403],
    ["a target it does not take", "request.invalid", 422],
  ])("throws the platform's refusal of %s", async (_name, code, status) => {
    answerWith(problemResponse(code, status));

    const err = await failureOf(() => makeClient().startMistralBuild(METHOD_ID));

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).status).toBe(status);
    expect((err as ApiResponseError).code).toBe(code);
  });

  it("passes the caller's signal to the request, its reason thrown untouched", async () => {
    const spy = holdEveryRequest();
    const controller = new AbortController();
    const reason = new Error("the caller moved on");

    const pending = failureOf(() =>
      makeClient().startMistralBuild(METHOD_ID, { signal: controller.signal }),
    );
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    controller.abort(reason);

    expect(await pending).toBe(reason);
  });
});

describe("getMistralBuild", () => {
  it.each(STATES)("answers a build that is %s as it came", async (_name, build) => {
    const spy = answerWith(jsonResponse(200, build));

    expect(await makeClient().getMistralBuild(BUILD_ID)).toEqual(build);

    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/v1/mistral-builds/${BUILD_ID}`);
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
  });

  it.each([0, 15])("asks the platform to wait %d seconds", async (waitSeconds) => {
    const spy = answerWith(jsonResponse(200, BUILDING));

    await makeClient().getMistralBuild(BUILD_ID, { waitSeconds });

    expect(spy.mock.calls[0]?.[0]).toBe(
      `${BASE_URL}/v1/mistral-builds/${BUILD_ID}?wait_seconds=${waitSeconds}`,
    );
  });

  it.each([-1, 16, 1.5, Number.NaN, "5" as unknown as number, null as unknown as number])(
    "refuses a wait of %s before any request",
    async (waitSeconds) => {
      const spy = answerWith(jsonResponse(200, BUILDING));

      const err = await failureOf(() => makeClient().getMistralBuild(BUILD_ID, { waitSeconds }));

      expect(err).toBeInstanceOf(RequestArgumentError);
      expect((err as Error).message).toContain("a whole number from 0 to 15");
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it("outlasts the longest wait the platform holds", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
        setTimeout(() => resolve(jsonResponse(200, BUILDING)), 16_000);
      });
    });

    const pending = makeClient().getMistralBuild(BUILD_ID, { waitSeconds: 15 });
    const settled = expect(pending).resolves.toEqual(BUILDING);
    await vi.advanceTimersByTimeAsync(16_000);

    await settled;
  });

  it("ends an aborted wait with the caller's reason untouched", async () => {
    const spy = holdEveryRequest();
    const controller = new AbortController();
    const reason = new Error("the caller moved on");

    const pending = failureOf(() =>
      makeClient().getMistralBuild(BUILD_ID, { waitSeconds: 15, signal: controller.signal }),
    );
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    controller.abort(reason);

    expect(await pending).toBe(reason);
  });

  it("throws the platform's refusal of a build the caller cannot read", async () => {
    answerWith(problemResponse("request.not_found", 404));

    const err = await failureOf(() => makeClient().getMistralBuild(BUILD_ID));

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).status).toBe(404);
    expect((err as ApiResponseError).code).toBe("request.not_found");
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["no build_id", { ...READY, build_id: undefined }, "`build_id` is not a string"],
    ["no tree_digest", { ...READY, tree_digest: null }, "`tree_digest` is not a string"],
    [
      "a state it does not know",
      { ...READY, state: "queued" },
      "`state` is not `building`, `ready` or `failed`",
    ],
    ["no worker_name", { ...READY, worker_name: undefined }, "`worker_name` is not a string"],
    ["no app_name", { ...READY, app_name: undefined }, "`app_name` is neither a string nor `null`"],
    [
      "no storage_required",
      { ...READY, storage_required: undefined },
      "`storage_required` is not a boolean",
    ],
    ["unreadable providers", { ...READY, providers: [1] }, "`providers` is not a list of strings"],
    ["no archive", { ...READY, archive: null }, "`archive` is not an object"],
    [
      "an archive with no url",
      { ...READY, archive: { ...ARCHIVE, url: undefined, href: ARCHIVE.url } },
      "`archive.url` is not a string",
    ],
    [
      "an archive with no size",
      { ...READY, archive: { ...ARCHIVE, size_bytes: "1" } },
      "`archive.size_bytes` is not a number",
    ],
    [
      "a failure that is no problem document",
      { ...FAILED, error: "it broke" },
      "`error` is not a problem document",
    ],
  ])("refuses an answer with %s, its link redacted", async (_name, body, fault) => {
    answerWith(jsonResponse(200, body));

    const err = await failureOf(() => makeClient().getMistralBuild(BUILD_ID, { waitSeconds: 5 }));

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).code).toBe("client.response_unreadable");
    expect((err as Error).message).toBe(
      `API GET /v1/mistral-builds/${BUILD_ID} answered 200 with a Mistral build whose ${fault}`,
    );
    expect((err as ApiResponseError).responseBody).not.toContain(TOKEN);
  });
});
