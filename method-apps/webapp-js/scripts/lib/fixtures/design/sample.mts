/**
 * A design export written for the tests: a small page shell whose two moments
 * differ, in the schema of `@pipelex/sdk`'s `DesignExport`, version 1, and in the
 * shape Pipelex Studio writes: the tokens stand in unlayered rules, which is how
 * they win over the template's own, and only the moment that fills in the form
 * places the title. Each call answers a fresh one, so a test can spoil it.
 */
export function sampleExport(): any {
  const band = (children: unknown[]) => ({
    tag: "div",
    attrs: { "data-shell-band": true },
    class_name: "bg-shell-band",
    children,
  });
  const page = (className: string, stage: unknown) => ({
    tag: "div",
    attrs: { "data-app-shell": "masthead" },
    class_name: "flex flex-1 flex-col bg-canvas",
    children: [
      band([{ slot: "header" }, stage]),
      { tag: "div", attrs: {}, class_name: className, children: [{ slot: "content" }] },
    ],
  });
  return {
    schema_version: 1,
    brand_name: "Example Press",
    shell: {
      id: "masthead",
      compose: page("relative flex-1 -mt-20", {
        tag: "div",
        attrs: { "data-shell-stage": true },
        class_name: "pb-20",
        children: [
          { tag: "h1", attrs: {}, class_name: "shell-display", children: [{ slot: "title" }] },
          { tag: "p", attrs: {}, class_name: "shell-lede", children: [{ slot: "description" }] },
        ],
      }),
      run: page("relative flex-1", {
        tag: "div",
        attrs: { "aria-hidden": true },
        class_name: "h-4",
        children: [],
      }),
      composer: {
        tag: "div",
        attrs: { "data-shell-card": true, "data-style-panel": true },
        class_name: "style-panel",
        children: [{ slot: "composer" }],
      },
    },
    stylesheet:
      "html[data-design]{--radius-control:4px;color-scheme:light;--canvas:#f4f6f9;--ink:#101828}html[data-design].dark{color-scheme:dark;--canvas:#0c121c;--ink:#e6eaf2}@layer utilities{html[data-design] .bg-canvas{background-color:var(--canvas)}@media (min-width:40rem){html[data-design] .sm\\:px-14{padding-inline:3.5rem}}}",
    fonts: ["https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;700&display=swap"],
    logos: null,
    layouts: null,
  };
}

/**
 * The sample in the Console shell, as Pipelex Studio exports one: the shell has
 * an id of its own, and its trees are Desk's, down to the name on their root.
 */
export function consoleExport(): any {
  const design = sampleExport();
  const page = {
    tag: "div",
    attrs: { "data-app-shell": "desk" },
    class_name: "flex flex-1 flex-col",
    children: [
      { slot: "header" },
      null,
      null,
      {
        tag: "div",
        attrs: {},
        class_name: "flex flex-1 flex-col",
        children: [{ slot: "content" }],
      },
    ],
  };
  design.shell = { id: "console", compose: page, run: structuredClone(page), composer: null };
  return design;
}

/** A logo of the sample, described as the export describes one. */
export function sampleLogo(sha256: string, contentType = "image/svg+xml") {
  return {
    uri: "pipelex-storage://org_example/app-designs/logo.svg",
    sha256,
    content_type: contentType,
    width: 200,
    height: 48,
  };
}

/** A designed form over the recorded receipt review's one input. */
export const FORM_LAYOUT = {
  root: "c",
  elements: {
    c: {
      type: "Composer",
      props: { headline: "Read receipts", lede: "Add them.", columns: "2", runLabel: "Read them" },
      children: ["a"],
      on: { press: [{ action: "validateForm" }, { action: "run" }] },
    },
    a: { type: "MthdsField", props: { path: "/inputs/receipts" }, children: [] },
  },
};

/** A designed result page over the recorded receipt review's list. */
export const RESULT_LAYOUT = {
  root: "page",
  elements: {
    page: {
      type: "Stack",
      props: { direction: "vertical", gap: "xl" },
      children: ["title", "list"],
    },
    title: { type: "Heading", props: { text: "Your receipts, read", level: "h1" }, children: [] },
    list: {
      type: "Stack",
      props: { direction: "vertical", gap: "lg" },
      repeat: { statePath: "/result" },
      children: ["receipt"],
    },
    receipt: { type: "Section", props: { title: { $item: "merchant" } }, children: ["total"] },
    total: {
      type: "Amount",
      props: { path: "total", label: "Total paid", size: "lg" },
      children: [],
    },
  },
};
