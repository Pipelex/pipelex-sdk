import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { JUST_SUBMITTED_MS, RunProgressPanel as Panel } from "./RunProgressPanel";
import { TIMELINE_METHOD } from "@/test/fixtures/timeline/check-claims";
import type { RunHealth, RunState } from "@/hooks/useRun";
import { chooseTimelineStyle, TIMELINE_STYLE_KEY } from "@/hooks/useTimelineStyle";
import { FIRST_STEP_POLL_MS, PROGRESS_POLL_MS, STALE_AFTER_READS } from "@/hooks/useRunProgress";
import { fetchRunProgress } from "@/lib/fetchRunProgress";
import type { ProgressRead } from "@/lib/progressReader";
import type { UsageReport } from "@/lib/usageReport";
import { claimsFinished, claimsMidRun, claimsPending } from "@/test/fixtures/runProgress";

// The panel reads through this app's route by default; here, a fake source
// answering from what each test sets, so no test fetches anything.
vi.mock("@/lib/fetchRunProgress", () => ({ fetchRunProgress: vi.fn() }));
const read = vi.mocked(fetchRunProgress);

/** The panel as the form of a method with several stages renders it. */
function RunProgressPanel({ state }: { state: RunState<unknown> }) {
  return <Panel state={state} method={TIMELINE_METHOD} entryPipeRef="check_claims.check_claims" />;
}

let answers: Record<string, ProgressRead[]> = {};

beforeEach(() => {
  answers = {};
  act(() => chooseTimelineStyle("guided"));
  window.localStorage.clear();
  read.mockReset();
  read.mockImplementation(async (runId) => answers[runId]?.shift() ?? { kind: "none" });
});

const USAGE: UsageReport = {
  calls: [],
  totalCostUsd: null,
  costPartial: false,
  state: "no_inference",
  assemblyError: null,
};

function running(
  runId: string | null,
  { elapsedMs = 0, health = null }: { elapsedMs?: number; health?: RunHealth | null } = {},
): RunState<unknown> {
  return {
    phase: "running",
    status: runId === null ? null : "RUNNING",
    elapsedMs,
    health,
    runId,
  };
}

function done(runId: string): RunState<unknown> {
  return { phase: "done", output: { verdict: "ok" }, usage: USAGE, runId };
}

function failed(runId: string | null): RunState<unknown> {
  return {
    phase: "error",
    error: { kind: "run_failed", title: "Run failed", message: "The run failed.", details: "" },
    runId,
  };
}

/** The timeline's own region, the one landmark the panel adds. */
function timeline() {
  return screen.queryByRole("region", { name: "Run progress" });
}

/** The status card, whose elapsed time the timeline never shows. */
function statusCard() {
  return screen.queryByText(/^Running…$/);
}

/** A mounted panel whose timeline's code has loaded, as it has by the time a person submits. */
async function mounted() {
  const view = render(<RunProgressPanel state={{ phase: "idle" }} />);
  await act(async () => {
    await import("@pipelex/mthds-ui/timeline/react");
  });
  return view;
}

describe("RunProgressPanel", () => {
  it("lists the steps to come at the submit, before the run has an id, and shows no status card", async () => {
    const { rerender } = await mounted();
    rerender(<RunProgressPanel state={running(null)} />);
    expect(timeline()).toHaveTextContent("Listing the claims the text makes");
    expect(timeline()).toHaveTextContent("Waiting to start");
    expect(statusCard()).not.toBeInTheDocument();

    // The same steps while the run has reached none, then the run's own.
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsPending("run-1") }];
    rerender(<RunProgressPanel state={running("run-1")} />);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(timeline()).toHaveTextContent("Listing the claims the text makes");
    expect(statusCard()).not.toBeInTheDocument();
  });

  it("keeps under the timeline what only the status card said: the run's id, and trouble polling it", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    const { rerender } = await mounted();
    rerender(<RunProgressPanel state={running("run-1")} />);
    expect(screen.getByText("run-1")).toHaveClass("select-all");
    await vi.waitFor(() => expect(timeline()).toHaveTextContent("Checking each claim"));
    await vi.waitFor(() => expect(timeline()).not.toHaveTextContent("Waiting to start"));
    rerender(<RunProgressPanel state={running("run-1", { health: "retrying" })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Your run is still going.");
    expect(timeline()).toBeInTheDocument();

    // Once the run ends, the form's own result or error carries the id.
    rerender(<RunProgressPanel state={failed("run-1")} />);
    expect(timeline()).toBeInTheDocument();
    expect(screen.queryByText("run-1")).not.toBeInTheDocument();
  });

  it("falls back to the status card when no snapshot comes, and takes the timeline once one does", async () => {
    const { rerender } = await mounted();
    rerender(<RunProgressPanel state={running("run-1", { elapsedMs: JUST_SUBMITTED_MS })} />);
    expect(statusCard()).toBeInTheDocument();
    expect(screen.getByText("run-1")).toBeInTheDocument();
    expect(timeline()).toBeNull();

    answers["run-2"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-2") }];
    rerender(<RunProgressPanel state={running("run-2", { elapsedMs: JUST_SUBMITTED_MS })} />);
    await vi.waitFor(() => expect(timeline()).toBeInTheDocument());
    expect(statusCard()).not.toBeInTheDocument();
  });

  it.each<[string, ProgressRead[]]>([
    ["fail", Array.from({ length: STALE_AFTER_READS }, () => ({ kind: "failed" }))],
    ["say no progress is served", [{ kind: "unavailable" }]],
  ])("shows the status card when the reads after a snapshot with no step %s", async (_, missed) => {
    const { rerender } = await mounted();
    vi.useFakeTimers();
    try {
      answers["run-1"] = [{ kind: "snapshot", snapshot: claimsPending("run-1") }, ...missed];
      rerender(<RunProgressPanel state={running("run-1")} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      rerender(<RunProgressPanel state={running("run-1", { elapsedMs: JUST_SUBMITTED_MS })} />);
      // A run that waits keeps its timeline, however long after the submit.
      expect(timeline()).toHaveTextContent("Waiting to start");
      await act(() => vi.advanceTimersByTimeAsync(missed.length * FIRST_STEP_POLL_MS));
      expect(statusCard()).toBeInTheDocument();
      expect(timeline()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the steps already drawn when the reads after them fail", async () => {
    const { rerender } = await mounted();
    vi.useFakeTimers();
    try {
      answers["run-1"] = [
        { kind: "snapshot", snapshot: claimsMidRun("run-1") },
        ...Array.from({ length: STALE_AFTER_READS }, (): ProgressRead => ({ kind: "failed" })),
      ];
      rerender(<RunProgressPanel state={running("run-1", { elapsedMs: JUST_SUBMITTED_MS })} />);
      await act(() => vi.advanceTimersByTimeAsync(STALE_AFTER_READS * PROGRESS_POLL_MS));
      expect(read).toHaveBeenCalledTimes(1 + STALE_AFTER_READS);
      expect(timeline()).toHaveTextContent("Checking each claim");
      expect(statusCard()).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the status card in the detailed style until the run has reached a step", async () => {
    act(() => chooseTimelineStyle("detailed"));
    const { rerender } = await mounted();
    rerender(<RunProgressPanel state={running(null)} />);
    expect(statusCard()).toBeInTheDocument();
    expect(timeline()).toBeNull();
  });

  it("follows a durable run while it goes, and draws its timeline", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    render(<RunProgressPanel state={running("run-1")} />);
    // The timeline's own region, once it has loaded, with no wrapper of the panel's.
    const drawn = await screen.findByRole("region", { name: "Run progress" });
    expect(drawn).toHaveTextContent("Checking each claim");
    expect(screen.getAllByRole("region")).toEqual([drawn]);
    expect(read).toHaveBeenCalledWith("run-1", expect.any(AbortSignal));
  });

  it("never follows a run seen with no id, even once it ends with one", async () => {
    const { container, rerender } = await mounted();
    rerender(<RunProgressPanel state={running(null)} />);
    rerender(<RunProgressPanel state={done("run-b")} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RunProgressPanel state={failed("run-b")} />);
    expect(container).toBeEmptyDOMElement();
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps a durable run's timeline once it is done, with its final snapshot", async () => {
    answers["run-1"] = [
      { kind: "snapshot", snapshot: claimsMidRun("run-1") },
      { kind: "snapshot", snapshot: claimsFinished("run-1") },
    ];
    const { rerender } = render(<RunProgressPanel state={running("run-1")} />);
    await screen.findByRole("region", { name: "Run progress" });

    rerender(<RunProgressPanel state={done("run-1")} />);
    await vi.waitFor(() => expect(timeline()).toHaveTextContent("Wording the verdict"));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps a failed run's timeline, so it shows where the run stopped", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    const { rerender } = render(<RunProgressPanel state={running("run-1")} />);
    await screen.findByRole("region", { name: "Run progress" });

    rerender(<RunProgressPanel state={failed("run-1")} />);
    expect(timeline()).toHaveTextContent("Checking each claim");
  });

  it("starts afresh on a new submit, and follows the new run alone", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    answers["run-2"] = [{ kind: "snapshot", snapshot: claimsFinished("run-2") }];
    const { rerender } = render(<RunProgressPanel state={running("run-1")} />);
    await screen.findByRole("region", { name: "Run progress" });
    rerender(<RunProgressPanel state={done("run-1")} />);

    // The submit, before `start` has answered with the new run's id.
    rerender(<RunProgressPanel state={running(null)} />);
    expect(timeline()).toHaveTextContent("Waiting to start");

    rerender(<RunProgressPanel state={running("run-2")} />);
    await vi.waitFor(() => expect(timeline()).toHaveTextContent("Wording the verdict"));
    expect(read).toHaveBeenLastCalledWith("run-2", expect.any(AbortSignal));
  });

  it("clears once the form resets its run", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    const { rerender } = render(<RunProgressPanel state={running("run-1")} />);
    await screen.findByRole("region", { name: "Run progress" });
    rerender(<RunProgressPanel state={{ phase: "idle" }} />);
    expect(timeline()).toBeNull();
  });

  it("opens in the guided style, under the method's stages", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    render(<RunProgressPanel state={running("run-1")} />);
    const drawn = await screen.findByRole("region", { name: "Run progress" });
    const stages = within(drawn).getByRole("list", { name: "Stages of the method" });
    expect(stages).toHaveTextContent(/Analysis.*Judgment.*Drafting/);
    expect(within(drawn).getByRole("button", { name: /guided/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("switches style from the timeline's own menu, and keeps the choice", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    render(<RunProgressPanel state={running("run-1")} />);
    const drawn = await screen.findByRole("region", { name: "Run progress" });
    fireEvent.click(within(drawn).getByRole("button", { name: /detailed/i }));
    // The detailed style labels its rows by pipe code, and has no stages.
    expect(timeline()).toHaveTextContent("split_claims");
    expect(screen.queryByRole("list", { name: "Stages of the method" })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(TIMELINE_STYLE_KEY)).toBe("detailed");
  });

  it("takes the page's own theme, dark or light", async () => {
    document.documentElement.classList.add("dark");
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsMidRun("run-1") }];
    render(<RunProgressPanel state={running("run-1")} />);
    const drawn = await screen.findByRole("region", { name: "Run progress" });
    // The timeline sets its palette inline, its status colours those of the theme.
    const success = () => drawn.style.getPropertyValue("--color-success");
    const inDark = success();
    expect(inDark).not.toBe("");
    await act(async () => document.documentElement.classList.remove("dark"));
    expect(success()).not.toBe(inDark);
  });

  it("shows the status card where no progress is served, from the submit on once it knows", async () => {
    answers["run-1"] = [{ kind: "unavailable" }];
    const { container, rerender } = await mounted();
    rerender(<RunProgressPanel state={running("run-1")} />);
    await vi.waitFor(() => expect(statusCard()).toBeInTheDocument());
    expect(timeline()).toBeNull();

    // Nothing at all once the run ends, so the form's column keeps no empty region or gap.
    rerender(<RunProgressPanel state={done("run-1")} />);
    expect(container).toBeEmptyDOMElement();
    // `unavailable` stops the reading: not even the final reads.
    expect(read).toHaveBeenCalledTimes(1);

    rerender(<RunProgressPanel state={running(null)} />);
    expect(statusCard()).toBeInTheDocument();
    expect(timeline()).toBeNull();
  });
});
