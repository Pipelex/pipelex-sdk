/**
 * What a runtime from before MTHDS standard 13.0.0 writes, converted to the form the standard has
 * now.
 *
 * The standard's types in `mthds` state the present form alone, on purpose, while the SDK still
 * meets the older one, so each older payload is converted here, where it is read:
 *
 * - an output contract of `pipe_io_contracts` that states `optional` and no `presence`;
 * - an absence document marked `absent`, which holds every one of its keys, `null` included;
 * - an absence recorded in a run's working memory, which has the same keys and no marker.
 *
 * Nothing else is converted: a member neither form defines stays as it was received.
 *
 * Remove this module, and the calls to it, once every environment runs a runtime of the standard
 * 13.0.0 and nobody needs the results of the runs made before it: the hosted API hands a stored
 * run's artifacts and a showcase back as they were written, so an environment's promotion does not
 * convert the ones it already holds.
 */

import type { OutputPresenceMarker } from "mthds/protocol";

import { isPlainObject } from "./records.js";

/** The keys of the older absence document, and no other: it writes each of them, `null` included. */
const OLDER_ABSENCE_KEYS = [
  "absent",
  "variable_name",
  "kind",
  "reason",
  "producing_pipe",
  "upstream",
];
/** The kinds the older document takes. */
const OLDER_ABSENCE_KINDS = ["declared_absent", "skipped", "not_provided"];

/** An object with `convert` applied to each value it holds. */
function mapValues(
  source: Record<string, unknown>,
  convert: (value: unknown) => unknown,
): Record<string, unknown> {
  // `fromEntries` defines each key, so one named `__proto__` stays data.
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, convert(value)]));
}

/**
 * The pipe I/O contracts with `presence` stated on each output that states only `optional`. The
 * value received is never modified, and one that is no map of contracts is handed back as it is.
 */
export function convertOlderContracts<T>(contracts: T): T {
  if (!isPlainObject(contracts)) return contracts;
  return mapValues(contracts, convertOlderContract) as T;
}

/** `holder` with its `pipe_io_contracts`, when it carries the key, in the present form. */
export function withPresentContracts<T extends object>(holder: T): T {
  if (!("pipe_io_contracts" in holder)) return holder;
  return { ...holder, pipe_io_contracts: convertOlderContracts(holder.pipe_io_contracts) };
}

function convertOlderContract(contract: unknown): unknown {
  if (!isPlainObject(contract) || !isPlainObject(contract.output)) return contract;
  const { output } = contract;
  if (Object.hasOwn(output, "presence") || typeof output.optional !== "boolean") return contract;
  const presence: OutputPresenceMarker = output.optional ? "optional" : "plain";
  // Where the present form writes it, so that a contract written back out, as a generated file
  // holds it, reads the same from either runtime.
  const members = Object.entries(output).flatMap(([key, value]): [string, unknown][] =>
    key === "optional"
      ? [
          ["presence", presence],
          [key, value],
        ]
      : [[key, value]],
  );
  return { ...contract, output: Object.fromEntries(members) };
}

/**
 * An older absence document in the present form, and any other value as it is.
 *
 * The older document is matched by its whole shape, exactly its keys, each of the type the older
 * runtime writes, and never by its `absent` key alone: a method's own output may have a field of
 * that name.
 */
export function convertOlderAbsence(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  const keys = Object.keys(value);
  if (
    keys.length !== OLDER_ABSENCE_KEYS.length ||
    !OLDER_ABSENCE_KEYS.every((key) => keys.includes(key))
  ) {
    return value;
  }
  const { absent, ...members } = value;
  const isAbsence =
    absent === true &&
    typeof members.variable_name === "string" &&
    typeof members.kind === "string" &&
    OLDER_ABSENCE_KINDS.includes(members.kind) &&
    typeof members.reason === "string" &&
    (members.producing_pipe === null || typeof members.producing_pipe === "string") &&
    (members.upstream === null || isPlainObject(members.upstream));
  return isAbsence ? { _absent: true, ...withoutNullMembers(members) } : value;
}

/**
 * An absence as an older working memory records it, with the marker that makes it the document the
 * same runtime delivers as a run's output, and any other value as it is.
 */
export function markOlderAbsenceRecord(record: unknown): unknown {
  if (!isPlainObject(record)) return record;
  const document = { absent: true, ...record };
  return convertOlderAbsence(document) === document ? record : document;
}

/** An older absence without its members that hold no value, down its chain of `upstream`. */
function withoutNullMembers(absence: Record<string, unknown>): Record<string, unknown> {
  const stated = Object.fromEntries(
    Object.entries(absence).filter(([, member]) => member !== null),
  );
  if (isPlainObject(stated.upstream)) stated.upstream = withoutNullMembers(stated.upstream);
  return stated;
}
