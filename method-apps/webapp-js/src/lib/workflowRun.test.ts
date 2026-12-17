import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PipeInputFormDescriptor, PipeIOContract, RunField } from "@pipelex/mthds-form";
import type { OutputForm, RunResults } from "@pipelex/sdk";

import {
  DEPLOYMENT_VAR,
  KEY_VAR,
  pollWorkflowRun,
  startWorkflowRun,
  workflowInputs,
} from "./workflowRun";
import { STORAGE_VARS } from "./workflowStorage";
import { BadPipelineOutputError } from "@/types/pipelineError";

const CONTRACT = {
  inputs: {
    message: {
      concept_ref: "native.Text",
      presence: "required",
      multiplicity: "single",
      json_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    },
  },
  output: { concept_ref: "shop.Reply" },
} as unknown as PipeIOContract;

const DESCRIPTOR = {
  pipe_ref: "shop.decide",
  fields: [{ name: "message", kind: "prose", concept_ref: "native.Text", required: true }],
} as unknown as PipeInputFormDescriptor;

const OUTPUT_FORM = {
  "shop.decide": {
    pipe_ref: "shop.decide",
    field: {
      kind: "object",
      name: "output",
      concept_ref: "shop.Reply",
      fields: [{ kind: "prose", name: "reply", concept_ref: "native.Text" }],
    },
  },
} as unknown as OutputForm;

const INPUTS = { message: { concept: "native.Text", content: { text: "It broke." } } };

/** An execution as Mistral answers it. */
function execution(over: Record<string, unknown> = {}) {
  return {
    workflow_name: "returns-decision",
    execution_id: "abc123",
    root_execution_id: "abc123",
    status: "RUNNING",
    result: null,
    ...over,
  };
}

const answer = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

const fetchMock = vi.fn<typeof fetch>();

/** A fetch that got no answer, as Node throws it. */
const networkError = (code: string): TypeError =>
  new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv(KEY_VAR, "mistral-key");
  vi.stubEnv(DEPLOYMENT_VAR, "returns-worker");
  for (const name of STORAGE_VARS) vi.stubEnv(name, "");
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const start = () => startWorkflowRun("returns-decision", CONTRACT, DESCRIPTOR, INPUTS);

describe("startWorkflowRun", () => {
  it("starts the workflow with typed inputs on the named deployment, and returns its id", async () => {
    fetchMock.mockResolvedValueOnce(answer(execution()));
    expect(await start()).toEqual({ ok: true, runId: "abc123" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.mistral.ai/v1/workflows/returns-decision/execute");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({ authorization: "Bearer mistral-key" });
    expect(JSON.parse(String(init?.body))).toEqual({
      input: { message: "It broke." },
      deployment_name: "returns-worker",
    });
  });

  it("names no deployment when the server names none", async () => {
    vi.stubEnv(DEPLOYMENT_VAR, " ");
    fetchMock.mockResolvedValueOnce(answer(execution()));
    await start();
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).not.toHaveProperty(
      "deployment_name",
    );
  });

  it("asks for the key, and sends nothing, when the server has none", async () => {
    vi.stubEnv(KEY_VAR, "");
    expect(await start()).toMatchObject({ ok: false, error: { kind: "auth_missing" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Bodies recorded from Mistral's API.
  it.each([
    [401, { detail: "Invalid API Key" }, "auth_invalid", "Invalid API Key"],
    [
      404,
      { detail: "Workflow not found", code: "WF_1100" },
      "config_invalid",
      "Workflow not found",
    ],
    [
      422,
      {
        detail: [
          {
            type: "WF_1002",
            loc: [],
            msg: "Input validation failed: 'message' is a required property",
          },
        ],
        code: "WF_1002",
      },
      "bad_request",
      "Input validation failed: 'message' is a required property",
    ],
  ])("reads a %i in Mistral's own words", async (status, body, kind, said) => {
    fetchMock.mockResolvedValueOnce(answer(body, status));
    const result = await start();
    expect(result).toMatchObject({
      ok: false,
      error: { kind, apiMessage: said, apiName: "Mistral" },
    });
    expect(JSON.stringify(result)).not.toContain("mistral-key");
  });

  it("says the run may have started when the answer is lost, and not when no connection was made", async () => {
    fetchMock.mockRejectedValueOnce(networkError("ECONNRESET"));
    expect(await start()).toMatchObject({ ok: false, error: { kind: "outcome_unknown" } });
    fetchMock.mockRejectedValueOnce(networkError("ECONNREFUSED"));
    expect(await start()).toMatchObject({ ok: false, error: { kind: "api_unreachable" } });
    fetchMock.mockResolvedValueOnce(answer("bad gateway", 502));
    expect(await start()).toMatchObject({
      ok: false,
      error: { kind: "server_error", retry: { verdict: "outcome_unknown" } },
    });
  });
});

describe("a start Mistral accepted", () => {
  it("needs the run's id alone, whatever else the answer lacks", async () => {
    fetchMock.mockResolvedValueOnce(answer({ execution_id: "abc123" }));
    expect(await start()).toEqual({ ok: true, runId: "abc123" });
  });

  it.each([["<html>"], [{ workflow_name: "returns-decision" }], [{ execution_id: "" }]])(
    "says the run may have started when the answer %j holds no id",
    async (body) => {
      fetchMock.mockResolvedValueOnce(answer(body));
      expect(await start()).toMatchObject({
        ok: false,
        error: { kind: "outcome_unknown", retry: { verdict: "outcome_unknown" } },
      });
    },
  );
});

describe("pollWorkflowRun", () => {
  const parse = (results: RunResults): { reply: string } => {
    const stuff = results.main_stuff as { reply?: string } | null;
    if (typeof stuff?.reply !== "string") throw new BadPipelineOutputError("no reply");
    return { reply: stuff.reply };
  };
  const poll = (runId = "abc123") =>
    pollWorkflowRun("returns-decision", runId, parse, CONTRACT, OUTPUT_FORM);

  it("hands a completed run's output to the method's parser, with no cost report", async () => {
    fetchMock.mockResolvedValueOnce(
      answer(execution({ status: "COMPLETED", result: { output: { reply: "Dear customer" } } })),
    );
    expect(await poll()).toMatchObject({
      ok: true,
      state: "completed",
      output: { reply: "Dear customer" },
      usage: { state: "unavailable" },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://api.mistral.ai/v1/workflows/executions/abc123",
    );
  });

  // Past a few kilobytes the worker's runtime stores a text and answers with its address.
  const LONG = {
    url: "pipelex-storage://returns-decision/runs/abc123/reply.txt",
    size: 9_000,
    mime_type: "text/plain",
    preview: "Dear cus",
  };

  const stubBucket = () => {
    vi.stubEnv("STORAGE_S3_BUCKET", "shared");
    vi.stubEnv("STORAGE_S3_REGION", "eu-west-3");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIAEXAMPLE");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "made-up");
  };

  it("loads a long text from the shared bucket before the parser sees it", async () => {
    stubBucket();
    const whole = "Dear customer, ".repeat(600);
    fetchMock
      .mockResolvedValueOnce(
        answer(execution({ status: "COMPLETED", result: { output: { reply: LONG } } })),
      )
      .mockResolvedValueOnce(answer(whole));
    // As the runtime writes a text of its own concept when it is short enough to send whole.
    expect(
      await pollWorkflowRun(
        "returns-decision",
        "abc123",
        (r) => r.main_stuff,
        CONTRACT,
        OUTPUT_FORM,
      ),
    ).toMatchObject({ ok: true, output: { reply: { text: whole } } });
    expect(String(fetchMock.mock.calls[1]![0])).toContain(
      "https://shared.s3.eu-west-3.amazonaws.com/returns-decision/runs/abc123/reply.txt?",
    );
  });

  it("loads the long texts of a list whose concept has a field named items", async () => {
    stubBucket();
    const form = {
      "shop.decide": {
        pipe_ref: "shop.decide",
        field: {
          kind: "list",
          name: "output",
          concept_ref: "shop.Reply",
          item: {
            kind: "object",
            concept_ref: "shop.Reply",
            fields: [
              { kind: "list", name: "items", item: { kind: "text" } },
              { kind: "prose", name: "reply", concept_ref: "native.Text" },
            ],
          },
        },
      },
    } as unknown as OutputForm;
    const output = [
      { items: ["kettle"], reply: LONG },
      { items: [], reply: { text: "Short." } },
    ];
    fetchMock
      .mockResolvedValueOnce(answer(execution({ status: "COMPLETED", result: { output } })))
      .mockResolvedValueOnce(answer("The whole reply."));
    expect(
      await pollWorkflowRun("returns-decision", "abc123", (r) => r.main_stuff, CONTRACT, form),
    ).toMatchObject({
      ok: true,
      output: [
        { items: ["kettle"], reply: { text: "The whole reply." } },
        { items: [], reply: { text: "Short." } },
      ],
    });
  });

  it("names the missing settings when a long text needs a bucket the app has not", async () => {
    fetchMock.mockResolvedValueOnce(
      answer(execution({ status: "COMPLETED", result: { output: { reply: LONG } } })),
    );
    const result = await poll();
    expect(result).toMatchObject({
      ok: false,
      transient: false,
      error: { kind: "config_invalid" },
    });
    expect(!result.ok && result.error.message).toContain("STORAGE_S3_BUCKET");
  });

  it.each(["RUNNING", "RETRYING_AFTER_ERROR", "CONTINUED_AS_NEW", null])(
    "keeps waiting on %s",
    async (status) => {
      fetchMock.mockResolvedValueOnce(answer(execution({ status })));
      expect(await poll()).toMatchObject({ ok: true, state: "running", status: "RUNNING" });
    },
  );

  it("ends on a failed run with the reason its history holds", async () => {
    fetchMock.mockResolvedValueOnce(answer(execution({ status: "FAILED" }))).mockResolvedValueOnce(
      answer({
        events: [
          { eventId: "1" },
          {
            workflowExecutionFailedEventAttributes: {
              failure: { message: "Activity failed", cause: { message: "The model refused" } },
            },
          },
        ],
      }),
    );
    const result = await poll();
    expect(result).toMatchObject({ ok: false, transient: false, error: { kind: "run_failed" } });
    expect(!result.ok && result.error.details).toContain("caused by: The model refused");
  });

  it("ends on a failed run whose history cannot be read", async () => {
    fetchMock
      .mockResolvedValueOnce(answer(execution({ status: "FAILED" })))
      .mockRejectedValueOnce(networkError("ECONNRESET"));
    expect(await poll()).toMatchObject({
      ok: false,
      transient: false,
      error: { kind: "run_failed" },
    });
  });

  it.each(["CANCELED", "TERMINATED", "TIMED_OUT"])("ends on %s", async (status) => {
    fetchMock.mockResolvedValueOnce(answer(execution({ status })));
    expect(await poll()).toMatchObject({
      ok: false,
      transient: false,
      error: { kind: "run_failed" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // The action is a public endpoint and the key reads the whole workspace.
  it("shows no execution of another workflow, and sends no id that is not one", async () => {
    fetchMock.mockResolvedValueOnce(
      answer(
        execution({
          workflow_name: "payroll",
          status: "COMPLETED",
          result: { output: { reply: "x" } },
        }),
      ),
    );
    const other = await poll();
    expect(other).toMatchObject({ ok: false, transient: false, error: { kind: "bad_request" } });
    expect(JSON.stringify(other)).not.toContain("payroll");

    fetchMock.mockClear();
    expect(await poll("../../agents")).toMatchObject({ ok: false, transient: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the page polling through a failure that can pass, and stops on one that cannot", async () => {
    fetchMock.mockRejectedValueOnce(networkError("ECONNRESET"));
    expect(await poll()).toMatchObject({ ok: false, transient: true });
    fetchMock.mockResolvedValueOnce(answer({ detail: "slow down" }, 429, { "retry-after": "7" }));
    expect(await poll()).toMatchObject({ ok: false, transient: true, retryAfterSeconds: 7 });
    fetchMock.mockResolvedValueOnce(answer({ detail: "Invalid API Key" }, 401));
    expect(await poll()).toMatchObject({ ok: false, transient: false });
    fetchMock.mockResolvedValueOnce(answer({ detail: "Execution not found" }, 404));
    expect(await poll()).toMatchObject({ ok: false, transient: false });
  });

  it("says so when the result is not the shape this app was made for", async () => {
    fetchMock.mockResolvedValueOnce(answer(execution({ status: "COMPLETED", result: "done" })));
    expect(await poll()).toMatchObject({ ok: false, error: { kind: "bad_response" } });
    fetchMock.mockResolvedValueOnce(
      answer(execution({ status: "COMPLETED", result: { output: { other: 1 } } })),
    );
    expect(await poll()).toMatchObject({ ok: false, error: { kind: "bad_response" } });
  });
});

describe("workflowInputs", () => {
  const field = (over: Record<string, unknown>): RunField =>
    ({ name: "x", required: true, ...over }) as unknown as RunField;

  it("unwraps a scalar, keeps a structure whole, and leaves out what was not given", () => {
    const order = { number: "A-1", note: { text: "kept as it is" } };
    expect(
      workflowInputs(
        [
          field({ name: "days", kind: "number", contentKey: "number" }),
          field({ name: "order", kind: "object", fields: [] }),
          field({ name: "extra", kind: "text", contentKey: "text", required: false }),
        ],
        {
          days: { concept: "native.Number", content: { number: 0 } },
          order: { concept: "shop.Order", content: order },
        },
      ),
    ).toEqual({ days: 0, order });
  });

  it("sends a date as its object, as the contract declares it", () => {
    const due = { date: "2026-01-02" };
    expect(
      workflowInputs([field({ name: "due", kind: "object", fields: [] })], {
        due: { concept: "native.Date", content: due },
      }),
    ).toEqual({ due });
  });

  it("unwraps each item of a list, and passes an empty one, which comes bare", () => {
    const tags = field({
      name: "tags",
      kind: "list",
      item: field({ name: "item", kind: "text", contentKey: "text" }),
    });
    expect(
      workflowInputs([tags], {
        tags: { concept: "native.Text", content: [{ text: "a" }, { text: "b" }] },
      }),
    ).toEqual({ tags: ["a", "b"] });
    expect(workflowInputs([tags], { tags: [] })).toEqual({ tags: [] });
  });
});
