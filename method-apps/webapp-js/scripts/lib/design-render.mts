/**
 * What a checked design export becomes in the project: the source of
 * `src/design/Shell.tsx`, `src/design/design.ts` and the stylesheet's file.
 *
 * Nothing here takes text from the export as code. An element's name, its
 * attributes and its places come from closed lists (`design-export.mts`), and
 * every other text (a class, the brand's name, a font's link) is written through
 * `JSON.stringify`, so it can only ever be a string. Prettier lays the files out
 * afterwards, as it does the files `add-method` writes.
 */
import {
  DesignExportError,
  type CheckedDesignExport,
  type CheckedLogo,
  type LogoType,
  type ShellElement,
  type ShellNode,
  type SlotName,
} from "./design-export.mts";

/** The prop each place of the shell is filled with; the app draws no cover picture. */
const PROP_OF: Readonly<Record<SlotName, string | null>> = {
  header: "header",
  title: "title",
  description: "description",
  content: "children",
  composer: "children",
  cover: null,
};

/** A place the app leaves empty reads as an empty one, so it keeps its position. */
function emptied(node: ShellNode): ShellNode {
  return node !== null && "slot" in node && PROP_OF[node.slot] === null ? null : node;
}

function holds(node: ShellNode, slot: SlotName): boolean {
  if (node === null) return false;
  if ("slot" in node) return node.slot === slot;
  return node.children.some((child) => holds(child, slot));
}

/** Whether a shell places the app's name itself while the form is filled in. */
export function placesTitle(shell: CheckedDesignExport["shell"]): boolean {
  return holds(shell.compose, "title");
}

/** The names the component's markup reads, gathered as it is written. */
type Reads = Set<string>;

function openTag(node: ShellElement, className: string): string {
  const attrs = Object.entries(node.attrs).map(([name, value]) =>
    value === true ? name : `${name}=${JSON.stringify(value)}`,
  );
  return ["<" + node.tag, ...attrs, ...(className === "" ? [] : [className])].join(" ");
}

function element(node: ShellElement, className: string, children: readonly string[]): string {
  const open = openTag(node, className);
  const inside = children.filter((child) => child !== "").join("\n");
  return inside === "" ? `${open} />` : `${open}>\n${inside}\n</${node.tag}>`;
}

function classAttribute(className: string): string {
  return className === "" ? "" : `className=${JSON.stringify(className)}`;
}

/** One node as it stands among JSX children. */
function markup(given: ShellNode, reads: Reads): string {
  const node = emptied(given);
  if (node === null) return "";
  if ("slot" in node) {
    const prop = PROP_OF[node.slot]!;
    reads.add(prop);
    return `{${prop}}`;
  }
  return element(
    node,
    classAttribute(node.class_name),
    node.children.map((child) => markup(child, reads)),
  );
}

/** One node as an expression, for an arm of a condition. */
function expression(given: ShellNode, reads: Reads): string {
  const node = emptied(given);
  if (node === null) return "null";
  if ("slot" in node) {
    reads.add(PROP_OF[node.slot]!);
    return PROP_OF[node.slot]!;
  }
  return `(${markup(node, reads)})`;
}

/** The classes of an element that the two moments share, then each one's own, as one attribute. */
function mergedClasses(compose: string, run: string, reads: Reads): string {
  if (compose === run) return classAttribute(compose);
  reads.add("composing");
  const one = compose.split(" ").filter(Boolean);
  const other = run.split(" ").filter(Boolean);
  const shared = one.filter((name) => other.includes(name));
  const own = (names: string[]): string =>
    JSON.stringify(names.filter((name) => !shared.includes(name)).join(" "));
  const choice = `\${composing ? ${own(one)} : ${own(other)}}`;
  // No class can hold a backtick, a backslash or a `$`, so it stands in a template as it is.
  return `className={\`${[...shared, choice].join(" ")}\`}`;
}

function sameAttributes(one: ShellElement, other: ShellElement): boolean {
  const names = Object.keys(one.attrs);
  return (
    names.length === Object.keys(other.attrs).length &&
    names.every((name) => one.attrs[name] === other.attrs[name])
  );
}

/**
 * The shell's two trees as one, position by position, so that the content keeps
 * its place when a run starts and React keeps what was typed in it. A place that
 * is empty in one moment becomes a condition holding `null` there.
 */
function merged(givenCompose: ShellNode, givenRun: ShellNode, reads: Reads): string {
  const compose = emptied(givenCompose);
  const run = emptied(givenRun);
  if (compose === null && run === null) return "";
  if (compose !== null && run !== null) {
    if ("slot" in compose && "slot" in run && compose.slot === run.slot) {
      return markup(compose, reads);
    }
    if (
      "tag" in compose &&
      "tag" in run &&
      compose.tag === run.tag &&
      sameAttributes(compose, run)
    ) {
      const length = Math.max(compose.children.length, run.children.length);
      return element(
        compose,
        mergedClasses(compose.class_name, run.class_name, reads),
        Array.from({ length }, (_, at) =>
          merged(compose.children[at] ?? null, run.children[at] ?? null, reads),
        ),
      );
    }
  }
  if (holds(compose, "content") || holds(run, "content")) {
    throw new DesignExportError(
      "design_export.shell.run",
      "places the content elsewhere than design_export.shell.compose does, so a run would empty the form",
    );
  }
  reads.add("composing");
  return `{composing ? ${expression(compose, reads)} : ${expression(run, reads)}}`;
}

const PROPS = ["composing", "header", "title", "description", "children"];

/** `src/design/Shell.tsx`: the page's structure, and the frame it draws around a form. */
export function renderShell({ shell }: CheckedDesignExport): string {
  const reads: Reads = new Set();
  const page = merged(shell.compose, shell.run, reads);
  const props = PROPS.filter((name) => reads.has(name)).join(", ");
  const frame =
    shell.composer === null ? "<>{children}</>" : `(${markup(shell.composer, new Set<string>())})`;
  return `import type { ReactNode } from "react";
import type { ShellProps } from "@/lib/design";

// Written by \`npm run design\` from the design the app was published with, whose
// page shell is ${JSON.stringify(shell.id)}. It is yours to edit: the command leaves an edited file
// as it is, unless it is run with \`--overwrite\`.

/** The page's structure, drawn around the methods. */
export function Shell({ ${props} }: ShellProps) {
  return (
    ${page}
  );
}

/** The frame the shell draws around a method's form, and around nothing else. */
export function ComposerFrame({ children }: { children: ReactNode }) {
  return ${frame};
}
`;
}

const EXTENSION: Readonly<Record<LogoType, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/** The file a logo is written to, named after its theme and its type, never after its address. */
export function logoFilename(theme: "light" | "dark", logo: CheckedLogo): string {
  return `logo-${theme}.${EXTENSION[logo.content_type]}`;
}

/** The files the two designed pages are written to. */
export const FORM_LAYOUT_FILE = "form-layout.json";
export const RESULT_LAYOUT_FILE = "result-layout.json";

/** Which of an export's designed pages fit the method the project holds, and are written. */
export interface FittingLayouts {
  form: boolean;
  result: boolean;
}

/** `src/design/design.ts`: what the page reads of the design beside its shell and its stylesheet. */
export function renderDesign(
  design: CheckedDesignExport,
  methodId: string,
  fitting: FittingLayouts,
): string {
  const { logos } = design;
  const drawn = (name: string, of: CheckedLogo): string =>
    `{ src: ${name}.src, width: ${of.width}, height: ${of.height} }`;
  const logoValue =
    logos === null
      ? "null"
      : `{
    light: ${drawn("logoLight", logos.light)},
    dark: ${logos.dark === null ? "null" : drawn("logoDark", logos.dark)},
    tileInDark: ${logos.tile_in_dark},
  }`;
  // The components that draw a designed page are named beside a layout alone, so
  // an app with none never carries them.
  const imports = [
    ...(fitting.form ? ['import { DesignedForm } from "@/components/DesignedForm";'] : []),
    ...(fitting.result ? ['import { DesignedResult } from "@/components/DesignedResult";'] : []),
    'import type { AppDesign } from "@/lib/design";',
    ...(fitting.form ? [`import formLayout from "./${FORM_LAYOUT_FILE}";`] : []),
    ...(logos === null ? [] : [`import logoLight from "./${logoFilename("light", logos.light)}";`]),
    ...(logos === null || logos.dark === null
      ? []
      : [`import logoDark from "./${logoFilename("dark", logos.dark)}";`]),
    ...(fitting.result ? [`import resultLayout from "./${RESULT_LAYOUT_FILE}";`] : []),
  ];
  // The picture files' types, which `tsc` otherwise knows only after a first build.
  const types = logos === null ? "" : '/// <reference types="next/image-types/global" />\n';
  return `${types}${imports.join("\n")}

// Written by \`npm run design\` from the design the app was published with. It is
// yours to edit: the command leaves an edited file as it is, unless it is run
// with \`--overwrite\`. src/lib/design.ts says what each member does.
export const DESIGN: AppDesign | null = {
  methodId: ${JSON.stringify(methodId)},
  shell: ${JSON.stringify(design.shell.id)},
  shellPlacesTitle: ${placesTitle(design.shell)},
  brandName: ${JSON.stringify(design.brand_name)},
  logos: ${logoValue},
  fonts: ${JSON.stringify(design.fonts)},
  form: ${fitting.form ? "{ Page: DesignedForm, layout: formLayout }" : "null"},
  result: ${fitting.result ? "{ Page: DesignedResult, layout: resultLayout }" : "null"},
};
`;
}

/** `src/design/design.css`: the design's stylesheet, under a line saying where it comes from. */
export function renderStylesheet(design: CheckedDesignExport): string {
  return `/* Written by \`npm run design\` from the design the app was published with. It is yours to
 * edit: the command leaves an edited file as it is, unless it is run with \`--overwrite\`. */
${design.stylesheet}
`;
}
