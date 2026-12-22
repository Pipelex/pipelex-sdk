// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProgressSnapshot } from "@pipelex/mthds-ui/timeline";

// The backend is mocked whole, so this holds whatever runs the app's methods.
const { readRunProgress } = vi.hoisted(() => ({ readRunProgress: vi.fn() }));
vi.mock("@/lib/runBackend", () => ({ runBackend: { readRunProgress } }));

import { GET } from "./route";

beforeEach(() => readRunProgress.mockReset());

const SNAPSHOT: ProgressSnapshot = {
  pipeline_run_id: "run-1",
  mode: "live",
  status: "running",
  version: 7,
  assembled_at: "2026-10-16T09:00:12.000Z",
  summary: "Running split_claims (step 1 of 4)",
  invocations: [],
};

function call(request = new Request("http://127.0.0.1:4300/api/runs/run-1/progress")) {
  return GET(request, { params: Promise.resolve({ runId: "run-1" }) });
}

describe("GET /api/runs/{runId}/progress", () => {
  it.each([{ state: "snapshot", snapshot: SNAPSHOT }, { state: "none" }, { state: "unavailable" }])(
    "hands on the backend's answer, $state, never cached",
    async (answer) => {
      readRunProgress.mockResolvedValueOnce(answer);
      const response = await call();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual(answer);
    },
  );

  it("asks for the run by its id with the request's own signal, so the browser leaving cancels the read", async () => {
    readRunProgress.mockResolvedValueOnce({ state: "none" });
    const request = new Request("http://127.0.0.1:4300/api/runs/run-1/progress");
    await call(request);
    expect(readRunProgress).toHaveBeenCalledExactlyOnceWith("run-1", { signal: request.signal });
    expect(readRunProgress.mock.calls[0]![1].signal).toBe(request.signal);
  });

  it("answers an error status with no body for a read that failed, so the browser reads again", async () => {
    readRunProgress.mockResolvedValueOnce({ state: "failed" });
    const response = await call();
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });
});
