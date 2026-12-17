/**
 * A run on Mistral Workflows — `durableRun.ts`'s twin for a method that runs as
 * a workflow in a Mistral workspace rather than on the Pipelex API.
 *
 * It answers with the same `StartOutcome` and `PollOutcome`, so the form, the
 * poll loop (`useRun`), the result view and the error display are the ones every
 * method has. Nothing here calls the Pipelex API. The files of such a method are
 * in `workflowStorage.ts`.
 *
 * Two requests of Mistral's public API are the whole of it, made with `fetch`:
 * one starts an execution and one reads it. What the workflow must accept and
 * return is in `docs/mistral-workflows.md`.
 */
import "server-only";

import { z } from "zod";
import {
  fieldsForContract,
  type PipeInputFormDescriptor,
  type PipeIOContract,
  type RunField,
} from "@pipelex/mthds-form";
import type { OutputForm, RunResults, RunStatus } from "@pipelex/sdk";
import type { PollOutcome, StartOutcome } from "@/lib/durableRun";
import { classifyPipelineError, type PipelineError } from "@/lib/errors";
import { readClassifyEnv } from "@/lib/serverEnv";
import { buildUsageReport } from "@/lib/usageReport";
import {
  WorkflowStorageNotConfiguredError,
  loadWorkflowTexts,
  storageNotConfigured,
} from "@/lib/workflowStorage";

/** Mistral's public API, which the key is sent to and nowhere else. */
export const MISTRAL_API_URL = "https://api.mistral.ai";

/**
 * The key's variable. Not `MISTRAL_API_KEY`: Mistral's app hosting reserves that
 * name and refuses it as a variable, so an app deployed there could not be given
 * it, and one name serves every place the app runs.
 */
export const KEY_VAR = "WORKFLOWS_API_KEY";

/** The variable naming the deployment whose worker runs the workflow. */
export const DEPLOYMENT_VAR = "WORKFLOWS_DEPLOYMENT";

const REQUEST_TIMEOUT_MS = 30_000;

/** What an execution's id looks like: it reaches a URL's path from the browser. */
const EXECUTION_ID = /^[A-Za-z0-9_-]{1,256}$/;

const Execution = z.object({
  workflow_name: z.string(),
  execution_id: z.string(),
  status: z.string().nullable(),
  result: z.unknown(),
  error: z.object({ code: z.string(), detail: z.string() }).nullish(),
});
type Execution = z.infer<typeof Execution>;

/**
 * What a start must answer: the id to poll, and nothing more. The workflow is
 * running by then, so an answer is never refused for a field only a read needs.
 */
const Started = z.object({ execution_id: z.string().regex(EXECUTION_ID) });

/** A completed execution's result: the method's output, under `output`. */
const MethodResult = z.object({ output: z.unknown() });

/** A failure already worded for the person, thrown to the module's two entry points. */
class WorkflowError extends Error {
  readonly error: PipelineError;
  readonly retryAfterSeconds: number | null;
  constructor(error: PipelineError, retryAfterSeconds: number | null = null) {
    super(error.message);
    this.name = "WorkflowError";
    this.error = error;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Start one execution of `workflow`, and return its id to poll. */
export async function startWorkflowRun(
  workflow: string,
  contract: PipeIOContract,
  descriptor: PipeInputFormDescriptor,
  inputs: Record<string, unknown>,
): Promise<StartOutcome> {
  try {
    const deployment = process.env[DEPLOYMENT_VAR]?.trim();
    const body = {
      input: workflowInputs(fieldsForContract(contract, descriptor), inputs),
      ...(deployment ? { deployment_name: deployment } : {}),
    };
    const answer = await send(`/v1/workflows/${encodeURIComponent(workflow)}/execute`, body);
    const started = Started.safeParse(parseJson(answer.text));
    if (!started.success) {
      throw new WorkflowError(
        mayHaveStarted(
          "Mistral accepted the request that starts the workflow, but did not answer with the run's id, so it may be running.",
          `HTTP ${answer.status}\n${z.prettifyError(started.error)}`,
        ),
      );
    }
    const runId = started.data.execution_id;
    // The one line this module writes, for the reason `durableRun.ts` gives: the
    // id is the only way back to a run once the page is closed.
    // eslint-disable-next-line no-console
    console.info(`[workflow] ${workflow} started: ${runId}`);
    return { ok: true, runId };
  } catch (err) {
    return { ok: false, error: errorOf(err) };
  }
}

/**
 * Read one execution once. A read that got no verdict and can pass on a second
 * try is `transient`, so the page keeps polling a run that is still going.
 */
export async function pollWorkflowRun<T>(
  workflow: string,
  runId: string,
  parse: (results: RunResults) => T,
  contract: PipeIOContract,
  outputForm: OutputForm,
): Promise<PollOutcome<T>> {
  try {
    if (!EXECUTION_ID.test(runId)) throw notThisWorkflow(workflow);
    const execution = await readExecution(runId);
    // The key reads every execution of its workspace, and a Server Action is a
    // public endpoint: only this workflow's executions are this app's to show.
    if (execution.workflow_name !== workflow) throw notThisWorkflow(workflow);

    switch (execution.status) {
      case "COMPLETED": {
        const result = MethodResult.safeParse(execution.result);
        if (!result.success || result.data.output === undefined) {
          throw new WorkflowError(unexpectedResult(workflow, execution));
        }
        const results = await loadWorkflowTexts(
          workflow,
          runId,
          result.data.output,
          contract,
          outputForm,
        );
        return {
          ok: true,
          state: "completed",
          output: parse(results),
          usage: buildUsageReport(results),
        };
      }
      case "FAILED":
      case "CANCELED":
      case "TERMINATED":
      case "TIMED_OUT":
        return { ok: false, transient: false, error: await endedWithoutResult(execution) };
      default:
        // RUNNING, RETRYING_AFTER_ERROR, CONTINUED_AS_NEW, or a status Mistral
        // adds later: not over, and the page's own ceiling ends the wait.
        return {
          ok: true,
          state: "running",
          status: "RUNNING" satisfies RunStatus,
          degraded: false,
          retryAfterSeconds: null,
        };
    }
  } catch (err) {
    const error = errorOf(err);
    const transient = error.retry?.verdict === "yes";
    // The verdict judged the read and not the run, which may still be going.
    delete error.retry;
    return transient
      ? {
          ok: false,
          error,
          transient,
          retryAfterSeconds: err instanceof WorkflowError ? err.retryAfterSeconds : null,
        }
      : { ok: false, error, transient };
  }
}

// ── The inputs ──────────────────────────────────────────────────────────────

/**
 * The gate's wire inputs as the workflow's typed ones. The gate builds what the
 * Pipelex API takes, `{ concept, content }` with a text inside `{ text }`; the
 * workflow declares each input's type, so it takes the content alone and a text
 * as a string. An input the gate left out stays out.
 */
export function workflowInputs(
  fields: readonly RunField[],
  inputs: Record<string, unknown>,
): Record<string, unknown> {
  const typed: Record<string, unknown> = {};
  for (const field of fields) {
    if (!Object.hasOwn(inputs, field.name)) continue;
    const value = inputs[field.name];
    // An empty list is sent bare by the gate; everything else is enveloped.
    const content = isRecord(value) && "content" in value ? value.content : value;
    typed[field.name] = unwrap(field, content);
  }
  return typed;
}

function unwrap(field: RunField, content: unknown): unknown {
  if (field.kind === "list") {
    return Array.isArray(content) ? content.map((item) => unwrap(field.item, item)) : content;
  }
  const key = field.contentKey;
  return key !== undefined && isRecord(content) && key in content ? content[key] : content;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ── The requests ────────────────────────────────────────────────────────────

/** One execution, as Mistral has it now. */
async function readExecution(runId: string): Promise<Execution> {
  const answer = await send(`/v1/workflows/executions/${runId}`);
  const execution = Execution.safeParse(parseJson(answer.text));
  if (!execution.success) {
    throw new WorkflowError({
      kind: "bad_response",
      title: "Mistral sent an answer the app could not read",
      message: "Mistral answered, but not with the workflow execution this app expects.",
      details: `HTTP ${answer.status}\n${z.prettifyError(execution.error)}`,
    });
  }
  return execution.data;
}

/** One request to Mistral, a `POST` when it has a body, and its answer's text. */
async function send(path: string, body?: unknown): Promise<{ status: number; text: string }> {
  const key = process.env[KEY_VAR]?.trim();
  if (!key) throw new WorkflowError(keyMissing());
  const starts = body !== undefined;
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${MISTRAL_API_URL}${path}`, {
      method: starts ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${key}`,
        ...(starts ? { "content-type": "application/json" } : {}),
      },
      ...(starts ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    text = await response.text();
  } catch (err) {
    throw new WorkflowError(noAnswer(err, starts));
  }
  if (!response.ok) {
    const after = Number(response.headers.get("retry-after"));
    throw new WorkflowError(
      refusal(response.status, text, starts),
      Number.isFinite(after) && after > 0 ? after : null,
    );
  }
  return { status: response.status, text };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// ── The failures ────────────────────────────────────────────────────────────

/** A failure of this module as it was worded, or anything else as every run's is. */
function errorOf(err: unknown): PipelineError {
  if (err instanceof WorkflowError) return { ...err.error };
  if (err instanceof WorkflowStorageNotConfiguredError) return storageNotConfigured(err);
  return classifyPipelineError(err, readClassifyEnv());
}

const CAN_PASS: PipelineError["retry"] = {
  verdict: "yes",
  summary: "This failure can pass on a second try: run it again.",
};

function keyMissing(): PipelineError {
  return {
    kind: "auth_missing",
    domain: "operator",
    title: "Mistral API key missing",
    message: `This app starts a workflow on Mistral, and its server has no ${KEY_VAR}.`,
    hint: {
      summary:
        "Add a Mistral API key of the workspace that holds the workflow to .env.local, then restart the server:",
      code: `${KEY_VAR}=your-mistral-key`,
      codeLanguage: "env",
    },
    details: `${KEY_VAR} is not set.`,
  };
}

/** A request that got no answer. A start may have reached Mistral all the same. */
function noAnswer(err: unknown, starts: boolean): PipelineError {
  const cause = err instanceof Error ? err.cause : undefined;
  const code = isRecord(cause) && typeof cause.code === "string" ? cause.code : undefined;
  const details = [
    err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    ...(code === undefined ? [] : [`network code: ${code}`]),
  ].join("\n");
  const neverConnected = code !== undefined && NEVER_CONNECTED.has(code);
  if (starts && !neverConnected) {
    return mayHaveStarted(
      "Mistral did not answer the request that starts the workflow, so it may be running.",
      details,
    );
  }
  return {
    kind: "api_unreachable",
    title: "Mistral not reachable",
    message: `Tried to reach ${MISTRAL_API_URL}, but the request did not get a response.`,
    hint: { summary: "Check the server's network connection, then try again." },
    retry: CAN_PASS,
    details,
  };
}

/** A start that may have happened, whose id this app does not have. */
function mayHaveStarted(message: string, details: string): PipelineError {
  return {
    kind: "outcome_unknown",
    title: "The run may have started",
    message,
    hint: {
      summary: "Look for the execution in Mistral Studio before running it again.",
    },
    retry: {
      verdict: "outcome_unknown",
      summary: "The run may already have started: look it up before running it again.",
    },
    details,
  };
}

/** The network codes of a connection never made, so a start behind one did not happen. */
const NEVER_CONNECTED: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "EAI_AGAIN",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** A request Mistral answered with an error status. */
function refusal(status: number, body: string, starts: boolean): PipelineError {
  const said = saidBy(parseJson(body));
  const common = {
    ...(said.detail === undefined ? {} : { apiMessage: said.detail, apiName: "Mistral" }),
    ...(said.code === undefined ? {} : { code: said.code }),
    details: `HTTP ${status}\nbody: ${body.slice(0, 2000)}`,
  };
  if (status === 401 || status === 403) {
    return {
      kind: "auth_invalid",
      domain: "operator",
      title: "Mistral API key rejected",
      message: `Mistral refused the ${KEY_VAR} this server runs with.`,
      hint: { summary: "Check that the key belongs to the workspace that holds the workflow." },
      ...common,
    };
  }
  if (status === 404) {
    return {
      kind: "config_invalid",
      domain: "operator",
      title: starts ? "Workflow not found" : "Run not found",
      message: starts
        ? "Mistral does not know this workflow, or no such deployment runs it."
        : "Mistral does not know this run.",
      ...(starts
        ? {
            hint: {
              summary: `Check the name in the method's workflow.json and the server's ${DEPLOYMENT_VAR}. A workflow exists once its worker has started in the workspace the key belongs to.`,
            },
          }
        : {}),
      ...common,
    };
  }
  if (status === 429 || status >= 500) {
    return {
      kind: "server_error",
      domain: "runtime",
      title: status === 429 ? "Mistral is busy" : "Mistral failed to answer",
      message:
        status === 429
          ? "Mistral is limiting this workspace's requests for now."
          : `Mistral answered HTTP ${status}.`,
      // A start that a server error interrupted may have happened.
      retry:
        starts && status !== 429
          ? {
              verdict: "outcome_unknown",
              summary:
                "The run may already have started: look for it in Mistral Studio before running it again.",
            }
          : CAN_PASS,
      ...common,
    };
  }
  return {
    kind: "bad_request",
    domain: "method",
    title: "Mistral refused the run",
    message:
      "The workflow did not accept what this app sent. The workflow's worker and this app may have been made from different versions of the method.",
    hint: { summary: "Make both from the same version of the method, then run it again." },
    ...common,
  };
}

/** What Mistral's error body says: a sentence, or the faults of a refused input. */
function saidBy(body: unknown): { code?: string; detail?: string } {
  if (!isRecord(body)) return {};
  const faults = Array.isArray(body.detail)
    ? body.detail.flatMap((item) =>
        isRecord(item) && typeof item.msg === "string" ? item.msg : [],
      )
    : [];
  const detail = typeof body.detail === "string" ? body.detail : faults.join("\n");
  return {
    ...(typeof body.code === "string" ? { code: body.code } : {}),
    ...(detail === "" ? {} : { detail }),
  };
}

function notThisWorkflow(workflow: string): WorkflowError {
  return new WorkflowError({
    kind: "bad_request",
    domain: "input",
    title: "Run not found",
    message: "This is not a run of this app's workflow.",
    details: `The id names no execution of ${workflow}.`,
  });
}

function unexpectedResult(workflow: string, execution: Execution): PipelineError {
  return {
    kind: "bad_response",
    domain: "method",
    title: "The workflow returned something else",
    message: "The workflow completed, but its result holds no `output` for this app to show.",
    hint: { summary: "docs/mistral-workflows.md says what the workflow must return." },
    details: `${workflow}, execution ${execution.execution_id}: no \`output\` in its result.`,
  };
}

const ENDINGS: Record<string, string> = {
  FAILED: "The workflow failed",
  CANCELED: "The run was cancelled",
  TERMINATED: "The run was stopped",
  TIMED_OUT: "The run took too long",
};

async function endedWithoutResult(execution: Execution): Promise<PipelineError> {
  const status = execution.status ?? "FAILED";
  const reason =
    execution.error?.detail ??
    (status === "FAILED" ? await failureReason(execution.execution_id) : undefined);
  return {
    kind: "run_failed",
    title: ENDINGS[status] ?? "The run ended without a result",
    message:
      "The workflow ended without a result. Its execution in Mistral Studio shows each step.",
    ...(execution.error ? { code: execution.error.code } : {}),
    support: `run ${execution.execution_id}`,
    details: [`execution ${execution.execution_id} ended ${status}`, reason]
      .filter(Boolean)
      .join("\n"),
  };
}

/**
 * Why a failed execution failed. Reading an execution does not say, and its
 * history does, as a chain of causes. Best effort: a history that cannot be read
 * leaves the failure without its reason, never without its verdict.
 */
async function failureReason(executionId: string): Promise<string | undefined> {
  try {
    const answer = await send(`/v1/workflows/executions/${executionId}/history`);
    const history = parseJson(answer.text);
    if (!isRecord(history) || !Array.isArray(history.events)) return undefined;
    for (const event of history.events) {
      const ended = isRecord(event) ? event.workflowExecutionFailedEventAttributes : undefined;
      if (isRecord(ended)) return causesOf(ended.failure);
    }
  } catch {
    // Said above: the verdict stands without its reason.
  }
  return undefined;
}

function causesOf(failure: unknown): string | undefined {
  const messages: string[] = [];
  for (let at = failure; isRecord(at); at = at.cause) {
    if (typeof at.message === "string" && at.message !== "") messages.push(at.message);
  }
  return messages.length === 0 ? undefined : messages.join("\ncaused by: ");
}
