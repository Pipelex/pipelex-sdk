import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

/**
 * The stylesheet is the one artifact in this repo whose failures are silent.
 * `tsc` never reads a `.css`, ESLint has no CSS processor, and Prettier only
 * reformats — so every hazard `globals.css` documents in prose (the
 * `hsl(hsl(…))` trap, the purged `@source`, a token dropped from the mirror)
 * ships through a green `make all`. Under Tailwind 3 the token mirror at least
 * lived in a typechecked `tailwind.config.ts`; in v4 it is CSS, and nothing
 * checks CSS but this file.
 *
 * These assertions read the emitted **declarations**, never class-name
 * substrings. That distinction is the point: v4 scans the whole repo including
 * Markdown, so this repo's own docs — which quote `field-sizing-content`,
 * `outline-hidden` and friends while explaining them — mint those very classes
 * into the bundle. A check that greps for a class name therefore passes whether
 * or not the kernel's bundle was scanned at all.
 */

const ENTRY = path.resolve(process.cwd(), "src/app/globals.css");
const SOURCE = fs.readFileSync(ENTRY, "utf8");

/** Compile exactly as the app does — same plugin, same entry path, so v4's
 *  automatic source detection resolves from the same directory. */
async function build(css: string): Promise<string> {
  const result = await postcss([tailwind()]).process(css, { from: ENTRY });
  return result.css;
}

/** The stylesheet with its `@source` directives removed — what a consumer who
 *  drops the line, or a future edit that loses it, would actually ship. */
function withoutSource(css: string): string {
  return css
    .split("\n")
    .filter((line) => !line.startsWith("@source"))
    .join("\n");
}

/** Every selector the build emits, so two builds can be compared as sets. */
function selectors(css: string): Set<string> {
  const matches = css.match(/^\s*([.:[][^{\n]*)\{/gm) ?? [];
  return new Set(matches.map((m) => m.trim().replace(/\s*\{$/, "")));
}

/** The hex tokens one theme's rules set in `globals.css`, the later rule winning. */
function tokensOf(selector: ":root" | ".dark"): Record<string, string> {
  const tokens: Record<string, string> = {};
  postcss.parse(SOURCE).walkRules(selector, (rule) => {
    rule.walkDecls(/^--/, (decl) => {
      tokens[decl.prop] = decl.value;
    });
  });
  return tokens;
}

/** The WCAG 2 contrast of two tokens, which must both be `#rrggbb`. */
function contrastOf(tokens: Record<string, string>, text: string, fill: string): number {
  const luminance = (name: string) => {
    const hex = tokens[name]?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/);
    if (!hex) throw new Error(`${name} is not a hex colour`);
    const [r, g, b] = hex.slice(1).map((channel) => {
      const value = parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(text), luminance(fill)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

describe("globals.css", () => {
  it("maps every shadcn token as a bare var(), never re-wrapped in hsl()", async () => {
    const css = await build(SOURCE);

    // Since @pipelex/mthds-form 0.8.0 each token holds a whole colour, so the
    // v3-era `hsl(var(--border))` wrapper would emit `hsl(hsl(…))` — not a
    // colour. The browser discards the declaration and the element goes
    // transparent, with nothing logged and the build still green.
    expect(css).not.toMatch(/hsl\(\s*var\(--/);
    expect(css).toMatch(/\.border-border\s*\{\s*border-color:\s*var\(--border\)/);
    expect(css).toMatch(/\.bg-card\s*\{\s*background-color:\s*var\(--card\)/);
  });

  it("emits a utility for every semantic token the kernel's controls use", async () => {
    const css = await build(SOURCE);

    // The `@theme inline` block mirrors the kernel's own token contract. A
    // token dropped from it is not an error — it is a class Tailwind simply
    // does not know, so the control renders unstyled in that one respect.
    const required: ReadonlyArray<[string, string]> = [
      ["border-border", "border-color"],
      ["border-input", "border-color"],
      ["border-destructive", "border-color"],
      ["bg-background", "background-color"],
      ["bg-card", "background-color"],
      ["bg-input", "background-color"],
      ["bg-muted", "background-color"],
      ["bg-popover", "background-color"],
      ["bg-primary", "background-color"],
      ["bg-accent", "background-color"],
      ["text-foreground", "color"],
      ["text-muted-foreground", "color"],
      ["text-popover-foreground", "color"],
      ["text-accent-foreground", "color"],
      ["text-destructive", "color"],
      ["text-primary", "color"],
    ];
    const missing = required.filter(
      ([cls, prop]) => !new RegExp(`\\.${cls}\\s*\\{\\s*${prop}:`).test(css),
    );
    expect(missing.map(([cls]) => cls)).toEqual([]);

    // The radius half of the mirror, which the retired config carried under a
    // separate `theme.extend.borderRadius` key.
    // A design's own control radius comes first, and the kernel's arithmetic
    // on `--radius` stands without one.
    expect(css).toMatch(
      /\.rounded-md\s*\{\s*border-radius:\s*var\(--radius-control,\s*calc\(var\(--radius\) - 2px\)\)/,
    );
    expect(css).toMatch(
      /\.rounded-sm\s*\{\s*border-radius:\s*var\(--radius-control,\s*calc\(var\(--radius\) - 4px\)\)/,
    );
    expect(css).toMatch(/\.rounded-lg\s*\{\s*border-radius:\s*var\(--radius\)/);
  });

  it("emits the brand utilities the band, the tabs and the run status paint with", async () => {
    const css = await build(SOURCE);

    // A design's colours reach the app's own chrome only through these. A mapping
    // dropped from the `@theme inline` block is a class Tailwind does not
    // know, and the band or the run status would render uncoloured.
    const required: ReadonlyArray<[string, string]> = [
      ["bg-app-header", "background-color"],
      ["text-app-header-foreground", "color"],
      ["bg-selected", "background-color"],
      ["text-link", "color"],
      ["border-link", "border-color"],
      ["border-t-link", "border-top-color"],
      ["bg-primary", "background-color"],
      ["text-primary-foreground", "color"],
    ];
    const missing = required.filter(
      ([cls, prop]) => !new RegExp(`\\.${cls}\\s*\\{\\s*${prop}:`).test(css),
    );
    expect(missing.map(([cls]) => cls)).toEqual([]);
  });

  it("falls each of a design's tokens back to what the plain look shows", async () => {
    const css = await build(SOURCE);

    // Only a design defines these tokens, so an app that wears none reads the
    // fallbacks: the button colour for the ink, the neutral muted fill for the
    // selected fill, the page for the band.
    expect(css).toMatch(/\.border-link\s*\{\s*border-color:\s*var\(--link,\s*var\(--primary\)\)/);
    expect(css).toMatch(/\.text-link\s*\{\s*color:\s*var\(--link,\s*var\(--primary\)\)/);
    // A plain fallback, so no browser is handed the `color-mix()`-less
    // fallback Tailwind writes: the button colour, solid, under its own ink.
    expect(css).toMatch(
      /\.bg-selected\s*\{\s*background-color:\s*var\(--selected,\s*var\(--muted\)\);\s*\}/,
    );
    expect(css).toMatch(
      /\.bg-app-header\s*\{\s*background-color:\s*var\(--app-header,\s*var\(--page\)\)/,
    );
  });

  it("emits the utilities the app's own panels paint with", async () => {
    const css = await build(SOURCE);
    const required: ReadonlyArray<[string, string]> = [
      ["text-ink", "color"],
      ["text-ink-muted", "color"],
      ["bg-surface", "background-color"],
      ["bg-subtle", "background-color"],
      ["text-danger", "color"],
      ["bg-danger-subtle", "background-color"],
      ["text-warning", "color"],
      ["bg-warning-subtle", "background-color"],
      ["text-doc-link", "color"],
    ];
    const missing = required.filter(
      // The panel's own token and nothing before it: the contrast below is checked on that one.
      ([cls, prop]) =>
        !new RegExp(
          `\\.${cls}\\s*\\{\\s*${prop}:\\s*var\\(--${cls.replace(/^(?:text|bg)-/, "")}\\)`,
        ).test(css),
    );
    expect(missing.map(([cls]) => cls)).toEqual([]);
  });

  it.each([":root", ".dark"] as const)(
    "keeps every panel text readable on the fills it is drawn on, under %s",
    (theme) => {
      const tokens = tokensOf(theme);
      const pairs: ReadonlyArray<[string, readonly string[]]> = [
        ["--ink", ["--page", "--surface", "--subtle"]],
        ["--ink-muted", ["--page", "--surface", "--subtle"]],
        ["--danger", ["--danger-subtle", "--surface"]],
        ["--warning", ["--warning-subtle", "--surface"]],
        ["--doc-link", ["--surface"]],
      ];
      const unreadable = pairs.flatMap(([text, fills]) =>
        fills
          .filter((fill) => contrastOf(tokens, text, fill) < 4.5)
          .map((fill) => `${text} on ${fill}`),
      );
      expect(unreadable).toEqual([]);
    },
  );

  it("writes the timeline's running pill in the panels' ink, never in the accent", async () => {
    const css = await build(SOURCE);
    expect(css).toMatch(
      /\.mthds-run-timeline \.mthds-run-timeline-pill\s*\{\s*color:\s*var\(--ink\)/,
    );
    // The package names those classes, so a release that renames them shows here.
    const packageCss = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "node_modules/@pipelex/mthds-ui/dist/timeline/react/RunTimeline.css",
      ),
      "utf8",
    );
    expect(packageCss).toMatch(
      /^\.mthds-run-timeline-pill\s*\{[^}]*color:\s*var\(--color-accent\)/m,
    );
  });

  it("paints the page with the page token, which .dark redefines", async () => {
    const css = await build(SOURCE);
    expect(css).toMatch(
      /html,\s*body\s*\{\s*background-color:\s*var\(--page\);\s*color:\s*var\(--page-foreground\)/,
    );
    expect(css).toMatch(/\.dark\s*\{\s*--page:\s*#09090b;/);
  });

  it("has the browser draw its own parts in the theme of an app that wears a design", async () => {
    const css = await build(SOURCE);
    expect(css).toMatch(/html\[data-design\]\s*\{\s*color-scheme:\s*light;/);
    expect(css).toMatch(/html\[data-design\]\.dark\s*\{\s*color-scheme:\s*dark;/);
  });

  it("scans the form kernel's bundle, which only the @source directive reaches", async () => {
    const [withSource, withoutIt] = await Promise.all([
      build(SOURCE),
      build(withoutSource(SOURCE)),
    ]);

    const before = selectors(withoutIt);
    const gained = [...selectors(withSource)].filter((s) => !before.has(s));

    // Losing `@source` purges the controls' own utilities and nothing else —
    // the form still renders, which is why this fails silently in a browser.
    //
    // The assertion is the SIZE of the gained set, deliberately, and not the
    // presence of any particular class. Naming classes does not work here: v4
    // scans Markdown, so every class name this repo's docs quote while
    // explaining it is minted into both builds — `field-sizing-content` and
    // even the `(--radix-…)` variable form among them, which is why the
    // stylesheet-diff check in `docs/input-form.md` compares sizes rather than
    // grepping for names. Prose can mint a handful of classes; it cannot mint
    // the kernel's whole control set.
    expect(gained.length).toBeGreaterThan(100);
    expect(withSource.length).toBeGreaterThan(withoutIt.length * 1.5);

    // A smoke check that what arrives is in fact the controls' own vocabulary.
    expect(withSource).toMatch(/--radix-select-content-available-height/);
    expect(withSource).toMatch(/field-sizing:\s*content/);
  });

  it("keeps the animation utilities the kernel's popovers depend on", async () => {
    const css = await build(SOURCE);

    // These come from `@import "tw-animate-css"`, which replaced the v3
    // `tailwindcss-animate` plugin. Dropping the import costs the select
    // popover and the tooltip their enter/exit transitions, nothing louder.
    for (const cls of ["animate-in", "animate-out", "fade-in-0", "zoom-in-95"]) {
      expect(css).toContain(cls);
    }
  });
});
