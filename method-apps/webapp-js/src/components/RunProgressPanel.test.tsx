import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { RunProgressPanel as Panel } from "./RunProgressPanel";
import { TIMELINE_METHOD } from "@/test/fixtures/timeline/check-claims";
import type { RunState } from "@/hooks/useRun";
import { chooseTimelineStyle, TIMELINE_STYLE_KEY } from "@/hooks/useTimelineStyle";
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
  return <Panel state={state} method={TIMELINE_METHOD} />;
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

function running(runId: string | null): RunState<unknown> {
  return {
    phase: "running",
    status: runId === null ? null : "RUNNING",
    elapsedMs: 0,
    health: null,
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

describe("RunProgressPanel", () => {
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
    const { rerender } = render(<RunProgressPanel state={running(null)} />);
    rerender(<RunProgressPanel state={done("run-b")} />);
    rerender(<RunProgressPanel state={failed("run-b")} />);
    await vi.waitFor(() => expect(timeline()).toBeNull());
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
    expect(timeline()).toBeNull();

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

  it("draws nothing before the run reaches an invocation, nor where no progress is served", async () => {
    answers["run-1"] = [{ kind: "snapshot", snapshot: claimsPending("run-1") }];
    answers["run-2"] = [{ kind: "unavailable" }];
    const { container, rerender } = render(<RunProgressPanel state={running("run-1")} />);
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith("run-1", expect.any(AbortSignal)));
    // Nothing at all in the page, so the form's column keeps no empty region or gap.
    expect(container).toBeEmptyDOMElement();

    rerender(<RunProgressPanel state={running("run-2")} />);
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith("run-2", expect.any(AbortSignal)));
    rerender(<RunProgressPanel state={done("run-2")} />);
    expect(container).toBeEmptyDOMElement();
    // `unavailable` stops the reading: not even the final reads.
    expect(read.mock.calls.filter(([runId]) => runId === "run-2")).toHaveLength(1);
  });
});
