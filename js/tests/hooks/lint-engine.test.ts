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

  // The pinned engine, 0.7.1, predates both audio pipes, and no release of tools-wasm that knows
  // them exists yet: the pin moves at the audio sprint's release train (L-261203-008947), and these
  // two cases are turned on with it.
  it.skip("accepts a PipeTranscribe step (waits on the tools-wasm bump at the audio release train, L-261203-008947)", () => {
    const content = fixture("transcribe-meeting.mthds");

    expect(engine.lintMthds(content).diagnostics).toEqual([]);
  });

  it.skip("accepts a PipeSpeechGen step (waits on the tools-wasm bump at the audio release train, L-261203-008947)", () => {
    const content = fixture("speak-summary.mthds");

    expect(engine.lintMthds(content).diagnostics).toEqual([]);
  });
});
