"use client";

import { useSyncExternalStore } from "react";

/*
 * The theme the page is in, for a component that takes it as a value where the
 * rest of the app reads it through CSS. It is `.dark` on `<html>`, which
 * `DeviceTheme` sets in an app that wears a design, and never the device's own
 * setting: an app with the plain look stays light on a dark device.
 */

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function readTheme(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function usePageTheme(): "light" | "dark" {
  return useSyncExternalStore(subscribe, readTheme, () => "light");
}
