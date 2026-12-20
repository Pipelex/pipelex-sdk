/**
 * The design export of a method's app: the design a method app was last published with, as data, its
 * compiled stylesheet, its page shell as trees of elements and named slots, its name, logos and
 * fonts, and its designed pages. `getMethodAppDesignExport` reads it on `GET
 * /v1/methods/{id}/app/design-export`. See `docs/method-app-design-export.md`.
 */

import { isPlainObject } from "./records.js";

/** What the read of a method app's design export found — the discriminant of `MethodAppDesignExport`. */
export type MethodAppDesignExportStatus = "available" | "no_app" | "not_exported";

/** The elements a shell of schema version 1 is made of. */
export type DesignExportTag = "div" | "h1" | "p";

/** The places of a shell of schema version 1: the page's parts and, in the form's card alone, `composer`. */
export type DesignExportSlotName =
  "header" | "title" | "description" | "cover" | "content" | "composer";

/** A place of a shell that the page fills. */
export interface DesignExportSlot {
  /** Which part of the page goes there, a `DesignExportSlotName` in schema version 1. */
  slot: DesignExportSlotName | (string & {});
}

/** An element of a shell, with its classes and what it holds. */
export interface DesignExportElement {
  /** The element's name, a `DesignExportTag` in schema version 1. */
  tag: DesignExportTag | (string & {});
  /** Its attributes: `data-app-shell`, whose value is the shell's id, and the shell's markers, each `true`. */
  attrs: Record<string, string | true>;
  /** Its classes, separated by spaces: Tailwind's, and those the export's stylesheet defines. */
  class_name: string;
  /** What it holds, in order. */
  children: DesignExportNode[];
}

/**
 * A node of a shell's tree: an element, which has a `tag`, a place the page fills, which has a
 * `slot`, or `null`, an empty place kept so that its neighbours never change position.
 */
export type DesignExportNode = DesignExportElement | DesignExportSlot | null;

/** The one page shell the method app wears. */
export interface DesignExportShell {
  /**
   * The shell's id: `desk`, `masthead`, `split`, `spotlight`, `letterhead`, `console` or `embed`
   * in schema version 1.
   */
  id: string;
  /** The page while the person fills in the form. */
  compose: DesignExportElement;
  /** The page from the moment a run starts: while it runs, then its result or its failure. */
  run: DesignExportElement;
  /** The card the shell draws around the form; `null` when it draws none. */
  composer: DesignExportElement | null;
}

/** A logo of a design export: the export's own copy, described from its bytes. */
export interface DesignExportLogo {
  /**
   * The copy's `pipelex-storage://` address, which is opaque. `fetchArtifact` reads its bytes, and
   * `resolveStorageUrl` turns it into a short-lived link to them. The next publish erases the copy.
   */
  uri: string;
  /** The SHA-256 of its bytes, 64 lower-case hexadecimal digits. */
  sha256: string;
  /** The type read from its bytes: `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml`. */
  content_type: string;
  /** Its width in pixels, which may be fractional for an SVG. */
  width: number;
  /** Its height in pixels, which may be fractional for an SVG. */
  height: number;
}

/** The logos of a design export. */
export interface DesignExportLogos {
  /** The logo of the light theme. */
  light: DesignExportLogo;
  /** The logo of the dark theme; `null` when the light one serves both. */
  dark: DesignExportLogo | null;
  /** Whether the logo stands on a white tile in the dark theme. */
  tile_in_dark: boolean;
}

/**
 * A designed page, as the specification the public form renderer reads. The platform checks only
 * its shape, so check it against the method it is drawn for.
 */
export interface DesignExportLayout {
  /** The key, in `elements`, of the element the page starts from. */
  root: string;
  /** The page's elements by key, as the renderer's catalog defines them. */
  elements: Record<string, Record<string, unknown>>;
}

/** The designed pages of a method app. */
export interface DesignExportLayouts {
  /** The designed form; `null` for the plain one. */
  composer: DesignExportLayout | null;
  /** The designed result; `null` for the plain one. */
  result: DesignExportLayout | null;
}

/**
 * The design a method app was last published with, as data and never as code, in schema version 1.
 * `isDesignExport` tells it from an `UnknownDesignExport`.
 */
export interface DesignExport {
  /** The version of the schema the document follows. */
  schema_version: 1;
  /** What the header band shows without a logo, and a logo's alternative text. */
  brand_name: string;
  /** The page shell the method app wears. */
  shell: DesignExportShell;
  /** The design compiled to CSS for both themes, with the classes of its shell. */
  stylesheet: string;
  /** The Google Fonts stylesheets the page links to. */
  fonts: string[];
  /** The logos; `null` when the header band shows the name. */
  logos: DesignExportLogos | null;
  /** The designed pages; `null` when there are none. */
  layouts: DesignExportLayouts | null;
}

/**
 * A design export in a schema version this SDK does not type. The platform serves a document as it
 * was stored, whatever its version, so a newer schema is an answer to read and not a failure: say
 * that a newer release is needed, or read the members yourself.
 */
export interface UnknownDesignExport {
  /** The version of the schema the document follows, never `1`. */
  schema_version: number;
  [member: string]: unknown;
}

/**
 * Whether `document` is of schema version 1, narrowing it to `DesignExport`. It proves the version
 * and not the shape: it reads `schema_version` alone, and the client checks no other member of the
 * document, so a program that does not trust the platform's own checks makes its own.
 */
export function isDesignExport(
  document: DesignExport | UnknownDesignExport,
): document is DesignExport {
  return document.schema_version === 1;
}

/** The method's app was published with its design exported, and `design_export` is that export. */
export interface MethodAppDesignExportAvailable {
  status: "available";
  /** The method. */
  method_id: string;
  /** The method's app. */
  app_id: string;
  /** The version of the method the export was published with. */
  method_version: number;
  /** When it was published, ISO 8601 in UTC. */
  published_at: string;
  /** The export: a `DesignExport` in schema version 1, an `UnknownDesignExport` in any other. */
  design_export: DesignExport | UnknownDesignExport;
}

/** The method has no app, so there is no design to read. */
export interface MethodAppDesignExportNoApp {
  status: "no_app";
  /** The method. */
  method_id: string;
  app_id: null;
  method_version: null;
  published_at: null;
  design_export: null;
}

/**
 * The method's app was last published without its design, or was created and never published since:
 * publishing it again from the Studio exports its design.
 */
export interface MethodAppDesignExportNotExported {
  status: "not_exported";
  /** The method. */
  method_id: string;
  /** The method's app. */
  app_id: string;
  method_version: null;
  published_at: null;
  design_export: null;
}

/**
 * The answer of `getMethodAppDesignExport`, a `200` discriminated on `status`. A method with no app,
 * or an app published without its design, is an answer and not an error: branch on `status`, never
 * on the HTTP status.
 */
export type MethodAppDesignExport =
  MethodAppDesignExportAvailable | MethodAppDesignExportNoApp | MethodAppDesignExportNotExported;

/**
 * What keeps an answer from reading as a `MethodAppDesignExport`, worded to follow the answer's
 * name, or `null` when it reads: its `method_id`, a `status` that is one of the three, and what that
 * status brings. Of the document itself only the `schema_version` is checked, since the platform
 * serves it as it was stored and another version may have another shape.
 */
export function methodAppDesignExportFault(answer: Record<string, unknown>): string | null {
  if (typeof answer.method_id !== "string") return "whose `method_id` is not a string";
  const { status, design_export: document } = answer;
  if (status === "no_app") return null;
  if (status !== "available" && status !== "not_exported") {
    return "whose `status` is not `available`, `no_app` or `not_exported`";
  }
  if (typeof answer.app_id !== "string") return "whose `app_id` is not a string";
  if (status === "not_exported") return null;
  if (!Number.isSafeInteger(answer.method_version)) {
    return "whose `method_version` is not an integer";
  }
  if (typeof answer.published_at !== "string") return "whose `published_at` is not a string";
  if (!isPlainObject(document) || !Number.isSafeInteger(document.schema_version)) {
    return "whose `design_export` is not an object with an integer `schema_version`";
  }
  return null;
}
