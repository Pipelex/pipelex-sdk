/**
 * Reading what a run says is missing from its main output: the whole of it, or an item of a list.
 *
 * A run whose output the method declares `?` or `??` can complete without a value:
 * `RunResults.main_stuff` then holds the standard's absence document, which says why, and which
 * `mthds/protocol` types. A failure the method accepted with `??` is an absence of the kind
 * `failed`, so its run completed.
 *
 * `main_stuff` is relayed as the run wrote it, in the form of the runtime that ran it, so tell an
 * absence from a value with {@link readAbsence}, which reads both forms, rather than with the
 * standard's `isAbsenceDocument`, which reads the present one alone.
 *
 * A list output declared `X?[]` keeps one entry per slot, and a **gap**, the absence document of a
 * missing item, stands in the item's slot. Read one with {@link readListWithGaps}. Every runtime that
 * writes a gap writes it in the present form, so `isAbsenceDocument` tells the gaps from the values.
 */

import { isAbsenceDocument, type AbsenceDocument, type ListWithGaps } from "mthds/protocol";

import { convertOlderAbsence } from "./older-runtime.js";
import { isPlainObject } from "./records.js";

/**
 * The absence document `value` is, in the standard's present form, or `null` when it is a value.
 *
 * The marker `_absent: true` decides alone, so an absence of a kind this SDK does not know is one
 * too. A document an older runtime wrote is converted. Its members are not checked: narrow it with
 * `isKnownAbsence` before reading `problem` or `upstream`.
 */
export function readAbsence(value: unknown): AbsenceDocument | null {
  const document = convertOlderAbsence(value);
  return isAbsenceDocument(document) ? document : null;
}

/**
 * The reason to show a person for an absence {@link readAbsence} answered, or `null` when it gives
 * none. A `skipped` absence only says that a step was skipped, so its reason is that of the absence
 * it comes from, its `upstream`, down to the first one that was not skipped.
 */
export function absenceReason(absence: AbsenceDocument): string | null {
  let origin: Record<string, unknown> = { ...absence };
  while (origin.kind === "skipped" && isPlainObject(origin.upstream)) origin = origin.upstream;
  return typeof origin.reason === "string" ? origin.reason : null;
}

/**
 * The entries of a list content as the run wrote them, or `null` when `content` is no list. A run
 * renders a list as `{ items: [...] }` or as a bare array.
 */
export function listEntries(content: unknown): unknown[] | null {
  const list = isPlainObject(content) ? content.items : content;
  return Array.isArray(list) ? (list as unknown[]) : null;
}

/**
 * The content of a list output declared `X?[]`, one entry per slot: the value `parse` makes of it, or
 * the gap that says why the item is missing.
 *
 * Every entry is tested for the marker `_absent` first, so `parse`, the generated parser of the item's
 * concept, never receives a gap, which a schema of optional fields alone would read as a value. What
 * `parse` throws on a value is thrown as it is. A list without gaps reads the same way.
 *
 * @throws {TypeError} When `content` is no list.
 */
export function readListWithGaps<Item>(
  content: unknown,
  parse: (value: unknown) => Item,
): ListWithGaps<Item> {
  const entries = listEntries(content);
  if (entries === null) {
    throw new TypeError(
      "The content is not a list: expected an array, or an object holding one as `items`.",
    );
  }
  return entries.map((entry) => (isAbsenceDocument(entry) ? entry : parse(entry)));
}

/** The values of a list that may have gaps, in order. Their indexes are no longer the items' positions. */
export function withoutGaps<Item>(list: ListWithGaps<Item>): Item[] {
  return list.filter((entry): entry is Item => !isAbsenceDocument(entry));
}

/**
 * Each input a batch ran over with the entry it gave, a value or a gap, paired by position.
 *
 * Only for a batch whose pipe gives one item per input, over exactly these inputs, in this order.
 * That is the caller's to know from the method: a batch over a pipe that itself gives a list joins
 * those lists into one, whose length can equal the number of inputs by chance.
 *
 * @throws {RangeError} When there are not as many entries as inputs. Equal counts do not prove that
 *   the positions match.
 */
export function pairWithInputs<Input, Item>(
  inputs: readonly Input[],
  list: ListWithGaps<Item>,
): [input: Input, entry: Item | AbsenceDocument][] {
  if (inputs.length !== list.length) {
    throw new RangeError(
      `Cannot pair ${inputs.length} input(s) with a list of ${list.length}: the positions do not match.`,
    );
  }
  return inputs.map((input, index) => [input, list[index] as Item | AbsenceDocument]);
}
