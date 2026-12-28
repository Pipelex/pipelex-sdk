/**
 * Reading the absence a run delivers in place of its main output.
 *
 * A run whose output the method declares `?` or `??` can complete without a value:
 * `RunResults.main_stuff` then holds the standard's absence document, which says why, and which
 * `mthds/protocol` types. A failure the method accepted with `??` is an absence of the kind
 * `failed`, so its run completed.
 *
 * `main_stuff` is relayed as the run wrote it, in the form of the runtime that ran it, so tell an
 * absence from a value with {@link readAbsence}, which reads both forms, rather than with the
 * standard's `isAbsenceDocument`, which reads the present one alone.
 */

import { isAbsenceDocument, type AbsenceDocument } from "mthds/protocol";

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
