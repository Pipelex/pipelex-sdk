import { useState } from "react";
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MethodPage } from "./MethodPage";
import { MethodTabs } from "./MethodTabs";
import type { RegisteredMethod } from "@/methods";

// Stand-in method panels — this test covers the page's three shapes only, so a
// registry of its own is passed rather than the app's.
const FIRST: RegisteredMethod = {
  id: "first",
  label: "First method",
  Component: () => <div>FIRST PANEL</div>,
};
const SECOND: RegisteredMethod = {
  id: "second",
  label: "Second method",
  Component: () => <div>SECOND PANEL</div>,
};

/** The panels and, above them, their tabs, as the page puts them together. */
function Page({ methods }: { methods: readonly RegisteredMethod[] }) {
  const [active, setActive] = useState(methods[0]?.id);
  return (
    <>
      {methods.length > 1 && <MethodTabs methods={methods} active={active!} onSelect={setActive} />}
      <MethodPage
        methods={methods}
        active={active}
        design={null}
        onRunStarted={() => {}}
        onResultTitled={() => {}}
      />
    </>
  );
}

describe("MethodPage", () => {
  it("names the gesture that adds a method when none is registered", () => {
    render(<Page methods={[]} />);
    expect(screen.getByRole("heading", { name: "No method yet" })).toBeVisible();
    expect(screen.getByText(/npm run add-method -- <your method>/)).toBeVisible();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("renders the one method as the page, with no tab bar and no label", () => {
    render(<Page methods={[FIRST]} />);
    expect(screen.getByText("FIRST PANEL")).toBeVisible();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByText("First method")).not.toBeInTheDocument();
  });

  it("renders a tab per method from the second one, the first selected", () => {
    render(<Page methods={[FIRST, SECOND]} />);
    expect(screen.getByRole("tablist")).toBeVisible();
    expect(screen.getByText("FIRST PANEL")).toBeVisible();
    expect(screen.getByText("SECOND PANEL")).not.toBeVisible();
    expect(screen.getByRole("tab", { name: "First method" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("switches panels when a tab is clicked, keeping the other one mounted", () => {
    render(<Page methods={[FIRST, SECOND]} />);
    fireEvent.click(screen.getByRole("tab", { name: "Second method" }));

    expect(screen.getByText("SECOND PANEL")).toBeVisible();
    // Still in the document: a run in flight on the first panel survives the switch.
    expect(screen.getByText("FIRST PANEL")).not.toBeVisible();
    expect(screen.getByRole("tab", { name: "Second method" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("marks the selected tab with the accent's ink, through tokens alone", () => {
    render(<Page methods={[FIRST, SECOND]} />);
    const selected = screen.getByRole("tab", { name: "First method" });
    const other = screen.getByRole("tab", { name: "Second method" });
    // A design's accent reaches the tabs only through tokens: the ink,
    // which reads against the page, underlines the selected one.
    expect(selected).toHaveClass("border-link", "text-foreground");
    expect(other).toHaveClass("text-muted-foreground");
    const classes = [screen.getByRole("tablist"), selected, other].map((el) => el.className);
    expect(classes.join(" ")).not.toMatch(/\b(?:bg|text|border)-(?:slate|gray|zinc)-\d+/);
  });
});
