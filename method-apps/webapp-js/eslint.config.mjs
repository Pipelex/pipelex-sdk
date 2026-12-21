import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = defineConfig([
  ...nextVitals,
  // `src/generated/**` is written verbatim from the codegen API and hashed
  // against per-file stamps — any autofixing rule is a byte rewrite that would
  // break the trust chain. `tsc` still covers the trees (they sit inside the
  // base tsconfig), which is the check that matters for generated code.
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "src/generated/**"]),
  {
    // Route diagnostics through structured errors (classifyPipelineError),
    // not stray console writes. Mirrors mthds-js / mthds-ui.
    rules: {
      "no-console": "error",
    },
  },
  {
    // The run timeline's view knows nothing of where its snapshots come from,
    // so another app can lift these files whole and write one reader of its
    // own (docs/run-timeline.md). They import React, the timeline's entries in
    // `@pipelex/mthds-ui` and each other, and nothing else: an allowlist rather
    // than a list of what to refuse, since `@/lib/errors` or any other module
    // of this app would bring the SDK in by the back door.
    files: [
      "src/lib/progressReader.ts",
      "src/hooks/useRunProgress.ts",
      "src/components/RunTimelineView.tsx",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex:
                "^(?!(react|@pipelex/mthds-ui/timeline|@pipelex/mthds-ui/timeline/react|@/lib/progressReader|@/hooks/useRunProgress|@/components/RunTimelineView)$)",
              message:
                "The run timeline's view imports React and @pipelex/mthds-ui only, never the SDK, an action or Next.js, so it can be lifted whole: read progress through a ProgressReader instead.",
            },
          ],
        },
      ],
    },
  },
  {
    // e2e specs may log for debugging — same carve-out the siblings give tests.
    files: ["e2e/**/*.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    // Build/tooling files (root configs, skill CLI scripts) write to the
    // terminal by design — there is no classifyPipelineError there, console
    // IS the output channel. Mirrors mthds-js's CLI-entrypoint carve-out.
    files: ["*.config.{ts,mts,cts,js,mjs,cjs}", ".claude/skills/**/*.mjs", "scripts/**/*.mts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    // A detached process on Windows has no console, so it, or a console program
    // it starts, opens a visible window unless it is started hidden.
    files: ["scripts/**/*.mts", "e2e/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            'ObjectExpression:has(> Property[key.name="detached"][value.value=true]):not(:has(> Property[key.name="windowsHide"][value.value=true]))',
          message: "Start a detached process with `windowsHide: true`, or Windows opens a console.",
        },
      ],
    },
  },
]);

export default eslintConfig;
