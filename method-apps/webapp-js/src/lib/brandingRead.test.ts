// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiResponseError } from "@pipelex/sdk";
import type { RegisteredMethod } from "@/methods";
import { BRANDED, UNBRANDED } from "@/test/fixtures/branding";

const getBranding = vi.fn();
const getMethodBrandingKit = vi.fn();
const getPipelexClient = vi.fn(() => ({ getBranding, getMethodBrandingKit }));

vi.mock("@/lib/pipelexClient", () => ({
  getPipelexClient: () => getPipelexClient(),
}));

/** The registered methods the read sees; a test that names a catalog method pushes it. */
const methods: RegisteredMethod[] = [];

vi.mock("@/methods", () => ({ METHODS: methods }));

const CATALOG_ID = "mt_3f2c9a";

function registered(catalogId?: string): RegisteredMethod {
  return {
    id: `method-${methods.length}`,
    label: "Method",
    Component: () => null,
    ...(catalogId === undefined ? {} : { catalogId }),
  };
}

type ReadModule = typeof import("@/lib/brandingRead");

/** A fresh module, so what one test remembered never reaches the next. */
async function load(): Promise<ReadModule> {
  vi.resetModules();
  return import("@/lib/brandingRead");
}

function refused(status: number): ApiResponseError {
  return new ApiResponseError(`HTTP ${status}`, "https://api.test", status, "", "");
}

beforeEach(() => {
  getBranding.mockReset();
  getMethodBrandingKit.mockReset();
  getPipelexClient.mockClear();
  methods.length = 0;
  vi.stubEnv("PIPELEX_API_KEY", "test-key");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("readAppBranding", () => {
  it("wears the kit the app's first method's app wears, read by its catalog id", async () => {
    methods.push(registered(CATALOG_ID), registered());
    const { readAppBranding } = await load();
    getMethodBrandingKit.mockResolvedValueOnce({
      method_id: CATALOG_ID,
      kit_id: null,
      kit: BRANDED,
    });
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(getMethodBrandingKit).toHaveBeenCalledWith(CATALOG_ID);
    expect(getBranding).not.toHaveBeenCalled();
  });

  it("reads nothing, key or not, when every method runs on Mistral, and reads when one does not", async () => {
    methods.push({ ...registered(CATALOG_ID), workflow: "returns-decision" });
    const { readAppBranding } = await load();
    await expect(readAppBranding()).resolves.toBeNull();
    expect(getPipelexClient).not.toHaveBeenCalled();

    methods.push(registered());
    getMethodBrandingKit.mockResolvedValueOnce({
      method_id: CATALOG_ID,
      kit_id: null,
      kit: BRANDED,
    });
    await expect(readAppBranding()).resolves.toBe(BRANDED);
  });

  it("reads the method's kit by its bare id when its method.json pins a version", async () => {
    methods.push(registered(`${CATALOG_ID}@3`));
    const { readAppBranding } = await load();
    getMethodBrandingKit.mockResolvedValueOnce({
      method_id: CATALOG_ID,
      kit_id: null,
      kit: BRANDED,
    });
    await readAppBranding();
    expect(getMethodBrandingKit).toHaveBeenCalledWith(CATALOG_ID);
  });

  it("wears no branding when the method's organization has no kit", async () => {
    methods.push(registered(CATALOG_ID));
    const { readAppBranding } = await load();
    getMethodBrandingKit.mockResolvedValueOnce({ method_id: CATALOG_ID, kit_id: null, kit: null });
    await expect(readAppBranding()).resolves.toBeNull();
    expect(getBranding).not.toHaveBeenCalled();
  });

  it("reads the organization's default when the first method is not in the catalog", async () => {
    methods.push(registered(), registered(CATALOG_ID));
    const { readAppBranding } = await load();
    getBranding.mockResolvedValueOnce(BRANDED);
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(getMethodBrandingKit).not.toHaveBeenCalled();
  });

  it("names the method's kit route when its read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    methods.push(registered(CATALOG_ID));
    const { readAppBranding } = await load();
    getMethodBrandingKit.mockRejectedValueOnce(refused(503));
    await expect(readAppBranding()).resolves.toBeNull();
    expect(warn.mock.calls[0]![0]).toContain(`GET /v1/methods/${CATALOG_ID}/branding/kit`);
  });

  it("answers no branding, and never rejects, for a catalog id that is no selector", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    methods.push(registered("not-a-catalog-id"));
    const { readAppBranding } = await load();
    await expect(readAppBranding()).resolves.toBeNull();
    expect(getMethodBrandingKit).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("answers the branding the deployment's key reads", async () => {
    const { readAppBranding } = await load();
    getBranding.mockResolvedValueOnce(BRANDED);
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(getBranding).toHaveBeenCalledTimes(1);
  });

  it("reads nothing without an API key", async () => {
    vi.stubEnv("PIPELEX_API_KEY", "");
    const { readAppBranding } = await load();
    await expect(readAppBranding()).resolves.toBeNull();
    expect(getBranding).not.toHaveBeenCalled();
  });

  it("keeps an answer for a minute, then reads again", async () => {
    vi.useFakeTimers();
    const { readAppBranding, BRANDING_FRESH_MS } = await load();
    getBranding.mockResolvedValueOnce(UNBRANDED).mockResolvedValueOnce(BRANDED);

    await expect(readAppBranding()).resolves.toBe(UNBRANDED);
    await expect(readAppBranding()).resolves.toBe(UNBRANDED);
    expect(getBranding).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(BRANDING_FRESH_MS + 1);
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(getBranding).toHaveBeenCalledTimes(2);
  });

  it("shares one read between page views that arrive while it is in flight", async () => {
    const { readAppBranding } = await load();
    let answer!: (value: unknown) => void;
    getBranding.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const first = readAppBranding();
    const second = readAppBranding();
    answer(BRANDED);
    await expect(Promise.all([first, second])).resolves.toEqual([BRANDED, BRANDED]);
    expect(getBranding).toHaveBeenCalledTimes(1);
  });

  it("answers null on a failure, logs it once, and tries again after the retry delay", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readAppBranding, BRANDING_RETRY_MS } = await load();
    getBranding
      .mockRejectedValueOnce(refused(404))
      .mockRejectedValueOnce(refused(404))
      .mockResolvedValueOnce(BRANDED);

    await expect(readAppBranding()).resolves.toBeNull();
    // Kept: the next page view does not ask again at once.
    await expect(readAppBranding()).resolves.toBeNull();
    expect(getBranding).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(BRANDING_RETRY_MS + 1);
    await expect(readAppBranding()).resolves.toBeNull();
    // The same failure twice is logged once.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/branding not read, rendering unbranded: .*404/);

    vi.advanceTimersByTime(BRANDING_RETRY_MS + 1);
    await expect(readAppBranding()).resolves.toBe(BRANDED);
  });

  it("never logs the API key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readAppBranding } = await load();
    getBranding.mockRejectedValueOnce(new Error("socket hang up"));
    await readAppBranding();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).not.toContain("test-key");
  });

  it("renders unbranded when the read outlasts its timeout, and wears the late answer next", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readAppBranding, BRANDING_TIMEOUT_MS } = await load();
    let answer!: (value: unknown) => void;
    getBranding.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));

    const page = readAppBranding();
    await vi.advanceTimersByTimeAsync(BRANDING_TIMEOUT_MS + 1);
    await expect(page).resolves.toBeNull();
    expect(warn.mock.calls[0]![0]).toMatch(/no answer within 3 s/);

    answer(BRANDED);
    await vi.advanceTimersByTimeAsync(0);
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(getBranding).toHaveBeenCalledTimes(1);
  });

  it("answers no branding, and never rejects, when the client cannot even be built", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readAppBranding } = await load();
    // The SDK's constructor throws on a base URL with a path, before any read.
    getPipelexClient.mockImplementationOnce(() => {
      throw new Error("the base URL must be an origin, without a path");
    });
    await expect(readAppBranding()).resolves.toBeNull();
    expect(getBranding).not.toHaveBeenCalled();
    expect(warn.mock.calls[0]![0]).toMatch(/rendering unbranded: the base URL must be an origin/);
  });

  it("keeps serving the last branding read through a failed refresh, and reads again after it", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readAppBranding, BRANDING_FRESH_MS, BRANDING_RETRY_MS } = await load();
    getBranding
      .mockResolvedValueOnce(BRANDED)
      .mockRejectedValueOnce(refused(503))
      .mockResolvedValueOnce(UNBRANDED);

    await expect(readAppBranding()).resolves.toBe(BRANDED);
    vi.advanceTimersByTime(BRANDING_FRESH_MS + 1);

    // The refresh fails: the logo route and the page keep the branding they had.
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(warn.mock.calls[0]![0]).toMatch(/keeping the last branding read: .*503/);
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(getBranding).toHaveBeenCalledTimes(2);

    // After the failure window, it reads again and wears what it gets.
    vi.advanceTimersByTime(BRANDING_RETRY_MS + 1);
    await expect(readAppBranding()).resolves.toBe(UNBRANDED);
    expect(getBranding).toHaveBeenCalledTimes(3);
  });

  it("keeps the last branding read when a refresh times out", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readAppBranding, BRANDING_FRESH_MS, BRANDING_TIMEOUT_MS } = await load();
    getBranding.mockResolvedValueOnce(BRANDED).mockReturnValueOnce(new Promise(() => {}));

    await expect(readAppBranding()).resolves.toBe(BRANDED);
    vi.advanceTimersByTime(BRANDING_FRESH_MS + 1);
    const page = readAppBranding();
    await vi.advanceTimersByTimeAsync(BRANDING_TIMEOUT_MS + 1);
    await expect(page).resolves.toBe(BRANDED);
  });

  it("never lets a read given up on overwrite the answer of a newer one", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readAppBranding, BRANDING_RETRY_MS, BRANDING_TIMEOUT_MS } = await load();
    let settleStranded!: (value: unknown) => void;
    getBranding
      .mockReturnValueOnce(new Promise((resolve) => (settleStranded = resolve)))
      .mockResolvedValueOnce(BRANDED);

    // The first read is given up on, and the failure window passes with it still out.
    const first = readAppBranding();
    await vi.advanceTimersByTimeAsync(BRANDING_TIMEOUT_MS + 1);
    await expect(first).resolves.toBeNull();
    vi.advanceTimersByTime(BRANDING_RETRY_MS + 1);

    // A newer read answers, then the stranded one settles with an older answer.
    await expect(readAppBranding()).resolves.toBe(BRANDED);
    settleStranded(UNBRANDED);
    await vi.advanceTimersByTimeAsync(0);

    await expect(readAppBranding()).resolves.toBe(BRANDED);
    expect(getBranding).toHaveBeenCalledTimes(2);
  });
});
