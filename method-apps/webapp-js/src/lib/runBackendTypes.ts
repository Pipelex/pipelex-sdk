import type {
  OutputForm,
  PipeInputFormDescriptor,
  RunResults,
  RunStatus,
  UploadGrant,
} from "@pipelex/sdk";
import type { PipeIOContract } from "@pipelex/mthds-form";
import type { ProgressSnapshot } from "@pipelex/mthds-ui/timeline";
import type { PipelineError } from "@/lib/errors";
import type { UploadRequest } from "@/lib/fileInputs";
import type { UsageReport } from "@/lib/usageReport";

/*
 * The run backend's contract: what the app asks of whatever runs its methods.
 *
 * `runBackend.ts` holds the one implementation, the Pipelex API's, and a project
 * that runs its methods elsewhere replaces that file and no other. Everything
 * else of the app, from the scaffolded Server Actions to the routes and the
 * browser's hooks, knows these types only. `docs/run-backend.md` is the
 * reference, and says what a change here asks of the changelog.
 *
 * Types alone, so either side of the server boundary imports them.
 */

/** A method as a scaffolded action names it: which one it is, and what it takes and produces. */
export interface BackendMethod {
  /** The method's directory under `methods/`, which is also its entry's `id` in `METHODS`. */
  name: string;
  /** The pipe the form runs, as the qualified `<domain>.<pipe_code>`. */
  pipeRef: string;
  /**
   * Where the method lives, read from its `method.json`. Absent when the method
   * is the bundle under `methods/<name>/`.
   */
  selector?: { method_ref: string } | { method_id: string };
  /** The pipe's generated contract: its inputs, and its output's concept and schema. */
  contract: PipeIOContract;
  /** The pipe's generated input descriptor, which says where its files are. */
  inputForm: PipeInputFormDescriptor;
  /** The method's whole generated `OUTPUT_FORM`, every pipe's. */
  outputForm: OutputForm;
}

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
       * On a transient failure, the seconds the backend asked to wait before the
       * next read (the problem's `retry_after`), or `null` when it named none.
       */
      retryAfterSeconds?: number | null;
    };

export type GrantOutcome = { ok: true; grant: UploadGrant } | { ok: false; error: PipelineError };

/** What the progress route answers about a run's progress: the JSON body of a `200`. */
export type RunProgressAnswer =
  /** The run's progress at one moment. Its texts reach the browser as they are. */
  | { state: "snapshot"; snapshot: ProgressSnapshot }
  /** No progress for this run yet: the browser reads again. */
  | { state: "none" }
  /** Reading again cannot help, as when the backend keeps no progress: the browser stops asking. */
  | { state: "unavailable" };

/** One read of a run's progress: an answer, or a read that failed and may pass next time. */
export type RunProgressOutcome = RunProgressAnswer | { state: "failed" };

/** The bounds of one read of a stored file, which the assets route sets. */
export interface StoredFileLimits {
  /** Aborted when the browser stops reading. */
  signal: AbortSignal;
  /** The most bytes to stream. */
  maxBytes: number;
  /** The time the whole read may take, the body included. */
  timeoutMs: number;
}

export type StoredFileOutcome =
  /** The store's response, its body still to stream. */
  | { ok: true; response: Response }
  /** The address names no file, or one this app may not read: never say which. */
  | { ok: false; reason: "not_found" }
  /** The file could not be reached. The route answers `code` and `message` to whoever asked. */
  | { ok: false; reason: "unavailable"; code: string; message: string };

/** Whatever runs the app's methods and keeps their files. Every call is made on the server. */
export interface RunBackend {
  /**
   * Start one run and answer its id. `inputs` passed the action's gates: they are
   * the wire inputs `gateRunInputs` built, `{ concept, content }` by input name.
   * It never throws: a failure is an `error`.
   */
  startRun(method: BackendMethod, inputs: Record<string, unknown>): Promise<StartOutcome>;

  /**
   * Read one run once. `runId` comes from the browser, so it is untrusted. A
   * completed run's output goes through `parse`, which throws when it is not what
   * the method declares. It never throws: a failure is an `error`, `transient`
   * when the run may still be going and a second read can pass.
   */
  pollRun<T>(
    method: BackendMethod,
    runId: string,
    parse: (results: RunResults) => T,
  ): Promise<PollOutcome<T>>;

  /**
   * Read one run's progress for its timeline. `runId` comes from the browser, so
   * it is untrusted, and no method comes with it. It may throw: the progress
   * route then answers a `500`, which the browser reads as a failed read, so it
   * keeps the snapshot it holds and reads again.
   */
  readRunProgress(runId: string, options: { signal: AbortSignal }): Promise<RunProgressOutcome>;

  /**
   * Grant the browser one upload straight to storage. `request` passed the
   * action's gate, `refuseUploadRequest`, over the same `allowedMimes`. It never
   * throws: a failure is an `error`.
   */
  grantUpload(
    method: BackendMethod,
    request: UploadRequest,
    options: { allowedMimes: readonly string[] },
  ): Promise<GrantOutcome>;

  /**
   * Whether a run of the method may name this `pipelex-storage://` file. The run
   * action asks it of each stored file in the inputs, and refuses the run on a
   * `false`. A backend whose own service refuses such a file answers `true`.
   *
   * It judges the address alone and must not throw. A backend that cannot tell
   * because its settings are missing answers `true` and lets `startRun` return
   * the configuration error: a `false` tells the person to drop the file again.
   */
  holdsStoredFile(method: BackendMethod, uri: string): boolean;

  /** Fetch one stored file, for the assets route to stream. It never throws. */
  readStoredFile(uri: string, limits: StoredFileLimits): Promise<StoredFileOutcome>;

  /**
   * A link to one stored file that works outside the app, or `null` when there is
   * none to give. It may throw, which the share action reads as `null`.
   */
  shareStoredFile(uri: string): Promise<string | null>;
}
