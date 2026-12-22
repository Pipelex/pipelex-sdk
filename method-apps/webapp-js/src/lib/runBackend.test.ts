// @vitest-environment node
import { fileURLToPath } from "node:url";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiResponseError,
  ApiUnreachableError,
  ArtifactFetchError,
  buildProblem,
  PipelexApiClient,
  RunLifecycleUnavailableError,
  type PipeInputFormDescriptor,
  type Problem,
  type RunProgress,
} from "@pipelex/sdk";
import type { PipeIOContract } from "@pipelex/mthds-form";

const client = {
  start: vi.fn(),
  prepareInputs: vi.fn(),
  getRunStatus: vi.fn(),
  getRunProgress: vi.fn(),
  requestUploadGrant: vi.fn(),
  fetchArtifact: vi.fn(),
  resolveStorageUrl: vi.fn(),
};
const buildClient = vi.fn(() => client);
const loadMethodBundles = vi.fn();

vi.mock("@/lib/pipelexClient", () => ({ getPipelexClient: () => buildClient() }));
vi.mock("@/lib/loadBundle", () => ({
  loadMethodBundles: (...args: unknown[]) => loadMethodBundles(...args),
}));

import { runBackend } from "./runBackend";
import type { BackendMethod } from "./runBackendTypes";
import { FAILURE_TEXT_SHOWN } from "./runProgress";

beforeEach(() => {
  for (const mock of [...Object.values(client), loadMethodBundles]) mock.mockReset();
  buildClient.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const METHOD: BackendMethod = {
  name: "text-stats",
  pipeRef: "text_stats.analyze_text",
  selector: { method_ref: "github.com/acme/methods/text_stats@v1" },
  contract: {} as PipeIOContract,
  inputForm: { fields: [{ kind: "prose", name: "text" }] } as unknown as PipeInputFormDescriptor,
  outputForm: {},
};
const FILE_METHOD: BackendMethod = {
  ...METHOD,
  inputForm: { fields: [{ kind: "document", name: "cv" }] } as unknown as PipeInputFormDescriptor,
};

describe("startRun", () => {
  const inputs = { text: { concept: "native.Text", content: { text: "x" } } };

  it("starts the method its selector names, by the qualified pipe ref", async () => {
    client.start.mockResolvedValueOnce({ pipeline_run_id: "run-1" });
    expect(await runBackend.startRun(METHOD, inputs)).toEqual({ ok: true, runId: "run-1" });
    expect(client.start).toHaveBeenCalledWith({
      method_ref: "github.com/acme/methods/text_stats@v1",
      pipe_code: "text_stats.analyze_text",
      inputs,
    });
    // Nothing to shape in a method with no file, so no request is spent on it.
    expect(client.prepareInputs).not.toHaveBeenCalled();
    expect(loadMethodBundles).not.toHaveBeenCalled();
  });

  it("sends prepareInputs and the run the same bundle, read once, and the run what it prepared", async () => {
    const contents = { "main.mthds": "BUNDLE" };
    loadMethodBundles.mockResolvedValueOnce(contents);
    client.prepareInputs.mockResolvedValueOnce({ inputs: { cv: "prepared" }, uploads: [] });
    client.start.mockResolvedValueOnce({ pipeline_run_id: "run-1" });
    await runBackend.startRun({ ...FILE_METHOD, selector: undefined }, { cv: "given" });

    expect(loadMethodBundles).toHaveBeenCalledExactlyOnceWith("text-stats");
    // prepareInputs keys on the QUALIFIED ref — a bare pipe code is refused.
    expect(client.prepareInputs).toHaveBeenCalledWith({
      contents,
      pipe_ref: "text_stats.analyze_text",
      inputs: { cv: "given" },
      allowUploads: false,
    });
    expect(client.start).toHaveBeenCalledWith({
      contents,
      pipe_code: "text_stats.analyze_text",
      inputs: { cv: "prepared" },
    });
  });

  it.each([
    ["a path on this server", { url: fileURLToPath(import.meta.url) }],
    ["a bare path", fileURLToPath(import.meta.url)],
    ["a file sent inline", { url: "data:text/plain;base64,aGk=" }],
  ])("refuses %s at a file input, reading and uploading nothing", async (_what, cv) => {
    // The SDK's own preparation, over an API that answers the method's signature.
    const request = vi.fn<typeof fetch>(async () =>
      Response.json({
        is_valid: true,
        pipe_ref: FILE_METHOD.pipeRef,
        input_form: { [FILE_METHOD.pipeRef]: FILE_METHOD.inputForm },
      }),
    );
    vi.stubGlobal("fetch", request);
    const sdk = new PipelexApiClient({ apiKey: "test-key", baseUrl: "https://api.example" });
    client.prepareInputs.mockImplementationOnce((given) => sdk.prepareInputs(given));

    const outcome = await runBackend.startRun(FILE_METHOD, { cv });

    // The person's input is what must change, and neither the path nor the bytes are repeated.
    expect(outcome).toMatchObject({ ok: false, error: { kind: "bad_request", domain: "input" } });
    expect(JSON.stringify(outcome)).not.toMatch(/runBackend\.test|aGk=/);
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      "https://api.example/v1/pipe-io",
    ]);
    expect(client.start).not.toHaveBeenCalled();
  });

  it("answers a bundle it cannot read as an error, never a throw", async () => {
    loadMethodBundles.mockRejectedValueOnce(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    const outcome = await runBackend.startRun({ ...METHOD, selector: undefined }, inputs);
    expect(outcome).toMatchObject({ ok: false, error: { kind: "bundle_load_failed" } });
    expect(client.start).not.toHaveBeenCalled();
  });
});

describe("the calls that hand on to their own module", () => {
  it("polls the run by its id", async () => {
    client.getRunStatus.mockResolvedValueOnce({ status: "RUNNING", degraded: false });
    const outcome = await runBackend.pollRun(METHOD, "run-1", () => null);
    expect(client.getRunStatus).toHaveBeenCalledWith("run-1");
    expect(outcome).toMatchObject({ ok: true, state: "running" });
  });

  it("grants an upload, and leaves whose file a reference is to the API", async () => {
    const grant = { uri: "pipelex-storage://org_1/a.pdf", stored: true };
    client.requestUploadGrant.mockResolvedValueOnce(grant);
    const request = { filename: "a.pdf", content_type: "application/pdf", size: 3 };
    const allowedMimes = ["application/pdf"];
    expect(await runBackend.grantUpload(FILE_METHOD, request, { allowedMimes })).toEqual({
      ok: true,
      grant,
    });
    expect(runBackend.holdsStoredFile(FILE_METHOD, "pipelex-storage://org_2/a.pdf")).toBe(true);
  });

  it("mints a presigned link through the SDK", async () => {
    client.resolveStorageUrl.mockResolvedValueOnce({ url: "https://bucket.example/x.png?sig" });
    const uri = "pipelex-storage://org/x.png";
    expect(await runBackend.shareStoredFile(uri)).toBe("https://bucket.example/x.png?sig");
    expect(client.resolveStorageUrl).toHaveBeenCalledWith({ uri });
  });

  it.each([[42], [null], [undefined], [{ href: "https://bucket.example/x.png" }], [""]])(
    "has no link to share when the API answers %j for one",
    async (url) => {
      client.resolveStorageUrl.mockResolvedValueOnce({ url });
      expect(await runBackend.shareStoredFile("pipelex-storage://org/x.png")).toBeNull();
    },
  );
});

/** A progress read that settles only on its signal's abort, rethrowing the reason as the SDK's client does. */
function readUntilAborted(_runId: string, options: { signal: AbortSignal }): Promise<never> {
  const { signal } = options;
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/**
 * A refused progress read, as the SDK's client raises one: the status and the
 * body as received, a problem document when the API sent one, else nothing,
 * which the SDK reads by the status alone.
 */
function apiError(status: number, problem?: Problem): ApiResponseError {
  return new ApiResponseError(
    `API GET /v1/runs/run-1/progress answered ${status}`,
    "https://api-dev.pipelex.com",
    status,
    "",
    problem === undefined ? "" : JSON.stringify({ ...problem, status }),
  );
}

/** The platform's answer for a run it does not know. */
const RUN_NOT_FOUND = buildProblem("run.not_found", { pipeline_run_id: "run-1" });

/** A `200` the SDK could not read, as its client raises one: the answer's status and raw text. */
function unreadableAnswer(body: string): ApiResponseError {
  return new ApiResponseError(
    "API GET /v1/runs/run-1/progress answered 200 with a snapshot it could not read",
    "https://api-dev.pipelex.com",
    200,
    "OK",
    body,
    { cause: new SyntaxError("Unexpected end of JSON input") },
  );
}

const PROGRESS: RunProgress = {
  pipeline_run_id: "run-1",
  mode: "live",
  status: "running",
  version: 7,
  assembled_at: "2026-10-16T09:00:12.000Z",
  summary: "Running split_claims (step 1 of 4)",
  a_member_a_later_platform_adds: "never sent on",
  invocations: [
    {
      path: "check_claims.check_claims/step_1",
      pipe_code: "split_claims",
      pipe_ref: "check_claims.split_claims",
      pipe_type: "PipeLLM",
      status: "running",
      started_at: "2026-10-16T09:00:01.000Z",
      ended_at: null,
      attempts: 2,
      last_failure: {
        problem: {
          ...buildProblem("runtime.unexpected", {}),
          detail: "provider said: upstream refused",
        },
        at: "2026-10-16T09:00:09Z",
      },
    },
  ],
};

describe("readRunProgress", () => {
  const read = (signal = new AbortController().signal) =>
    runBackend.readRunProgress("run-1", { signal });

  it("answers the snapshot as toProgressSnapshot made it", async () => {
    client.getRunProgress.mockResolvedValueOnce(PROGRESS);
    const { signal } = new AbortController();
    const outcome = await read(signal);

    expect(client.getRunProgress).toHaveBeenCalledWith("run-1", { signal });
    if (outcome.state !== "snapshot") throw new Error(outcome.state);
    expect(outcome.snapshot.pipeline_run_id).toBe("run-1");
    expect(outcome.snapshot).not.toHaveProperty("a_member_a_later_platform_adds");
    expect(outcome.snapshot.invocations[0]!.last_failure).toEqual({
      problem: { ...buildProblem("runtime.unexpected", {}), detail: FAILURE_TEXT_SHOWN },
      at: "2026-10-16T09:00:09Z",
    });
    expect(JSON.stringify(outcome)).not.toContain("upstream refused");
  });

  it("fails a read the browser aborted, never classifying what the abort threw", async () => {
    // The SDK rethrows the caller's abort untouched, so the backend sees the
    // signal's reason. One carrying a final problem shows the abort is checked
    // before any classification: unchecked, it would answer `unavailable`.
    for (const reason of [undefined, apiError(403)]) {
      const browser = new AbortController();
      client.getRunProgress.mockImplementationOnce(readUntilAborted);
      const pending = read(browser.signal);
      browser.abort(reason);
      expect(await pending).toEqual({ state: "failed" });
    }
  });

  it("answers none for a run the platform does not know yet", async () => {
    client.getRunProgress.mockRejectedValueOnce(apiError(404, RUN_NOT_FOUND));
    expect(await read()).toEqual({ state: "none" });
  });

  it("answers unavailable when the base URL serves no progress route", async () => {
    client.getRunProgress.mockRejectedValueOnce(
      new RunLifecycleUnavailableError("no progress route", "http://127.0.0.1:8081"),
    );
    expect(await read()).toEqual({ state: "unavailable" });
  });

  it("answers unavailable for any refusal whose problem says reading again fails alike", async () => {
    // A hosted gateway answers a path it does not route with 403 Forbidden, as
    // it answers a key it refuses: reading again helps in neither case.
    for (const failure of [
      apiError(403),
      apiError(401),
      apiError(404),
      apiError(405),
      apiError(400, buildProblem("request.malformed", { reason: "not_json" })),
      apiError(501, buildProblem("runtime.unsupported", { capability: "run progress" })),
    ]) {
      expect(failure.retry).toBe("no");
      expect(failure.domain).not.toBe("runtime");
      client.getRunProgress.mockRejectedValueOnce(failure);
      expect(await read()).toEqual({ state: "unavailable" });
    }
  });

  it("fails a read that a later one can pass", async () => {
    for (const failure of [
      apiError(503),
      apiError(429),
      // Outside the `runtime` domain, so its `retry` alone says a later read can pass.
      apiError(429, buildProblem("account.rate_limited", { limit: 60, window: 60 })),
      apiError(500),
      new ApiUnreachableError("connect ECONNREFUSED", "https://api.pipelex.com", "ECONNREFUSED"),
      new Error("a failure that carries no problem"),
    ]) {
      client.getRunProgress.mockRejectedValueOnce(failure);
      expect(await read()).toEqual({ state: "failed" });
    }
  });

  it("fails, never as unavailable, on a 200 the SDK could not read", async () => {
    // The SDK reads such an answer as `client.response_unreadable`, in the
    // `runtime` domain with `retry: "no"`: a fault in one answer, which the next
    // read may well not repeat, so the browser reads again.
    for (const body of ['{"pipeline_run_id": "run-1", "invocations": [', "", '{"status": 7}']) {
      const failure = unreadableAnswer(body);
      expect(failure.code).toBe("client.response_unreadable");
      expect(failure.domain).toBe("runtime");
      expect(failure.retry).toBe("no");
      client.getRunProgress.mockRejectedValueOnce(failure);
      expect(await read()).toEqual({ state: "failed" });
    }
  });

  it("reads nothing when the client cannot be built, and still answers", async () => {
    buildClient.mockImplementationOnce(() => {
      throw new Error("the client could not be built");
    });
    expect(await read()).toEqual({ state: "failed" });
    expect(client.getRunProgress).not.toHaveBeenCalled();
  });
});

describe("readStoredFile", () => {
  const URI = "pipelex-storage://org/x.png";
  const LIMITS = { signal: new AbortController().signal, maxBytes: 1024, timeoutMs: 5_000 };
  const read = () => runBackend.readStoredFile(URI, LIMITS);

  it("hands on the store's response, fetched within the caller's limits", async () => {
    // The base URL is stubbed rather than inherited: a developer working against
    // the local compose stack exports a plain-http one, and this would fail on
    // their machine and nowhere else.
    vi.stubEnv("PIPELEX_BASE_URL", "https://api.pipelex.com");
    const response = new Response("bytes");
    client.fetchArtifact.mockResolvedValueOnce(response);
    expect(await read()).toEqual({ ok: true, response });
    // Against the hosted API, a plain-http store link stays refused.
    expect(client.fetchArtifact).toHaveBeenCalledWith(URI, { ...LIMITS, allowHttp: false });
  });

  it("accepts a plain-http store link only when the API itself is configured over plain http", async () => {
    vi.stubEnv("PIPELEX_BASE_URL", "http://localhost:8000");
    client.fetchArtifact.mockResolvedValueOnce(new Response("bytes"));
    await read();
    expect(client.fetchArtifact.mock.calls[0]![1].allowHttp).toBe(true);
  });

  it("answers not_found alike for a reference that is not the key's and one that names nothing", async () => {
    // The resolve route's refusals as the platform sends them, then the
    // store's missing object. The SDK reads each one as the problem
    // `input.reference_not_found`, which is what the backend keys on, so the
    // test hands it over as the SDK raises it rather than relying on which
    // reasons a given SDK release maps onto it.
    for (const reason of ["pipelex.org.mismatch", "not_found", "pipelex.storage.uri_invalid"]) {
      client.fetchArtifact.mockRejectedValueOnce(
        new ArtifactFetchError("refused", URI, reason, undefined, {
          problem: buildProblem("input.reference_not_found", { input: URI }),
        }),
      );
      expect(await read()).toEqual({ ok: false, reason: "not_found" });
    }
  });

  it("answers unavailable for a fetch that failed on this side of the object", async () => {
    // `store_refused` belongs here and not with the missing files: it is the
    // store rejecting a signature just minted, which is a clock, a key or a
    // bucket policy — an outage, not a missing asset.
    for (const code of [
      "timeout",
      "network",
      "store_error",
      "too_large",
      "redirect_refused",
      "store_refused",
    ]) {
      client.fetchArtifact.mockRejectedValueOnce(new ArtifactFetchError("failed", URI, code));
      expect(await read()).toMatchObject({ reason: "unavailable", code: "asset_unavailable" });
    }
  });

  it("says when the resolve route refused the request or the API is unreachable", async () => {
    client.fetchArtifact.mockRejectedValueOnce(
      new ApiResponseError("forbidden", "https://api.test", 403, "Forbidden", ""),
    );
    expect(await read()).toMatchObject({ reason: "unavailable", code: "resolve_failed" });

    // A deployment without the bulk route is named, because the single
    // `resolveStorageUrl` route working beside it is exactly what misleads.
    client.fetchArtifact.mockRejectedValueOnce(
      new ApiResponseError("not found", "https://api.test", 404, "Not Found", ""),
    );
    expect(await read()).toMatchObject({
      code: "resolve_failed",
      message: expect.stringContaining("/v1/resolve-storage-url/bulk"),
    });

    client.fetchArtifact.mockRejectedValueOnce(
      new ApiUnreachableError("down", "https://api.test", "ECONNREFUSED"),
    );
    expect(await read()).toMatchObject({ reason: "unavailable", code: "api_unreachable" });
  });
});
