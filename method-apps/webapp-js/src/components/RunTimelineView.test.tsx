import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { RunTimelineProps } from "@pipelex/mthds-ui/timeline/react";
import { RunTimelineView } from "./RunTimelineView";
import { TIMELINE_METHOD } from "@/test/fixtures/timeline/check-claims";
import { claimsMidRun, claimsPending } from "@/test/fixtures/runProgress";

// The real timeline, behind a wrapper that records what it was handed and can
// be told to fail, as a snapshot it cannot draw would make it.
const timeline = vi.hoisted(() => ({
  props: [] as RunTimelineProps[],
  failFor: null as string | null,
}));

vi.mock("@pipelex/mthds-ui/timeline/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@pipelex/mthds-ui/timeline/react")>();
  function RunTimeline(props: RunTimelineProps) {
    timeline.props.push(props);
    if (props.snapshot.summary === timeline.failFor) throw new Error("cannot draw this snapshot");
    return <actual.RunTimeline {...props} />;
  }
  return { ...actual, RunTimeline };
});

afterEach(() => {
  timeline.props = [];
  timeline.failFor = null;
});

describe("RunTimelineView", () => {
  it("draws nothing without a snapshot, or with one that has no invocation yet", () => {
    const { container, rerender } = render(<RunTimelineView snapshot={null} live />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RunTimelineView snapshot={claimsPending()} live />);
    expect(container).toBeEmptyDOMElement();
    expect(timeline.props).toEqual([]);
  });

  it("lists the steps of a run that has not reached one, told which pipe it starts from", async () => {
    const { pipeRegistry, readingsByPipe } = TIMELINE_METHOD;
    const start = {
      snapshot: claimsPending(),
      live: true,
      pipeRegistry,
      readingsByPipe,
      entryPipeRef: "check_claims.check_claims",
    };
    const { container, rerender } = render(<RunTimelineView {...start} />);
    const region = await screen.findByRole("region", { name: "Run progress" });
    expect(region).toHaveTextContent("Listing the claims the text makes");
    expect(screen.getByRole("list", { name: "Stages of the method" })).toBeInTheDocument();

    // The detailed style draws what a run has reached, so it has nothing yet, as for a pipe the method lacks.
    rerender(<RunTimelineView {...start} timelineStyle="detailed" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RunTimelineView {...start} entryPipeRef="check_claims.other" />);
    expect(container).toBeEmptyDOMElement();
    // Nor are steps listed as still to come once the run no longer goes.
    rerender(<RunTimelineView {...start} live={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("draws the timeline once the snapshot has one", async () => {
    render(<RunTimelineView snapshot={claimsMidRun()} live />);
    const region = await screen.findByRole("region", { name: "Run progress" });
    expect(region).toHaveTextContent("Split claims");
  });

  it("opens in the guided style, and shows its style switch only to a host that keeps the choice", async () => {
    const { rerender } = render(<RunTimelineView snapshot={claimsMidRun()} live />);
    await screen.findByRole("region", { name: "Run progress" });
    expect(timeline.props.at(-1)).toMatchObject({ timelineStyle: "guided", styleMenu: false });

    const onTimelineStyleChange = vi.fn();
    rerender(
      <RunTimelineView
        snapshot={claimsMidRun()}
        live
        timelineStyle="detailed"
        onTimelineStyleChange={onTimelineStyleChange}
      />,
    );
    expect(timeline.props.at(-1)).toMatchObject({
      timelineStyle: "detailed",
      styleMenu: ["simple", "guided", "detailed"],
    });
    const region = screen.getByRole("region", { name: "Run progress" });
    expect(region).toHaveTextContent("Running check_each_claim (step 2 of 4)");
    expect(region).toHaveTextContent("split_claims");
  });

  it("draws the steps alone, in the guided style, for a method whose readings it was not given", async () => {
    const { pipeRegistry, readingsByPipe } = TIMELINE_METHOD;
    const { rerender } = render(
      <RunTimelineView snapshot={claimsMidRun()} live pipeRegistry={pipeRegistry} />,
    );
    const region = await screen.findByRole("region", { name: "Run progress" });
    expect(region).toHaveTextContent("Checking each claim");
    expect(screen.queryByRole("list", { name: "Stages of the method" })).not.toBeInTheDocument();

    rerender(
      <RunTimelineView
        snapshot={claimsMidRun()}
        live
        pipeRegistry={pipeRegistry}
        readingsByPipe={readingsByPipe}
      />,
    );
    expect(screen.getByRole("list", { name: "Stages of the method" })).toBeInTheDocument();
  });

  it("hands the timeline the page's theme, the app's palette and the host's live flag", async () => {
    const { rerender } = render(<RunTimelineView snapshot={claimsMidRun()} live />);
    await screen.findByRole("region", { name: "Run progress" });
    expect(timeline.props.at(-1)).toMatchObject({
      theme: "light",
      live: true,
      paletteColors: expect.objectContaining({
        "--surface-panel": "var(--surface)",
        "--border-default": "var(--border)",
        "--text-primary": "var(--ink)",
        "--text-muted": "var(--ink-muted)",
        "--color-accent": "var(--link, var(--primary))",
      }),
    });
    // The status colours stay the timeline's own.
    expect(Object.keys(timeline.props.at(-1)?.paletteColors ?? {})).not.toContain(
      "--color-success",
    );

    rerender(<RunTimelineView snapshot={claimsMidRun()} live={false} theme="dark" />);
    expect(timeline.props.at(-1)).toMatchObject({ live: false, theme: "dark" });
  });

  it("shows its fallback or the timeline with its footer, never both", async () => {
    const extras = { live: true, fallback: <p>The status card</p>, footer: <p>The run id</p> };
    const { rerender } = render(<RunTimelineView snapshot={null} {...extras} />);
    expect(screen.getByText("The status card")).toBeInTheDocument();
    expect(screen.queryByText("The run id")).not.toBeInTheDocument();

    rerender(<RunTimelineView snapshot={claimsMidRun()} {...extras} />);
    await screen.findByRole("region", { name: "Run progress" });
    expect(screen.queryByText("The status card")).not.toBeInTheDocument();
    expect(screen.getByText("The run id")).toBeInTheDocument();
  });

  it("takes down only the timeline when it cannot draw a snapshot, and tries the next one", async () => {
    // React reports what a boundary caught; keep it out of the test's output.
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...claimsMidRun(), summary: "a snapshot the timeline cannot draw" };
    timeline.failFor = broken.summary;
    const { rerender } = render(
      <div>
        <p>The form</p>
        <RunTimelineView snapshot={broken} live fallback={<p>The status card</p>} />
      </div>,
    );
    await vi.waitFor(() => expect(timeline.props.length).toBeGreaterThan(0));
    expect(screen.getByText("The form")).toBeInTheDocument();
    expect(screen.getByText("The status card")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Run progress" })).not.toBeInTheDocument();

    rerender(
      <div>
        <p>The form</p>
        <RunTimelineView
          snapshot={claimsMidRun(undefined, 8)}
          live
          fallback={<p>The status card</p>}
        />
      </div>,
    );
    expect(await screen.findByRole("region", { name: "Run progress" })).toBeInTheDocument();
    reported.mockRestore();
  });
});
