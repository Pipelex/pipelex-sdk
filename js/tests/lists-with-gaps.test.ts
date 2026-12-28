/**
 * A list result declared `X?[]` reads with its gaps, on the example of the standard's page "CLI I/O
 * Contract", "A Gap in a List". The Python twin is `python/tests/unit/test_lists_with_gaps.py`.
 */

import { describe, expect, expectTypeOf, it } from "vitest";
import type { AbsenceDocument, ListWithGaps } from "mthds/protocol";
import { isAbsenceDocument } from "mthds/protocol";

import { absenceReason, pairWithInputs, readListWithGaps, withoutGaps } from "../src/absence.js";

interface GroupReading {
  readings: string[];
}

/** The generated parser of a concept: it refuses what is no `GroupReading`. */
function parseGroupReading(value: unknown): GroupReading {
  const { readings } = value as Partial<GroupReading>;
  if (!Array.isArray(readings)) throw new Error("not a GroupReading");
  return { readings };
}

const REFUSED =
  "The model 'some-model' or its provider refused the request's content on policy grounds.";
const OUT_OF_QUOTA = "This deployment's account with the provider 'some-provider' is out of quota.";
const VALUE = { readings: ["The meter reads 1204."] };

function failed(code: string, reason: string) {
  return {
    _absent: true,
    variable_name: "readings",
    kind: "failed",
    reason,
    producing_pipe: "read_group",
    problem: {
      type: `https://mthds.ai/errors/${code}`,
      title: "The item failed",
      detail: reason,
      code,
      domain: "input",
      retry: "no",
      next_step: { kind: "change_input", detail: "Change the inputs." },
      location: { pipe: "read_group", path: ["read_all_groups", "read_group"] },
    },
  };
}

const NOT_ATTEMPTED = {
  _absent: true,
  variable_name: "readings",
  kind: "not_attempted",
  reason: "This item was not started, because the provider's quota ran out on an earlier item.",
  producing_pipe: "read_group",
};

const READINGS = [
  VALUE,
  failed("model.content_refused", REFUSED),
  failed("provider.quota_exhausted", OUT_OF_QUOTA),
  NOT_ATTEMPTED,
];

describe("readListWithGaps", () => {
  it.each([
    ["a bare array", READINGS],
    ["the `items` envelope", { items: READINGS }],
  ])("reads %s, one entry per slot, and never hands a gap to the parser", (_, content) => {
    const list = readListWithGaps(content, parseGroupReading);
    expectTypeOf(list).toEqualTypeOf<ListWithGaps<GroupReading>>();
    expect(list).toEqual(READINGS);
    expect(list.map((entry) => (isAbsenceDocument(entry) ? absenceReason(entry) : null))).toEqual([
      null,
      REFUSED,
      OUT_OF_QUOTA,
      NOT_ATTEMPTED.reason,
    ]);
  });

  it("gives the reason of the first absence of a skipped gap", () => {
    const { _absent: _, ...upstream } = failed("model.content_refused", REFUSED);
    const skipped = { ...NOT_ATTEMPTED, kind: "skipped", reason: "Skipped.", upstream };
    const [gap] = readListWithGaps([skipped], parseGroupReading);
    expect(absenceReason(gap as AbsenceDocument)).toBe(REFUSED);
  });

  it("keeps a value that has a field named `absent`, whatever its other fields", () => {
    const value = {
      absent: true,
      variable_name: "shift",
      kind: "skipped",
      reason: "sick",
      producing_pipe: null,
      upstream: null,
    };
    const list = readListWithGaps([value], (entry) => entry as typeof value);
    expect(withoutGaps(list)).toEqual([value]);
  });

  it("lets the parser refuse a value", () => {
    expect(() => readListWithGaps([{ other: 1 }], parseGroupReading)).toThrow("not a GroupReading");
  });

  it.each([[null], ["text"], [{ text: "hi" }], [NOT_ATTEMPTED]])("refuses %j, no list", (value) => {
    expect(() => readListWithGaps(value, parseGroupReading)).toThrow(TypeError);
  });
});

describe("a list with gaps", () => {
  const list = readListWithGaps(READINGS, parseGroupReading);

  it("gives its values alone", () => {
    expectTypeOf(withoutGaps(list)).toEqualTypeOf<GroupReading[]>();
    expect(withoutGaps(list)).toEqual([VALUE]);
  });

  it("does not type an entry as a value before its marker is tested", () => {
    // @ts-expect-error -- the entry may be a gap, which has no `readings` to read.
    const readings: string[] | undefined = list[0]?.readings;
    expect(readings).toEqual(VALUE.readings);
  });

  it("pairs each input with its entry by position", () => {
    const groups = ["north", "east", "south", "west"];
    const pairs = pairWithInputs(groups, list);
    expectTypeOf(pairs[0]![1]).toEqualTypeOf<GroupReading | AbsenceDocument>();
    const missing = pairs.filter(([, entry]) => isAbsenceDocument(entry)).map(([group]) => group);
    expect(missing).toEqual(["east", "south", "west"]);
    expect(pairs[0]).toEqual(["north", VALUE]);
  });

  it("refuses to pair inputs that are not as many as its entries", () => {
    expect(() => pairWithInputs(["north"], list)).toThrow(RangeError);
  });
});
