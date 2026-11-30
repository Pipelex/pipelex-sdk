/**
 * An upload's time limit grows with what it sends, never the poll timeout (L-261129-e84c51).
 *
 * An upload carries its whole file, so on a slow link a file of a few megabytes needs far more
 * than the 30 seconds a status read gets; cut off there, it surfaced as an unreachable API. The
 * rule (`uploadTimeoutMs`) bounds a grant's `PUT` to storage and the raw base64
 * `POST /v1/upload`; the grant request itself is a small JSON call and keeps the poll timeout.
 * The Python suite's twin is `tests/unit/test_client_upload_timeout.py`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { ApiUnreachableError, UploadTransportError } from "../src/errors.js";
import { uploadTimeoutMs, uploadWithGrant } from "../src/upload-grant.js";
import { Dispatcher, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { boundedDispatcher } from "../src/node-host.js";

/**
 * A global dispatcher that records each request's options and sends nothing, standing for the
 * proxy or mock a caller sets with `setGlobalDispatcher`.
 */
class RecordingDispatcher extends Dispatcher {
  readonly seen: Dispatcher.DispatchOptions[] = [];

  override dispatch(
    options: Dispatcher.DispatchOptions,
    _handler: Dispatcher.DispatchHandler,
  ): boolean {
    this.seen.push(options);
    return true;
  }
}

/** The options a request sent on `dispatcher` reaches the global dispatcher with. */
function optionsThrough(
  dispatcher: unknown,
  recording: RecordingDispatcher,
): Dispatcher.DispatchOptions {
  (dispatcher as Dispatcher).dispatch(
    { origin: "https://storage.example", path: "/", method: "PUT" },
    {} as Dispatcher.DispatchHandler,
  );
  return recording.seen.at(-1)!;
}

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

let recording: RecordingDispatcher;
let previousGlobal: Dispatcher;

beforeEach(() => {
  previousGlobal = getGlobalDispatcher();
  recording = new RecordingDispatcher();
  setGlobalDispatcher(recording);
});

afterEach(() => {
  setGlobalDispatcher(previousGlobal);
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
    // The request goes out once its dispatcher is in hand, a dynamic import away, and its limit
    // runs from there.
    let sending!: () => void;
    const requested = new Promise<void>((resolve) => {
      sending = resolve;
    });
    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      sending();
      return hangingFetch(url, init);
    });
    const data = "A".repeat(3 * 32 * 1024 + 5);
    let settled = false;
    const outcome = makeClient()
      .upload({ filename: "scan.png", data, content_type: "image/png" })
      .catch((e: unknown) => e)
      .finally(() => {
        settled = true;
      });
    await requested;

    await vi.advanceTimersByTimeAsync(63_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const error = await outcome;
    expect(error).toBeInstanceOf(ApiUnreachableError);
    expect((error as ApiUnreachableError).timeoutMs).toBe(64_000);
  });

  it("runs the raw upload on the global dispatcher with its own limit as undici's timeouts, not 300 s", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ uri: "pipelex-storage://org/uploads/a.png" }), {
        status: 200,
      }),
    );

    await makeClient().upload({ filename: "a.png", data: "AAAA", content_type: "image/png" });

    const init = spy.mock.calls[0]![1] as RequestInit & { dispatcher?: unknown };
    const options = optionsThrough(init.dispatcher, recording);
    expect(options.headersTimeout).toBe(uploadTimeoutMs(4));
    expect(options.bodyTimeout).toBe(uploadTimeoutMs(4));
  });

  it("sends a grant's PUT on the global dispatcher, a proxy or mock kept, bounded by the upload's limit", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    const grant = {
      uri: "pipelex-storage://org/assets/a.pdf",
      file_id: "fl_1",
      stored: false,
      url: "https://pipelex-app-dev.s3-accelerate.amazonaws.com/org/assets/a.pdf?X-Amz-Signature=s",
      headers: { "If-None-Match": "*" },
      expires_at: "2026-11-30T10:05:00Z",
      max_bytes: 52_428_800,
    };

    await uploadWithGrant(grant, new Blob([new Uint8Array(3)]));

    const init = spy.mock.calls[0]![1] as RequestInit & { dispatcher?: unknown };
    expect(optionsThrough(init.dispatcher, recording).headersTimeout).toBe(uploadTimeoutMs(3));
  });

  it("rounds a fractional limit up to the whole milliseconds undici requires", async () => {
    const options = optionsThrough(await boundedDispatcher(1234.5), recording);
    expect(options.headersTimeout).toBe(1235);
    expect(options.bodyTimeout).toBe(1235);
  });

  it("leaves the global dispatcher open, its close being the caller's own", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    const close = vi.spyOn(recording, "close");

    await uploadWithGrant(
      {
        uri: "pipelex-storage://org/assets/a.pdf",
        file_id: "fl_1",
        stored: false,
        url: "https://pipelex-app-dev.s3-accelerate.amazonaws.com/org/assets/a.pdf?X-Amz-Signature=s",
        headers: {},
        expires_at: "2026-11-30T10:05:00Z",
        max_bytes: 52_428_800,
      },
      new Blob([new Uint8Array(3)]),
    );

    expect(close).not.toHaveBeenCalled();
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
