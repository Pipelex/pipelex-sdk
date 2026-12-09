"use server";

import MANIFEST from "@methods/text-stats/method.json";
import { PIPE_IO_CONTRACTS } from "@/generated/text-stats/contracts";
import { parseTextStatsOutput, type TextStatsOutput } from "@/types/textStatsPipeline";
import {
  pollDurableRun,
  startDurableRun,
  type PollOutcome,
  type StartOutcome,
} from "@/lib/durableRun";
import { gateRunInputs, requireContract } from "@/lib/runInputs";
import type { PipelexStartOptions } from "@pipelex/sdk";

// Scaffolded by `make add-method` — yours to edit from here on.
//
// The method is NOT copied into this repo: it lives where
// `methods/text-stats/method.json` says. The selector is read from that manifest
// rather than copied here, so the run always names the method the generated tree
// was projected from: to move to another version, edit the manifest and run
// `npm run codegen`.
const METHOD_REF = MANIFEST.method_ref;
const PIPE_CODE = "analyze_text";
/**
 * What the run names the pipe by: the qualified `<domain>.<pipe_code>`, an exact
 * key. A bare code is searched for across every domain of the method, and
 * refused as ambiguous once two domains declare it.
 */
const PIPE_REF = "text_stats.analyze_text";

// The same generated contract the browser rendered the form from. One gate, two
// call sites, zero drift — and the server's copy is the one that's trusted.
const CONTRACT = requireContract(PIPE_IO_CONTRACTS, "text_stats", PIPE_CODE);

/**
 * The SDK options `start` takes.
 *
 * `PipelexStartOptions` is the protocol's run arguments plus the run extensions;
 * the selector below is one of those, which is what lets this action name a
 * method that lives elsewhere instead of shipping a bundle inline.
 */
async function buildOptions(inputs: Record<string, unknown>): Promise<PipelexStartOptions> {
  return {
    method_ref: METHOD_REF,
    pipe_code: PIPE_REF,
    inputs,
  };
}

/** Start the run (`POST /v1/start`) and return its id to poll. */
export async function startTextStatsRun(data: Record<string, unknown>): Promise<StartOutcome> {
  const gated = gateRunInputs(CONTRACT, data);
  if (!gated.ok) return gated;
  return startDurableRun(() => buildOptions(gated.inputs));
}

/** Poll one tick of a started run by id. */
export async function pollTextStatsRun(runId: string): Promise<PollOutcome<TextStatsOutput>> {
  return pollDurableRun(runId, parseTextStatsOutput);
}
