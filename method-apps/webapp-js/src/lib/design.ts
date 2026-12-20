/**
 * What a design is to this app: the types of the files under `src/design/`,
 * which `npm run design` writes from the design the app was published with
 * (`docs/branding.md`).
 */
import type { RunField } from "@pipelex/mthds-form";
import type { FieldEnv } from "@pipelex/mthds-form/react";
import type { ComponentType, ReactNode } from "react";

/** What the page hands its shell, `Shell` in `src/design/Shell.tsx`. */
export interface ShellProps {
  /** Whether the form on screen is being filled in, with no run of it started. */
  composing: boolean;
  /** The organization's band and the methods' tabs; `null` when the page has neither. */
  header: ReactNode;
  /** The app's name, from `src/site.ts`. */
  title: ReactNode;
  /** The app's description, from `src/site.ts`. */
  description: ReactNode;
  /** The methods' forms and results. */
  children: ReactNode;
}

/** A logo as the band draws it: a file the app serves, and its size in pixels. */
export interface DesignLogo {
  src: string;
  width: number;
  height: number;
}

export interface DesignLogos {
  light: DesignLogo;
  /** The dark theme's, or `null` when the light one serves both. */
  dark: DesignLogo | null;
  /** Whether the logo sits on a white tile in the dark theme. */
  tileInDark: boolean;
}

/** What a designed form is handed: what `RunInputsForm` is, and the plain form to fall back to. */
export interface DesignedFormProps {
  layout: object;
  fields: RunField[];
  values: Record<string, unknown>;
  onValuesChange: React.Dispatch<React.SetStateAction<Record<string, unknown>>>;
  disabled: boolean;
  env?: FieldEnv;
  fallback: ReactNode;
}

/** What a designed result page is handed: what `RunResult` is, and the plain result. */
export interface DesignedResultProps {
  layout: object;
  field: RunField;
  value: unknown;
  fallback: ReactNode;
}

/**
 * A designed page: its layout, which is data, and the component that draws it.
 * `design.ts` names the component only beside a layout, so an app with no
 * designed page does not carry the code that draws one.
 */
export interface DesignedPage<Props> {
  Page: ComponentType<Props>;
  layout: object;
}

/** The design the app wears, `DESIGN` in `src/design/design.ts`. */
export interface AppDesign {
  /** The catalog id of the method it was published with, the one its designed pages are for. */
  methodId: string;
  /** The page shell's name. */
  shell: "desk" | "masthead" | "split" | "spotlight" | "letterhead" | "console" | "embed";
  /** Whether the shell shows the app's name itself. When it does not, the page does. */
  shellPlacesTitle: boolean;
  /** The name the band shows without a logo, and a logo's alternative text. */
  brandName: string;
  logos: DesignLogos | null;
  /** The Google Fonts stylesheets the page links to. */
  fonts: readonly string[];
  /** The designed form, or `null` for the plain one. */
  form: DesignedPage<DesignedFormProps> | null;
  /** The designed result page, or `null` for the plain one. */
  result: DesignedPage<DesignedResultProps> | null;
}
