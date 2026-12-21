import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { usePageTheme } from "./usePageTheme";

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

describe("usePageTheme", () => {
  it("follows the page's own theme as it changes", async () => {
    const { result } = renderHook(() => usePageTheme());
    expect(result.current).toBe("light");
    await act(async () => document.documentElement.classList.add("dark"));
    expect(result.current).toBe("dark");
    await act(async () => document.documentElement.classList.remove("dark"));
    expect(result.current).toBe("light");
  });
});
