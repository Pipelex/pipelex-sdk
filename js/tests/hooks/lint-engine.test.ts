/**
 * The lint engine the hook bundle embeds, `@pipelex/tools-wasm`, run on the forms its pin must
 * accept. The hook blocks an edit on any diagnostic of `lintMthds`, so a form the standard accepts
 * but the pinned engine's embedded schema predates blocks a builder's valid method: each fixture
 * here is such a form, linted by the engine this package pins, the one `npm run build:hook`
 * bundles.
 */

import { readFileSync } from "node:fs";

import * as engine from "@pipelex/tools-wasm";
import { beforeAll, describe, expect, it } from "vitest";

const fixture = (name: string): string =>
  readFileSync(new URL(`../fixtures/hook-engine/${name}`, import.meta.url), "utf8");

beforeAll(async () => {
  await engine.initialize();
});

describe("the pinned lint engine", () => {
  it("accepts a PipeDocGen step naming a template_role", () => {
    const content = fixture("docgen-template-role.mthds");

    expect(engine.lintMthds(content).diagnostics).toEqual([]);
  });

  it("still refuses a PipeDocGen key the schema does not know", () => {
    const content = fixture("docgen-template-role.mthds").replace(
      "template_role =",
      "template_roles =",
    );

    const diagnostics = engine.lintMthds(content).diagnostics;

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      kind: "schema",
      location: "pipe.print_letter",
      message: expect.stringContaining("'template_roles' was unexpected") as unknown,
    });
  });

  // The engine accepts both audio pipes from 0.7.2, which 0.7.1 refused as unknown pipe types.
  it("accepts a PipeTranscribe step", () => {
    const content = fixture("transcribe-meeting.mthds");

    expect(engine.lintMthds(content).diagnostics).toEqual([]);
  });

  it("accepts a PipeSpeechGen step", () => {
    const content = fixture("speak-summary.mthds");

    expect(engine.lintMthds(content).diagnostics).toEqual([]);
  });

  // The engine accepts MTHDS 11.2.0's pipe action and hints and an input slot's file_formats
  // from 0.8.0, which 0.7.4 refused as unexpected keys.
  it("accepts a pipe's action and hints and an input slot's file_formats", () => {
    const content = fixture("sort-ticket.mthds");

    expect(engine.lintMthds(content).diagnostics).toEqual([]);
  });

  it("still refuses a pipe key the schema does not know beside action and hints", () => {
    const content = fixture("sort-ticket.mthds").replace(
      'output      = "Text"',
      'output      = "Text"\nmodle       = "gpt-5"',
    );

    const diagnostics = engine.lintMthds(content).diagnostics;

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      kind: "schema",
      location: "pipe.sort_ticket",
      message: expect.stringContaining("'modle' was unexpected") as unknown,
    });
  });
});
