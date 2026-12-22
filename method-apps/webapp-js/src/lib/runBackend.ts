/**
 * The run backend: what runs this app's methods and keeps their files. Here it
 * is the Pipelex API.
 *
 * Every scaffolded Server Action, the progress route, the assets route and the
 * share action go through this one object, so a project that runs its methods
 * elsewhere replaces this file, and its test, and nothing else.
 * `docs/run-backend.md` says what each function must answer.
 */
import "server-only";

import {
  ApiResponseError,
  ApiUnreachableError,
  ArtifactFetchError,
  isProblemError,
  type RunProgress,
} from "@pipelex/sdk";
import { pollDurableRun, startDurableRun } from "@/lib/durableRun";
import { takesFiles } from "@/lib/fileInputs";
import { loadMethodBundles } from "@/lib/loadBundle";
import { getPipelexClient } from "@/lib/pipelexClient";
import type { RunBackend, StoredFileOutcome } from "@/lib/runBackendTypes";
import { toProgressSnapshot } from "@/lib/runProgress";
import { allowPlainHttpArtifacts } from "@/lib/serverEnv";
import { grantFileUpload } from "@/lib/uploadGrant";

export const runBackend: RunBackend = {
  startRun(method, inputs) {
    // Built inside `startDurableRun`'s try/catch: a bundle that cannot be read
    // or an input the SDK refuses is classified like any other failure.
    return startDurableRun(async () => {
      // The method's own selector, or its bundle as the method's tree, `contents`.
      // Read once, so `prepareInputs` and the run are sent the same method.
      const source = method.selector ?? { contents: await loadMethodBundles(method.name) };
      // `prepareInputs` shapes each file position as the run expects it. The files
      // are in storage or on the web already, so it passes their references through.
      // `allowUploads: false` holds it to that: by default it reads any other string
      // as a path on this server and uploads the file it finds there.
      const prepared = takesFiles(method.inputForm)
        ? (
            await getPipelexClient().prepareInputs({
              ...source,
              pipe_ref: method.pipeRef,
              inputs,
              allowUploads: false,
            })
          ).inputs
        : inputs;
      return { ...source, pipe_code: method.pipeRef, inputs: prepared };
    });
  },

  pollRun(_method, runId, parse) {
    return pollDurableRun(runId, parse);
  },

  async readRunProgress(runId, { signal }) {
    let progress: RunProgress;
    try {
      progress = await getPipelexClient().getRunProgress(runId, { signal });
    } catch (caught) {
      // The browser has gone, so nobody reads this answer. The SDK rethrows its
      // abort untouched; the failure is not classified at all, so whatever the
      // abort threw is never taken for a final refusal.
      if (signal.aborted) return { state: "failed" };
      // The platform's `run.not_found` for a run it does not know: an id just
      // started, which its index has not caught up with.
      if (isProblemError(caught) && caught.code === "run.not_found") return { state: "none" };
      // No progress route, or a refused key: not worth reading again for this run.
      return { state: isFinalRefusal(caught) ? "unavailable" : "failed" };
    }
    // Outside the `try`: a fault in the mapping is this app's bug, which Next
    // answers with a 500 and reports, never a read that merely failed.
    return { state: "snapshot", snapshot: toProgressSnapshot(progress) };
  },

  grantUpload(_method, request) {
    return grantFileUpload(request);
  },

  // The Pipelex API refuses a reference its key cannot read.
  holdsStoredFile: () => true,

  async readStoredFile(uri, limits) {
    try {
      const response = await getPipelexClient().fetchArtifact(uri, {
        ...limits,
        allowHttp: allowPlainHttpArtifacts(),
      });
      return { ok: true, response };
    } catch (err) {
      return storedFileFailure(err);
    }
  },

  async shareStoredFile(uri) {
    // The SDK types this answer without checking it, so the link is checked here.
    const { url }: { url: unknown } = await getPipelexClient().resolveStorageUrl({ uri });
    return typeof url === "string" && url !== "" ? url : null;
  },
};

/**
 * Whether a failure is a refusal that reading again cannot change: one whose
 * problem says a retry fails the same way (`retry: "no"`) and lays it on
 * someone other than the service (any `domain` but `runtime`). A bare runner
 * without the route is `runtime.unsupported`, in the `operator` domain, and a
 * hosted gateway answers a path it does not route with `403 Forbidden`, as it
 * answers a key it refuses, so the route being absent cannot be told from a
 * refusal there; both are final.
 *
 * A `runtime` problem is never final here, whatever its `retry`: it is a fault
 * in one answer, such as a `200` the SDK could not read (a malformed snapshot,
 * truncated JSON, an empty body), and the next read may well be whole.
 */
function isFinalRefusal(caught: unknown): boolean {
  return isProblemError(caught) && caught.retry === "no" && caught.domain !== "runtime";
}

/**
 * The reference's own refusals, which are the resolve route's per-reference
 * verdicts (the reference is not the key's, or not a storage reference) and a
 * store that has no such object, are all one problem,
 * `input.reference_not_found`, and all `not_found`. Everything else the fetch
 * boundary reports is this side's failure to reach the bytes, the store refusing
 * a link included: that is the store rejecting a signature just minted, which
 * means a clock, a signing key or a bucket policy, an outage to report as one
 * and not an asset to call missing. The error's class says only which hop
 * failed; what it means is its problem's code, and the message names the
 * fetch's finer `reason`.
 */
function storedFileFailure(err: unknown): StoredFileOutcome {
  if (err instanceof ArtifactFetchError) {
    if (err.code === "input.reference_not_found") return { ok: false, reason: "not_found" };
    return unavailable(
      "asset_unavailable",
      `The stored asset could not be fetched (${err.reason}).`,
    );
  }
  if (err instanceof ApiResponseError) {
    // The resolve route refused the whole request: the key, the route's
    // absence on this deployment, or a malformed request — a server-side
    // configuration problem, never the caller's. A route the API does not
    // serve (`request.not_found`) is the one worth naming: `fetchArtifact`
    // mints its link through the platform's bulk resolve route, and a
    // deployment that does not serve it cannot serve a stored file at all,
    // whatever the single-reference route says.
    return unavailable(
      "resolve_failed",
      err.code === "request.not_found"
        ? "The configured Pipelex API does not serve POST /v1/resolve-storage-url/bulk, which the assets route needs to resolve a stored asset."
        : `The Pipelex API refused to resolve the asset (HTTP ${err.status}, ${err.code}).`,
    );
  }
  if (err instanceof ApiUnreachableError) {
    return unavailable("api_unreachable", "The Pipelex API could not be reached.");
  }
  return unavailable("asset_unavailable", "The stored asset could not be fetched.");
}

function unavailable(code: string, message: string): StoredFileOutcome {
  return { ok: false, reason: "unavailable", code, message };
}
