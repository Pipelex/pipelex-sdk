"use client";

import { pollGenerateImageRun, startGenerateImageRun } from "@/actions/runGenerateImagePipeline";
import { INPUT_FORM, OUTPUT_FORM, PIPE_IO_CONTRACTS } from "@/generated/generate-image/contracts";
import { TIMELINE_METHOD } from "@/generated/generate-image/timeline";
import { useRun } from "@/hooks/useRun";
import { useRunInputs } from "@/hooks/useRunInputs";
import { requireResultField } from "@/lib/resultField";
import { requireContract, requireInputForm } from "@/lib/runInputs";
import { ErrorDisplay } from "./ErrorDisplay";
import { RunDetails } from "./RunDetails";
import { RunInputsForm } from "./RunInputsForm";
import { RunProgressPanel } from "./RunProgressPanel";
import { RunResult } from "./RunResult";
import { RunStatus } from "./RunStatus";

const CONTRACT = requireContract(PIPE_IO_CONTRACTS, "generate_image", "generate_image");
const DESCRIPTOR = requireInputForm(INPUT_FORM, "generate_image", "generate_image");
const RESULT_FIELD = requireResultField(OUTPUT_FORM, CONTRACT, "generate_image", "generate_image");

const SAMPLE_PROMPT =
  "A friendly robot reading a book under a tree, soft watercolor style, warm afternoon light.";

export function ImageForm() {
  const { fields, values, setValues, ready, toData } = useRunInputs(CONTRACT, DESCRIPTOR, {
    initialValues: { image_prompt: SAMPLE_PROMPT },
  });
  // Headline demo: image generation outlasts the hosted ~30s synchronous
  // limit, and the run streams its status, then returns the image.
  const { state, run } = useRun({
    start: startGenerateImageRun,
    poll: pollGenerateImageRun,
  });

  const running = state.phase === "running";

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(toData());
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="space-y-4">
        <RunInputsForm
          fields={fields}
          values={values}
          onValuesChange={setValues}
          disabled={running}
        />
        <button
          type="submit"
          disabled={running || !ready}
          className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {running ? "Generating…" : "Generate image"}
        </button>
      </form>

      {running && (
        <RunStatus
          status={state.status}
          elapsedMs={state.elapsedMs}
          health={state.health}
          runId={state.runId}
        />
      )}
      {state.phase === "error" && <ErrorDisplay error={state.error} runId={state.runId} />}
      {state.phase === "done" && (
        <>
          <RunResult field={RESULT_FIELD} value={state.output} name="generated_image" />
          <RunDetails runId={state.runId} usage={state.usage} />
        </>
      )}
      <RunProgressPanel state={state} method={TIMELINE_METHOD} />
    </div>
  );
}
