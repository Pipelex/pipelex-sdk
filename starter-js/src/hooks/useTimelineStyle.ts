"use client";

import { useSyncExternalStore } from "react";
import {
  isTimelineStyleId,
  TIMELINE_STYLE,
  type TimelineStyleId,
} from "@pipelex/mthds-ui/timeline";

/*
 * The style a run's timeline is drawn in, as the person last chose it with the
 * timeline's own switch. `@pipelex/mthds-ui` persists nothing, so the choice is
 * kept here: in this browser's `localStorage`, and in memory for a browser that
 * refuses storage. Every timeline on the page reads the one choice.
 */

/** Where the choice is stored. */
export const TIMELINE_STYLE_KEY = "run-timeline-style";

/** The style until somebody chooses: the run's steps in plain words, laid out by the method's stages. */
export const DEFAULT_TIMELINE_STYLE: TimelineStyleId = TIMELINE_STYLE.GUIDED;

/** The choice made since the page loaded, which wins over the stored one. */
let chosen: TimelineStyleId | null = null;
const listeners = new Set<() => void>();

/** A stored value naming no style this version knows reads as no choice. */
function storedStyle(): TimelineStyleId | null {
  try {
    const stored = window.localStorage.getItem(TIMELINE_STYLE_KEY);
    return isTimelineStyleId(stored) ? stored : null;
  } catch {
    return null;
  }
}

function readStyle(): TimelineStyleId {
  return chosen ?? storedStyle() ?? DEFAULT_TIMELINE_STYLE;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Keep a choice, and redraw every timeline on the page with it. */
export function chooseTimelineStyle(style: TimelineStyleId): void {
  chosen = style;
  try {
    window.localStorage.setItem(TIMELINE_STYLE_KEY, style);
  } catch {
    // The browser refuses storage: the choice lasts as long as the page.
  }
  for (const listener of listeners) listener();
}

/** The style to draw a run's timeline in. */
export function useTimelineStyle(): TimelineStyleId {
  return useSyncExternalStore(subscribe, readStyle, () => DEFAULT_TIMELINE_STYLE);
}
