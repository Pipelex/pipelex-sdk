/**
 * Whether a designed page may be drawn for the method this app runs.
 *
 * A layout was made for one version of the method, and the app may hold another:
 * an input renamed since leaves a layout naming one the method no longer has. So
 * the page asks the form kernel's own check, over the fields it is about to
 * draw, and shows the plain form or result when it finds anything. `npm run
 * design` asks the same before it writes a layout, and says what it found.
 */
import type { RunField } from "@pipelex/mthds-form";
import { layoutCheck, type Spec } from "@pipelex/mthds-form/generative/headless";

export function usableFormLayout(layout: object, fields: RunField[]): Spec | null {
  const spec = layout as Spec;
  const { problems } = layoutCheck(spec, { frame: "composer", descriptor: { inputs: fields } });
  return problems.length === 0 ? spec : null;
}

export function usableResultLayout(layout: object, field: RunField): Spec | null {
  const spec = layout as Spec;
  const { problems } = layoutCheck(spec, { frame: "result", descriptor: { result: field } });
  return problems.length === 0 ? spec : null;
}
