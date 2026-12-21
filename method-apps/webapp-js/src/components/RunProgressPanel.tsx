"use client";

import { useState } from "react";
import { RUN_PROGRESS_STATUS, type ProgressSnapshot } from "@pipelex/mthds-ui/timeline";
import type { RunState } from "@/hooks/useRun";
import { usePageTheme } from "@/hooks/usePageTheme";
import { useRunProgress, type RunProgress } from "@/hooks/useRunProgress";
import { chooseTimelineStyle, useTimelineStyle } from "@/hooks/useTimelineStyle";
import { fetchRunProgress } from "@/lib/fetchRunProgress";
import { RunFootnote, RunStatus } from "./RunStatus";
import { RunTimelineView, type RunTimelineViewProps } from "./RunTimelineView";

/**
 * A run just submitted, before its first snapshot: nothing has started, so the
 * timeline lists the method's steps as still to come. It names no run, so the
 * first real snapshot always replaces it.
 */
const JUST_SUBMITTED: ProgressSnapshot = {
  pipeline_run_id: "",
  mode: "live",
  status: RUN_PROGRESS_STATUS.PENDING,
  version: 0,
  assembled_at: "1970-01-01T00:00:00Z",
  summary: "Waiting to start",
  invocations: [],
};

/**
 * How long after the submit the steps to come may stand with no snapshot of the
 * run. Past it something is off, a start that hangs or reads that fail, and the
 * status card says more than steps that do not move.
 */
export const JUST_SUBMITTED_MS = 10_000;

/**
 * The snapshot worth drawing. One that has reached a step always is. One that
 * has reached none says only that the run waits, which stops being true unseen
 * once its reads stop coming, so the status card then says more.
 */
function snapshotToDraw({ snapshot, unavailable, stale }: RunProgress): ProgressSnapshot | null {
  if (snapshot?.invocations.length === 0 && (unavailable || stale)) return null;
  return snapshot;
}

/**
 * The run to follow, given the form's run state and the run followed so far:
 * one seen running with an id, which it has once `start` answered, kept
 * through the end of that same run. A run whose start never answered has no id,
 * so it is never followed, and a new submit starts afresh.
 */
function runToFollow(state: RunState<unknown>, followed: string | null): string | null {
  switch (state.phase) {
    case "running":
      return state.runId;
    case "done":
    case "error":
      return state.runId === followed ? followed : null;
    case "idle":
      return null;
  }
}

export interface RunProgressPanelProps {
  /** The form's run, as `useRun` holds it. */
  state: RunState<unknown>;
  /**
   * What the timeline knows of the method, `TIMELINE_METHOD` of the generated
   * tree: the words it titles the steps with, and the stages it lays them out by.
   */
  method: Required<Pick<RunTimelineViewProps, "pipeRegistry" | "readingsByPipe">>;
  /** The `pipe_ref` the form runs, whose steps are listed from the submit on. */
  entryPipeRef: string;
}

/**
 * The app's glue between a form's run and the run timeline: it follows a
 * durable run while it goes, through this app's progress route, and keeps the
 * run's last snapshot once it is done or has failed, so a finished run keeps
 * its timeline and a failed one shows where it stopped.
 *
 * It is a going run's one display. The timeline is there from the submit, with
 * the method's steps still to come, and the run's id and any trouble polling it
 * stand in a line under it. The status card stands in its place wherever the
 * timeline cannot be drawn: on a base URL that serves no progress, while no
 * snapshot arrives, once the reads stop coming before the first step, in the
 * detailed style until that step, and while the timeline's code loads. So a form renders no `<RunStatus>` beside it. Once the
 * run has ended, a timeline that was never drawn leaves nothing in the page.
 * Each form renders it last in its column, in every phase, so a finished run's
 * timeline stays under its result.
 *
 * It opens in the guided style, and the timeline's own switch offers the simple
 * and detailed ones; the choice is kept for every run in this browser
 * (`useTimelineStyle`).
 */
export function RunProgressPanel({ state, method, entryPipeRef }: RunProgressPanelProps) {
  // What the previous render followed, adjusted while rendering rather than in
  // an effect, so the timeline never draws a run the form has moved on from.
  const [followed, setFollowed] = useState<string | null>(null);
  const runId = runToFollow(state, followed);
  if (runId !== followed) setFollowed(runId);

  const going = state.phase === "running";
  const progress = useRunProgress({ runId, going, read: fetchRunProgress });
  const justSubmitted =
    state.phase === "running" && state.elapsedMs < JUST_SUBMITTED_MS && !progress.unavailable;
  const timelineStyle = useTimelineStyle();
  const theme = usePageTheme();
  return (
    <RunTimelineView
      snapshot={snapshotToDraw(progress) ?? (justSubmitted ? JUST_SUBMITTED : null)}
      live={going}
      theme={theme}
      timelineStyle={timelineStyle}
      onTimelineStyleChange={chooseTimelineStyle}
      {...method}
      entryPipeRef={entryPipeRef}
      fallback={
        state.phase === "running" && (
          <RunStatus
            status={state.status}
            elapsedMs={state.elapsedMs}
            health={state.health}
            runId={state.runId}
          />
        )
      }
      footer={
        state.phase === "running" && <RunFootnote health={state.health} runId={state.runId} />
      }
    />
  );
}
