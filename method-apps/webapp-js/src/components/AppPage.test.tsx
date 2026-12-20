import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { AppDesign, ShellProps } from "@/lib/design";
import type { RegisteredMethod } from "@/methods";
import { SITE } from "@/site";
import { AppPage } from "./AppPage";
import { useMethodSlot, useResultTitled, useRunStarted } from "./MethodSlot";

// The app's own registry, design and shell are whatever this checkout holds, so
// each is replaced: the page is what is tested here.
vi.mock("@/methods", () => ({ METHODS: [] }));
vi.mock("@/design/design", () => ({ DESIGN: null }));
vi.mock("@/design/Shell", () => ({
  Shell: ({ composing, header, title, description, children }: ShellProps) => (
    <div data-testid="shell" data-composing={composing}>
      <div data-testid="header">{header}</div>
      {composing ? (
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      ) : null}
      {children}
    </div>
  ),
}));

/** A method whose run starts on a click, and which says whether it was handed a designed form. */
function method(id: string, catalogId?: string): RegisteredMethod {
  function Component() {
    const [started, setStarted] = useState(false);
    const { form } = useMethodSlot();
    useRunStarted(started);
    return (
      <form aria-label={id} data-designed={form !== null}>
        <input aria-label={`${id} text`} />
        <button type="button" onClick={() => setStarted((was) => !was)}>
          {`Run ${id}`}
        </button>
      </form>
    );
  }
  return { id, label: id, Component, ...(catalogId === undefined ? {} : { catalogId }) };
}
const FIRST = method("first", "mt_one@3");
const SECOND = method("second", "mt_two");

const DESIGN: AppDesign = {
  methodId: "mt_one",
  shell: "masthead",
  shellPlacesTitle: true,
  brandName: "Acme",
  logos: null,
  fonts: [],
  form: { Page: () => null, layout: {} },
  result: null,
};

/** A method whose run has ended in a designed result page, until it is cleared. */
function Finished() {
  const [done, setDone] = useState(true);
  useRunStarted(done);
  return (
    <>
      {done && <Result />}
      <button onClick={() => setDone(false)}>Clear</button>
    </>
  );
}
function Result() {
  useResultTitled();
  return <h1>Your result</h1>;
}

const composing = () => screen.getByTestId("shell").dataset.composing;

describe("AppPage", () => {
  it("shows the template's plain page in an app that wears no design: no band, no credit", () => {
    render(<AppPage methods={[FIRST]} />);
    expect(screen.getByRole("heading", { level: 1, name: SITE.title })).toBeVisible();
    expect(screen.getByRole("form", { name: "first" })).toBeInTheDocument();
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Made with Pipelex/ })).not.toBeInTheDocument();
  });

  it("puts the organization's band above the methods' tabs, in the shell's header", () => {
    render(<AppPage design={DESIGN} methods={[FIRST, SECOND]} />);
    const header = screen.getByTestId("header");
    const band = screen.getByRole("banner");
    const tabs = screen.getByRole("tablist");
    expect(header).toContainElement(band);
    expect(header).toContainElement(tabs);
    expect(band.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("has no band in an embed, which lies on someone else's page", () => {
    render(<AppPage design={{ ...DESIGN, shell: "embed" }} methods={[FIRST]} />);
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
  });

  it("tells the shell when a run starts, keeping what was typed in the form", () => {
    render(<AppPage design={DESIGN} methods={[FIRST]} />);
    const field = screen.getByRole("textbox", { name: "first text" });
    fireEvent.change(field, { target: { value: "typed" } });
    expect(composing()).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Run first" }));
    expect(composing()).toBe("false");
    expect(screen.getByRole("textbox", { name: "first text" })).toBe(field);
    expect(field).toHaveValue("typed");
    // The shell's heading is gone, and the page keeps one for assistive technology.
    expect(screen.getByRole("heading", { level: 1, name: SITE.title })).toHaveClass("sr-only");

    fireEvent.click(screen.getByRole("button", { name: "Run first" }));
    expect(composing()).toBe("true");
  });

  it.each([true, false])(
    "leaves the page's one main heading to a designed result page (shell places the name: %s)",
    (shellPlacesTitle) => {
      const finished: RegisteredMethod = { id: "first", label: "First", Component: Finished };
      render(<AppPage design={{ ...DESIGN, shellPlacesTitle }} methods={[finished]} />);
      const inMain = () =>
        [...screen.getByRole("main").querySelectorAll("h1")].map((heading) => heading.textContent);
      expect(inMain()).toEqual(["Your result"]);
      expect(screen.getByRole("main")).toHaveTextContent(SITE.title);
      fireEvent.click(screen.getByRole("button", { name: "Clear" }));
      expect(inMain()).toEqual(shellPlacesTitle ? [] : [SITE.title]);
    },
  );

  it("draws the shell for the method on screen, not for one running behind another tab", () => {
    render(<AppPage design={DESIGN} methods={[FIRST, SECOND]} />);
    fireEvent.click(screen.getByRole("button", { name: "Run first" }));
    expect(composing()).toBe("false");
    fireEvent.click(screen.getByRole("tab", { name: "second" }));
    expect(composing()).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "first" }));
    expect(composing()).toBe("false");
  });

  it("shows the name above the form when the shell leaves no place for it", () => {
    render(<AppPage design={{ ...DESIGN, shellPlacesTitle: false }} methods={[FIRST]} />);
    const main = screen.getByRole("main");
    const headings = screen.getAllByRole("heading", { level: 1, name: SITE.title });
    expect(main).toContainElement(headings.at(-1)!);
    expect(main).toHaveTextContent(SITE.description);
  });

  it("hands the designed pages to the method the design was published with, and to no other", () => {
    render(<AppPage design={DESIGN} methods={[FIRST, SECOND]} />);
    expect(document.querySelector("form[aria-label=first]")).toHaveAttribute(
      "data-designed",
      "true",
    );
    expect(document.querySelector("form[aria-label=second]")).toHaveAttribute(
      "data-designed",
      "false",
    );
  });

  it("credits Pipelex at the end of the page, opening pipelex.com in a new tab", () => {
    render(<AppPage design={DESIGN} methods={[FIRST]} />);
    const credit = screen.getByRole("link", { name: "Made with Pipelex (opens in a new tab)" });
    expect(credit).toHaveAttribute("href", "https://pipelex.com");
    expect(credit).toHaveAttribute("target", "_blank");
    expect(credit.getAttribute("rel")?.split(" ")).toContain("noopener");
    expect(screen.getByRole("main")).toContainElement(credit);
    expect(credit.closest("footer")).toHaveClass("text-muted-foreground");
  });
});
