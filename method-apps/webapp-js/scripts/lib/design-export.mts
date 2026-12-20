/**
 * The check a design export passes before anything of it is written into the
 * project: the schema of `@pipelex/sdk`'s `DesignExport`, version 1, closed.
 *
 * An export is data that came over the network, about to become the app's own
 * source files, so it is read here as `unknown` and held to a closed list of
 * what a design may say: every object has exactly the members the schema names,
 * every element, attribute and class is one a page shell is made of, and nothing
 * in it can load a file, run a script or name a path. The platform checks an
 * export before keeping it too; this check does not rely on that one.
 */
import { z } from "zod";

import { callsLoadingFunction, stylesheetFault } from "./design-css.mts";

export const SHELL_IDS = [
  "desk",
  "masthead",
  "split",
  "spotlight",
  "letterhead",
  "console",
  "embed",
] as const;
export type ShellId = (typeof SHELL_IDS)[number];

/** The places a page shell leaves, and `composer`, the one its card around the form does. */
export type SlotName = "header" | "title" | "description" | "cover" | "content" | "composer";
const SLOTS: ReadonlySet<string> = new Set<SlotName>([
  "header",
  "title",
  "description",
  "cover",
  "content",
  "composer",
]);

const TAGS: ReadonlySet<string> = new Set(["div", "h1", "p"]);

/** The attributes that are present or absent; `data-app-shell` is the only one with a value. */
const MARKERS: ReadonlySet<string> = new Set([
  "data-shell-band",
  "data-shell-stage",
  "data-shell-heading",
  "data-shell-card",
  "data-shell-panel",
  "data-shell-cover",
  "data-shell-sheet",
  "data-shell-letterhead",
  "data-style-panel",
  "aria-hidden",
]);

/**
 * The characters of a Tailwind class. None of them can end the quoted attribute
 * or the template literal a class is written in.
 */
const CLASS_NAME = /^[A-Za-z0-9_\-:/@.[\]()&,%*>=#!+]+$/;

const FONT_LINK = /^https:\/\/fonts\.googleapis\.com\/css2\?[A-Za-z0-9_=&+:;@,.%-]+$/;

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

/** The most one logo may weigh, in bytes. */
export const MAX_LOGO_BYTES = 1024 * 1024;
const MAX_LAYOUTS_BYTES = 320 * 1024;
const MAX_NODES = 64;
const MAX_LEVELS = 8;
const MAX_CLASS_NAME = 2000;

export interface ShellSlot {
  slot: SlotName;
}
export interface ShellElement {
  tag: "div" | "h1" | "p";
  attrs: Record<string, string | true>;
  class_name: string;
  children: ShellNode[];
}
export type ShellNode = ShellSlot | ShellElement | null;

/** An export that is refused: what is wrong, and where in the document. */
export class DesignExportError extends Error {
  constructor(at: string, fault: string) {
    super(`${at} ${fault}`);
    this.name = "DesignExportError";
  }
}

const Logo = z.strictObject({
  uri: z.string().max(2000).startsWith("pipelex-storage://"),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  content_type: z.enum(LOGO_TYPES),
  width: z.number().positive(),
  height: z.number().positive(),
});

const Layout = z
  .strictObject({
    root: z.string().min(1),
    elements: z.record(z.string(), z.record(z.string(), z.unknown())),
  })
  .refine((layout) => Object.hasOwn(layout.elements, layout.root), "has no root element");

const Export = z.strictObject({
  schema_version: z.literal(1),
  brand_name: z
    .string()
    .min(1)
    .max(200)
    .refine((name) => name.trim() !== "", "is blank")
    .refine((name) => name.isWellFormed() && !/\p{Cc}/u.test(name), "holds a control character"),
  shell: z.strictObject({
    id: z.enum(SHELL_IDS),
    // The trees are walked by `checkTree`, which stops at its limits; a schema would recurse.
    compose: z.unknown(),
    run: z.unknown(),
    composer: z.unknown(),
  }),
  stylesheet: z.string(),
  fonts: z.array(z.string().max(2000).regex(FONT_LINK)).max(8),
  logos: z
    .strictObject({ light: Logo, dark: Logo.nullable(), tile_in_dark: z.boolean() })
    .nullable(),
  layouts: z.strictObject({ composer: Layout.nullable(), result: Layout.nullable() }).nullable(),
});

export type CheckedLogo = z.infer<typeof Logo>;
export type CheckedLayout = z.infer<typeof Layout>;

/** A design export that passed the check. */
export type CheckedDesignExport = Omit<z.infer<typeof Export>, "shell"> & {
  shell: { id: ShellId; compose: ShellElement; run: ShellElement; composer: ShellElement | null };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The members an object has beyond, or short of, those it must have. */
function memberFault(value: Record<string, unknown>, members: readonly string[]): string | null {
  for (const key of Object.keys(value)) {
    if (!members.includes(key)) return `has an unknown member ${JSON.stringify(key)}`;
  }
  for (const key of members) {
    if (!Object.hasOwn(value, key)) return `has no ${JSON.stringify(key)}`;
  }
  return null;
}

/**
 * One tree of the shell: its nodes, their number and their depth, and the places
 * it leaves, each once at most, of which `must` is there and the rest are among
 * `may`. A place the component written from the tree has no prop for would be a
 * name nothing declares.
 */
function checkTree(
  root: unknown,
  at: string,
  shell: ShellId,
  { must, may }: { must: SlotName; may: readonly SlotName[] },
): ShellElement {
  let nodes = 0;
  const slots = new Set<SlotName>();
  const refuse = (where: string, fault: string): never => {
    throw new DesignExportError(where, fault);
  };

  const visit = (value: unknown, where: string, level: number): ShellNode => {
    nodes += 1;
    if (nodes > MAX_NODES) refuse(at, `has more than ${MAX_NODES} nodes`);
    if (level > MAX_LEVELS) refuse(at, `is more than ${MAX_LEVELS} levels deep`);
    if (value === null) return null;
    if (!isRecord(value)) return refuse(where, "is not a node");

    if (Object.hasOwn(value, "slot")) {
      const fault = memberFault(value, ["slot"]);
      if (fault !== null) refuse(where, fault);
      if (typeof value.slot !== "string" || !SLOTS.has(value.slot)) {
        refuse(where, `leaves an unknown place ${JSON.stringify(value.slot)}`);
      }
      const slot = value.slot as SlotName;
      if (slot !== must && !may.includes(slot))
        refuse(where, `leaves a place for the ${slot}, which does not go there`);
      if (slots.has(slot)) refuse(where, `leaves a second place for the ${slot}`);
      slots.add(slot);
      return { slot };
    }

    const fault = memberFault(value, ["tag", "attrs", "class_name", "children"]);
    if (fault !== null) refuse(where, fault);
    const { tag, attrs, class_name: className, children } = value;
    if (typeof tag !== "string" || !TAGS.has(tag)) {
      refuse(where, `is an element a shell is not made of, ${JSON.stringify(tag)}`);
    }
    if (!isRecord(attrs)) return refuse(`${where}.attrs`, "is not an object");
    for (const [name, set] of Object.entries(attrs)) {
      const allowed = name === "data-app-shell" ? set === shell : MARKERS.has(name) && set === true;
      if (!allowed)
        refuse(where, `has an attribute a shell does not carry, ${JSON.stringify(name)}`);
    }
    if (typeof className !== "string" || className.length > MAX_CLASS_NAME) {
      return refuse(`${where}.class_name`, `is not a text of at most ${MAX_CLASS_NAME} characters`);
    }
    const classes = className.split(" ").filter((name) => name !== "");
    for (const name of classes) {
      if (!CLASS_NAME.test(name) || callsLoadingFunction(name)) {
        refuse(`${where}.class_name`, `holds ${JSON.stringify(name)}, which is not a class`);
      }
    }
    if (!Array.isArray(children)) return refuse(`${where}.children`, "is not a list");
    return {
      tag: tag as ShellElement["tag"],
      attrs: { ...attrs } as ShellElement["attrs"],
      class_name: classes.join(" "),
      children: children.map((child, index) =>
        visit(child, `${where}.children[${index}]`, level + 1),
      ),
    };
  };

  const tree = visit(root, at, 1);
  if (tree === null || "slot" in tree) return refuse(at, "is not an element");
  if (!slots.has(must)) refuse(at, `leaves no place for the ${must}`);
  return tree;
}

/**
 * Check a design export, or throw a `DesignExportError` saying what it may not
 * hold and where. What it returns is built from what was checked.
 */
export function checkDesignExport(document: unknown): CheckedDesignExport {
  const read = Export.safeParse(document);
  if (!read.success) {
    const issue = read.error.issues[0]!;
    const at = ["design_export", ...issue.path.map(String)].join(".");
    throw new DesignExportError(at, `is refused: ${issue.message}`);
  }
  const { shell, ...rest } = read.data;

  const fault = stylesheetFault(rest.stylesheet);
  if (fault !== null) throw new DesignExportError("design_export.stylesheet", fault);
  if (Buffer.byteLength(JSON.stringify(rest.layouts), "utf-8") > MAX_LAYOUTS_BYTES) {
    throw new DesignExportError("design_export.layouts", "are larger than 320 KB");
  }

  const at = "design_export.shell";
  // The Console shell is drawn with Desk's structure, and its trees say so.
  const drawn = shell.id === "console" ? "desk" : shell.id;
  const page: { must: SlotName; may: SlotName[] } = {
    must: "content",
    may: ["header", "title", "description", "cover"],
  };
  return {
    ...rest,
    shell: {
      id: shell.id,
      compose: checkTree(shell.compose, `${at}.compose`, drawn, page),
      run: checkTree(shell.run, `${at}.run`, drawn, page),
      composer:
        shell.composer === null
          ? null
          : checkTree(shell.composer, `${at}.composer`, drawn, {
              must: "composer",
              may: [],
            }),
    },
  };
}
