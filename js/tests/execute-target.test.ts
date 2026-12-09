/**
 * `execute()` decides its target before it sends a run: the `/v1/version` handshake that
 * `startAndWaitForResult` reads. Against a bare `pipelex-api` runner it posts the blocking
 * `POST /v1/execute`; against anything else, the Pipelex Hosted API first, it throws
 * `ExecuteUnsupportedError` without sending the run, and a `501` `runtime.unsupported` answer from
 * `/v1/execute` throws the same error. The Python twin is `tests/unit/test_client_execute_target.py`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import {
  ApiResponseError,
  ApiUnreachableError,
  ExecuteUnsupportedError,
  RequestArgumentError,
} from "../src/errors.js";
import { problemResponse } from "./helpers/problems.js";

const BASE_URL = "http://localhost:8081";
const HOSTED_VERSION = { protocol_version: "0.6.0", implementation: "pipelex-hosted" };
const BARE_VERSION = { protocol_version: "0.6.0", implementation: "pipelex-api" };
// A compliant runner may answer the protocol's base fields alone: no `implementation` to read.
const BASE_ONLY_VERSION = { protocol_version: "0.6.0" };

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
    expect(refusal.problem.params).toEqual({ capability: "the blocking execute" });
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

  it.each([
    ["a version naming no implementation", () => jsonResponse(200, BASE_ONLY_VERSION)],
    ["a handshake refused with a status", () => jsonResponse(500, { detail: "boom" })],
  ])("reads %s as hosted, as startAndWaitForResult does", async (_label, answer) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer());

    await expect(makeClient().execute({ pipe_code: "p" })).rejects.toBeInstanceOf(
      ExecuteUnsupportedError,
    );
    expect(urlsOf(fetchSpy)).toEqual([`${BASE_URL}/v1/version`]);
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

describe("execute() against a bare runner", () => {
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

describe("execute() answered 501 runtime.unsupported", () => {
  it("throws ExecuteUnsupportedError carrying the server's problem, its answer as the cause", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(
        problemResponse("runtime.unsupported", 501, {
          domain: "operator",
          detail: "This deployment does not serve POST /v1/execute.",
          next_step: { kind: "change_input", detail: "Start the run with POST /v1/start." },
          params: { capability: "the blocking execute" },
        }),
      );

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

  it("throws it from startAndWaitForResult's blocking fallback too", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(problemResponse("runtime.unsupported", 501, { domain: "operator" }));

    await expect(makeClient().startAndWaitForResult({ pipe_code: "p" })).rejects.toBeInstanceOf(
      ExecuteUnsupportedError,
    );
  });
});
