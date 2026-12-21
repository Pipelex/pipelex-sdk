/**
 * Ask the engine whether the committed trees are still semantically right.
 *
 * `npm run codegen:check` proves a tree agrees with its own lock, which is a
 * question about bytes and needs nothing but hashes. It deliberately cannot
 * answer the other question — whether the crate those artifacts project is still
 * what the `.mthds` closure resolves to today — because that needs the engine.
 * This module closes that gap the way the SDK documents: re-run `codegen()` live
 * and compare its `crate_fingerprint` against the committed lock's.
 *
 * The same gap exists for `contracts.ts` and `timeline.ts`, and for the same reason:
 * they come from what `POST /v1/pipe-io` answers and nothing offline can tell whether that route would
 * return the same payload today. So this module re-fetches it too, with the
 * request the writer sends (`pipeIoRequest`), and compares the rendered bytes
 * against the committed file. The re-fetch is close to free — the client and the
 * closure are already in hand, and the route runs no dry run — which is why it is
 * checked here rather than exempted the way an unverifiable artifact would have
 * to be.
 *
 * It writes nothing. A mismatch means `npm run codegen` has real work to do; the
 * fix is a deliberate regeneration commit, not a silent rewrite from a checker.
 *
 * Keyed and online, so it stays out of `make all` — same reason `test-e2e` does.
 */
import path from "node:path";
import process from "node:process";

// `@next/env` is CommonJS — see the same note in `generate.mts`.
import nextEnv from "@next/env";
import {
  CodegenLockError,
  DEFAULT_API_BASE_URL,
  PipelexApiClient,
  runCodegenCheck,
} from "@pipelex/sdk";

import {
  assertSelectorSupport,
  describeItems,
  describeRequestFailure,
  explainSelectorFailure,
  selectorKindsOf,
} from "./api.mts";
import {
  assertSecureBaseUrl,
  CONTRACTS_FILENAME,
  discoverMethods,
  ManifestError,
  refuseSymlinkRoot,
  GENERATED_ROOT,
  LOCK_FILENAME,
  METHODS_DIR,
  readGeneratedTree,
  readTextFile,
  renderContracts,
  REPO_ROOT,
  TIMELINE_FILENAME,
  methodFilesOf,
  notRunnableReason,
  pipeIoRequest,
  type MethodSource,
} from "./shared.mts";
import { renderTimeline, timelineMethodOf } from "./timeline.mts";

const { loadEnvConfig } = nextEnv;

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;

/**
 * How a failed call to `route` reads in the console. Both routes this script
 * calls report the same way, from the failure's problem: the status, its
 * detail and code, and its next step, which is the part that tells a stale
 * commit apart from an expired key.
 *
 * A selector method takes the selector-resolution reading of a not-found
 * first: on a committed tree that used to resolve, "no package at this address
 * any more" is the whole story, and the server spells it out. A route the base
 * URL does not serve (`request.not_found`, which is also how the SDK reads a
 * bare `404`) is never that reading: it is the route missing, not the method.
 */
function requestDetail(
  error: unknown,
  route: string,
  baseUrl: string,
  source?: MethodSource,
): string {
  if (source?.kind === "selector") {
    const selectorFailure = explainSelectorFailure(error, source.selector);
    if (selectorFailure !== null) return selectorFailure;
  }
  return describeRequestFailure(error, route, baseUrl);
}

async function runVerifyInner(): Promise<number> {
  loadEnvConfig(REPO_ROOT, false, { info: () => {}, error: console.error });

  const baseUrl = process.env.PIPELEX_BASE_URL ?? DEFAULT_API_BASE_URL;
  try {
    assertSecureBaseUrl(baseUrl);
  } catch (error) {
    console.error(`codegen:verify: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT_FAILED;
  }
  if (!process.env.PIPELEX_API_KEY) {
    console.error("codegen:verify: PIPELEX_API_KEY is not set — add it to .env.local.");
    return EXIT_FAILED;
  }

  let methods: MethodSource[];
  try {
    methods = await discoverMethods();
  } catch (error) {
    if (error instanceof ManifestError) {
      console.error(`codegen:verify: ${error.message}`);
      return EXIT_FAILED;
    }
    throw error;
  }
  if (methods.length === 0) {
    console.error(
      `codegen:verify: no methods found under ${path.relative(REPO_ROOT, METHODS_DIR)}/.`,
    );
    return EXIT_FAILED;
  }

  // A symlinked src/generated/ root would route reads — and for the writer,
  // writes and deletes — into an external target. Same refusal as the check's.
  await refuseSymlinkRoot(GENERATED_ROOT);

  const client = new PipelexApiClient();

  // Same handshake as the writer's, for the same reason: an origin that does not
  // forward selectors cannot answer the question this script asks about a
  // selector method, and it should say that once rather than per method.
  const unsupported = await assertSelectorSupport(
    client,
    baseUrl,
    selectorKindsOf(
      methods.filter((method) => method.kind === "selector").map((method) => method.selector),
    ),
  );
  if (unsupported !== null) {
    console.error(`codegen:verify: ${unsupported}`);
    return EXIT_FAILED;
  }

  console.log(`codegen:verify: ${methods.length} method(s), against ${baseUrl}`);

  let failed = false;

  for (const method of methods) {
    const outDir = path.join(GENERATED_ROOT, method.name);
    const where = path.relative(REPO_ROOT, outDir);

    const tree = await readGeneratedTree(outDir);
    if (tree.status !== "ok") {
      const what = tree.status === "no-tree" ? "no generated tree" : `no ${LOCK_FILENAME}`;
      console.error(`\n✗ ${method.name} — ${what} at ${where}/. Run \`npm run codegen\` first.`);
      failed = true;
      continue;
    }

    // `runCodegenCheck` is how the committed fingerprint is read: it is the lock
    // parser, and it surfaces the header precisely so a caller can make this
    // comparison. Its drift verdict is a bonus here — `codegen:check` owns that.
    let committedFingerprint: string;
    let committedEngine: string;
    let driftCount: number;
    try {
      const report = await runCodegenCheck({ lockContent: tree.lockContent, files: tree.files });
      committedFingerprint = report.crateFingerprint;
      committedEngine = report.engineVersion;
      driftCount = report.drifts.length;
    } catch (error) {
      if (error instanceof CodegenLockError) {
        console.error(`\n✗ ${method.name} — ${error.message}`);
        failed = true;
        continue;
      }
      throw error;
    }

    let liveFingerprint: string;
    let liveEngine: string;
    try {
      const response = await client.codegen(
        method.kind === "files"
          ? { contents: method.files, kind: "types", target: "ts-zod" }
          : { ...method.selector, kind: "types", target: "ts-zod" },
      );
      if (!response.is_valid) {
        console.error(`\n✗ ${method.name} — the closure does not resolve:`);
        for (const line of describeItems(response.errors)) console.error(line);
        failed = true;
        continue;
      }
      liveFingerprint = response.crate_fingerprint;
      liveEngine = response.engine_version;
    } catch (error) {
      console.error(
        `\n✗ ${method.name} — ${requestDetail(error, "POST /v1/codegen", baseUrl, method)}`,
      );
      failed = true;
      continue;
    }

    if (liveFingerprint !== committedFingerprint) {
      console.error(`\n✗ ${method.name} — the committed crate is not what the method resolves to.`);
      console.error(`    committed: ${committedFingerprint}`);
      console.error(`    live:      ${liveFingerprint}`);
      console.error("    Run `npm run codegen` and commit the result.");
      failed = true;
      continue;
    }

    // The contracts artifact rides `/v1/pipe-io`, not `/v1/codegen`, so the
    // crate fingerprint above says nothing about it. Compare the rendered bytes —
    // from the same request the writer sends, or the render differs on every
    // tree by the pipes it covers alone.
    try {
      const response = await client.pipeIo(pipeIoRequest(method));
      if (!response.is_valid) {
        console.error(`\n✗ ${method.name} — the method no longer resolves:`);
        for (const line of describeItems(response.errors)) console.error(line);
        failed = true;
        continue;
      }
      const notRunnable = notRunnableReason(response);
      if (notRunnable !== null) {
        console.error(`\n✗ ${method.name} — ${notRunnable}`);
        failed = true;
        continue;
      }
      const live = {
        [CONTRACTS_FILENAME]: renderContracts(
          response.pipe_io_contracts,
          response.input_form,
          response.output_form,
        ),
        [TIMELINE_FILENAME]: renderTimeline(
          timelineMethodOf(methodFilesOf(method, response), response.default_pipe_ref),
        ),
      };
      const stale: string[] = [];
      for (const [name, content] of Object.entries(live)) {
        if (content !== (await readTextFile(path.join(outDir, name)))) stale.push(name);
      }
      if (stale.length > 0) {
        console.error(
          `\n✗ ${method.name} — not what /v1/pipe-io's answer renders to today: ${stale.join(", ")}.`,
        );
        console.error("    Run `npm run codegen` and commit the result.");
        failed = true;
        continue;
      }
    } catch (error) {
      console.error(
        `\n✗ ${method.name} — ` + requestDetail(error, "POST /v1/pipe-io", baseUrl, method),
      );
      failed = true;
      continue;
    }

    console.log(
      `\n✓ ${method.name} — crate ${committedFingerprint.slice(0, 12)} matches the engine, ` +
        `${CONTRACTS_FILENAME} and ${TIMELINE_FILENAME} match /v1/pipe-io`,
    );
    if (liveEngine !== committedEngine) {
      // Not a failure. The stamp carries `engine_version`, so an engine bump
      // rewrites every artifact with zero semantic change — the fingerprint is
      // the semantic signal and it just matched. Regenerate deliberately, in its
      // own commit, rather than letting an unrelated PR carry a whole-tree diff.
      console.log(
        `    note: engine moved ${committedEngine} → ${liveEngine}; regenerating will restamp the tree with no semantic change`,
      );
    }
    if (driftCount > 0) {
      console.log(
        `    note: ${driftCount} drift(s) against the lock — run \`npm run codegen:check\``,
      );
    }
  }

  return failed ? EXIT_FAILED : EXIT_OK;
}

/**
 * The whole `npm run codegen:verify` behavior, exit code included. Never
 * throws — see the same note on `runGenerate`.
 */
export async function runVerify(): Promise<number> {
  try {
    return await runVerifyInner();
  } catch (error) {
    console.error(`codegen:verify: ${error instanceof Error ? error.stack : String(error)}`);
    return EXIT_FAILED;
  }
}
