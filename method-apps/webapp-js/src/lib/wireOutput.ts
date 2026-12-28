// Build-time boundary guard: a consumer importing a `parseXxx` narrower from a
// "use client" component gets a Next build error instead of silently shipping
// zod plus every generated schema to the browser. (Unit tests alias this to a
// stub — see vitest.server-only-stub.ts.)
import "server-only";

import { z } from "zod";
import {
  absenceReason,
  isAbsenceDocument,
  listEntries,
  type AbsenceDocument,
  type RunResults,
} from "@pipelex/sdk";

/**
 * The adapters every `parseXxx()` narrower needs between a run's wire output and
 * a generated zod binder. There is no shape-checking here on purpose: the
 * generated `Schema.parse` does all of it, rejecting arrays, primitives and
 * `null` with far better messages than a hand-rolled predicate.
 *
 * `RunResults.main_stuff` is the single main output's *content* directly (not a
 * `{ concept, content }` wrapper, not a working-memory map), so there is one
 * shape to read.
 *
 * The runtime serializes an unset optional concept field as an explicit `null`,
 * and the ts-zod projection emits such a field as `.nullish()`, so the generated
 * schema accepts the runtime's own payload unaided — nothing here normalizes
 * values for a single output.
 */

/** The wire payload a narrower should hand to its generated binder: the run's main output. */
export function wireOutput(results: RunResults): unknown {
  return results.main_stuff;
}

/**
 * The wire payload a narrower for a **plural** output should hand to
 * `z.array(<Code>Schema)`: the run's main output as the array it is.
 *
 * A plural output is one `ListContent` in the runtime, and the runtime renders
 * it two ways — **which one depends on whether the worker could hydrate the
 * concept's class** (measured live against api-dev, engine 0.56.0, on
 * 2026-09-05):
 *
 * - `{ "items": [ … ] }` — the pydantic dump of `ListContent`. The run's
 *   `main_stuff.json` carries it when the worker knows the concept's class —
 *   a native concept such as `native.Page`.
 * - `[ … ]` — the transport dump, which serializes a `ListContent` as a plain
 *   list. The run's `main_stuff.json` carries it when the worker could NOT
 *   hydrate the concept's class and fell back to the raw working memory —
 *   which is every concept a method declares itself.
 *
 * This accepts both until the runtime settles on one. The
 * unwrap is confined to the top level and to this function, which only a plural
 * output's narrower calls: at that position the value is a `ListContent`, and
 * `{ items }` cannot be anything else. It validates nothing: a payload that is
 * neither shape passes through untouched for `z.array(...)` to reject with a
 * message naming what it got.
 */
export function wireListOutput(results: RunResults): unknown {
  const list = listEntries(results.main_stuff);
  if (list === null) return results.main_stuff;
  refuseGaps(list);
  return list;
}

/**
 * A gap is the absence document standing in the place of a missing item, and a
 * schema whose fields are all optional would parse one as an item of empty
 * fields. So a list the method declares without gaps refuses one by name.
 */
function refuseGaps(list: readonly unknown[]): void {
  const position = list.findIndex(isAbsenceDocument);
  if (position === -1) return;
  const reason = absenceReason(list[position] as AbsenceDocument);
  throw new Error(
    `Item ${position + 1} of the list is missing${reason ? ` (${reason})` : ""}, which this method's ` +
      "contract did not allow when this app was written. If the method now declares its list with " +
      "gaps (`X?[]`), read it through `wireListWithGaps` and `itemOrGap`.",
  );
}

/**
 * The wire payload a narrower for a list declared `X?[]` should hand to
 * `z.array(itemOrGap(<Code>Schema))`: one entry per item, a value or a **gap**,
 * the absence document that says why the item is missing, as when a batch goes on
 * after one item failed. An entry's index is its item's position. Both renderings
 * of a list are accepted, as `wireListOutput` accepts them.
 */
export function wireListWithGaps(results: RunResults): unknown {
  return listEntries(results.main_stuff) ?? results.main_stuff;
}

/**
 * The schema of one entry of a list with gaps: a gap passes as it came, and
 * anything else is parsed by the item's generated schema, whose issues keep
 * their paths. The marker `_absent` decides alone, before the item's schema is
 * asked, so a gap is never parsed as a value.
 */
export function itemOrGap<Item>(
  itemSchema: z.ZodType<Item>,
): z.ZodType<Item | AbsenceDocument, unknown> {
  return z.unknown().transform((entry, context): Item | AbsenceDocument => {
    if (isAbsenceDocument(entry)) return entry;
    const parsed = itemSchema.safeParse(entry);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) context.addIssue({ ...issue });
    return z.NEVER;
  });
}

/**
 * Render a binder failure as a message for `BadPipelineOutputError`. A
 * `ZodError`'s own `.message` is a JSON dump of its issue array;
 * `z.prettifyError` turns it into the field-by-field list a developer can act
 * on, which is what `<ErrorDisplay>` shows under "Details".
 */
export function describeSchemaFailure(err: unknown, typeName: string): string {
  if (err instanceof z.ZodError) {
    return `The run output did not match ${typeName}:\n${z.prettifyError(err)}`;
  }
  return err instanceof Error ? err.message : String(err);
}
