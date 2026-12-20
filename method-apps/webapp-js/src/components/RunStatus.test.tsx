import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunStatus } from "./RunStatus";

describe("RunStatus", () => {
  it("renders a polite live status region", () => {
    render(<RunStatus status="RUNNING" elapsedMs={0} health={null} runId={null} />);
    const region = screen.getByRole("status");
    expect(region).toBeInTheDocument();
    expect(region).toHaveAttribute("aria-live", "polite");
  });

  it("shows a friendly label for a run status", () => {
    render(<RunStatus status="PENDING" elapsedMs={0} health={null} runId={null} />);
    expect(screen.getByText(/Queued/)).toBeInTheDocument();
  });

  it("maps RUNNING to 'Running' and shows elapsed seconds", () => {
    render(<RunStatus status="RUNNING" elapsedMs={2300} health={null} runId={null} />);
    expect(screen.getByText(/Running/)).toBeInTheDocument();
    expect(screen.getByText(/2\.3s/)).toBeInTheDocument();
  });

  it("shows a spinner + elapsed only when status is null (before the first poll)", () => {
    render(<RunStatus status={null} elapsedMs={1000} health={null} runId={null} />);
    // No status label yet; the generic "Running…" + elapsed is shown.
    expect(screen.getByText(/Running/)).toBeInTheDocument();
    expect(screen.getByText(/1\.0s/)).toBeInTheDocument();
  });

  it("hides the ticking elapsed counter from assistive tech", () => {
    // The counter updates every 250ms inside the polite live region; it must be
    // aria-hidden so screen readers only announce meaningful status changes.
    render(<RunStatus status="RUNNING" elapsedMs={2300} health={null} runId={null} />);
    expect(screen.getByText(/2\.3s/)).toHaveAttribute("aria-hidden", "true");
  });

  it("shows a reassuring, cause-specific note when the server is reconnecting", () => {
    render(<RunStatus status="RUNNING" elapsedMs={0} health="reconnecting" runId={null} />);
    // Reassures (run still going) and never uses the alarming word "degraded".
    expect(screen.getByText(/reconnecting to the run tracker/i)).toBeInTheDocument();
    expect(screen.getByText(/still going/i)).toBeInTheDocument();
    expect(screen.queryByText(/degraded/i)).not.toBeInTheDocument();
  });

  it("shows a distinct note for a client-side retry blip", () => {
    render(<RunStatus status="RUNNING" elapsedMs={0} health="retrying" runId={null} />);
    expect(screen.getByText(/network hiccup/i)).toBeInTheDocument();
    expect(screen.getByText(/still going/i)).toBeInTheDocument();
  });

  it("omits the note when polling cleanly", () => {
    render(<RunStatus status="RUNNING" elapsedMs={0} health={null} runId={null} />);
    expect(screen.queryByText(/still going/i)).not.toBeInTheDocument();
  });
});

describe("the run id", () => {
  it("shows the run id, selectable in one click", () => {
    render(
      <RunStatus status="RUNNING" elapsedMs={0} health={null} runId="run_834567df-a6eb-491e" />,
    );
    const id = screen.getByText("run_834567df-a6eb-491e");
    expect(id).toBeInTheDocument();
    expect(id).toHaveClass("select-all");
  });

  it("keeps the id out of the live announcement, and in the accessibility tree", () => {
    // Inside a polite live region an arriving run id is announced as a run id's
    // worth of hexadecimal. `aria-live="off"` silences that without hiding it.
    render(
      <RunStatus status="RUNNING" elapsedMs={0} health={null} runId="run_834567df-a6eb-491e" />,
    );
    const line = screen.getByText("run_834567df-a6eb-491e").closest("p") as HTMLElement;
    expect(line).toHaveAttribute("aria-live", "off");
    expect(line).not.toHaveAttribute("aria-hidden");
  });

  it("shows nothing before start has answered with an id", () => {
    render(<RunStatus status={null} elapsedMs={0} health={null} runId={null} />);
    expect(screen.queryByText(/^Run /)).not.toBeInTheDocument();
  });
});

describe("the brand", () => {
  it("wears the accent's tokens, never a hard-coded palette, so the organization's brand reaches it", () => {
    render(<RunStatus status="RUNNING" elapsedMs={0} health="retrying" runId="run_1" />);
    const region = screen.getByRole("status");
    // The pale accent fill with the accent's ink on it, which reads there at
    // 4.5:1 whatever accent was picked, on every line.
    expect(region).toHaveClass("bg-selected", "text-link");
    // It has a fill of its own, which a design has to know (docs/branding.md).
    expect(region).toHaveAttribute("data-style-panel");
    const classes = [region, ...region.querySelectorAll("*")].map((el) => el.className).join(" ");
    expect(classes).not.toMatch(/\b(?:bg|text|border)(?:-t)?-(?:blue|slate|gray|zinc)-\d+/);
  });
});
