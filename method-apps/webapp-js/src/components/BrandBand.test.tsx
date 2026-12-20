import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrandBand } from "./BrandBand";

const LIGHT = { src: "/light.svg", width: 400, height: 100 };
const DARK = { src: "/dark.svg", width: 400, height: 100 };

describe("BrandBand", () => {
  it("is the page's banner, with the logo named after the organization", () => {
    render(<BrandBand brandName="Acme" logos={{ light: LIGHT, dark: null, tileInDark: false }} />);
    const banner = screen.getByRole("banner");
    const logo = screen.getByRole("img", { name: "Acme" });
    expect(banner).toContainElement(logo);
    // How a design's stylesheet knows the band, to lay it on a shell's own.
    expect(banner).toHaveAttribute("data-brand-band");
    expect(logo).toHaveAttribute("src", "/light.svg");
    // The box is sized from the recorded shape, so the band does not shift on load.
    expect(logo).toHaveAttribute("width", "400");
    expect(logo).toHaveAttribute("height", "100");
    expect(logo).not.toHaveClass("dark:hidden");
  });

  it("gives the dark theme its own logo when there is one", () => {
    render(<BrandBand brandName="Acme" logos={{ light: LIGHT, dark: DARK, tileInDark: false }} />);
    const [light, dark] = screen.getAllByRole("img", { name: "Acme" });
    expect(light).toHaveClass("block", "dark:hidden");
    expect(dark).toHaveClass("hidden", "dark:block");
    expect(dark).toHaveAttribute("src", "/dark.svg");
  });

  it("sets the name as a one-line wordmark when there is no logo", () => {
    render(<BrandBand brandName="A very long organization name" logos={null} />);
    expect(screen.getByText("A very long organization name")).toHaveClass("truncate", "text-lg");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("puts the logo on a white tile in the dark theme only when asked", () => {
    const logos = { light: LIGHT, dark: null, tileInDark: true };
    const { rerender } = render(<BrandBand brandName="Acme" logos={logos} />);
    const tile = () => screen.getByRole("img", { name: "Acme" }).parentElement!;
    expect(tile()).toHaveClass("dark:bg-white", "dark:rounded", "dark:p-1.5");
    // Never in light: the tile is a dark-variant class alone.
    expect(tile().className).not.toMatch(/(?:^|\s)bg-white/);

    rerender(<BrandBand brandName="Acme" logos={{ ...logos, tileInDark: false }} />);
    expect(tile().className).not.toContain("bg-white");
  });

  it("paints the band with the header tokens", () => {
    render(<BrandBand brandName="Acme" logos={null} />);
    expect(screen.getByRole("banner")).toHaveClass("bg-app-header", "text-app-header-foreground");
  });
});
