/**
 * `execute()` decides its target before it sends a run: the `/v1/version` handshake that
 * `startAndWaitForResult` reads. Against a handshake naming the Pipelex Hosted API it throws
 * `ExecuteUnsupportedError` without sending the run; against anything else, a bare `pipelex-api`
 * runner, a runner naming another implementation or none, or a handshake that answered no usable
 * version, it posts the blocking `POST /v1/execute`, and a `501` `runtime.unsupported` answer naming
 * `synchronous execution` throws the same error. `startAndWaitForResult` never falls back to the
 * blocking execute on a confirmed hosted target, and falls back elsewhere when the start is
 * declined. The Python twin is `tests/unit/test_client_execute_target.py`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import {
  ApiResponseError,
  ApiUnreachableError,
  ExecuteUnsupportedError,
  RequestArgumentError,
  RunLifecycleUnavailableError,
} from "../src/errors.js";
import { problemResponse } from "./helpers/problems.js";

const BASE_URL = "http://localhost:8081";
const HOSTED_VERSION = { protocol_version: "0.6.0", implementation: "pipelex-hosted" };
const BARE_VERSION = { protocol_version: "0.6.0", implementation: "pipelex-api" };
// A compliant runner may answer the protocol's base fields alone: no `implementation` to read.
const BASE_ONLY_VERSION = { protocol_version: "0.6.0" };
const OTHER_VERSION = { protocol_version: "0.6.0", implementation: "another-runner" };

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The smallest answer to `execute` that is the completed run the route returns. */
function completedRun(runId: string): Record<string, unknown> {
  return {
    pipeline_run_id: runId,
    pipe_output: { pipeline_run_id: runId, working_memory: { root: {}, aliases: {} } },
  };
}

/** A completed answer to `execute` whose main stuff a blocking result can resolve. */
function completedRunWithMainStuff(runId: string): Record<string, unknown> {
  return {
    pipeline_run_id: runId,
    main_stuff_name: "result",
    pipe_output: {
      pipeline_run_id: runId,
      working_memory: {
        root: { result: { concept: "native.Text", content: { text: "hi" } } },
        aliases: {},
      },
    },
  };
}

/** The URLs a spied fetch was called with, in order. */
function urlsOf(fetchSpy: { mock: { calls: unknown[][] } }): string[] {
  return fetchSpy.mock.calls.map((call) => String(call[0]));
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("execute() against a hosted deployment", () => {
  it("refuses locally with runtime.unsupported, never calling /v1/execute", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION));

    const err = await makeClient()
      .execute({ pipe_code: "p", contents: { "main.mthds": "domain = 'x'" } })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ExecuteUnsupportedError);
    const refusal = err as ExecuteUnsupportedError;
    expect(refusal.code).toBe("runtime.unsupported");
    expect(refusal.retry).toBe("no");
    expect(refusal.problem.params).toEqual({ capability: "synchronous execution" });
    expect(refusal.apiUrl).toBe(BASE_URL);
    expect(refusal.message).toContain("startAndWaitForResult()");
    expect(refusal.cause).toBeUndefined();
    // The handshake alone: no tree was prepared, no blob route asked, no run sent.
    expect(urlsOf(fetchSpy)).toEqual([`${BASE_URL}/v1/version`]);
  });

  it("asks the handshake once per client, refusing every later call without a request", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION));
    const client = makeClient();

    await expect(client.execute({ pipe_code: "p" })).rejects.toBeInstanceOf(
      ExecuteUnsupportedError,
    );
    await expect(client.execute({ pipe_code: "p" })).rejects.toBeInstanceOf(
      ExecuteUnsupportedError,
    );
    expect(urlsOf(fetchSpy)).toEqual([`${BASE_URL}/v1/version`]);
  });

  it("posts when the handshake answered no usable version, and asks it again on the next call", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("", { status: 503, statusText: "Service Unavailable" }))
      .mockResolvedValueOnce(jsonResponse(200, completedRun("run-1")))
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION));
    const client = makeClient();

    const first = await client.execute({ pipe_code: "p" });
    await expect(client.execute({ pipe_code: "p" })).rejects.toBeInstanceOf(
      ExecuteUnsupportedError,
    );

    expect(first.pipeline_run_id).toBe("run-1");
    expect(urlsOf(fetchSpy)).toEqual([
      `${BASE_URL}/v1/version`,
      `${BASE_URL}/v1/execute`,
      `${BASE_URL}/v1/version`,
    ]);
  });

  it("refuses the run's arguments before the handshake, whatever the target", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(makeClient().execute({})).rejects.toBeInstanceOf(RequestArgumentError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("throws the handshake's ApiUnreachableError when it got no answer, and asks again next time", async () => {
    const unreachable = Object.assign(new TypeError("fetch failed"), {
      cause: { code: "ECONNREFUSED" },
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(unreachable)
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, completedRun("run-1")));
    const client = makeClient();

    await expect(client.execute({ pipe_code: "p" })).rejects.toBeInstanceOf(ApiUnreachableError);
    const result = await client.execute({ pipe_code: "p" });

    expect(result.pipeline_run_id).toBe("run-1");
    expect(urlsOf(fetchSpy)).toEqual([
      `${BASE_URL}/v1/version`,
      `${BASE_URL}/v1/version`,
      `${BASE_URL}/v1/execute`,
    ]);
  });
});

describe("execute() against a target not confirmed hosted", () => {
  it.each([
    ["names no implementation", BASE_ONLY_VERSION],
    ["names another implementation", OTHER_VERSION],
  ])("posts the blocking /v1/execute to a runner whose version %s", async (_label, version) => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, version))
      .mockResolvedValueOnce(jsonResponse(200, completedRun("run-1")));

    const result = await makeClient().execute({ pipe_code: "p" });

    expect(result.pipeline_run_id).toBe("run-1");
    expect(urlsOf(fetchSpy)).toEqual([`${BASE_URL}/v1/version`, `${BASE_URL}/v1/execute`]);
  });

  it("posts the blocking /v1/execute after the handshake, and asks it only once", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, completedRun("run-1")))
      .mockResolvedValueOnce(jsonResponse(200, completedRun("run-2")));
    const client = makeClient();

    const first = await client.execute({ pipe_code: "p" });
    const second = await client.execute({ pipe_code: "p" });

    expect([first.pipeline_run_id, second.pipeline_run_id]).toEqual(["run-1", "run-2"]);
    expect(urlsOf(fetchSpy)).toEqual([
      `${BASE_URL}/v1/version`,
      `${BASE_URL}/v1/execute`,
      `${BASE_URL}/v1/execute`,
    ]);
  });

  it("posts at once once startAndWaitForResult found a runner without the durable routes", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, completedRunWithMainStuff("run-1")))
      .mockResolvedValueOnce(jsonResponse(200, completedRun("run-2")));
    const client = makeClient();

    await client.startAndWaitForResult({ pipe_code: "p" });
    const result = await client.execute({ pipe_code: "p" });

    expect(result.pipeline_run_id).toBe("run-2");
    expect(urlsOf(fetchSpy)).toEqual([
      `${BASE_URL}/v1/version`,
      `${BASE_URL}/v1/start`,
      `${BASE_URL}/v1/execute`,
      `${BASE_URL}/v1/execute`,
    ]);
  });
});

/** The hosted API's answer to `/v1/execute`: it declines synchronous execution. */
function declinesSynchronousExecution(): Response {
  return problemResponse("runtime.unsupported", 501, {
    domain: "operator",
    detail: "This deployment does not serve POST /v1/execute.",
    next_step: { kind: "change_input", detail: "Start the run with POST /v1/start." },
    params: { capability: "synchronous execution" },
  });
}

/** An open runner's answer to `/v1/start` on direct orchestration: it declines asynchronous execution. */
function declinesAsynchronousExecution(): Response {
  return problemResponse("runtime.unsupported", 501, {
    domain: "operator",
    params: { capability: "asynchronous execution" },
  });
}

describe("execute() answered 501 runtime.unsupported", () => {
  it("throws ExecuteUnsupportedError for synchronous execution, its answer as the cause", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(declinesSynchronousExecution());

    const err = await makeClient()
      .execute({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ExecuteUnsupportedError);
    const refusal = err as ExecuteUnsupportedError;
    expect(refusal.code).toBe("runtime.unsupported");
    expect(refusal.problem.detail).toBe("This deployment does not serve POST /v1/execute.");
    expect(refusal.nextStep?.detail).toBe("Start the run with POST /v1/start.");
    expect(refusal.message).toContain("startAndWaitForResult()");
    expect(refusal.cause).toBeInstanceOf(ApiResponseError);
    expect((refusal.cause as ApiResponseError).status).toBe(501);
  });

  it("leaves a 501 runtime.unsupported naming another capability the ApiResponseError it was", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(
        problemResponse("runtime.unsupported", 501, {
          domain: "operator",
          params: { capability: "temporal orchestration" },
        }),
      );

    const err = await makeClient()
      .execute({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect(err).not.toBeInstanceOf(ExecuteUnsupportedError);
    expect((err as ApiResponseError).problem.params).toEqual({
      capability: "temporal orchestration",
    });
  });

  it("leaves a 501 under another code the ApiResponseError it was", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(problemResponse("model.unavailable", 501, { domain: "operator" }));

    const err = await makeClient()
      .execute({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect(err).not.toBeInstanceOf(ExecuteUnsupportedError);
    expect((err as ApiResponseError).code).toBe("model.unavailable");
  });

  it("leaves any other refusal the ApiResponseError it was", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(new Response("", { status: 503, statusText: "Service Unavailable" }));

    const err = await makeClient()
      .execute({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect(err).not.toBeInstanceOf(ExecuteUnsupportedError);
    expect((err as ApiResponseError).status).toBe(503);
  });
});

describe("startAndWaitForResult() and the blocking execute", () => {
  it("never falls back on a confirmed hosted target: a 404 on start is thrown, and execute() still refuses", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }));
    const client = makeClient();

    const err = await client
      .startAndWaitForResult({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);
    await expect(client.execute({ pipe_code: "p" })).rejects.toBeInstanceOf(
      ExecuteUnsupportedError,
    );

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).status).toBe(404);
    expect(urlsOf(fetchSpy)).toEqual([`${BASE_URL}/v1/version`, `${BASE_URL}/v1/start`]);
  });

  it("never falls back on a confirmed hosted target declining asynchronous execution", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(declinesAsynchronousExecution());

    const err = await makeClient()
      .startAndWaitForResult({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect(urlsOf(fetchSpy)).toEqual([`${BASE_URL}/v1/version`, `${BASE_URL}/v1/start`]);
  });

  it("falls back for one call when another runner declines asynchronous execution, and tries the start again next time", async () => {
    // An open runner resolves its orchestration per request, so a declined start is not remembered.
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(declinesAsynchronousExecution())
      .mockResolvedValueOnce(jsonResponse(200, completedRunWithMainStuff("run-1")))
      .mockResolvedValueOnce(declinesAsynchronousExecution())
      .mockResolvedValueOnce(jsonResponse(200, completedRunWithMainStuff("run-2")));
    const client = makeClient();

    const first = await client.startAndWaitForResult({ pipe_code: "p" });
    const second = await client.startAndWaitForResult({ pipe_code: "p" });

    expect([first.pipeline_run_id, second.pipeline_run_id]).toEqual(["run-1", "run-2"]);
    expect(urlsOf(fetchSpy)).toEqual([
      `${BASE_URL}/v1/version`,
      `${BASE_URL}/v1/start`,
      `${BASE_URL}/v1/execute`,
      `${BASE_URL}/v1/start`,
      `${BASE_URL}/v1/execute`,
    ]);
  });

  it("remembers a missing start route, going straight to the blocking execute next time", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, completedRunWithMainStuff("run-1")))
      .mockResolvedValueOnce(jsonResponse(200, completedRunWithMainStuff("run-2")));
    const client = makeClient();

    await client.startAndWaitForResult({ pipe_code: "p" });
    await client.startAndWaitForResult({ pipe_code: "p" });

    expect(urlsOf(fetchSpy)).toEqual([
      `${BASE_URL}/v1/version`,
      `${BASE_URL}/v1/start`,
      `${BASE_URL}/v1/execute`,
      `${BASE_URL}/v1/execute`,
    ]);
  });

  it("says the target serves neither route when its fallback is declined too", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(declinesSynchronousExecution());

    const err = await makeClient()
      .startAndWaitForResult({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ExecuteUnsupportedError);
    const message = (err as ExecuteUnsupportedError).message;
    expect(message).toContain("serves neither the durable run");
    expect(message).not.toContain("startAndWaitForResult()");
  });

  it("throws ExecuteUnsupportedError from a bare runner's blocking execute too, never pointing to itself", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(declinesSynchronousExecution());

    const err = await makeClient()
      .startAndWaitForResult({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ExecuteUnsupportedError);
    expect((err as ExecuteUnsupportedError).message).not.toContain("startAndWaitForResult()");
  });
});

describe("a missing-route 404 on a client that has read no handshake yet", () => {
  it("reads the handshake before calling a 404 from start() a bare runner's", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION));

    const err = await makeClient()
      .start({ pipe_code: "p" })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect(err).not.toBeInstanceOf(RunLifecycleUnavailableError);
    expect((err as ApiResponseError).status).toBe(404);
    expect(urlsOf(fetchSpy)).toEqual([`${BASE_URL}/v1/start`, `${BASE_URL}/v1/version`]);
  });

  it("leaves a 404 from a read route the ApiResponseError it is on a confirmed hosted target", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION));

    const err = await makeClient()
      .getRunStatus("run-1")
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect(err).not.toBeInstanceOf(RunLifecycleUnavailableError);
  });

  it("still reads a read route's 404 as a bare runner's when the handshake names one", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION));

    await expect(makeClient().getRunStatus("run-1")).rejects.toBeInstanceOf(
      RunLifecycleUnavailableError,
    );
  });
});
