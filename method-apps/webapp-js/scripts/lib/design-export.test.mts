// @vitest-environment node
//
// The export is data from outside that becomes the app's own source, so each
// case here is one a hostile or a broken export could be.
import { describe, expect, it } from "vitest";

import { checkDesignExport, DesignExportError } from "./design-export.mts";
import {
  consoleExport,
  FORM_LAYOUT,
  RESULT_LAYOUT,
  sampleExport,
  sampleLogo,
} from "./fixtures/design/sample.mts";

const SHA = "a".repeat(64);

/** The sample with one thing done to it. */
function spoiled(spoil: (design: any) => void): unknown {
  const design = sampleExport();
  spoil(design);
  return design;
}

describe("checkDesignExport", () => {
  it("accepts a whole export", () => {
    const design = sampleExport();
    design.logos = { light: sampleLogo(SHA), dark: null, tile_in_dark: true };
    design.layouts = { composer: FORM_LAYOUT, result: RESULT_LAYOUT };
    expect(checkDesignExport(design)).toMatchObject({
      brand_name: "Example Press",
      shell: { id: "masthead" },
    });
  });

  it("has a sample in the producer's shape: its tokens outside any layer, and a title in one moment", () => {
    const { stylesheet, shell } = sampleExport();
    expect(stylesheet.startsWith("html[data-design]{--")).toBe(true);
    expect(stylesheet.slice(stylesheet.indexOf("@layer"))).not.toContain("--canvas:");
    expect(JSON.stringify(shell.compose)).toContain('"slot":"title"');
    expect(JSON.stringify(shell.run)).not.toContain('"slot":"title"');
  });

  it("accepts the Console shell, whose trees are Desk's, and no other shell's trees", () => {
    expect(checkDesignExport(consoleExport()).shell.id).toBe("console");
    const design = consoleExport();
    design.shell.compose.attrs["data-app-shell"] = "masthead";
    expect(() => checkDesignExport(design)).toThrow(DesignExportError);
  });

  it.each([
    ["nothing", () => null],
    ["another version", () => spoiled((d) => (d.schema_version = 2))],
    ["an unknown member", () => spoiled((d) => (d.script = "x"))],
    ["a missing member", () => spoiled((d) => delete d.fonts)],
    ["an unknown shell", () => spoiled((d) => (d.shell.id = "../../evil"))],
    ["a blank name", () => spoiled((d) => (d.brand_name = "  "))],
    ["a name with a line break", () => spoiled((d) => (d.brand_name = "a\nb"))],
    ["a font from elsewhere", () => spoiled((d) => (d.fonts = ["https://example.com/css2?a=b"]))],
    [
      "a font behind Google's name",
      () => spoiled((d) => (d.fonts = ["https://fonts.googleapis.com@example.com/css2?a=b"])),
    ],
    [
      "a font link holding a quote",
      () => spoiled((d) => (d.fonts = ['https://fonts.googleapis.com/css2?a="onload='])),
    ],
    [
      "a logo from the web",
      () =>
        spoiled(
          (d) =>
            (d.logos = {
              light: { ...sampleLogo(SHA), uri: "https://example.com/a.svg" },
              dark: null,
              tile_in_dark: false,
            }),
        ),
    ],
    [
      "a logo that is a page",
      () =>
        spoiled(
          (d) =>
            (d.logos = { light: sampleLogo(SHA, "text/html"), dark: null, tile_in_dark: false }),
        ),
    ],
    [
      "a logo with no digest",
      () =>
        spoiled((d) => (d.logos = { light: sampleLogo("no"), dark: null, tile_in_dark: false })),
    ],
    ["a stylesheet that loads", () => spoiled((d) => (d.stylesheet = ".a{b:url(x)}"))],
    ["a script element", () => spoiled((d) => (d.shell.compose.children[0].tag = "script"))],
    ["a handler", () => spoiled((d) => (d.shell.compose.attrs.onclick = "alert(1)"))],
    ["an attribute's value", () => spoiled((d) => (d.shell.compose.attrs["aria-hidden"] = "x"))],
    ["a prototype attribute", () => spoiled((d) => (d.shell.compose.attrs.constructor = true))],
    ["a text child", () => spoiled((d) => d.shell.compose.children.push("{alert(1)}"))],
    ["an unknown place", () => spoiled((d) => d.shell.compose.children.push({ slot: "footer" }))],
    ["a place twice", () => spoiled((d) => d.shell.compose.children.push({ slot: "content" }))],
    ["no place for the content", () => spoiled((d) => d.shell.run.children.pop())],
    [
      "the form's card in the page",
      () => spoiled((d) => d.shell.run.children.push({ slot: "composer" })),
    ],
    ...["header", "title", "description", "cover", "content"].map(
      (slot): [string, () => unknown] => [
        `the page's ${slot} in the form's card`,
        () => spoiled((d) => d.shell.composer.children.push({ slot })),
      ],
    ),
    ["a card without the form", () => spoiled((d) => (d.shell.composer.children = []))],
    [
      "a class ending its attribute",
      () => spoiled((d) => (d.shell.compose.class_name = 'a" onclick="b')),
    ],
    ["a class ending a template", () => spoiled((d) => (d.shell.compose.class_name = "a`"))],
    ["a class opening an expression", () => spoiled((d) => (d.shell.compose.class_name = "${a}"))],
    ["a class that loads", () => spoiled((d) => (d.shell.compose.class_name = "bg-[url(/a)]"))],
    [
      "a layout with no root",
      () => spoiled((d) => (d.layouts = { composer: { root: "x", elements: {} }, result: null })),
    ],
    [
      "a layout named after the prototype",
      () =>
        spoiled(
          (d) => (d.layouts = { composer: { root: "constructor", elements: {} }, result: null }),
        ),
    ],
    [
      "layouts too large",
      () =>
        spoiled(
          (d) =>
            (d.layouts = {
              composer: { root: "a", elements: { a: { text: "x".repeat(330_000) } } },
              result: null,
            }),
        ),
    ],
  ])("refuses %s", (_, document) => {
    expect(() => checkDesignExport(document())).toThrow(DesignExportError);
  });

  it("stops at a tree too deep or too large rather than walking it", () => {
    const deep = sampleExport();
    let node = deep.shell.compose;
    for (let level = 0; level < 10_000; level += 1) {
      const child = { tag: "div", attrs: {}, class_name: "", children: [] };
      node.children.push(child);
      node = child;
    }
    expect(() => checkDesignExport(deep)).toThrow(/levels deep/);

    const wide = sampleExport();
    for (let at = 0; at < 100; at += 1) wide.shell.run.children.push(null);
    expect(() => checkDesignExport(wide)).toThrow(/more than 64 nodes/);
  });

  it("says where the fault is", () => {
    const design = sampleExport();
    design.shell.run.children[1].tag = "iframe";
    expect(() => checkDesignExport(design)).toThrow(
      'design_export.shell.run.children[1] is an element a shell is not made of, "iframe"',
    );
  });
});
