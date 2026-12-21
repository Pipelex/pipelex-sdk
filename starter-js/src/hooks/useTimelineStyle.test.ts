import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

// The choice is the module's, so each test reads a fresh copy of it.
let store: typeof import("./useTimelineStyle");

beforeEach(async () => {
  window.localStorage.clear();
  vi.resetModules();
  store = await import("./useTimelineStyle");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useTimelineStyle", () => {
  it("is guided until somebody chooses", () => {
    expect(renderHook(() => store.useTimelineStyle()).result.current).toBe("guided");
  });

  it("gives every reader the choice, and stores it", () => {
    const first = renderHook(() => store.useTimelineStyle());
    const second = renderHook(() => store.useTimelineStyle());
    act(() => store.chooseTimelineStyle("detailed"));
    expect(first.result.current).toBe("detailed");
    expect(second.result.current).toBe("detailed");
    expect(window.localStorage.getItem(store.TIMELINE_STYLE_KEY)).toBe("detailed");
  });

  it("reads the choice of an earlier visit, and ignores a style it does not know", () => {
    window.localStorage.setItem(store.TIMELINE_STYLE_KEY, "simple");
    expect(renderHook(() => store.useTimelineStyle()).result.current).toBe("simple");
    window.localStorage.setItem(store.TIMELINE_STYLE_KEY, "sideways");
    expect(renderHook(() => store.useTimelineStyle()).result.current).toBe("guided");
  });

  it("keeps the choice for the page when the browser refuses storage", () => {
    const refuse = () => {
      throw new Error("storage refused");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    const { result } = renderHook(() => store.useTimelineStyle());
    expect(result.current).toBe("guided");
    act(() => store.chooseTimelineStyle("simple"));
    expect(result.current).toBe("simple");
  });
});
