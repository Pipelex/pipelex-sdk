"use client";

import { Component, useEffect, useState, type ReactNode } from "react";
import {
  TIMELINE_STYLE,
  type ProgressSnapshot,
  type ReadingsByPipe,
  type TimelinePipeRegistry,
  type TimelineStyleId,
} from "@pipelex/mthds-ui/timeline";

/*
 * The run timeline's drawing: `@pipelex/mthds-ui`'s `RunTimeline` over one
 * progress snapshot. With `useRunProgress` and `src/lib/progressReader.ts` it
 * is the view, which knows nothing of where its snapshots come from (ESLint
 * holds these files to React and `@pipelex/mthds-ui`), so another app lifts
 * the view's files whole and writes one reader of its own.
 */

type TimelineModule = typeof import("@pipelex/mthds-ui/timeline/react");

/**
 * The timeline's own code, `null` until it has loaded. It is fetched as soon as
 * the view is in the page, whatever there is to draw, so it stays out of the
 * page's first load and is there by the time a person submits. A load that
 * failed is tried again once there is something to draw. Held in state rather
 * than in a `lazy` component, which shows its fallback for a moment even when
 * its code is already here. Its entry imports its own stylesheet, so Tailwind
 * needs no `@source` for it.
 */
function useTimelineModule(wanted: boolean): TimelineModule | null {
  const [loaded, setLoaded] = useState<TimelineModule | null>(null);
  useEffect(() => {
    if (loaded !== null) return;
    let left = false;
    import("@pipelex/mthds-ui/timeline/react").then(
      (module) => {
        if (!left) setLoaded(module);
      },
      // Not loaded: the host's fallback stays, and the next thing to draw tries again.
      () => {},
    );
    return () => {
      left = true;
    };
  }, [loaded, wanted]);
  return loaded;
}

/**
 * The timeline's surface, hairlines, text, accent and type in this app's own
 * tokens, declared in `src/app/globals.css`: those of its panels, the accent a
 * design sets, and Tailwind's font stacks, which a design's fonts replace. Each
 * is resolved where it is drawn, so a dark page needs no second palette. The
 * status colours stay the timeline's, in the theme it is given, because the app
 * declares no success colour. The timeline sets its palette inline on its
 * container, which is why a host passes it as a prop rather than in a stylesheet.
 */
const APP_PALETTE: Record<string, string> = {
  "--font-sans": "var(--default-font-family)",
  "--font-mono": "var(--default-mono-font-family)",
  "--surface-panel": "var(--surface)",
  "--border-default": "var(--border)",
  "--border-subtle": "var(--border)",
  "--text-primary": "var(--ink)",
  "--text-default": "var(--ink)",
  "--text-secondary": "var(--ink-muted)",
  "--text-muted": "var(--ink-muted)",
  "--color-accent": "var(--link, var(--primary))",
};

/** The styles the timeline's switch offers, in its order. */
const STYLE_MENU: readonly TimelineStyleId[] = [
  TIMELINE_STYLE.SIMPLE,
  TIMELINE_STYLE.GUIDED,
  TIMELINE_STYLE.DETAILED,
];

/**
 * Whether there is anything to draw: the run has reached an invocation, or the
 * style lists the method's steps and the host said which pipe they start from.
 */
function hasSomethingToDraw(
  { snapshot, live, pipeRegistry, entryPipeRef }: RunTimelineViewProps,
  timelineStyle: TimelineStyleId,
): boolean {
  if (snapshot === null) return false;
  if (snapshot.invocations.length > 0) return true;
  // Steps to come are listed only while they can still come.
  if (!live) return false;
  if (timelineStyle === TIMELINE_STYLE.DETAILED || entryPipeRef === undefined) return false;
  return pipeRegistry?.[entryPipeRef] !== undefined;
}

interface BoundaryProps {
  /** The snapshot drawn: a new one is tried afresh after a failure. */
  resetKey: ProgressSnapshot;
  /** What stands in the timeline's place once it has failed. */
  fallback: ReactNode;
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
  resetKey: ProgressSnapshot;
}

/**
 * The timeline's own render boundary, so a snapshot it cannot draw takes down
 * only the timeline, never the form, the result or the error beside it. A new
 * snapshot is tried afresh without remounting a timeline that draws, which
 * would lose the batches the person expanded. A class, because React offers a
 * boundary only as one. React reports what it caught, so nothing is logged
 * here.
 */
class TimelineBoundary extends Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props);
    this.state = { failed: false, resetKey: props.resetKey };
  }

  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export interface RunTimelineViewProps {
  /**
   * The run's progress: the fresher of every snapshot read (`useRunProgress`),
   * or each one a source pushes, since the timeline keeps the fresher itself.
   */
  snapshot: ProgressSnapshot | null;
  /**
   * Whether the run is still going, as its host knows it, so running bars keep
   * growing between snapshots. `false` stops them as soon as the host knows the
   * run has ended, before the final snapshot arrives.
   */
  live: boolean;
  /** The theme the page is in, whose status colours the timeline takes: `light` unless the host says otherwise. */
  theme?: "light" | "dark";
  /**
   * The style to draw the run in. `guided` unless the host says otherwise: the
   * run's steps in the method's own words, laid out by the method's stages.
   */
  timelineStyle?: TimelineStyleId;
  /**
   * Called when the person picks another style. The timeline shows its style
   * switch only to a host that passes this, since the host keeps the choice.
   */
  onTimelineStyleChange?: (style: TimelineStyleId) => void;
  /**
   * The method's pipes, keyed by `pipe_ref`. The simple and guided styles title
   * the steps from their words and list the ones still to come. Without it each
   * step is titled by its pipe code.
   */
  pipeRegistry?: TimelinePipeRegistry;
  /**
   * How each pipe reads: its stage, task, focus and stakes. The guided style draws
   * the method's stages from it, and without it draws the steps alone.
   */
  readingsByPipe?: ReadingsByPipe;
  /**
   * The `pipe_ref` the run starts from. With `pipeRegistry`, the simple and
   * guided styles list the run's steps before the first one has started.
   */
  entryPipeRef?: string;
  /**
   * What to show in the timeline's place while there is nothing to draw, while
   * its code loads, and when it cannot draw the snapshot. Nothing by default.
   */
  fallback?: ReactNode;
  /** What to show right under the timeline, and only under a drawn one. */
  footer?: ReactNode;
}

/**
 * A run's progress as a timeline, in one of three styles: `guided`, its steps in
 * the method's own words under the method's stages; `simple`, the same steps as
 * one checklist; and `detailed`, one row per invocation the run has reached,
 * nested under the controller that ran it, with a bar on a shared time axis.
 * Without an invocation it draws nothing, unless the run is going and
 * `entryPipeRef` tells it the steps to come.
 *
 * Its host shows one thing or the other, never both: `fallback` stands wherever
 * the timeline is not drawn, and `footer` only under a drawn one. It adds no
 * live region of its own, since a timeline announced on every repaint would
 * drown a screen reader: the timeline itself announces its one-line summary,
 * politely, when it changes.
 */
export function RunTimelineView(props: RunTimelineViewProps) {
  const { snapshot, live, pipeRegistry, readingsByPipe, entryPipeRef } = props;
  const { theme = "light", timelineStyle = TIMELINE_STYLE.GUIDED, onTimelineStyleChange } = props;
  const { fallback = null, footer } = props;
  const drawable = hasSomethingToDraw(props, timelineStyle);
  const timeline = useTimelineModule(drawable);
  if (snapshot === null || !drawable || timeline === null) return fallback;
  return (
    <TimelineBoundary resetKey={snapshot} fallback={fallback}>
      <div>
        <timeline.RunTimeline
          snapshot={snapshot}
          theme={theme}
          paletteColors={APP_PALETTE}
          live={live}
          timelineStyle={timelineStyle}
          styleMenu={onTimelineStyleChange === undefined ? false : STYLE_MENU}
          onTimelineStyleChange={onTimelineStyleChange}
          pipeRegistry={pipeRegistry}
          readingsByPipe={readingsByPipe}
          entryPipeRef={entryPipeRef}
        />
        {footer}
      </div>
    </TimelineBoundary>
  );
}
