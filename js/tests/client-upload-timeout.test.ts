/**
 * An upload's time limit grows with what it sends, never the poll timeout (L-261129-e84c51).
 *
 * An upload carries its whole file, so on a slow link a file of a few megabytes needs far more
 * than the 30 seconds a status read gets; cut off there, it surfaced as an unreachable API. The
 * rule (`uploadTimeoutMs`) bounds a grant's `PUT` to storage and the raw base64
 * `POST /v1/upload`; the grant request itself is a small JSON call and keeps the poll timeout.
 * The Python suite's twin is `tests/unit/test_client_upload_timeout.py`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { ApiUnreachableError, UploadTransportError } from "../src/errors.js";
import { uploadTimeoutMs } from "../src/upload-grant.js";

/** The scan that could not be uploaded over a 50 to 70 KB/s link, cut off at 30 s. */
const SCAN_BYTES = 4_225_881;

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: "http://localhost:8081", apiKey: "test-token" });
}

/** A fetch that never answers, rejecting only when its signal aborts. */
function hangingFetch(_url: string | URL | Request, init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an upload's time limit", () => {
  it.each([
    [0, 60_000],
    [1, 61_000],
    [32 * 1024, 61_000],
    [32 * 1024 + 1, 62_000],
    [50 * 1024 * 1024, 1_660_000],
  ])("is a minute plus a second per started 32 KiB: %i bytes get %i ms", (sent, limitMs) => {
    expect(uploadTimeoutMs(sent)).toBe(limitMs);
  });

  it.each([
    ["raw", SCAN_BYTES],
    ["base64", Math.ceil(SCAN_BYTES / 3) * 4],
  ])("gives the scan that was cut off, sent %s, room for a 50 KB/s link", (_sent, sentBytes) => {
    expect(uploadTimeoutMs(sentBytes)).toBeGreaterThan(1.5 * (sentBytes / 50_000) * 1_000);
  });

  it("lets the raw base64 upload run past the poll timeout, to the limit of its text", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(hangingFetch);
    const data = "A".repeat(3 * 32 * 1024 + 5);
    let settled = false;
    const outcome = makeClient()
      .upload({ filename: "scan.png", data, content_type: "image/png" })
      .catch((e: unknown) => e)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(63_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const error = await outcome;
    expect(error).toBeInstanceOf(ApiUnreachableError);
    expect((error as ApiUnreachableError).timeoutMs).toBe(64_000);
  });

  it("keeps the poll timeout on the grant request, and says it timed out", async () => {
    vi.useFakeTimers();
    // The file is hashed off the timer queue before the grant is asked for, so the clock moves
    // only once the request has gone out.
    let sent!: () => void;
    const requested = new Promise<void>((resolve) => {
      sent = resolve;
    });
    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      sent();
      return hangingFetch(url, init);
    });

    const outcome = makeClient()
      .uploadFile(new Uint8Array(10), { filename: "scan.png" })
      .catch((e: unknown) => e);
    await requested;
    await vi.advanceTimersByTimeAsync(30_000);

    const error = await outcome;
    expect(error).toBeInstanceOf(UploadTransportError);
    expect((error as UploadTransportError).reason).toBe("timeout");
    expect((error as Error).message).toBe(
      'Upload of "scan.png" timed out after 30 s, before the Pipelex API answered (ABORT_TIMEOUT).',
    );
  });
});
