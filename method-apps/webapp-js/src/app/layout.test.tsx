import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDesign } from "@/lib/design";

const worn = vi.hoisted(() => ({ DESIGN: null as AppDesign | null }));
vi.mock("@/design/design", () => ({
  get DESIGN() {
    return worn.DESIGN;
  },
}));
vi.mock("@/components/ResultEnv", () => ({
  ResultEnv: ({ children }: { children: React.ReactNode }) => children,
}));

const { default: RootLayout } = await import("./layout");
const html = () => renderToStaticMarkup(<RootLayout>page</RootLayout>);

const FONT = "https://fonts.googleapis.com/css2?family=Inter&display=swap";
const DESIGN: AppDesign = {
  methodId: "mt_one",
  shell: "desk",
  shellPlacesTitle: false,
  brandName: "Acme",
  logos: null,
  fonts: [FONT],
  form: null,
  result: null,
};

describe("the root layout", () => {
  beforeEach(() => {
    worn.DESIGN = null;
  });

  it("marks nothing and sets no theme in an app that wears no design", () => {
    expect(html()).toMatch(/^<html lang="en"><head><\/head><body/);
    expect(html()).not.toContain("prefers-color-scheme");
  });

  it("marks the document for the design's stylesheet, and links its fonts", () => {
    worn.DESIGN = DESIGN;
    expect(html()).toContain('<html lang="en" data-design="">');
    expect(html()).toContain(`href="${FONT.replace("&", "&amp;")}"`);
  });

  it("sets the device's theme in the head, before the page is drawn", () => {
    worn.DESIGN = DESIGN;
    const page = html();
    const script = page.indexOf("prefers-color-scheme: dark");
    expect(script).toBeGreaterThan(-1);
    expect(script).toBeLessThan(page.indexOf("<body"));
  });
});
