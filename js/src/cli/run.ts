/**
 * `pipelex-sdk run`: run one method and print its main output.
 *
 * Every check that needs no request comes first, in this order, so that a mistake costs nothing:
 * the flags, `--pipe`'s form, the method (a path is read from disk), the inputs, the poll interval
 * and the key. Then the inputs are prepared, which uploads each local file at a file input; the
 * run is started through the SDK's start-and-wait, whose `onStarted` gives the run id to stderr
 * as soon as the run exists; and the main output reaches stdout once the run completes, however
 * long that takes.
 */

import {
  ArtifactFetchError,
  MissingMainStuffError,
  ProblemError,
  RunFailedError,
  StoredTextLoadError,
  renderInputsTemplate,
} from "../index.js";
import type { PipeInputFormDescriptor, PipelexApiClient, RunResults } from "../index.js";
import { parseFlags } from "./args.js";
import { readBundle } from "./bundle.js";
import { makeClient, readPollInterval } from "./environment.js";
import { RUN_HELP } from "./help.js";
import { readInputs } from "./inputs.js";
import {
  CommandError,
  EXIT_INTERRUPTED,
  EXIT_OK,
  Interrupted,
  untilInterrupted,
  usageError,
  writeLines,
} from "./io.js";
import type { CommandIO } from "./io.js";
import { checkPipeRef, classifyMethod } from "./method.js";
import { presentError, printResult } from "./present.js";
import { crateSelector, describePipe, runSelector } from "./source.js";
import type { MethodSource } from "./source.js";

const RUN_FLAGS = {
  method: { type: "string" },
  pipe: { type: "string" },
  inputs: { type: "string" },
  "inputs-template": { type: "boolean" },
} as const;

/** Where a run stands, which decides what an interrupt and a failure say. */
type Stage =
  | { readonly kind: "local" }
  | { readonly kind: "starting" }
  | { readonly kind: "started"; readonly runId: string };

/**
 * Say on stderr how many items each input declared `Concept[N]` takes: the template shows one
 * example element whatever the count, and its JSON has no room for a comment. The standard states
 * an `item_count` on an input alone, never on a field inside one.
 */
function writeFixedCounts(descriptor: PipeInputFormDescriptor, io: CommandIO): void {
  for (const field of descriptor.fields) {
    if (field.kind !== "list" || field.item_count == null) continue;
    io.writeStderr(
      `The input "${field.name}" takes exactly ${field.item_count} items, and the template shows one.\n`,
    );
  }
}

/** Run `pipelex-sdk run` and return its exit code. */
export async function runCommandRun(args: readonly string[], io: CommandIO): Promise<number> {
  const flags = parseFlags("run", args, RUN_FLAGS);
  if (flags.help) {
    io.writeStdout(RUN_HELP);
    return EXIT_OK;
  }
  const method = flags.strings.get("method");
  if (method === undefined) {
    throw usageError("--method is required.", ["Run 'pipelex-sdk run --help' to see its flags."]);
  }
  const inputsSource = flags.strings.get("inputs");
  const templateOnly = flags.booleans.has("inputs-template");
  if (templateOnly && inputsSource !== undefined) {
    throw usageError("--inputs-template prints the inputs a run takes, so it takes no --inputs.");
  }
  const pipe = flags.strings.get("pipe");
  if (pipe !== undefined) checkPipeRef(pipe);

  let stage: Stage = { kind: "local" };
  try {
    // Raced like the inputs read: a bundle on a stalled mount must not hold the command.
    const source = await untilInterrupted(() => methodSource(method), io.interrupt);
    const inputs = inputsSource === undefined ? undefined : await readInputs(inputsSource, io);
    const intervalMs = readPollInterval(io);
    const client = makeClient(io);

    if (templateOnly) {
      const described = await describePipe(client, source, pipe, io.interrupt);
      const template = renderInputsTemplate(described.descriptor, {
        explicit: false,
        format: "json",
      });
      io.writeStdout(`${template}\n`);
      writeFixedCounts(described.descriptor, io);
      return EXIT_OK;
    }

    const prepared = await prepare(client, source, pipe, inputs, io);
    const results: RunResults = await untilInterrupted(() => {
      return client.startAndWaitForResult(
        {
          ...runSelector(source),
          ...(pipe === undefined ? {} : { pipe_code: pipe }),
          ...(prepared === undefined ? {} : { inputs: prepared }),
        },
        {
          // A run takes as long as it takes: the command waits for it until it ends or the
          // person interrupts.
          timeoutMs: Number.POSITIVE_INFINITY,
          ...(intervalMs === undefined ? {} : { intervalMs }),
          signal: io.interrupt,
          artifacts: ["main_stuff"],
          onStarting: () => {
            // Only once a request that may create a run is about to leave: an interrupt before
            // it, during the version handshake included, starts nothing, and the command says so.
            stage = { kind: "starting" };
          },
          onStarted: (ack) => {
            if (io.interrupt.aborted) return;
            stage = { kind: "started", runId: ack.pipeline_run_id };
            io.writeStderr(`Run started: ${ack.pipeline_run_id}\n`);
          },
        },
      );
    }, io.interrupt);
    printResult(results.main_stuff, io);
    return EXIT_OK;
  } catch (error) {
    if (!(error instanceof Interrupted)) {
      if (error instanceof StoredTextLoadError && error.wireResults !== undefined) {
        // The run completed, and the error carries its answer, a bare runner's blocking run of
        // which nothing else keeps a copy: the output is printed as answered, each stored text
        // still its reference, before the failure is.
        printResult(error.wireResults.main_stuff, io);
      }
      const runId = waitedOnRun(stage, error);
      const warning =
        runId !== undefined
          ? // Only following a completed run's link fetches an artifact while the command waits.
            error instanceof ArtifactFetchError
            ? runOutputUnfetchedLine(runId)
            : runStillGoingLine(runId)
          : mayHaveStarted(stage, error)
            ? RUN_MAY_HAVE_STARTED_LINE
            : undefined;
      if (warning === undefined) throw error;
      // A failure that says nothing of a run that exists, or may: a wrapper must not read it as a
      // failed run and pay for another.
      const presented = presentError(error);
      writeLines(io, [...presented.lines, warning]);
      return presented.exitCode;
    }
    throw new CommandError(interruptMessage(stage, templateOnly), {
      exitCode: EXIT_INTERRUPTED,
      bare: true,
    });
  }
}

/**
 * The run a failure met while waiting leaves to be named: the run that exists when the failure is
 * not its own outcome, a failed run or a completed one without its output or with a stored text the
 * command could not load, but an unreachable API, a refused poll or an output handed back by
 * reference that could not be fetched.
 */
function waitedOnRun(stage: Stage, error: unknown): string | undefined {
  if (stage.kind !== "started") return undefined;
  if (
    error instanceof RunFailedError ||
    error instanceof MissingMainStuffError ||
    error instanceof StoredTextLoadError
  ) {
    return undefined;
  }
  return stage.runId;
}

/**
 * Whether a failure met once a request that may create a run was sent, and before the API named
 * the run, leaves it unknown whether one was created. The error's problem says it, its `retry`
 * being `outcome_unknown`: the SDK reads it so when the answer was lost to a time limit, a
 * connection that closed once the request had left or a gateway that cut the request off, when it
 * came back unreadable, or when the edge answered a server error with no problem document, and a
 * problem document the API answered says it as received. A failure that proves nothing was sent,
 * and an answer refusing the request before anything ran, say no run was created.
 */
function mayHaveStarted(stage: Stage, error: unknown): boolean {
  return (
    stage.kind === "starting" && error instanceof ProblemError && error.retry === "outcome_unknown"
  );
}

/** The line under a failure that leaves it unknown whether a run was created. */
export const RUN_MAY_HAVE_STARTED_LINE =
  "A run may have started on the server without the command learning of it, so check before starting it again.";

/** The line under a failure met while waiting on a run that exists. */
export function runStillGoingLine(runId: string): string {
  return `Run ${runId} may still be going on the server, so do not start it again.`;
}

/** The line under a completed run whose output, handed back by reference, could not be fetched. */
export function runOutputUnfetchedLine(runId: string): string {
  return `Run ${runId} completed, but its output could not be fetched: read its results again rather than start it again.`;
}

/** The method `--method` names, a path being read from disk. */
async function methodSource(method: string): Promise<MethodSource> {
  const selector = classifyMethod(method);
  switch (selector.kind) {
    case "address":
      return { kind: "address", methodRef: selector.methodRef };
    case "catalog":
      return { kind: "catalog", methodId: selector.methodId };
    case "path":
      return { kind: "bundle", files: await readBundle(selector.path) };
  }
}

/**
 * Upload the local files the inputs name at the method's file inputs, through the SDK's input
 * preparation, and report each upload on stderr. Inputs that are absent or empty are sent as they
 * are, with no request: there is nothing to upload.
 */
async function prepare(
  client: PipelexApiClient,
  source: MethodSource,
  pipe: string | undefined,
  inputs: Record<string, unknown> | undefined,
  io: CommandIO,
): Promise<Record<string, unknown> | undefined> {
  if (inputs === undefined || Object.keys(inputs).length === 0) return inputs;
  const prepared = await untilInterrupted(
    () =>
      client.prepareInputs({
        ...crateSelector(source),
        ...(pipe === undefined ? {} : { pipe_ref: pipe }),
        inputs,
        // Once interrupted, no upload starts after the pipe I/O answer arrives.
        signal: io.interrupt,
      }),
    io.interrupt,
  );
  for (const upload of prepared.uploads) {
    io.writeStderr(`Uploaded ${upload.filename} as ${upload.uri}\n`);
  }
  return prepared.inputs;
}

/** What an interrupt says, by where the run stood. */
function interruptMessage(stage: Stage, templateOnly: boolean): string {
  if (templateOnly) return "Interrupted.";
  switch (stage.kind) {
    case "local":
      return "Interrupted. No run was started.";
    case "starting":
      return "Interrupted before the API answered with a run id. A run may or may not have started on the server.";
    case "started":
      return `Interrupted. Run ${stage.runId} keeps going on the server.`;
  }
}
