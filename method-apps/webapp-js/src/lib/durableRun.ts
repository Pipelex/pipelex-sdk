import { getPipelexClient } from "@/lib/pipelexClient";
import { classifyPipelineError, type PipelineError } from "@/lib/errors";
import { readClassifyEnv } from "@/lib/serverEnv";
import { buildUsageReport, type UsageReport } from "@/lib/usageReport";
// `PipelexStartOptions` rather than the pure protocol `StartOptions`: it is
// that protocol shape plus the run extensions, `method_ref` and `method_id`,
// how a scaffolded action names a method that lives on the platform or in a
// published package rather than shipping its bundle inline. Every extension is
// optional, so an action that sends its bundle as the method's tree,
// `contents`, satisfies this type unchanged.
import {
  RunFailedError,
  STORED_TEXT_CONCEPTS_MISSING,
  StoredTextLoadError,
  isTerminalRunStatus,
  type PipelexStartOptions,
  type RunResults,
  type RunStatus,
} from "@pipelex/sdk";

export type StartOutcome = { ok: true; runId: string } | { ok: false; error: PipelineError };

export type PollOutcome<T> =
  | {
      ok: true;
      state: "running";
      status: RunStatus;
      degraded: boolean;
      retryAfterSeconds: number | null;
    }
  | { ok: true; state: "completed"; output: T; usage: UsageReport }
  | {
      ok: false;
      error: PipelineError;
      transient: boolean;
      /**
       * On a transient failure, the seconds the API asked to wait before the
       * next read (the problem's `retry_after`), or `null` when it named none.
       */
      retryAfterSeconds?: number | null;
    };

/**
 * A poll tick that failed to *get a verdict* is transient when reading the
 * status again can pass: the run is still executing server-side, so the client
 * should keep polling rather than abandon it. The problem says which it is,
 * through its `retry`: `yes` for a gateway 5xx, a rate limit, a timeout or a
 * network blip, which a second read can pass, and `no` for anything a second
 * read meets again. A failure that carries no problem, such as a narrower's
 * deterministic bad output, is terminal.
 */
function isTransientPollError(error: PipelineError): boolean {
  return error.retry?.verdict === "yes";
}

/**
 * The other mid-write race, after `main_stuff` and before `output_form`: the
 * SDK loads a completed result's stored texts as it reads it, and refuses one
 * that does not yet say which of its values are texts (`StoredTextLoadError`,
 * `concepts_missing`) rather than hand a reference on where a text was
 * promised. Its problem says a second read meets it again, which is true only
 * once the run is done writing, so the tick is transient: the client reads
 * again within its bounded transient budget, as the SDK's own wait does.
 */
function isConceptsMissing(err: unknown): boolean {
  return err instanceof StoredTextLoadError && err.reason === STORED_TEXT_CONCEPTS_MISSING;
}

/**
 * Start a pipeline the **durable** way — `POST /v1/start` (202) — and return
 * the run id to poll. Server-only.
 *
 * When the configured URL doesn't serve the run lifecycle, the SDK throws an
 * error whose problem is `runtime.unsupported`; it is classified into a
 * `lifecycle_unavailable` error that steers the user to check PIPELEX_BASE_URL. A start that failed
 * after it left is `client.outcome_unknown`, classified as `outcome_unknown`:
 * the run may have started, so it is looked up before another is started.
 */
export async function startDurableRun(
  buildOptions: () => Promise<PipelexStartOptions>,
): Promise<StartOutcome> {
  try {
    const options = await buildOptions();
    const { pipeline_run_id } = await getPipelexClient().start(options);
    // The one line this module writes, and the rule against console writes is
    // about DIAGNOSTICS: a run id is not one. It is the only handle on a run
    // once the page is closed — a run started from an inline bundle has no
    // catalog id, so `listRuns` cannot find it by method — and without it a run
    // a user watched hang cannot be looked up in the back office, with
    // `getRunDetail`, or by the workshop's `mthds_run_status`.
    // eslint-disable-next-line no-console
    console.info(`[pipelex] run started: ${pipeline_run_id}`);
    return { ok: true, runId: pipeline_run_id };
  } catch (err) {
    return { ok: false, error: classifyPipelineError(err, readClassifyEnv()) };
  }
}

/**
 * Poll one tick of a durable run. Server-only — the client calls this on a
 * timer (see `useRun`) and never touches the SDK directly.
 *
 * 1. `getRunStatus` — while non-terminal, report `running` with the coarse
 *    status + degraded flag + the server's `Retry-After` hint.
 * 2. On a terminal status, `getRunResult`:
 *    - `completed` → narrow `result` and report `completed`.
 *    - `failed`    → classify a constructed `RunFailedError` carrying the
 *                    lookup's `run.failed` problem with the run's own problem
 *                    nested in it (the result lookup's, else the status
 *                    read's), so the person sees the run's reason, next step
 *                    and retry verdict rather than the lookup's sentence.
 *    - `running`   → mid-write race (status flipped terminal but `main_stuff` /
 *                    `graph_spec` aren't written yet) → report `running` so the
 *                    client polls once more.
 *    A completed result whose `output_form` is not written yet throws
 *    `StoredTextLoadError` (`concepts_missing`), a transient failure (see
 *    `isConceptsMissing`).
 * A thrown error — an SDK error carrying its problem, or a narrower throwing
 * `BadPipelineOutputError` — is classified, and
 * the failure carries a `transient` flag (see `isTransientPollError`) so the
 * client poll loop can keep polling through a momentary 5xx, rate limit or
 * network blip instead of abandoning a run that is still completing
 * server-side, with the delay the problem asks for (`retryAfterSeconds`). Its
 * retry line is dropped: the verdict judged the read, not the run, and
 * offering a re-run of a run that may still be executing would start a second
 * one.
 */
export async function pollDurableRun<T>(
  runId: string,
  parse: (results: RunResults) => T,
): Promise<PollOutcome<T>> {
  try {
    // Inside the try: building the client can refuse PIPELEX_BASE_URL, and that
    // refusal is classified like any other.
    const client = getPipelexClient();
    const read = await client.getRunStatus(runId);
    if (!isTerminalRunStatus(read.status)) {
      return {
        ok: true,
        state: "running",
        status: read.status,
        degraded: read.degraded,
        retryAfterSeconds: read.retry_after_seconds ?? null,
      };
    }

    const res = await client.getRunResult(runId);
    if (res.state === "completed") {
      // `res.result` is a full `RunResults`, so usage rides on it directly (the
      // hosted results route relays the `tokens_usages.json` artifact) — no lift.
      return {
        ok: true,
        state: "completed",
        output: parse(res.result),
        usage: buildUsageReport(res.result),
      };
    }
    if (res.state === "failed") {
      // A genuine run failure is terminal — never retried. The results read
      // answers `run.failed`, and the run's own problem, nested in it as
      // `run_error`, says why. A platform whose results read nests none may
      // still carry it on the status read just made, so the reason reaches the
      // person either way. The status read also says when the run ended, for
      // the support line.
      const problem =
        res.error === null && read.error ? { ...res.problem, run_error: read.error } : res.problem;
      return {
        ok: false,
        error: classifyPipelineError(
          new RunFailedError(res.message, runId, res.status, { problem }),
          readClassifyEnv(),
          { finishedAt: read.finished_at },
        ),
        transient: false,
      };
    }
    // res.state === "running": terminal status but result artifacts mid-write.
    return {
      ok: true,
      state: "running",
      status: read.status,
      degraded: read.degraded,
      retryAfterSeconds: res.retry_after_seconds ?? null,
    };
  } catch (err) {
    const error = classifyPipelineError(err, readClassifyEnv());
    const transient = isTransientPollError(error) || isConceptsMissing(err);
    const retryAfterSeconds = error.retry?.afterSeconds ?? null;
    delete error.retry;
    return transient
      ? { ok: false, error, transient, retryAfterSeconds }
      : { ok: false, error, transient };
  }
}
