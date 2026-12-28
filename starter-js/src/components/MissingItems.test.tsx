import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MissingItems } from "./MissingItems";

const FAILED = {
  _absent: true,
  variable_name: "claim",
  kind: "failed",
  reason: "The page is unreadable.",
};
const SKIPPED = {
  _absent: true,
  variable_name: "claim",
  kind: "skipped",
  reason: "Its input was missing.",
  upstream: { variable_name: "page", kind: "not_attempted", reason: "The batch stopped." },
};

describe("MissingItems", () => {
  it("names each missing item by its place, with the reason it started from", () => {
    render(<MissingItems value={[{ text: "a" }, FAILED, { text: "c" }, SKIPPED]} />);

    expect(screen.getByText("2 of 4 items could not be produced.")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Item 2: The page is unreadable.",
      "Item 4: The batch stopped.",
    ]);
  });

  it.each([[[{ text: "a" }]], [{ text: "a" }], [{ items: [FAILED] }], ["plain"], [null]])(
    "renders nothing for a result with no gap: %j",
    (value) => {
      const { container } = render(<MissingItems value={value} />);
      expect(container).toBeEmptyDOMElement();
    },
  );
});
