// @vitest-environment node
import { describe, expect, it } from "vitest";

import { checkDesignExport } from "./design-export.mts";
import { renderDesign, renderShell } from "./design-render.mts";
import { sampleExport, sampleLogo } from "./fixtures/design/sample.mts";

const PLAIN_PAGES = { form: false, result: false };

describe("renderShell", () => {
  it("draws the two moments as one tree, so the content keeps its place when a run starts", () => {
    const source = renderShell(checkDesignExport(sampleExport()));
    expect(source.match(/\{children\}/g)).toHaveLength(2); // the page's content, then the card's
    expect(source).toContain('className={`relative flex-1 ${composing ? "-mt-20" : ""}`}');
    expect(source).toMatch(/\{composing \? \(<div data-shell-stage/);
    expect(source).toContain(
      "export function Shell({ composing, header, title, description, children }",
    );
  });

  it("refuses a run that would move the content, which would empty the form", () => {
    const design = sampleExport();
    design.shell.run.children.reverse();
    expect(() => renderShell(checkDesignExport(design))).toThrow(/would empty the form/);
  });

  it("draws no frame around the form for a shell that has none", () => {
    const design = sampleExport();
    design.shell.composer = null;
    expect(renderShell(checkDesignExport(design))).toContain("return <>{children}</>;");
  });
});

describe("renderDesign", () => {
  it("writes every text of the export as a string, whatever it holds", () => {
    const design = sampleExport();
    design.brand_name = '"; process.exit(1); //</script>`${x}`\\';
    const source = renderDesign(checkDesignExport(design), "mt_1", PLAIN_PAGES);
    expect(source).toContain(`brandName: ${JSON.stringify(design.brand_name)},`);
  });

  it("names a logo's file after its theme and type, never after its address", () => {
    const design = sampleExport();
    const light = { ...sampleLogo("a".repeat(64)), uri: "pipelex-storage://../../evil.sh" };
    design.logos = { light, dark: sampleLogo("b".repeat(64), "image/png"), tile_in_dark: false };
    const source = renderDesign(checkDesignExport(design), "mt_1", PLAIN_PAGES);
    expect(source).toContain('import logoLight from "./logo-light.svg";');
    expect(source).toContain('import logoDark from "./logo-dark.png";');
    expect(source).not.toContain("evil");
  });

  it("names a component that draws a designed page only beside a layout", () => {
    const design = checkDesignExport(sampleExport());
    expect(renderDesign(design, "mt_1", PLAIN_PAGES)).not.toContain("Designed");
    const source = renderDesign(design, "mt_1", { form: false, result: true });
    expect(source).toContain("result: { Page: DesignedResult, layout: resultLayout }");
    expect(source).not.toContain("DesignedForm");
  });
});
