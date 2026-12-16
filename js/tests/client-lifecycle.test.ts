import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ProblemError } from "mthds/protocol";
import { PipelexApiClient } from "../src/client.js";
import { asBareRunner } from "./helpers/bare-runner.js";
import { problemDocument } from "./helpers/problems.js";
import {
  ApiResponseError,
  ApiUnreachableError,
  MissingMainStuffError,
  RunLifecycleUnavailableError,
  UploadTransportError,
} from "../src/errors.js";

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: "http://localhost:8081", apiKey: "test-token" });
}

const HOSTED_VERSION = {
  protocol_version: "0.6.0",
  implementation: "pipelex-hosted",
  implementation_version: "0.9.0",
};

const BARE_VERSION = {
  protocol_version: "0.6.0",
  implementation: "pipelex-api",
  implementation_version: "1.2.3",
  runtime_version: "0.32.0",
};

// A spec-compliant runner may report only the protocol's base fields — the
// `implementation` extension is optional. Such a base-only response cannot be
// classified by name; the client must discover the missing lifecycle at runtime.
const BASE_ONLY_VERSION = {
  protocol_version: "0.6.0",
  runner_version: "9.9.9",
};

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function emptyResponse(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers });
}

// A completed blocking-execute response with a resolvable main stuff: `main_stuff_name`
// names the working-memory root key the SDK resolves into `RunResults.main_stuff`.
function executeBody(runId: string): Record<string, unknown> {
  return {
    pipeline_run_id: runId,
    created_at: "t0",
    state: "COMPLETED",
    main_stuff_name: "result",
    pipe_output: {
      working_memory: {
        root: { result: { concept: "native.Text", content: { text: "hello" } } },
        aliases: { main_stuff: "result" },
      },
      pipeline_run_id: runId,
    },
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PipelexApiClient.startAndWaitForResult (hosted — durable start+poll path)", () => {
  it("handshakes /v1/version, starts on /v1/start, then polls to the result", async () => {
    const client = makeClient();
    // version (hosted) → start (202 ack) → results (200). The 202→200
    // polling transition is covered at the client level; here we just prove
    // the client takes the durable path and maps the result.
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "run-1", state: "STARTED", created_at: "t0" }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          pipeline_run_id: "run-1",
          main_stuff: { answer: 42 },
          graph_spec: { n: 1 },
        }),
      );

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    expect(result.pipeline_run_id).toBe("run-1");
    expect(result.main_stuff).toEqual({ answer: 42 });
    expect(result.graph_spec).toEqual({ n: 1 });
    // The hosted results body relays no graph assembly error, so the declared field is absent
    // there — documented as "no information", never as "assembly succeeded".
    expect(result.graph_assembly_error).toBeUndefined();

    expect(fetchSpy.mock.calls[0]![0]).toBe("http://localhost:8081/v1/version");
    expect(fetchSpy.mock.calls[1]![0]).toBe("http://localhost:8081/v1/start");
    expect(fetchSpy.mock.calls[2]![0]).toBe("http://localhost:8081/v1/runs/run-1/results");
  });

  it.each([
    ["intervalMs", { intervalMs: Number.NaN }],
    ["timeoutMs", { timeoutMs: Number.NaN }],
  ])("refuses a NaN %s before starting the run", async (_name, pollOptions) => {
    const client = makeClient();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(
      client.startAndWaitForResult({ pipe_code: "p", files: { "main.mthds": "x" } }, pollOptions),
    ).rejects.toBeInstanceOf(RangeError);
    // Not even the handshake: a run started here would leave the caller no id to re-poll by.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("passes the relayed working memory through as it arrives", async () => {
    const client = makeClient();
    // The `working_memory.json` artifact the platform relays verbatim: every named stuff of the
    // run, inputs included, each carrying its concept as a ref string.
    const workingMemory = {
      root: {
        text: { concept: "native.Text", content: { text: "a long article" } },
        summary: { concept: "my_domain.Summary", content: { title: "Short" } },
      },
      aliases: { main_stuff: "summary" },
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "run-1", state: "STARTED", created_at: "t0" }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          pipeline_run_id: "run-1",
          main_stuff: { title: "Short" },
          working_memory: workingMemory,
          graph_spec: null,
        }),
      );

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    expect(result.working_memory).toEqual(workingMemory);
    // Typed from the declaration — reached without a cast, the concept a string.
    expect(result.working_memory!.root.text!.concept).toBe("native.Text");
    // The hosted body carries no native output: `working_memory` is the one accessor here.
    expect(result.pipe_output).toBeUndefined();
  });

  it("caches the version handshake across calls", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "r1", state: "STARTED", created_at: "t0" }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { pipeline_run_id: "r1", main_stuff: {} }))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "r2", state: "STARTED", created_at: "t1" }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { pipeline_run_id: "r2", main_stuff: {} }));

    await client.startAndWaitForResult({ pipe_code: "p" });
    await client.startAndWaitForResult({ pipe_code: "p" });

    const versionCalls = fetchSpy.mock.calls.filter((call) =>
      String(call[0]).endsWith("/v1/version"),
    );
    expect(versionCalls).toHaveLength(1);
  });

  it("raises an unanswered handshake at once, sends no start, and asks again next time", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }))
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "r1", state: "STARTED", created_at: "t0" }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { pipeline_run_id: "r1", main_stuff: {} }));
    const paths = (): string[] =>
      fetchSpy.mock.calls.map((call) => new URL(String(call[0])).pathname);

    // A start sent to a host that did not answer would wait a second time for the same silence.
    const err = await client.startAndWaitForResult({ pipe_code: "p" }).then(
      () => expect.fail("expected the handshake's failure"),
      (thrown: unknown) => thrown,
    );
    expect(err).toBeInstanceOf(ApiUnreachableError);
    expect((err as ApiUnreachableError).networkCode).toBe("ECONNREFUSED");
    expect(paths()).toEqual(["/v1/version"]);

    // Nothing was cached, so the next call asks again, and runs once the server answers.
    await client.startAndWaitForResult({ pipe_code: "p" });
    expect(paths()).toEqual(["/v1/version", "/v1/version", "/v1/start", "/v1/runs/r1/results"]);
  });

  /** An answer whose body fails while it is read, as undici fails it, with `cause` under its error. */
  function bodyFailing(cause: { code: string; message: string }, encoding: string): Response {
    const failure = new TypeError("terminated", {
      cause: Object.assign(new Error(cause.message), { code: cause.code }),
    });
    return new Response(new ReadableStream({ start: (controller) => controller.error(failure) }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Content-Encoding": encoding },
    });
  }

  // Each as Node's fetch reports a body it cannot decode, read off a local server.
  it.each([
    [
      "gzip",
      () => bodyFailing({ code: "Z_DATA_ERROR", message: "incorrect header check" }, "gzip"),
    ],
    [
      "brotli",
      () =>
        bodyFailing({ code: "ERR__ERROR_FORMAT_PADDING_2", message: "Decompression failed" }, "br"),
    ],
    [
      "zstd",
      () =>
        bodyFailing(
          { code: "ZSTD_error_prefix_unknown", message: "Unknown frame descriptor" },
          "zstd",
        ),
    ],
    ["not JSON", () => new Response("<html>a gateway's page</html>", { status: 200 })],
    [
      "not UTF-8",
      () =>
        new Response(Uint8Array.from([...Buffer.from('{"implementation": "x'), 0xff, 0x22, 0x7d]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ],
    ["JSON that is no version", () => jsonResponse(200, ["not", "a", "version"])],
  ])(
    "tries the durable start when the handshake's answer is no usable version: %s",
    async (_name, answer) => {
      // A body that arrived and cannot be decoded is an answer: the server is there, so the start is
      // sent and surfaces whatever is wrong. The target is not confirmed hosted, so a declined start
      // would fall back to the blocking execute, and the handshake is asked again on the next call.
      const client = makeClient();
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(answer())
        .mockResolvedValueOnce(
          jsonResponse(202, { pipeline_run_id: "r1", state: "STARTED", created_at: "t0" }),
        )
        .mockResolvedValueOnce(jsonResponse(200, { pipeline_run_id: "r1", main_stuff: {} }));

      await client.startAndWaitForResult({ pipe_code: "p" });

      expect(fetchSpy.mock.calls.map((call) => new URL(String(call[0])).pathname)).toEqual([
        "/v1/version",
        "/v1/start",
        "/v1/runs/r1/results",
      ]);
    },
  );

  it("raises a handshake whose answer the connection cut short, as no answer at all", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        bodyFailing({ code: "UND_ERR_SOCKET", message: "other side closed" }, "identity"),
      );

    const err = await client.startAndWaitForResult({ pipe_code: "p" }).then(
      () => expect.fail("expected the handshake's failure"),
      (thrown: unknown) => thrown,
    );

    expect(err).toBeInstanceOf(ApiUnreachableError);
    expect((err as ApiUnreachableError).networkCode).toBe("UND_ERR_SOCKET");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("parses the usage pair on the hosted results payload, records verbatim", async () => {
    const client = makeClient();
    const tokensUsages = [
      {
        model_type: "llm",
        inference_model_name: "test-model",
        inference_model_id: "test-model-2026-01-01",
        pipe_code: "test_domain.summarize",
        job_category: "llm_job",
        unit_job_id: "llm_gen_text",
        nb_tokens_by_category: { input: 15, output: 4 },
        cost: 0.000105,
        started_at: "2026-06-20T10:00:01+00:00",
        completed_at: "2026-06-20T10:00:03+00:00",
      },
    ];
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "run-1", state: "STARTED", created_at: "t0" }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          pipeline_run_id: "run-1",
          main_stuff: { answer: 42 },
          tokens_usages: tokensUsages,
          usage_assembly_error: null,
        }),
      );

    const result = await client.startAndWaitForResult({ pipe_code: "p" });

    expect(result.tokens_usages).toEqual(tokensUsages);
    // Read through the typed record — the fields are declared, not index-signature lookups.
    const record = result.tokens_usages![0]!;
    expect(record.inference_model_name).toBe("test-model");
    expect(record.pipe_code).toBe("test_domain.summarize");
    expect(record.nb_tokens_by_category).toEqual({ input: 15, output: 4 });
    expect(record.cost).toBe(0.000105);
    expect(result.usage_assembly_error).toBeNull();
  });

  it("throws MissingMainStuffError on a hosted 200 whose main_stuff is null", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "run-1", state: "STARTED", created_at: "t0" }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { pipeline_run_id: "run-1", main_stuff: null, graph_spec: { n: 1 } }),
      );

    await expect(client.startAndWaitForResult({ pipe_code: "p" })).rejects.toBeInstanceOf(
      MissingMainStuffError,
    );
  });
});

describe("PipelexApiClient against a bare runner (no run store)", () => {
  it("falls back to blocking POST /v1/execute and resolves the main stuff", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-x")));

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    expect(result.pipeline_run_id).toBe("run-x");
    // The SDK resolves `main_stuff` out of the working memory via `main_stuff_name` ("result") —
    // its content, the same shape the hosted path relays; the full working memory rides pipe_output.
    expect(result.main_stuff).toEqual({ text: "hello" });
    // `pipe_output` is the typed `DictPipeOutput` — reached without a cast.
    expect(result.pipe_output!.working_memory.root.result!.content).toEqual({ text: "hello" });
    // No usage pair in the blocking pipe_output (usage off / older runner) → nulls, never a throw.
    expect(result.tokens_usages).toBeNull();
    expect(result.usage_assembly_error).toBeNull();
    // Same for the graph pair: absent from pipe_output means null, not a throw and not undefined.
    expect(result.graph_spec).toBeNull();
    expect(result.graph_assembly_error).toBeNull();
    expect(fetchSpy.mock.calls[0]![0]).toBe("http://localhost:8081/v1/version");
    expect(fetchSpy.mock.calls[1]![0]).toBe("http://localhost:8081/v1/execute");
  });

  it("unpacks the usage pair from the blocking pipe_output", async () => {
    const client = makeClient();
    const tokensUsages = [
      {
        model_type: "llm",
        inference_model_name: "test-model",
        inference_model_id: "test-model-2026-01-01",
        pipe_code: "test_domain.summarize",
        job_category: "llm_job",
        unit_job_id: "llm_gen_text",
        nb_tokens_by_category: { input: 15, output: 4 },
        cost: 0.000105,
        started_at: "2026-06-20T10:00:01+00:00",
        completed_at: "2026-06-20T10:00:03+00:00",
      },
    ];
    const body = executeBody("run-x");
    body["pipe_output"] = {
      ...(body["pipe_output"] as Record<string, unknown>),
      tokens_usages: tokensUsages,
      usage_assembly_error: null,
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, body));

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    // Same accessor and same typed record as the durable path: the pair is lifted out of the
    // extension-open pipe_output.
    expect(result.tokens_usages).toEqual(tokensUsages);
    const record = result.tokens_usages![0]!;
    expect(record.inference_model_name).toBe("test-model");
    expect(record.pipe_code).toBe("test_domain.summarize");
    expect(record.cost).toBe(0.000105);
    expect(result.usage_assembly_error).toBeNull();
  });

  it("lifts the executed graph off the blocking pipe_output", async () => {
    const client = makeClient();
    // The shape the runner returns: the same document a local run writes as `graphspec.json`.
    const graphSpec = {
      meta: { format: "mthds", mode: "live" },
      nodes: [{ id: "pipe_1", status: "COMPLETED" }],
      edges: [],
    };
    const body = executeBody("run-x");
    body["pipe_output"] = {
      ...(body["pipe_output"] as Record<string, unknown>),
      graph_spec: graphSpec,
      graph_assembly_error: null,
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, body));

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    // Regression: this path used to write `graph_spec: null` and drop the graph the runner
    // had already returned, so the field meant different things on the two paths.
    expect(result.graph_spec).toEqual(graphSpec);
    expect(result.graph_assembly_error).toBeNull();
  });

  it("lifts a graph assembly failure off the blocking pipe_output", async () => {
    const client = makeClient();
    const body = executeBody("run-x");
    body["pipe_output"] = {
      ...(body["pipe_output"] as Record<string, unknown>),
      graph_spec: null,
      graph_assembly_error: "failed to assemble the graph for the run",
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, body));

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    // Regression: the error is what separates a broken assembly from a run with no graph —
    // both leave `graph_spec` null.
    expect(result.graph_spec).toBeNull();
    expect(result.graph_assembly_error).toBe("failed to assemble the graph for the run");
  });

  it("unwraps the I/O artifacts envelope off the blocking pipe_output", async () => {
    const client = makeClient();
    // The runner carries the three in one envelope — they share a key set and are built
    // together — where the hosted results body relays them as three siblings.
    const pipeIoArtifacts = {
      pipe_io_contracts: {
        "x.greet": {
          inputs: {},
          output: {
            concept_ref: "native.Text",
            multiplicity: "single",
            item_count: null,
            optional: false,
            json_schema: { type: "object", properties: { text: { type: "string" } } },
          },
        },
      },
      input_form: { "x.greet": { fields: [] } },
      output_form: {
        "x.greet": { field: { name: "text", kind: "prose", required: true } },
      },
    };
    const body = executeBody("run-x");
    body["pipe_output"] = {
      ...(body["pipe_output"] as Record<string, unknown>),
      pipe_io_artifacts: pipeIoArtifacts,
      pipe_io_artifacts_error: null,
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, body));

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    // Unwrapped onto the hosted shape, so each artifact has one accessor whichever path ran.
    expect(result.pipe_io_contracts).toEqual(pipeIoArtifacts.pipe_io_contracts);
    expect(result.input_form).toEqual(pipeIoArtifacts.input_form);
    expect(result.output_form).toEqual(pipeIoArtifacts.output_form);
    expect(result.pipe_io_artifacts_error).toBeNull();
  });

  it("lifts an I/O artifacts build failure off the blocking pipe_output", async () => {
    const client = makeClient();
    const body = executeBody("run-x");
    body["pipe_output"] = {
      ...(body["pipe_output"] as Record<string, unknown>),
      pipe_io_artifacts: null,
      pipe_io_artifacts_error: "failed to build the I/O artifacts for the run",
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, body));

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    // A null envelope leaves all three null, and the error is what separates a broken build
    // from a run that described nothing.
    expect(result.pipe_io_contracts).toBeNull();
    expect(result.input_form).toBeNull();
    expect(result.output_form).toBeNull();
    expect(result.pipe_io_artifacts_error).toBe("failed to build the I/O artifacts for the run");
  });

  it("lifts the working memory off the blocking pipe_output", async () => {
    const client = makeClient();
    const body = executeBody("run-x");
    const pipeOutput = body["pipe_output"] as Record<string, unknown>;
    // An input beside the main output — the named stuffs `main_stuff` alone does not carry.
    const workingMemory = {
      root: {
        topic: { concept: "native.Text", content: { text: "tides" } },
        result: { concept: "native.Text", content: { text: "hello" } },
      },
      aliases: { main_stuff: "result" },
    };
    body["pipe_output"] = { ...pipeOutput, working_memory: workingMemory };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, body));

    const result = await client.startAndWaitForResult({
      pipe_code: "p",
      files: { "main.mthds": "x" },
    });

    // The same accessor as the hosted path, reading the same value the hosted path relays.
    expect(result.working_memory).toEqual(workingMemory);
    expect(result.working_memory!.root.topic!.concept).toBe("native.Text");
    // `pipe_output` stays as it is: the lift reads it, it does not move the value out of it.
    expect(result.pipe_output!.working_memory).toEqual(workingMemory);
    expect(result.main_stuff).toEqual({ text: "hello" });
  });

  it.each([
    ["null", null],
    ["absent", undefined],
  ])(
    "refuses a blocking pipe_output whose working memory is %s as an answer it cannot read",
    async (_label, workingMemory) => {
      const client = makeClient();
      const body = executeBody("run-x");
      const pipeOutput = { ...(body["pipe_output"] as Record<string, unknown>) };
      if (workingMemory === undefined) {
        delete pipeOutput["working_memory"];
      } else {
        pipeOutput["working_memory"] = workingMemory;
      }
      body["pipe_output"] = pipeOutput;
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
        .mockResolvedValueOnce(jsonResponse(200, body));

      // A completed run's answer carries its working memory, as the Python SDK's model of it
      // requires: one without it is no run the SDK can read, and the blocking execute may have
      // started one, so its outcome is unknown and the request is not sent again.
      const err = await client
        .startAndWaitForResult({ pipe_code: "p", files: { "main.mthds": "x" } })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiResponseError);
      expect((err as ApiResponseError).message).toBe(
        "API POST /v1/execute answered 200 with a body that is not the answer the route returns",
      );
      expect((err as ApiResponseError).code).toBe("client.outcome_unknown");
      expect((err as ApiResponseError).retry).toBe("outcome_unknown");
    },
  );

  it("throws MissingMainStuffError when a blocking response names no locatable main stuff", async () => {
    const client = makeClient();
    // `main_stuff_name` points at "answer", but the working-memory root has no such stuff.
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          pipeline_run_id: "run-y",
          created_at: "t0",
          state: "COMPLETED",
          main_stuff_name: "answer",
          pipe_output: {
            working_memory: {
              root: { other: { concept: "native.Text", content: {} } },
              aliases: {},
            },
            pipeline_run_id: "run-y",
          },
        }),
      );

    await expect(
      client.startAndWaitForResult({ pipe_code: "p", files: { "main.mthds": "x" } }),
    ).rejects.toBeInstanceOf(MissingMainStuffError);
  });

  it("forwards `extra` extension args through the blocking execute fallback", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-x")));

    await client.startAndWaitForResult({
      inputs: { a: 1 },
      extra: { some_vendor_selector: "sel_123" },
    });

    expect(fetchSpy.mock.calls[1]![0]).toBe("http://localhost:8081/v1/execute");
    const body = JSON.parse(String((fetchSpy.mock.calls[1]![1] as RequestInit).body));
    // The extension arg rides the request as a top-level field — not dropped.
    expect(body.some_vendor_selector).toBe("sel_123");
  });

  it("forwards a method bundle through the blocking execute fallback", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-y")));

    const files = { "bundle.mthds": "domain = 'x'", "funcs/f.py": "def f(): ..." };
    await client.startAndWaitForResult({ files });

    expect(fetchSpy.mock.calls[1]![0]).toBe("http://localhost:8081/v1/execute");
    const body = JSON.parse(String((fetchSpy.mock.calls[1]![1] as RequestInit).body));
    // A bare runner reached through the fallback runs the same method as the
    // durable path, or it runs nothing at all.
    expect(body.files).toEqual(files);
  });

  it("forwards a tree given as contents through the blocking execute fallback", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-z")));

    // The other forms of the tree must survive the fallback too — dropping one here
    // while keeping `files` would otherwise pass unnoticed. The lifecycle handshake's
    // answer is the one the tree's preparation reads: a bare runner keeps no blob
    // store, so the tree travels inline, and no second handshake is asked.
    await client.startAndWaitForResult({ contents: { "main.mthds": "domain = 'x'" } });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1]![0]).toBe("http://localhost:8081/v1/execute");
    const body = JSON.parse(String((fetchSpy.mock.calls[1]![1] as RequestInit).body));
    expect(body.files).toEqual({ "main.mthds": "domain = 'x'" });
  });

  it("self-heals when a base-only version response hides a missing run store", async () => {
    const client = makeClient();
    // version omits `implementation` → looks hosted → tries /v1/start, which a
    // bare runner 404s (no run created) → falls back to the blocking /v1/execute.
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-z")))
      // A second call must skip the durable attempt entirely (negative cached).
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-z2")));

    const result = await client.startAndWaitForResult({ pipe_code: "p" });
    expect(result.pipeline_run_id).toBe("run-z");
    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toEqual([
      "http://localhost:8081/v1/version",
      "http://localhost:8081/v1/start",
      "http://localhost:8081/v1/execute",
    ]);

    await client.startAndWaitForResult({ pipe_code: "p" });
    // Second call: no version re-handshake, no start retry — straight to execute.
    expect(fetchSpy.mock.calls[3]![0]).toBe("http://localhost:8081/v1/execute");
    expect(fetchSpy.mock.calls).toHaveLength(4);
  });

  it("self-heals on a runner's request.not_found problem document too", async () => {
    // pipelex-api 0.90 and later answers a path no route serves with a `request.not_found`
    // problem document rather than the framework's default body: the route is still missing.
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, problemDocument("request.not_found", 404)))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-z")));

    const result = await client.startAndWaitForResult({ pipe_code: "p" });

    expect(result.pipeline_run_id).toBe("run-z");
    expect(fetchSpy.mock.calls.map((c) => new URL(String(c[0])).pathname)).toEqual([
      "/v1/version",
      "/v1/start",
      "/v1/execute",
    ]);
  });

  it("keeps a coded 404 on the start, such as a method that does not exist, as the start's refusal", async () => {
    // Today's platform answers a method it does not know with a native body naming its code: the
    // route exists and refused the request, so nothing falls back to the blocking execute, and
    // the next call still tries the durable start.
    const nativeNotFound = {
      type: "https://pipelex.com/errors/not_found",
      title: "Not found",
      status: 404,
      detail: "Method mt_typo not found.",
      code: "not_found",
      error_domain: "input",
      retryable: false,
    };
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input) =>
        Promise.resolve(
          new URL(String(input)).pathname === "/v1/version"
            ? jsonResponse(200, HOSTED_VERSION)
            : jsonResponse(404, nativeNotFound),
        ),
      );

    for (let call = 0; call < 2; call += 1) {
      const err = await client.startAndWaitForResult({ pipe_code: "p" }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiResponseError);
      expect(err).not.toBeInstanceOf(RunLifecycleUnavailableError);
      expect((err as ApiResponseError).status).toBe(404);
    }
    expect(fetchSpy.mock.calls.map((c) => new URL(String(c[0])).pathname)).toEqual([
      "/v1/version",
      "/v1/start",
      "/v1/start",
    ]);
  });

  it("the run-lifecycle primitives surface RunLifecycleUnavailableError on the bare 404", async () => {
    const client = makeClient();
    // Bare runner: Starlette's default 404 body — no structured `code` field.
    // A fresh Response per call: a body is single-read, so a shared instance
    // would come back empty on the second request.
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(jsonResponse(404, { detail: "Not Found" })),
    );

    await expect(client.getRunStatus("r")).rejects.toBeInstanceOf(RunLifecycleUnavailableError);
    await expect(client.getRunResult("r")).rejects.toBeInstanceOf(RunLifecycleUnavailableError);
    await expect(client.waitForResult("r")).rejects.toBeInstanceOf(RunLifecycleUnavailableError);
  });

  it("health resolves to the origin root, not under the /v1 prefix", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { status: "ok" }));

    await client.health();
    expect(fetchSpy.mock.calls[0]![0]).toBe("http://localhost:8081/health");
    expect(fetchSpy.mock.calls[0]![0]).not.toBe("http://localhost:8081/v1/health");
  });

  it("health throws a typed ApiResponseError naming /health on a non-2xx answer", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(
        new Response("<html>Service Unavailable</html>", {
          status: 503,
          statusText: "Service Unavailable",
        }),
      );

    const missing = await client.health().then(
      () => expect.fail("expected health to throw"),
      (err: unknown) => err,
    );
    const down = await client.health().then(
      () => expect.fail("expected health to throw"),
      (err: unknown) => err,
    );

    expect(missing).toBeInstanceOf(ApiResponseError);
    const notServed = missing as ApiResponseError;
    expect(notServed.message).toBe('API GET /health failed (404): {"detail":"Not Found"}');
    expect(notServed.status).toBe(404);
    // A bare 404: the origin serves no such route.
    expect(notServed.code).toBe("request.not_found");
    expect(notServed.retry).toBe("no");
    expect(down).toBeInstanceOf(ApiResponseError);
    expect((down as ApiResponseError).code).toBe("runtime.unavailable");
    expect((down as ApiResponseError).retry).toBe("yes");
  });

  it("health throws an ApiUnreachableError when the origin cannot be reached", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }),
    );

    const err = await client.health().then(
      () => expect.fail("expected health to throw"),
      (thrown: unknown) => thrown,
    );

    expect(err).toBeInstanceOf(ApiUnreachableError);
    expect((err as ApiUnreachableError).networkCode).toBe("ECONNREFUSED");
    expect((err as ApiUnreachableError).code).toBe("client.unreachable");
    expect((err as ApiUnreachableError).retry).toBe("yes");
  });

  it("throws a typed ApiResponseError on a 2xx whose body is not UTF-8, and reads a refusal's leniently", async () => {
    const client = makeClient();
    // `{"pipeline_run_id": "r1\xff"}`: JSON, but with a byte UTF-8 has no place for.
    const notUtf8 = new Uint8Array([
      ...new TextEncoder().encode('{"pipeline_run_id": "r1'),
      0xff,
      0x22,
      0x7d,
    ]);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(notUtf8, { status: 202 }));

    const err = await client.start({ pipe_code: "p" }).then(
      () => expect.fail("expected start to throw"),
      (thrown: unknown) => thrown,
    );

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).message).toBe(
      "API POST /v1/start answered 202 with a body that is not UTF-8",
    );
    expect((err as ApiResponseError).status).toBe(202);
    // The start was accepted, so the run may exist.
    expect((err as ApiResponseError).code).toBe("client.outcome_unknown");

    // A refusal's body is read all the same, the stray byte as U+FFFD.
    const [head, tail] = JSON.stringify(
      problemDocument("request.invalid", 422, { detail: "bad @" }),
    ).split("@") as [string, string];
    const encoder = new TextEncoder();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(new Uint8Array([...encoder.encode(head), 0xff, ...encoder.encode(tail)]), {
        status: 422,
        headers: { "content-type": "application/problem+json" },
      }),
    );
    const refusal = await client.start({ pipe_code: "p" }).then(
      () => expect.fail("expected start to throw"),
      (thrown: unknown) => thrown,
    );
    expect(refusal).toBeInstanceOf(ApiResponseError);
    expect((refusal as ApiResponseError).status).toBe(422);
    expect((refusal as ApiResponseError).code).toBe("request.invalid");
    expect((refusal as ApiResponseError).problem.detail).toBe("bad \ufffd");
  });

  it.each([
    ["an HTML page", "<html>Gateway</html>", "a body that is not JSON"],
    ["an empty body", null, "an empty body where JSON was expected"],
  ])("health throws a typed ApiResponseError on a 200 answering %s", async (_, body, what) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(body, { status: 200, statusText: "OK", headers: { "X-Request-ID": "gw-1" } }),
    );

    const err = await client.health().then(
      () => expect.fail("expected health to throw"),
      (thrown: unknown) => thrown,
    );

    expect(err).toBeInstanceOf(ApiResponseError);
    const unreadable = err as ApiResponseError;
    expect(unreadable.message).toBe(`API GET /health answered 200 with ${what}`);
    expect(unreadable.status).toBe(200);
    expect(unreadable.responseBody).toBe(body ?? "");
    expect(unreadable.requestId).toBe("gw-1");
    expect(unreadable.cause).toBeInstanceOf(SyntaxError);
    // A 2xx the SDK cannot read: the runtime's fault, and nothing says a retry helps.
    expect(unreadable.code).toBe("client.response_unreadable");
    expect(unreadable.problem.params).toEqual({ status: 200 });
    expect(unreadable.retry).toBe("no");
  });
});

describe("PipelexApiClient answers it cannot read", () => {
  it.each([
    ["version", (client: PipelexApiClient) => client.version(), "/v1/version"],
    [
      "getRunStatus",
      (client: PipelexApiClient) => client.getRunStatus("run-1"),
      "/v1/runs/run-1/status",
    ],
    [
      "getRunResult",
      (client: PipelexApiClient) => client.getRunResult("run-1"),
      "/v1/runs/run-1/results",
    ],
    ["getMe", (client: PipelexApiClient) => client.getMe(), "/v1/me"],
  ])(
    "%s throws a typed ApiResponseError on a 200 whose body is not JSON",
    async (_, call, path) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("<html>Maintenance</html>", { status: 200, statusText: "OK" }),
      );

      const err = await call(client).then(
        () => expect.fail("expected the read to throw"),
        (thrown: unknown) => thrown,
      );

      expect(err).toBeInstanceOf(ApiResponseError);
      const unreadable = err as ApiResponseError;
      expect(unreadable.message).toBe(`API GET ${path} answered 200 with a body that is not JSON`);
      expect(unreadable.status).toBe(200);
      expect(unreadable.responseBody).toBe("<html>Maintenance</html>");
      expect(unreadable.code).toBe("client.response_unreadable");
      expect(unreadable.problem).toMatchObject({ domain: "runtime", retry: "no" });
    },
  );

  it("still reads an empty 2xx body on a product route as no answer", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));

    await expect(client.revokePipelexApiKey("key-1")).resolves.toBeUndefined();
  });

  it.each([
    ["null", "null"],
    ["a number", "42"],
    ["an array", "[]"],
    ["a string", '"done"'],
  ])(
    "getRunResult throws a typed ApiResponseError on a 200 whose body is %s, not an object",
    async (_, body) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(body, { status: 200, statusText: "OK", headers: { "X-Request-ID": "req-7" } }),
      );

      const err = await client.getRunResult("run-1").then(
        () => expect.fail("expected the read to throw"),
        (thrown: unknown) => thrown,
      );

      expect(err).toBeInstanceOf(ApiResponseError);
      const unreadable = err as ApiResponseError;
      expect(unreadable.message).toBe(
        "API GET /v1/runs/run-1/results answered 200 with a body that is not an object",
      );
      expect(unreadable.status).toBe(200);
      expect(unreadable.responseBody).toBe(body);
      expect(unreadable.code).toBe("client.response_unreadable");
      expect(unreadable.requestId).toBe("req-7");
      // The body parsed, so there is no parse failure to carry.
      expect(unreadable.cause).toBeUndefined();
      expect((unreadable as ProblemError).problem).toMatchObject({
        domain: "runtime",
        retry: "no",
      });
    },
  );

  // JSON `JSON.parse` reads but the protocol refuses, as `mthds`'s own client and `pipelex-sdk`
  // refuse it: nested deeper than `MAX_BODY_NESTING`, and numbers past the range of a double,
  // which `JSON.parse` reads as `Infinity`, an integer that long included, which `parseExactJson`
  // would read as a `bigint`.
  const BODIES_THE_PROTOCOL_REFUSES = [
    ["nested past the limit", `${'{"a":'.repeat(600)}1${"}".repeat(600)}`],
    ["a number past a double", '{"value": 1e999}'],
    ["an integer past a double", `{"value": 1${"0".repeat(400)}}`],
  ] as const;
  const ROUTES_READING_JSON = [
    ["health", (client: PipelexApiClient) => client.health(), "GET /health", 200, false],
    ["version", (client: PipelexApiClient) => client.version(), "GET /v1/version", 200, false],
    [
      "getRunResult",
      (client: PipelexApiClient) => client.getRunResult("run-1"),
      "GET /v1/runs/run-1/results",
      200,
      false,
    ],
    [
      "getRunDetail",
      (client: PipelexApiClient) => client.getRunDetail("run-1"),
      "GET /v1/runs/run-1",
      200,
      false,
    ],
    [
      "start",
      (client: PipelexApiClient) => client.start({ pipe_code: "p", files: { "main.mthds": "x" } }),
      "POST /v1/start",
      202,
      true,
    ],
    [
      "execute",
      (client: PipelexApiClient) =>
        asBareRunner(client).execute({ pipe_code: "p", files: { "main.mthds": "x" } }),
      "POST /v1/execute",
      200,
      true,
    ],
  ] as const;

  it.each(
    ROUTES_READING_JSON.flatMap(([name, call, route, status, startsRun]) =>
      BODIES_THE_PROTOCOL_REFUSES.map(
        ([label, body]) => [`${name}, ${label}`, call, route, status, startsRun, body] as const,
      ),
    ),
  )(
    "%s: a 2xx whose JSON the protocol refuses is an answer the SDK cannot read",
    async (_, call, route, status, startsRun, body) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(body, { status, headers: { "X-Request-ID": "req-8" } }),
      );

      const err = await call(client).then(
        () => expect.fail("expected the read to throw"),
        (thrown: unknown) => thrown,
      );

      expect(err).toBeInstanceOf(ApiResponseError);
      const unreadable = err as ApiResponseError;
      expect(unreadable.message).toBe(
        `API ${route} answered ${status} with a body that is not JSON`,
      );
      expect(unreadable.responseBody).toBe(body);
      expect(unreadable.requestId).toBe("req-8");
      // `JSON.parse` reads each of them, so there is no parse failure to carry.
      expect(unreadable.cause).toBeUndefined();
      // A request that creates a run was accepted, so the run may exist.
      expect(unreadable.code).toBe(
        startsRun ? "client.outcome_unknown" : "client.response_unreadable",
      );
      expect(unreadable.problem).toMatchObject({
        domain: "runtime",
        retry: startsRun ? "outcome_unknown" : "no",
      });
    },
  );

  it.each([
    ["health", (client: PipelexApiClient) => client.health(), "GET /health"],
    ["version", (client: PipelexApiClient) => client.version(), "GET /v1/version"],
    ["models", (client: PipelexApiClient) => client.models(), "GET /v1/models"],
    [
      "checkModelReference",
      (client: PipelexApiClient) => client.checkModelReference("$writing-factual"),
      "GET /v1/models/check?reference=%24writing-factual",
    ],
    [
      "getRunStatus",
      (client: PipelexApiClient) => client.getRunStatus("run-1"),
      "GET /v1/runs/run-1/status",
    ],
    [
      "execute",
      (client: PipelexApiClient) =>
        asBareRunner(client).execute({ pipe_code: "p", files: { "main.mthds": "x" } }),
      "POST /v1/execute",
    ],
    [
      "start",
      (client: PipelexApiClient) => client.start({ pipe_code: "p", files: { "main.mthds": "x" } }),
      "POST /v1/start",
    ],
    [
      "validate",
      (client: PipelexApiClient) => client.validate({ files: { "main.mthds": "x" } }),
      "POST /v1/validate",
    ],
    [
      "pipeIo",
      (client: PipelexApiClient) => client.pipeIo({ files: { "main.mthds": "x" } }),
      "POST /v1/pipe-io",
    ],
    ["listMethods", (client: PipelexApiClient) => client.listMethods(), "GET /v1/methods"],
    ["getMethod", (client: PipelexApiClient) => client.getMethod("m1"), "GET /v1/methods/m1"],
    [
      "listRuns",
      (client: PipelexApiClient) => client.listRuns({ methodId: "m1" }),
      "GET /v1/runs?method_id=m1",
    ],
    [
      "resolveStorageUrls",
      (client: PipelexApiClient) => client.resolveStorageUrls({ uris: ["pipelex-storage://a"] }),
      "POST /v1/resolve-storage-url/bulk",
    ],
    [
      "getRunDetail",
      (client: PipelexApiClient) => client.getRunDetail("run-1"),
      "GET /v1/runs/run-1",
    ],
    [
      "requestUploadGrant",
      (client: PipelexApiClient) => client.requestUploadGrant({ filename: "a.pdf", size: 5 }),
      "POST /v1/upload/grant",
    ],
  ])("%s throws a typed ApiResponseError on a 200 whose body is null", async (_, call, route) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("null", { status: 200, statusText: "OK" }),
    );

    const err = await call(client).then(
      () => expect.fail("expected the read to throw"),
      (thrown: unknown) => thrown,
    );

    expect(err).toBeInstanceOf(ApiResponseError);
    expect((err as ApiResponseError).message).toBe(
      `API ${route} answered 200 with a body that is not an object`,
    );
    // A request that creates a run was accepted, so the run may exist.
    const startsRun = route === "POST /v1/execute" || route === "POST /v1/start";
    expect((err as ApiResponseError).code).toBe(
      startsRun ? "client.outcome_unknown" : "client.response_unreadable",
    );
  });

  it.each([
    ["listMethods", (client: PipelexApiClient) => client.listMethods(), "GET /v1/methods"],
    [
      "getRunDetail",
      (client: PipelexApiClient) => client.getRunDetail("run-1"),
      "GET /v1/runs/run-1",
    ],
    [
      "requestUploadGrant",
      (client: PipelexApiClient) => client.requestUploadGrant({ filename: "a.pdf", size: 5 }),
      "POST /v1/upload/grant",
    ],
  ])(
    "%s, a product route the SDK reads, refuses an empty 2xx body as an unreadable answer",
    async (_, call, route) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));

      const err = await call(client).then(
        () => expect.fail("expected the read to throw"),
        (thrown: unknown) => thrown,
      );

      expect(err).toBeInstanceOf(ApiResponseError);
      expect((err as ApiResponseError).message).toBe(
        `API ${route} answered 200 with an empty body where JSON was expected`,
      );
      expect((err as ProblemError).problem).toMatchObject({ domain: "runtime", retry: "no" });
    },
  );

  const UPLOAD_WITHOUT_URI = [
    ["no uri at all", "{}"],
    ["a null uri", '{"uri":null,"stored":true}'],
    ["an empty uri", '{"uri":"","stored":true}'],
  ];

  it.each(UPLOAD_WITHOUT_URI)(
    "uploadFile refuses a grant answer with %s as an answer the SDK cannot read",
    async (_, body) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(body, { status: 200, headers: { "X-Request-ID": "req-9" } }),
      );

      const err = await client.uploadFile(new Uint8Array([1]), { filename: "a.txt" }).then(
        () => expect.fail("expected the upload to throw"),
        (thrown: unknown) => thrown,
      );

      expect(err).toBeInstanceOf(UploadTransportError);
      const transport = err as UploadTransportError;
      expect(transport.reason).toBe("unexpected");
      expect(transport.code).toBe("client.response_unreadable");
      expect(transport.status).toBe(200);
      expect(transport.cause).toBeInstanceOf(ApiResponseError);
      const unreadable = transport.cause as ApiResponseError;
      expect(unreadable.message).toBe(
        "API POST /v1/upload/grant answered 200 with an answer with no string `uri`",
      );
      expect(unreadable.responseBody).toBe(body);
      expect(unreadable.requestId).toBe("req-9");
      // Storage may hold the file, but under no reference: nothing says a retry helps.
      expect((transport as ProblemError).problem).toMatchObject({ domain: "runtime", retry: "no" });
    },
  );

  it.each(UPLOAD_WITHOUT_URI)(
    "prepareInputs starts nothing past a grant answer with %s",
    async (_, body) => {
      const client = makeClient();
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
        Promise.resolve(
          String(input).endsWith("/v1/pipe-io")
            ? jsonResponse(200, {
                is_valid: true,
                pipe_ref: "demo.main",
                pipe_io_contracts: {},
                input_form: {
                  "demo.main": {
                    fields: [
                      {
                        name: "photo",
                        kind: "image",
                        required: true,
                        presence: "plain",
                        gating: true,
                      },
                    ],
                  },
                },
                output_form: {},
                default_pipe_ref: "demo.main",
                pending_signatures: [],
                is_runnable: true,
              })
            : new Response(body, { status: 200 }),
        ),
      );

      const err = await client
        .prepareInputs({
          files: { "main.mthds": 'domain = "demo"' },
          inputs: { photo: new Uint8Array([1]) },
        })
        .then(
          () => expect.fail("expected the preparation to throw"),
          (thrown: unknown) => thrown,
        );

      expect(err).toBeInstanceOf(UploadTransportError);
      expect((err as UploadTransportError).reason).toBe("unexpected");
      expect((err as ProblemError).problem).toMatchObject({ domain: "runtime", retry: "no" });
      // No prepared input carrying no URL ever reaches a run.
      expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
        "http://localhost:8081/v1/pipe-io",
        "http://localhost:8081/v1/upload/grant",
      ]);
    },
  );

  it("uploadFile records the filename it sent beside a stored grant's uri", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { uri: "pipelex-storage://org/assets/1.txt", stored: true }),
    );

    const record = await client.uploadFile(new Uint8Array([1, 2]), { filename: "a.txt" });

    expect(record).toEqual({
      uri: "pipelex-storage://org/assets/1.txt",
      filename: "a.txt",
      contentType: "text/plain",
      size: 2,
    });
  });

  it.each([
    ["not an array", { "main.mthds": "src" }, "is not an array"],
    ["absent", undefined, "is not an array"],
    ["holding a string", ["main.mthds"], "holds an entry that is not an object, at [0]"],
    [
      "holding an entry with no link",
      [{ path: "main.mthds", sha256: "0".repeat(64), size: 3, expires_at: "t" }],
      "holds an entry whose `url` is not a string, at [0]",
    ],
    [
      "holding a negative size",
      [{ path: "main.mthds", sha256: "0".repeat(64), size: -1, url: "u", expires_at: "t" }],
      "holds an entry whose `size` is not a non-negative integer, at [0]",
    ],
  ])(
    "getMethod throws a typed ApiResponseError when the stored files listing is %s",
    async (_, files, fault) => {
      const client = makeClient();
      const body = JSON.stringify({ method_id: "m1", name: "M", files });
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(body, { status: 200, statusText: "OK", headers: { "X-Request-ID": "req-8" } }),
      );

      const err = await client.getMethod("m1").then(
        () => expect.fail("expected the read to throw"),
        (thrown: unknown) => thrown,
      );

      expect(err).toBeInstanceOf(ApiResponseError);
      const unreadable = err as ApiResponseError;
      expect(unreadable.message).toBe(
        `API GET /v1/methods/m1 answered 200 with a stored method whose \`files\` ${fault}`,
      );
      expect(unreadable.status).toBe(200);
      // The answer carries links, each a bearer credential, so every `url` member is hidden.
      expect(unreadable.responseBody).toBe(body.replace('"url":"u"', '"url":"[redacted]"'));
      expect(unreadable.requestId).toBe("req-8");
      // Server data the caller cannot fix: runtime, and nothing says a retry helps.
      expect((unreadable as ProblemError).problem).toMatchObject({
        domain: "runtime",
        retry: "no",
      });
    },
  );
});

describe("PipelexApiClient run-lifecycle delegation", () => {
  it("start returns the RunResult ack", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(202, { pipeline_run_id: "run-9", state: "STARTED", created_at: "t0" }),
    );
    const ack = await client.start({ pipe_code: "p", files: { "main.mthds": "x" } });
    expect(ack.pipeline_run_id).toBe("run-9");
    expect(ack.state).toBe("STARTED"); // server extension field, preserved via the index signature
  });

  it("getRunResult reports a still-running run as running", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(emptyResponse(202, { "Retry-After": "3" }));
    const state = await client.getRunResult("run-9");
    expect(state.state).toBe("running");
  });

  it("version delegates to GET /v1/version", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, BARE_VERSION));
    const info = await client.version();
    expect(info.implementation).toBe("pipelex-api");
    expect(fetchSpy.mock.calls[0]![0]).toBe("http://localhost:8081/v1/version");
  });

  it("validate delegates to POST /v1/validate", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { is_valid: true, bundle_blueprint: {} }));
    await client.validate({ files: { "main.mthds": "domain = 'x'" } });
    expect(fetchSpy.mock.calls[0]![0]).toBe("http://localhost:8081/v1/validate");
  });
});

describe("PipelexApiClient.startAndWaitForResult — onStarted", () => {
  it("hands over the start acknowledgement once, before the first poll, on the durable path", async () => {
    const client = makeClient();
    const ack = {
      pipeline_run_id: "run-1",
      state: "STARTED",
      created_at: "t0",
      method_provenance: { method_ref: "github.com/acme/methods@v1", commit_sha: "abc" },
    };
    const events: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      events.push(`fetch ${new URL(url).pathname}`);
      if (url.endsWith("/v1/version")) return Promise.resolve(jsonResponse(200, HOSTED_VERSION));
      if (url.endsWith("/v1/start")) return Promise.resolve(jsonResponse(202, ack));
      return Promise.resolve(jsonResponse(200, { pipeline_run_id: "run-1", main_stuff: { a: 1 } }));
    });
    const onStarted = vi.fn((started: { pipeline_run_id: string }) => {
      events.push(`started ${started.pipeline_run_id}`);
    });

    const result = await client.startAndWaitForResult({ pipe_code: "p" }, { onStarted });

    expect(result.main_stuff).toEqual({ a: 1 });
    expect(onStarted).toHaveBeenCalledTimes(1);
    // The acknowledgement whole, the provenance of a `method_ref` run included.
    expect(onStarted).toHaveBeenCalledWith(ack);
    expect(events).toEqual([
      "fetch /v1/version",
      "fetch /v1/start",
      "started run-1",
      "fetch /v1/runs/run-1/results",
    ]);
  });

  it("is never called on a bare runner's blocking path, which has no run id to give", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BARE_VERSION))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-x")));
    const onStarted = vi.fn();

    const result = await client.startAndWaitForResult({ pipe_code: "p" }, { onStarted });

    expect(result.pipeline_run_id).toBe("run-x");
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("is never called when a runner that looked hosted falls back to the blocking path", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("run-x")));
    const onStarted = vi.fn();

    const result = await client.startAndWaitForResult({ pipe_code: "p" }, { onStarted });

    expect(result.pipeline_run_id).toBe("run-x");
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("lets a throw from the callback propagate before anything is polled", async () => {
    const client = makeClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "run-1", state: "STARTED", created_at: "t0" }),
      );
    const failure = new Error("the caller's own bug");

    await expect(
      client.startAndWaitForResult(
        { pipe_code: "p" },
        {
          onStarted: () => {
            throw failure;
          },
        },
      ),
    ).rejects.toBe(failure);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("PipelexApiClient.startAndWaitForResult — an abort before the run exists", () => {
  /** A fetch whose answer to `path` is held until the test releases it. */
  function holdAnswer(path: string, answers: Record<string, Response | (() => Response)>) {
    let release: (response: Response) => void = () => undefined;
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname === path) return held;
      const answer = answers[pathname];
      if (answer === undefined) throw new Error(`unexpected request to ${pathname}`);
      return Promise.resolve(typeof answer === "function" ? answer() : answer);
    });
    return { spy, release };
  }

  function sentPaths(spy: { mock: { calls: unknown[][] } }): string[] {
    return spy.mock.calls.map(([input]) => new URL(String(input)).pathname);
  }

  it.each([
    ["a hosted API, so no start is sent", HOSTED_VERSION],
    ["a bare runner, so no blocking execute is sent", BARE_VERSION],
  ])(
    "throws the caller's abort that landed during the version handshake, on %s",
    async (_, version) => {
      const client = makeClient();
      const { spy, release } = holdAnswer("/v1/version", {});
      const controller = new AbortController();

      const run = client.startAndWaitForResult({ pipe_code: "p" }, { signal: controller.signal });
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      controller.abort();
      release(jsonResponse(200, version));

      await expect(run).rejects.toBe(controller.signal.reason);
      expect(sentPaths(spy)).toEqual(["/v1/version"]);
    },
  );

  it("announces each request that may create a run right before it is sent, and none after an abort", async () => {
    const hosted = makeClient();
    const hostedSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, HOSTED_VERSION))
      .mockResolvedValueOnce(
        jsonResponse(202, { pipeline_run_id: "r1", state: "STARTED", created_at: "t0" }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { pipeline_run_id: "r1", main_stuff: {} }));
    const seenAt: number[] = [];
    await hosted.startAndWaitForResult(
      { pipe_code: "p" },
      { onStarting: () => seenAt.push(hostedSpy.mock.calls.length) },
    );
    // Once, after the handshake and before the start.
    expect(seenAt).toEqual([1]);
    expect(sentPaths(hostedSpy)).toEqual(["/v1/version", "/v1/start", "/v1/runs/r1/results"]);
    vi.restoreAllMocks();

    // A runner that looked hosted refuses the start, then gets the blocking execute: both may
    // create a run, so each is announced.
    const misdetected = makeClient();
    const fallbackSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, BASE_ONLY_VERSION))
      .mockResolvedValueOnce(jsonResponse(404, { detail: "Not Found" }))
      .mockResolvedValueOnce(jsonResponse(200, executeBody("b1")));
    const fallbackSeenAt: number[] = [];
    await misdetected.startAndWaitForResult(
      { pipe_code: "p" },
      { onStarting: () => fallbackSeenAt.push(fallbackSpy.mock.calls.length) },
    );
    expect(fallbackSeenAt).toEqual([1, 2]);
    vi.restoreAllMocks();

    // An abort during the handshake sends nothing that may create a run, and announces nothing.
    const aborted = makeClient();
    const { spy, release } = holdAnswer("/v1/version", {});
    const controller = new AbortController();
    const announced: boolean[] = [];
    const run = aborted.startAndWaitForResult(
      { pipe_code: "p" },
      { signal: controller.signal, onStarting: () => announced.push(true) },
    );
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    controller.abort();
    release(jsonResponse(200, HOSTED_VERSION));
    await expect(run).rejects.toBe(controller.signal.reason);
    expect(announced).toEqual([]);
  });

  it("sends no blocking execute when the abort lands while a runner that looked hosted refuses the start", async () => {
    const client = makeClient();
    const { spy, release } = holdAnswer("/v1/start", {
      "/v1/version": () => jsonResponse(200, BASE_ONLY_VERSION),
    });
    const controller = new AbortController();

    const run = client.startAndWaitForResult({ pipe_code: "p" }, { signal: controller.signal });
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    controller.abort();
    release(jsonResponse(404, { detail: "Not Found" }));

    await expect(run).rejects.toBe(controller.signal.reason);
    expect(sentPaths(spy)).toEqual(["/v1/version", "/v1/start"]);
  });
});

describe("PipelexApiClient.start — the time limit of the request", () => {
  const BLOCKING_CEILING_MS = 1_200_000;
  const POLL_BUDGET_MS = 30_000;

  /** The delay of the timer `start` arms for its request. */
  async function startTimeLimit(
    options: Parameters<PipelexApiClient["start"]>[0],
  ): Promise<number> {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(202, { pipeline_run_id: "r1", state: "STARTED", created_at: "t0" }),
    );
    const timer = vi.spyOn(globalThis, "setTimeout");
    await client.start(options);
    const delays = timer.mock.calls.map(([, delay]) => delay);
    expect(delays).toHaveLength(1);
    return Number(delays[0]);
  }

  it.each([
    ["a tree in files", { files: { "main.mthds": 'domain = "d"\n' } }],
    ["a method_ref the server fetches", { method_ref: "github.com/acme/methods/x@v1.0.0" }],
  ])("gives the blocking ceiling to a start carrying %s", async (_, options) => {
    expect(await startTimeLimit(options)).toBe(BLOCKING_CEILING_MS);
  });

  it("gives the poll budget to a start that carries no tree", async () => {
    expect(await startTimeLimit({ pipe_code: "p" })).toBe(POLL_BUDGET_MS);
    vi.restoreAllMocks();
    expect(await startTimeLimit({ pipe_code: "p", directory: "" })).toBe(POLL_BUDGET_MS);
  });
});
