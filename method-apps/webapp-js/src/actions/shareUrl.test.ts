import { describe, it, expect, vi, beforeEach } from "vitest";

// The backend is mocked whole, so this holds whatever keeps the app's files.
const { shareStoredFile } = vi.hoisted(() => ({ shareStoredFile: vi.fn() }));
vi.mock("@/lib/runBackend", () => ({ runBackend: { shareStoredFile } }));

import { resolveShareUrl } from "./shareUrl";

beforeEach(() => shareStoredFile.mockReset());

describe("resolveShareUrl", () => {
  it("hands on the link the run backend gives for a storage reference", async () => {
    shareStoredFile.mockResolvedValueOnce("https://bucket.example/x.png?X-Amz-Signature=abc");

    await expect(resolveShareUrl("pipelex-storage://org/x.png")).resolves.toBe(
      "https://bucket.example/x.png?X-Amz-Signature=abc",
    );
    expect(shareStoredFile).toHaveBeenCalledWith("pipelex-storage://org/x.png");
  });

  it("answers undefined, without a request, for anything that is not a storage reference", async () => {
    await expect(resolveShareUrl("https://elsewhere.example/x.png")).resolves.toBeUndefined();
    await expect(resolveShareUrl("/api/assets/org/x.png")).resolves.toBeUndefined();
    // A Server Action is a public endpoint: the argument is not trusted to be a string.
    await expect(resolveShareUrl(42 as unknown as string)).resolves.toBeUndefined();
    expect(shareStoredFile).not.toHaveBeenCalled();
  });

  it("answers undefined rather than throwing when the mint fails — the kernel then copies the display URL", async () => {
    shareStoredFile.mockRejectedValueOnce(new Error("forbidden"));
    await expect(resolveShareUrl("pipelex-storage://org/x.png")).resolves.toBeUndefined();
    shareStoredFile.mockResolvedValueOnce(null);
    await expect(resolveShareUrl("pipelex-storage://org/x.png")).resolves.toBeUndefined();
  });

  it("refuses a reference past the bound the display half applies", async () => {
    // The two halves of the contract stop at the same size: otherwise a
    // megabyte-long string is forwarded to the platform's resolve route by the
    // one that `assetPath` would have refused outright.
    const huge = `pipelex-storage://org/${"x".repeat(4096)}.png`;

    await expect(resolveShareUrl(huge)).resolves.toBeUndefined();
    expect(shareStoredFile).not.toHaveBeenCalled();
  });
});
