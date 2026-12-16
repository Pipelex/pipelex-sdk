/**
 * An app's fixed inputs: the input values a builder fixed once on a method's app, so the host shows
 * the app's runners only the other inputs and sends the fixed values in every run it starts. A
 * builder fixes an input (`fixMethodInput`, `PUT /v1/methods/{id}/fixed-inputs/{input_name}`) and
 * unfixes it (`unfixMethodInput`, `DELETE` of the same route); every member of the organization
 * reads the map (`getMethodFixedInputs`, `GET /v1/methods/{id}/fixed-inputs`). Every route answers
 * the whole map.
 *
 * The method itself only says, through an input's `role`, that the input rarely changes. Which
 * inputs are fixed, and to what, is a property of the app, stored by the hosted platform, which
 * never checks a value against the method's inputs and never merges one into a run: the host
 * merges them, under the person's own inputs (`docs/method-fixed-inputs.md`).
 *
 * The map is read as the platform reads the item it stores, entry by entry: an entry that does not
 * read as a fixed input is left out, so one entry a later platform wrote differently never costs a
 * host the others. A value's `content` is a person's data, read with `parseExactJson`, so an
 * integer past `Number.MAX_SAFE_INTEGER` is a `bigint` holding its exact digits.
 */

import { isPlainObject } from "./records.js";

/**
 * One input's value as a run takes it, the run wire's `{concept, content}`: what `fixMethodInput`
 * sends and what every run of the app sends for that input. Its wire body is closed: these members
 * and nothing else.
 */
export interface FixedInputValue {
  /** The concept the value is an instance of, as the run wire names it, such as `Text` or `legal.NegotiationPlaybook`. */
  concept: string;
  /**
   * The value's content, any JSON value the concept takes, as a run's input carries it: a text, a
   * number, an object, a file's `{ url, … }`, a list of them. A stored file is named by its
   * `pipelex-storage://` address in the organization.
   */
  content: unknown;
}

/** One fixed input as served: its value, ready to send to a run, and who fixed it when. */
export interface MethodFixedInput {
  /**
   * The value every run of the app sends for this input, exactly as it was fixed but for its files:
   * a stored file is given its record's `filename` when it had none, and a file a run made is held
   * as its copy in the organization's `assets/`.
   */
  value: FixedInputValue;
  /** The canonical id of the member who fixed this value last. */
  fixed_by_user_id: string;
  /** When this value was last fixed, ISO 8601 in UTC. */
  fixed_at: string;
}

/**
 * Every input a builder fixed on a method's app — what `getMethodFixedInputs`, `fixMethodInput` and
 * `unfixMethodInput` answer.
 */
export interface MethodFixedInputs {
  /** The bare id of the method whose app the values specialise. */
  method_id: string;
  /**
   * The fixed inputs, keyed by input name, in the order they were first fixed; empty when nothing
   * is fixed, which is also how a method nobody ever fixed anything on reads. An entry that does not
   * read as a `MethodFixedInput` is left out.
   */
  fixed: Record<string, MethodFixedInput>;
  /** When the map last changed, a fix or an unfix, ISO 8601 in UTC, or `null` when nothing was ever fixed. */
  updated_at: string | null;
}

/** What keeps `entry` from reading as one fixed input, or `null` when it reads as one. */
function fixedInputFault(entry: unknown): string | null {
  if (!isPlainObject(entry)) return "that is not an object";
  const value = entry.value;
  if (!isPlainObject(value)) return "whose `value` is not an object";
  if (typeof value.concept !== "string") return "whose `value.concept` is not a string";
  if (value.content === undefined) return "whose `value.content` is left out";
  for (const member of ["fixed_by_user_id", "fixed_at"] as const) {
    if (typeof entry[member] !== "string") return `whose \`${member}\` is not a string`;
  }
  return null;
}

/**
 * What keeps `answer` from reading as the map, as the words naming it, or `null` when it reads as
 * one: a string `method_id` and an object `fixed`. Its entries are read one by one
 * (`readMethodFixedInputs`), never held against the whole.
 */
export function methodFixedInputsFault(answer: Record<string, unknown>): string | null {
  if (typeof answer.method_id !== "string") {
    return "a map of fixed inputs whose `method_id` is not a string";
  }
  if (!isPlainObject(answer.fixed)) return "a map of fixed inputs whose `fixed` is not an object";
  return null;
}

/**
 * The map as the client hands it back, `answer` having passed `methodFixedInputsFault`: each entry
 * of `fixed` that reads as a fixed input, in the answer's order, and anything else left out, so one
 * entry a later platform wrote differently never costs the others; `updated_at` read as `null` when
 * it is missing or not a string. Every other member of the answer is kept as the server sent it.
 */
export function readMethodFixedInputs(answer: Record<string, unknown>): MethodFixedInputs {
  const fixed: Record<string, MethodFixedInput> = {};
  for (const [name, entry] of Object.entries(answer.fixed as Record<string, unknown>)) {
    if (fixedInputFault(entry) === null) fixed[name] = entry as MethodFixedInput;
  }
  const updatedAt = typeof answer.updated_at === "string" ? answer.updated_at : null;
  return { ...answer, method_id: answer.method_id as string, fixed, updated_at: updatedAt };
}
