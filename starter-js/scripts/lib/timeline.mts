/**
 * What the run timeline knows of a method: `timeline.ts`, one per generated tree.
 *
 * The timeline's simple and guided styles title a run's steps in the method's own
 * words and list the steps still to come, from the method's pipe registry, and the
 * guided style lays them out by the method's stages, from how each step reads.
 * Both are read here off the method's `.mthds` files with `@pipelex/mthds-ui`'s
 * own static builder, when the tree is generated, so a run costs no extra request
 * and what the browser is given is a committed file anyone can read.
 *
 * **No prompt, template or expression goes in it.** The file is imported by a
 * client component, so everything in it reaches whoever opens the app. Each pipe's
 * members are picked, never spread (`registryPipe`), so one a later
 * `@pipelex/mthds-ui` adds stays out until somebody picks it.
 */
import type { GraphSpec } from "@pipelex/mthds-ui";
import {
  buildStaticGraphSpecFromToml,
  makePipeRef,
  orderMthdsSources,
} from "@pipelex/mthds-ui/static-graph";
import {
  methodReadingsOf,
  type ReadingsByPipe,
  type TimelinePipeRegistry,
} from "@pipelex/mthds-ui/timeline";

type RegistryPipe = TimelinePipeRegistry[string];
type SequenceStep = Extract<RegistryPipe, { type: "PipeSequence" }>["sequential_sub_pipes"][number];
type PipeConcept = RegistryPipe["output"]["concept"];

/** What the timeline reads of a method: `timeline.ts`'s one export. */
export interface TimelineMethod {
  pipeRegistry: Record<string, object>;
  readingsByPipe: ReadingsByPipe;
}

/** The entries of `values` that say something: neither absent nor `null`. */
function stated(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value != null));
}

/**
 * What the timeline reads of a concept: its name, and what it refines. The chain
 * says whether a function's output is a file, which the timeline lists, or a value
 * passed between steps, which it hides.
 */
function registryConcept({ code, domain_code, refines }: PipeConcept): object {
  return { code, domain_code, refines: refines ?? null };
}

/** One step of a sequence or a branch of a parallel: the pipe it runs, or the value it binds, and its place. */
function registryStep(step: SequenceStep): object {
  const { authored_index } = step;
  if ("from_path" in step) {
    const { from_path, output_name, is_dotted_batch_over } = step;
    return stated({ from_path, output_name, is_dotted_batch_over, authored_index });
  }
  const { pipe_code, batch_params } = step;
  return stated({ pipe_code, batch_params, authored_index });
}

/** What a controller declares of the steps under it, which the timeline lists and names them from. */
function structureOf(pipe: RegistryPipe): Record<string, unknown> {
  switch (pipe.type) {
    case "PipeSequence":
      return { sequential_sub_pipes: pipe.sequential_sub_pipes.map(registryStep) };
    case "PipeParallel":
      return { parallel_sub_pipes: pipe.parallel_sub_pipes.map(registryStep) };
    case "PipeBatch":
      return { branch_pipe_code: pipe.branch_pipe_code, batch_params: pipe.batch_params };
    case "PipeCondition":
      // Never its `expression`, which is the method's own logic.
      return stated({
        outcome_map: pipe.outcome_map,
        outcome_order: pipe.outcome_order,
        default_outcome: pipe.default_outcome,
        outcome_words: pipe.outcome_words,
        default_outcome_words: pipe.default_outcome_words,
      });
    default:
      return {};
  }
}

/** The two hints the timeline reads of a pipe; its stage and task are in the readings. */
function registryHints(pipe: RegistryPipe): object | undefined {
  const hints = stated({ focus: pipe.hints?.focus, stakes: pipe.hints?.stakes });
  return Object.keys(hints).length === 0 ? undefined : hints;
}

/** The concepts a pipe takes, by input name: one may be the only pipe to name a concept another refines. */
function registryInputs(pipe: RegistryPipe): object {
  return Object.fromEntries(
    Object.entries(pipe.inputs).map(([name, { concept }]) => [
      name,
      { concept: registryConcept(concept) },
    ]),
  );
}

/** One pipe as the timeline reads it: its words, its hints, its concepts and the steps under it. */
function registryPipe(pipe: RegistryPipe): object {
  return {
    type: pipe.type,
    code: pipe.code,
    domain_code: pipe.domain_code,
    ...stated({
      activity: pipe.activity,
      action: pipe.action,
      description: pipe.description,
      hints: registryHints(pipe),
    }),
    inputs: registryInputs(pipe),
    output: { concept: registryConcept(pipe.output.concept) },
    ...structureOf(pipe),
  };
}

/**
 * How each step reads, by pipe: its stage, task, focus and stakes, where the
 * method reads that pipe alike everywhere it uses it.
 */
function readingsOf(spec: GraphSpec): ReadingsByPipe {
  return Object.fromEntries(
    Object.entries(methodReadingsOf(spec).pipes).map(([ref, { stage, task, focus, stakes }]) => [
      ref,
      { stage: stage.value, task: task.value, focus: focus.value, stakes: stakes.value },
    ]),
  );
}

/** The pipes a graph draws: every one a run entered where the graph is can reach. */
function pipesDrawn(spec: GraphSpec): string[] {
  return spec.nodes.flatMap(({ domain_code, pipe_code }) =>
    domain_code && pipe_code ? [makePipeRef(domain_code, pipe_code)] : [],
  );
}

/**
 * Read a method's `.mthds` files, each one's text keyed by its tree path, as the
 * crate routes take them and `/v1/pipe-io` echoes them.
 *
 * A step reads by where it stands, so the method is walked from its entry pipe.
 * `make add-method --pipe` can give a form any other pipe, so the pipes that walk
 * does not reach are read too, walked from the one that reaches the most first; a
 * pipe already reached keeps what the earlier walk said of it.
 */
export function timelineMethodOf(
  files: Readonly<Record<string, string>>,
  entryPipeRef: string | null,
): TimelineMethod {
  const texts = orderMthdsSources(
    Object.entries(files).map(([name, content]) => ({ name, content })),
  ).map(({ content }) => content);
  if (texts.length === 0) return { pipeRegistry: {}, readingsByPipe: {} };

  // Each walk is reduced to what is kept of it: a graph holds the whole registry.
  const walkFrom = (entryPipe: string) => {
    const { spec } = buildStaticGraphSpecFromToml(texts, { entryPipe });
    return { size: spec.nodes.length, drawn: pipesDrawn(spec), read: readingsOf(spec) };
  };
  const main = buildStaticGraphSpecFromToml(
    texts,
    entryPipeRef === null ? {} : { entryPipe: entryPipeRef },
  ).spec;
  const registry = main.pipe_registry ?? {};

  const reached = new Set(pipesDrawn(main));
  let readingsByPipe = readingsOf(main);
  const others = Object.keys(registry)
    .filter((ref) => !reached.has(ref))
    .map(walkFrom)
    .sort((a, b) => b.size - a.size);
  for (const { drawn, read } of others) {
    const unread = drawn.filter((ref) => !reached.has(ref));
    readingsByPipe = {
      ...readingsByPipe,
      ...Object.fromEntries(unread.flatMap((ref) => (read[ref] ? [[ref, read[ref]]] : []))),
    };
    for (const ref of unread) reached.add(ref);
  }

  return {
    pipeRegistry: Object.fromEntries(
      Object.entries(registry).map(([ref, pipe]) => [ref, registryPipe(pipe)]),
    ),
    readingsByPipe,
  };
}

/**
 * The header every `timeline.ts` opens with. Unstamped on purpose, for the reason
 * `CONTRACTS_HEADER` gives.
 */
export const TIMELINE_HEADER = [
  "// ---------------------------------------------------------------------------",
  "// AUTOGENERATED by `npm run codegen` — DO NOT EDIT.",
  "//",
  "// What the run timeline knows of the method, read off its `.mthds` files: each",
  "// pipe's words and the steps under it (`pipeRegistry`), and each step's stage,",
  "// task, focus and stakes (`readingsByPipe`), all keyed by namespaced pipe ref.",
  "// A client component imports it, so it holds no prompt, template or expression.",
  "//",
  "// Not signed by the codegen lock — its SHA-256 lives in this tree's",
  "// `sources.json` under `derived`, and `npm run codegen:check` compares it.",
  "// ---------------------------------------------------------------------------",
].join("\n");

/**
 * Render one method's `timeline.ts`, byte for byte, for the writer and
 * `npm run codegen:verify` alike.
 *
 * The registry goes through `unknown` because it is deliberately less than its
 * type: a `PipeLLM` there declares a prompt, and here it has none.
 */
export function renderTimeline(method: TimelineMethod): string {
  return [
    TIMELINE_HEADER,
    "",
    'import type { ReadingsByPipe, TimelinePipeRegistry } from "@pipelex/mthds-ui/timeline";',
    "",
    `const PIPE_REGISTRY: unknown = ${JSON.stringify(method.pipeRegistry, null, 2)};`,
    "",
    `const READINGS_BY_PIPE: ReadingsByPipe = ${JSON.stringify(method.readingsByPipe, null, 2)};`,
    "",
    "export const TIMELINE_METHOD = {",
    "  pipeRegistry: PIPE_REGISTRY as TimelinePipeRegistry,",
    "  readingsByPipe: READINGS_BY_PIPE,",
    "};",
    "",
  ].join("\n");
}
