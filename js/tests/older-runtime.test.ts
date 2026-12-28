/**
 * What a runtime older than the MTHDS standard 13.0.0 writes reads as its present form, through
 * every reader of the client, and nothing else is changed. The Python twin is
 * `python/tests/unit/test_older_runtime.py`, with `test_absence.py` beside it.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { isKnownAbsence } from "mthds/protocol";

import { absenceReason, readAbsence } from "../src/absence.js";
import { PipelexApiClient } from "../src/client.js";
import { MissingMainStuffError } from "../src/errors.js";
import { PipelexExecuteResult, resultsFromExecute } from "../src/execute-result.js";
import type { DictRunResultExecute } from "../src/models.js";
import { convertOlderContracts } from "../src/older-runtime.js";
import { parseRunArtifact } from "../src/run-artifact-links.js";

const PIPE_REF = "x.greet";

/** The contracts of one pipe, its output stating `members` beside what every runtime writes. */
function contracts(members: Record<string, unknown>) {
  return {
    [PIPE_REF]: {
      inputs: {},
      output: {
        concept_ref: "native.Text",
        multiplicity: "single",
        item_count: null,
        ...members,
        json_schema: {},
      },
    },
  };
}

const OLDER = contracts({ optional: true });
const PRESENT = contracts({ presence: "optional", optional: true });

/** A client whose every request is answered `body`. */
function clientAnswering(body: unknown): PipelexApiClient {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(body)),
  );
  return new PipelexApiClient({ apiKey: "key", baseUrl: "https://api.example.com" });
}

afterEach(() => vi.unstubAllGlobals());

describe("an older output contract", () => {
  it.each([
    [false, "plain"],
    [true, "optional"],
  ])("with `optional: %s` gets the presence %s, placed as today", (optional, presence) => {
    const converted = convertOlderContracts(contracts({ optional }));
    expect(JSON.stringify(converted)).toBe(JSON.stringify(contracts({ presence, optional })));
  });

  it("is converted by validate", async () => {
    const client = clientAnswering({ is_valid: true, pipe_io_contracts: OLDER });
    const verdict = await client.validate({ files: { "main.mthds": "" } });
    expect(verdict).toMatchObject({ pipe_io_contracts: PRESENT });
  });

  it("is converted by pipeIo", async () => {
    const client = clientAnswering({ is_valid: true, pipe_io_contracts: OLDER });
    const answer = await client.pipeIo({ files: { "main.mthds": "" } });
    expect(answer).toMatchObject({ pipe_io_contracts: PRESENT });
  });

  it("is converted by getRunResult", async () => {
    const client = clientAnswering({
      pipeline_run_id: "run-1",
      main_stuff: { text: "hi" },
      pipe_io_contracts: OLDER,
    });
    const state = await client.getRunResult("run-1", { loadStoredTexts: false });
    expect(state).toMatchObject({ result: { pipe_io_contracts: PRESENT } });
  });

  it("is converted in an artifact handed back by reference", () => {
    expect(parseRunArtifact("pipe_io_contracts", JSON.stringify(OLDER))).toEqual({
      pipe_io_contracts: PRESENT,
    });
  });

  it("is converted in a blocking run's result", () => {
    const answer = {
      pipeline_run_id: "run-1",
      main_stuff_name: "result",
      pipe_output: {
        pipeline_run_id: "run-1",
        working_memory: {
          root: { result: { concept: "native.Text", content: { text: "hi" } } },
          aliases: {},
        },
        pipe_io_artifacts: { pipe_io_contracts: OLDER },
      },
    } as unknown as DictRunResultExecute;
    const results = resultsFromExecute(new PipelexExecuteResult(answer));
    expect(results.pipe_io_contracts).toEqual(PRESENT);
  });

  it("is converted in a showcase", async () => {
    const client = clientAnswering({
      showcase_id: "sc_1",
      name: "One",
      pipe_ref: PIPE_REF,
      tree_digest: "sha256:0",
      frozen_at: "2026-12-01T00:00:00Z",
      document: {
        inputs: {},
        main_stuff: { text: "hi" },
        input_form: null,
        output_form: null,
        pipe_io_contracts: OLDER,
      },
      files: [],
    });
    const showcase = await client.getMethodShowcase("mt_demo", "sc_1");
    expect(showcase.document.pipe_io_contracts).toEqual(PRESENT);
  });

  it("is not modified in place", () => {
    const received = structuredClone(OLDER);
    convertOlderContracts(received);
    expect(received).toEqual(OLDER);
  });

  it.each([
    ["states its presence", contracts({ presence: "tolerant", optional: true })],
    ["states a null presence", contracts({ presence: null, optional: true })],
    ["states neither", contracts({})],
    ["states an optional that is no boolean", contracts({ optional: 1 })],
    ["is no object", { [PIPE_REF]: { inputs: {}, output: [] } }],
    ["belongs to a contract that is no object", { [PIPE_REF]: "greet" }],
  ])("is left as received when it %s", (_, received) => {
    expect(convertOlderContracts(received)).toEqual(received);
  });

  it("keeps a member neither form defines", () => {
    expect(convertOlderContracts(contracts({ optional: true, surprise: 1 }))).toEqual(
      contracts({ presence: "optional", optional: true, surprise: 1 }),
    );
  });

  it.each([[null], [[]], ["contracts"]])("leaves %j, no map of contracts, as received", (value) => {
    expect(convertOlderContracts(value)).toBe(value);
  });
});

const OLDER_ABSENCE = {
  absent: true,
  variable_name: "greeting",
  kind: "declared_absent",
  reason: "The condition chose no branch.",
  producing_pipe: "greet",
  upstream: null,
};
const OLDER_ABSENCE_MISSING_A_KEY = Object.fromEntries(
  Object.entries(OLDER_ABSENCE).filter(([key]) => key !== "upstream"),
);

describe("readAbsence", () => {
  it("reads an older document in the present form", () => {
    const absence = readAbsence(OLDER_ABSENCE);
    expect(absence).toEqual({
      _absent: true,
      variable_name: "greeting",
      kind: "declared_absent",
      reason: "The condition chose no branch.",
      producing_pipe: "greet",
    });
    expect(isKnownAbsence(absence!)).toBe(true);
  });

  it("reads an older chain down to its origin, whose reason is the one shown", () => {
    const absence = readAbsence({
      ...OLDER_ABSENCE,
      kind: "skipped",
      reason: "Pipe 'greet' was skipped.",
      upstream: {
        variable_name: "note",
        kind: "not_provided",
        reason: "The caller left out the note.",
        producing_pipe: null,
        upstream: null,
      },
    });
    expect(absence).toMatchObject({ _absent: true, kind: "skipped" });
    expect(absence!.upstream).toEqual({
      variable_name: "note",
      kind: "not_provided",
      reason: "The caller left out the note.",
    });
    expect(absenceReason(absence!)).toBe("The caller left out the note.");
  });

  it("reads a failure the method accepted as it is", () => {
    const failed = {
      _absent: true,
      variable_name: "greeting",
      kind: "failed",
      reason: "Refused.",
      problem: { code: "model.content_refused" },
    };
    expect(readAbsence(failed)).toBe(failed);
    expect(absenceReason(readAbsence(failed)!)).toBe("Refused.");
  });

  it("lets the marker alone decide for the present form", () => {
    const bare = { _absent: true, kind: "a kind of later" };
    expect(readAbsence(bare)).toBe(bare);
    expect(absenceReason(readAbsence(bare)!)).toBeNull();
  });

  it.each([
    ["nothing", null],
    ["a list", [OLDER_ABSENCE]],
    ["a value", { text: "hi" }],
    ["a marker that is not true", { _absent: 1 }],
    ["a field named absent", { absent: true, reason: "a field of the method's own" }],
    ["the older document with one more key", { ...OLDER_ABSENCE, employee: "Alice" }],
    ["the older document missing a key", OLDER_ABSENCE_MISSING_A_KEY],
    ["an older marker that is not true", { ...OLDER_ABSENCE, absent: 1 }],
    ["a kind the older document never had", { ...OLDER_ABSENCE, kind: "failed" }],
    ["a kind that is no text", { ...OLDER_ABSENCE, kind: ["skipped"] }],
    ["an older document without its reason", { ...OLDER_ABSENCE, reason: null }],
    ["a pipe that is no text", { ...OLDER_ABSENCE, producing_pipe: 3 }],
    ["an upstream that is no object", { ...OLDER_ABSENCE, upstream: "note" }],
  ])("reads %s as no absence", (_, value) => {
    expect(readAbsence(value)).toBeNull();
  });
});

describe("the main output of a blocking run", () => {
  const FAILED = {
    _absent: true,
    variable_name: "greeting",
    kind: "failed",
    reason: "Refused.",
    problem: { code: "model.content_refused" },
  };
  // An older working memory records the absence without the marker.
  const OLDER_RECORD = Object.fromEntries(
    Object.entries(OLDER_ABSENCE).filter(([key]) => key !== "absent"),
  );

  function blockingResult(workingMemory: Record<string, unknown>): PipelexExecuteResult {
    return new PipelexExecuteResult({
      pipeline_run_id: "run-1",
      main_stuff_name: "greeting",
      pipe_output: { pipeline_run_id: "run-1", working_memory: workingMemory },
    } as unknown as DictRunResultExecute);
  }

  it.each([
    ["in the present form", FAILED, FAILED],
    ["as an older runtime records it, without its marker", OLDER_RECORD, OLDER_ABSENCE],
  ])("is the absence its memory records, %s", (_, recorded, expected) => {
    const absences = { greeting: recorded, main_stuff: recorded };
    const result = blockingResult({ root: {}, aliases: {}, absences });
    expect(result.main_stuff).toEqual(expected);
    expect(resultsFromExecute(result).main_stuff).toEqual(expected);
    expect(readAbsence(result.main_stuff)).not.toBeNull();
  });

  it("is its value when the memory holds one beside an absence of its name", () => {
    const root = { greeting: { concept: "native.Text", content: { text: "hi" } } };
    const result = blockingResult({ root, aliases: {}, absences: { greeting: FAILED } });
    expect(result.main_stuff).toEqual({ text: "hi" });
  });

  it.each([
    ["another name alone", { note: FAILED }],
    ["a record of another shape", { greeting: { reason: "no absence at all" } }],
    ["no map", [FAILED]],
  ])("is still missing when the absences hold %s", (_, absences) => {
    const result = blockingResult({ root: {}, aliases: {}, absences });
    expect(() => result.main_stuff).toThrow(MissingMainStuffError);
  });
});
