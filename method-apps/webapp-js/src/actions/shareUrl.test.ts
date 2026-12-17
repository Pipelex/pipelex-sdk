import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ApiResponseError } from "@pipelex/sdk";

const resolveStorageUrl = vi.fn();

// Which store a reference is read from depends on the app's methods, so a
// project's own are kept out of it.
const METHODS = vi.hoisted((): { workflow?: string }[] => []);
vi.mock("@/methods", () => ({ METHODS }));
vi.mock("@/lib/pipelexClient", () => ({
  getPipelexClient: () => ({ resolveStorageUrl }),
}));

import { resolveShareUrl } from "./shareUrl";

beforeEach(() => resolveStorageUrl.mockReset());
afterEach(() => {
  METHODS.length = 0;
  vi.unstubAllEnvs();
});

describe("resolveShareUrl", () => {
  it("mints a presigned link for a storage reference through the SDK", async () => {
    resolveStorageUrl.mockResolvedValueOnce({
      url: "https://bucket.example/x.png?X-Amz-Signature=abc",
      expires_at: "2026-09-19T20:00:00Z",
      content_type: "image/png",
    });

    await expect(resolveShareUrl("pipelex-storage://org/x.png")).resolves.toBe(
      "https://bucket.example/x.png?X-Amz-Signature=abc",
    );
    expect(resolveStorageUrl).toHaveBeenCalledWith({ uri: "pipelex-storage://org/x.png" });
  });

  it("answers undefined, without a request, for anything that is not a storage reference", async () => {
    await expect(resolveShareUrl("https://elsewhere.example/x.png")).resolves.toBeUndefined();
    await expect(resolveShareUrl("/api/assets/org/x.png")).resolves.toBeUndefined();
    // A Server Action is a public endpoint: the argument is not trusted to be a string.
    await expect(resolveShareUrl(42 as unknown as string)).resolves.toBeUndefined();
    expect(resolveStorageUrl).not.toHaveBeenCalled();
  });

  it("answers undefined rather than throwing when the mint fails — the kernel then copies the display URL", async () => {
    resolveStorageUrl.mockRejectedValueOnce(
      new ApiResponseError("forbidden", "https://api.test", 403, "Forbidden", ""),
    );
    await expect(resolveShareUrl("pipelex-storage://org/x.png")).resolves.toBeUndefined();
  });

  it("signs the link itself for a Mistral workflow's file", async () => {
    METHODS.push({ workflow: "expense-audit" });
    vi.stubEnv("STORAGE_S3_BUCKET", "shared");
    vi.stubEnv("STORAGE_S3_REGION", "eu-west-3");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIAEXAMPLE");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "made-up");
    await expect(resolveShareUrl("pipelex-storage://expense-audit/runs/x.pdf")).resolves.toContain(
      "https://shared.s3.eu-west-3.amazonaws.com/expense-audit/runs/x.pdf?",
    );
    await expect(resolveShareUrl("pipelex-storage://payroll/x.pdf")).resolves.toBeUndefined();
    expect(resolveStorageUrl).not.toHaveBeenCalled();
  });

  it("refuses a reference past the bound the display half applies", async () => {
    // The two halves of the contract stop at the same size: otherwise a
    // megabyte-long string is forwarded to the platform's resolve route by the
    // one that `assetPath` would have refused outright.
    const huge = `pipelex-storage://org/${"x".repeat(4096)}.png`;

    await expect(resolveShareUrl(huge)).resolves.toBeUndefined();
    expect(resolveStorageUrl).not.toHaveBeenCalled();
  });
});
