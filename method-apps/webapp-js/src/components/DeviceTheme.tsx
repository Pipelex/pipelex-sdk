"use client";

import { useLayoutEffect } from "react";

const DARK = "(prefers-color-scheme: dark)";

/**
 * Sets the page's theme before its first paint, so a person whose device is dark
 * never sees a light page first. It runs while the browser reads the document's
 * head, before React does anything, so `<html>` carries a class the server did
 * not send, which the root layout tells React to expect
 * (`suppressHydrationWarning`).
 */
export const FIRST_THEME_SCRIPT = `document.documentElement.classList.toggle("dark",matchMedia("${DARK}").matches)`;

/**
 * Keeps the page in the device's theme from then on: `.dark` on `<html>`, set
 * again when the device changes, and when React has just rebuilt the document.
 * The root layout mounts it in an app that wears a design, and only there.
 */
export function DeviceTheme() {
  useLayoutEffect(() => {
    const device = window.matchMedia(DARK);
    const follow = () => document.documentElement.classList.toggle("dark", device.matches);
    follow();
    device.addEventListener("change", follow);
    return () => device.removeEventListener("change", follow);
  }, []);
  return null;
}
