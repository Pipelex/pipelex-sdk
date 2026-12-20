import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { DeviceTheme, FIRST_THEME_SCRIPT } from "./DeviceTheme";

/** A device whose theme a test can change. */
function device(dark: boolean) {
  const query = Object.assign(new EventTarget(), { matches: dark });
  vi.stubGlobal("matchMedia", () => query);
  return (next: boolean) => {
    query.matches = next;
    query.dispatchEvent(new Event("change"));
  };
}

const isDark = () => document.documentElement.classList.contains("dark");

beforeEach(() => document.documentElement.classList.remove("dark"));
afterEach(() => vi.unstubAllGlobals());

describe("DeviceTheme", () => {
  it("wears the device's theme, and follows it when it changes", () => {
    const change = device(true);
    const { unmount } = render(<DeviceTheme />);
    expect(isDark()).toBe(true);
    act(() => change(false));
    expect(isDark()).toBe(false);
    unmount();
    change(true);
    expect(isDark()).toBe(false);
  });

  it("agrees with the script that runs before the first paint", () => {
    device(true);
    new Function(FIRST_THEME_SCRIPT)();
    expect(isDark()).toBe(true);
    device(false);
    new Function(FIRST_THEME_SCRIPT)();
    expect(isDark()).toBe(false);
  });
});
