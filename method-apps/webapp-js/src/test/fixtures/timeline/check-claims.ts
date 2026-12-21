// ---------------------------------------------------------------------------
// TEST FIXTURE — not a method this app ships.
//
// The `timeline.ts` that `npm run codegen` wrote for the `check-claims` method of
// pipelex-starter-js (the gallery), recorded below this banner so the run
// timeline's tests draw a method with several stages, a batch and a condition.
// ---------------------------------------------------------------------------

import type { ReadingsByPipe, TimelinePipeRegistry } from "@pipelex/mthds-ui/timeline";

const PIPE_REGISTRY: unknown = {
  "check_claims.check_claims": {
    type: "PipeSequence",
    code: "check_claims",
    domain_code: "check_claims",
    description: "Split the text into claims, check each one, then word the overall verdict",
    inputs: {
      text: {
        concept: {
          code: "Text",
          domain_code: "native",
          refines: null,
        },
      },
    },
    output: {
      concept: {
        code: "FactCheck",
        domain_code: "check_claims",
        refines: null,
      },
    },
    sequential_sub_pipes: [
      {
        pipe_code: "split_claims",
      },
      {
        pipe_code: "check_each_claim",
      },
      {
        pipe_code: "word_verdict",
      },
      {
        pipe_code: "assemble_fact_check",
      },
    ],
  },
  "check_claims.split_claims": {
    type: "PipeLLM",
    code: "split_claims",
    domain_code: "check_claims",
    activity: "Listing the claims the text makes",
    action: "List the claims the text makes",
    description: "List the distinct factual claims the text makes",
    inputs: {
      text: {
        concept: {
          code: "Text",
          domain_code: "native",
          refines: null,
        },
      },
    },
    output: {
      concept: {
        code: "Claim",
        domain_code: "check_claims",
        refines: "native.Text",
      },
    },
  },
  "check_claims.check_each_claim": {
    type: "PipeBatch",
    code: "check_each_claim",
    domain_code: "check_claims",
    description: "Check every claim, each on its own",
    inputs: {
      claims: {
        concept: {
          code: "Claim",
          domain_code: "check_claims",
          refines: "native.Text",
        },
      },
    },
    output: {
      concept: {
        code: "ClaimCheck",
        domain_code: "check_claims",
        refines: null,
      },
    },
    branch_pipe_code: "check_claim",
    batch_params: {
      input_list_stuff_name: "claims",
      input_item_stuff_name: "claim",
    },
  },
  "check_claims.check_claim": {
    type: "PipeLLM",
    code: "check_claim",
    domain_code: "check_claims",
    activity: "Checking each claim",
    action: "Check a claim",
    description: "Judge whether one claim holds up against well-established knowledge",
    inputs: {
      claim: {
        concept: {
          code: "Claim",
          domain_code: "check_claims",
          refines: "native.Text",
        },
      },
    },
    output: {
      concept: {
        code: "ClaimCheck",
        domain_code: "check_claims",
        refines: null,
      },
    },
  },
  "check_claims.word_verdict": {
    type: "PipeCondition",
    code: "word_verdict",
    domain_code: "check_claims",
    activity: "Wording the verdict",
    action: "Word the verdict",
    description:
      "Word the overall verdict one way when every claim holds, another when any is doubtful",
    inputs: {
      checks: {
        concept: {
          code: "ClaimCheck",
          domain_code: "check_claims",
          refines: null,
        },
      },
    },
    output: {
      concept: {
        code: "Verdict",
        domain_code: "check_claims",
        refines: "native.Text",
      },
    },
    outcome_map: {
      all_hold: "word_reliable_verdict",
      some_doubtful: "word_doubtful_verdict",
    },
    default_outcome: "word_doubtful_verdict",
  },
  "check_claims.word_reliable_verdict": {
    type: "PipeLLM",
    code: "word_reliable_verdict",
    domain_code: "check_claims",
    activity: "Writing the verdict",
    action: "Say that the claims hold",
    description: "Word the verdict on a text whose every claim holds",
    inputs: {
      checks: {
        concept: {
          code: "ClaimCheck",
          domain_code: "check_claims",
          refines: null,
        },
      },
    },
    output: {
      concept: {
        code: "Verdict",
        domain_code: "check_claims",
        refines: "native.Text",
      },
    },
  },
  "check_claims.word_doubtful_verdict": {
    type: "PipeLLM",
    code: "word_doubtful_verdict",
    domain_code: "check_claims",
    activity: "Writing the verdict",
    action: "Say which claims are doubtful",
    description: "Word the verdict on a text with at least one doubtful claim",
    inputs: {
      checks: {
        concept: {
          code: "ClaimCheck",
          domain_code: "check_claims",
          refines: null,
        },
      },
    },
    output: {
      concept: {
        code: "Verdict",
        domain_code: "check_claims",
        refines: "native.Text",
      },
    },
  },
  "check_claims.assemble_fact_check": {
    type: "PipeCompose",
    code: "assemble_fact_check",
    domain_code: "check_claims",
    description: "Put the overall verdict and the checked claims together",
    inputs: {
      verdict: {
        concept: {
          code: "Verdict",
          domain_code: "check_claims",
          refines: "native.Text",
        },
      },
      checks: {
        concept: {
          code: "ClaimCheck",
          domain_code: "check_claims",
          refines: null,
        },
      },
    },
    output: {
      concept: {
        code: "FactCheck",
        domain_code: "check_claims",
        refines: null,
      },
    },
  },
};

const READINGS_BY_PIPE: ReadingsByPipe = {
  "check_claims.check_claims": {
    stage: null,
    task: null,
    focus: "standard",
    stakes: null,
  },
  "check_claims.split_claims": {
    stage: "analysis",
    task: "writing",
    focus: "standard",
    stakes: null,
  },
  "check_claims.check_each_claim": {
    stage: "judgment",
    task: null,
    focus: "key",
    stakes: null,
  },
  "check_claims.check_claim": {
    stage: "judgment",
    task: null,
    focus: "key",
    stakes: null,
  },
  "check_claims.word_verdict": {
    stage: "drafting",
    task: null,
    focus: "standard",
    stakes: null,
  },
  "check_claims.word_reliable_verdict": {
    stage: "drafting",
    task: "writing",
    focus: "standard",
    stakes: null,
  },
  "check_claims.word_doubtful_verdict": {
    stage: "drafting",
    task: "writing",
    focus: "standard",
    stakes: null,
  },
  "check_claims.assemble_fact_check": {
    stage: "support",
    task: null,
    focus: "minor",
    stakes: null,
  },
};

export const TIMELINE_METHOD = {
  pipeRegistry: PIPE_REGISTRY as TimelinePipeRegistry,
  readingsByPipe: READINGS_BY_PIPE,
};
