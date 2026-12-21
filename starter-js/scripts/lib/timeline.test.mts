// @vitest-environment node
import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { METHODS_DIR } from "./shared.mts";
import { renderTimeline, timelineMethodOf } from "./timeline.mts";

/** A method of several pipes, holding one of each text that must stay on the server. */
const METHOD = `
domain = "triage"
main_pipe = "triage"

[concept]
Ticket = "A support ticket"

[pipe.triage]
type = "PipeSequence"
description = "Triage a ticket"
inputs = { ticket = "Text" }
output = "Text"
steps = [
  { pipe = "read_ticket", result = "facts" },
  { pipe = "route_ticket", result = "answer" },
]

[pipe.read_ticket]
type = "PipeLLM"
description = "Read the ticket"
activity = "Reading the ticket"
hints = { stage = "intake" }
inputs = { ticket = "Text" }
output = "Text"
system_prompt = "SECRET system"
prompt = "SECRET prompt @ticket"

[pipe.route_ticket]
type = "PipeCondition"
description = "Choose who answers"
hints = { stage = "judgment", stakes = "high" }
inputs = { facts = "Text" }
output = "Text"
expression_template = "SECRET {{ facts.text }}"
default_outcome = "answer_ticket"

[pipe.route_ticket.outcomes]
urgent = "answer_ticket"

[pipe.answer_ticket]
type = "PipeLLM"
description = "Answer the ticket"
hints = { stage = "drafting" }
inputs = { facts = "Text" }
output = "Text"
prompt = "SECRET answer @facts"

[pipe.archive_all]
type = "PipeSequence"
description = "Archive every ticket"
inputs = { ticket = "Text" }
output = "Text"
steps = [{ pipe = "archive_one", result = "done" }]

[pipe.archive_one]
type = "PipeLLM"
description = "Archive one ticket"
hints = { stage = "delivery" }
inputs = { ticket = "Text" }
output = "Text"
prompt = "SECRET archive @ticket"
`;

describe("timelineMethodOf", () => {
  const method = timelineMethodOf({ "main.mthds": METHOD }, "triage.triage");

  it("reads each step's stage, task, focus and stakes from the entry pipe", () => {
    expect(method.readingsByPipe["triage.read_ticket"]).toMatchObject({ stage: "intake" });
    expect(method.readingsByPipe["triage.route_ticket"]).toMatchObject({
      stage: "judgment",
      stakes: "high",
    });
    expect(method.readingsByPipe["triage.answer_ticket"]).toMatchObject({ stage: "drafting" });
  });

  it("reads the pipes the entry never reaches too, since a form can run any of them", () => {
    expect(method.readingsByPipe["triage.archive_one"]).toMatchObject({ stage: "delivery" });
    expect(method.readingsByPipe).toHaveProperty(["triage.archive_all"]);
  });

  it("keeps the words and the steps of every pipe", () => {
    expect(method.pipeRegistry["triage.read_ticket"]).toMatchObject({
      type: "PipeLLM",
      activity: "Reading the ticket",
    });
    expect(method.pipeRegistry["triage.triage"]).toMatchObject({
      sequential_sub_pipes: [{ pipe_code: "read_ticket" }, { pipe_code: "route_ticket" }],
    });
    expect(method.pipeRegistry["triage.route_ticket"]).toMatchObject({
      outcome_map: { urgent: "answer_ticket" },
      default_outcome: "answer_ticket",
    });
  });

  it("holds no prompt, template or expression", () => {
    expect(renderTimeline(method)).not.toContain("SECRET");
  });

  it("holds nothing for a method whose files it was not given", () => {
    expect(timelineMethodOf({}, "triage.triage")).toEqual({
      pipeRegistry: {},
      readingsByPipe: {},
    });
  });

  it("reads the committed demo in more than one stage, so its timeline has stages to draw", async () => {
    const text = await readFile(path.join(METHODS_DIR, "check-claims", "main.mthds"), "utf-8");
    const { readingsByPipe } = timelineMethodOf({ "main.mthds": text }, null);
    expect(readingsByPipe["check_claims.split_claims"]?.stage).toBe("analysis");
    expect(readingsByPipe["check_claims.check_each_claim"]?.stage).toBe("judgment");
    expect(readingsByPipe["check_claims.word_verdict"]?.stage).toBe("drafting");
  });
});
