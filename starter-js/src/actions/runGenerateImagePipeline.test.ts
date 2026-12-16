import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiUnreachableError } from "@pipelex/sdk";

const start = vi.fn();
const getRunStatus = vi.fn();
const getRunResult = vi.fn();

vi.mock("@/lib/loadBundle", () => ({
  loadMethodBundles: vi.fn().mockResolvedValue({ "main.mthds": "DUMMY_BUNDLE_TOML" }),
}));

vi.mock("@/lib/pipelexClient", () => ({
  getPipelexClient: () => ({ start, getRunStatus, getRunResult }),
}));

import { loadMethodBundles } from "@/lib/loadBundle";
import { pollGenerateImageRun, startGenerateImageRun } from "./runGenerateImagePipeline";

// The schema-shaped data dict the form hands the action (`rjsfDataFromRunValues`):
// a `native.Text` input is `{ text }` in schema shape.
const DATA = { image_prompt: { text: "a red bicycle" } };
// What the kernel's gate puts on the wire — the runtime's explicit
// `{ concept, content }` envelope, built from the method's own contract.
const WIRE_INPUTS = {
  image_prompt: { concept: "native.Text", content: { text: "a red bicycle" } },
};

beforeEach(() => {
  start.mockReset();
  getRunStatus.mockReset();
  getRunResult.mockReset();
});

describe("startGenerateImageRun", () => {
  it("calls start with the bundle, pipe code, and gated inputs; returns the run id", async () => {
    start.mockResolvedValueOnce({ pipeline_run_id: "run-1" });
    const result = await startGenerateImageRun(DATA);
    expect(loadMethodBundles).toHaveBeenCalledWith("generate-image");
    expect(start).toHaveBeenCalledWith({
      pipe_code: "generate_image.generate_image",
      contents: { "main.mthds": "DUMMY_BUNDLE_TOML" },
      inputs: WIRE_INPUTS,
    });
    expect(result).toEqual({ ok: true, runId: "run-1" });
  });

  it("returns a bad_request error on missing input without calling start", async () => {
    // The kernel gate runs server-side too: the browser's readiness check is the
    // Run button's UX, this is the trust boundary.
    const result = await startGenerateImageRun({});
    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({
        kind: "bad_request",
        title: "Input required",
        details: expect.stringContaining("image_prompt"),
      }),
    });
    expect(start).not.toHaveBeenCalled();
  });

  it("classifies SDK errors into a structured PipelineError", async () => {
    start.mockRejectedValueOnce(
      new ApiUnreachableError("unreachable", "https://api.unreachable.example", "ECONNREFUSED"),
    );
    const result = await startGenerateImageRun(DATA);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("api_unreachable");
  });
});

describe("pollGenerateImageRun", () => {
  it("narrows the completed durable result (main_stuff with non-web url + web public_url)", async () => {
    getRunStatus.mockResolvedValueOnce({ status: "COMPLETED", degraded: false });
    getRunResult.mockResolvedValueOnce({
      state: "completed",
      pipeline_run_id: "run-1",
      result: {
        pipeline_run_id: "run-1",
        main_stuff: {
          url: "pipelex-storage://user/results/run/assets/x.png",
          public_url: "https://s3.us-west-2.amazonaws.com/bucket/x.png?X-Amz-Signature=abc",
          mime_type: "image/png",
        },
      },
    });
    const result = await pollGenerateImageRun("run-1");
    expect(result.ok).toBe(true);
    if (!result.ok || result.state !== "completed") return;
    expect(result.output.public_url).toContain("https://s3");
  });

  it("classifies a missing image URL as bad_image_output", async () => {
    getRunStatus.mockResolvedValueOnce({ status: "COMPLETED", degraded: false });
    getRunResult.mockResolvedValueOnce({
      state: "completed",
      pipeline_run_id: "run-1",
      result: { pipeline_run_id: "run-1", main_stuff: { caption: "no url" } },
    });
    const result = await pollGenerateImageRun("run-1");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("bad_image_output");
  });
});
