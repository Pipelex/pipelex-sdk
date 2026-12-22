import { runBackend } from "@/lib/runBackend";
import type { RunProgressAnswer } from "@/lib/runBackendTypes";

/*
 * `GET /api/runs/{runId}/progress`: one run's progress snapshot, for the run
 * timeline (`RunProgressPanel`), read on the server through the run backend so
 * its key never reaches the browser.
 *
 * A Route Handler rather than a Server Action: Next.js runs a client's Server
 * Actions one at a time, so a progress read would queue behind the status poll
 * and the form's own actions, and they behind it. A GET runs beside them.
 *
 * It reads any run the backend answers for by its id, as each method's
 * `poll<Name>Run` action already does, which is why the servers listen on
 * loopback by default. A deployment that decides who may read a run decides it
 * here as well as in those actions. It spends nothing and sends no CORS headers, so another
 * origin cannot read its answer.
 */

/** Never cached: a working run's progress moves from one read to the next. */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * A read that failed and may pass next time is an error status with no body:
 * the browser keeps the snapshot it holds and reads again. It is not logged,
 * following this app's rule against diagnostic console writes; the status poll
 * is where a failing backend shows itself. A read the browser aborted gets the
 * same answer, which nobody reads.
 */
const READ_FAILED = 502;

export async function GET(
  request: Request,
  context: { params: Promise<{ runId: string }> },
): Promise<Response> {
  const { runId } = await context.params;
  // The request's own signal: a browser that stops reading, because the run it
  // follows changed or its page went, cancels the backend's read too.
  const outcome = await runBackend.readRunProgress(runId, { signal: request.signal });
  if (outcome.state === "failed") {
    return new Response(null, { status: READ_FAILED, headers: NO_STORE });
  }
  return Response.json(outcome satisfies RunProgressAnswer, { headers: NO_STORE });
}
