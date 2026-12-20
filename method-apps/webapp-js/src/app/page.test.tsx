import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SITE } from "@/site";
import Home from "./page";

vi.mock("@/methods", () => ({
  METHODS: [{ id: "registered", label: "Registered", Component: () => <form aria-label="Form" /> }],
}));

describe("the page", () => {
  it("renders the app's registry under its own name, in whatever design it wears", () => {
    render(<Home />);
    expect(screen.getByRole("heading", { level: 1, name: SITE.title })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Form" })).toBeInTheDocument();
  });
});
