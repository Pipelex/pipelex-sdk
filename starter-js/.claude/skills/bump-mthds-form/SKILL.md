---
name: bump-mthds-form
description: Bump the @pipelex/mthds-form dependency in pipelex-starter-js to a newer published version, and with it the @pipelex/mthds-ui that draws the run timeline. Reads the form kernel's CHANGELOG.md for the versions in between, checks the changes against the seams this repo consumes (the gate, readiness, the wire format, the React controls, the Tailwind token mirror), applies mechanical renames, updates package.json/package-lock.json, runs the checks, and prepares a commit. Use when the user says "bump mthds-form", "bump the form kernel", "update @pipelex/mthds-form", "upgrade the form package", "is there a new mthds-form version", "bump mthds-ui", "update @pipelex/mthds-ui", or asks to pull in a newer release of either package.
---

# Bump @pipelex/mthds-form

`@pipelex/mthds-form` is pre-1.0, so its `^0.x.y` range in `package.json` only auto-resolves patch bumps (npm treats the leading `0` as the major for caret purposes) — a new minor like `0.2.0 → 0.3.0` needs this repo's `package.json` edited by hand. This skill does that deliberately: read what changed, apply what can be applied mechanically, verify, then hand the user a reviewable commit.

`@pipelex/mthds-ui`, which draws the run timeline ([`docs/run-timeline.md`](../../../docs/run-timeline.md)), depends on the kernel by a pre-1.0 caret range of its own, so the two packages move together here. Raise the kernel alone past that range and npm installs a second copy of it for `@pipelex/mthds-ui`; nothing else moves the timeline onto a newer release.

This repo is a **reference template** — treat it as if the sibling `../mthds-form` checkout this workspace happens to have might not exist for whoever runs this skill. Always have a working fallback that only needs the published npm package and the public GitHub repo.

This is the sibling of the `bump-sdk` skill, with the same shape and the same staged-confirmation style: every step that changes files or runs `npm install` should be visible to the user before moving on, and the interesting judgment calls are in reading the changelog and deciding what's safe to auto-fix — lean on explaining rather than just executing. What differs is the surface: the form kernel touches this repo through more seams than the SDK does (both package entry points, a CSS import, a Tailwind token mirror, and the generated `contracts.ts` trees), and its changelog flags impact differently.

## Step 1 — Gather State

Show the user:

1. The current range in `package.json`: `node -p "require('./package.json').dependencies['@pipelex/mthds-form']"`
2. What's actually installed: `node -p "require('./node_modules/@pipelex/mthds-form/package.json').version"`
3. The latest published version: `npm view @pipelex/mthds-form version`
4. Working tree status (`git status --short`)
5. The same three for `@pipelex/mthds-ui`, with the kernel range its latest version takes: `npm view @pipelex/mthds-ui version dependencies`

**If the installed version doesn't match the `package.json` range**, this repo is very likely on a local tarball install from `make use-local`, which covers this package alongside the SDK (see the Makefile / this repo's `CLAUDE.md` § "Local package development"). A bump should target the _published_ package, not whatever's on disk from local development — tell the user and offer to run `make use-npm` first to get back to a clean baseline. Note that `make use-npm` restores **both** `@pipelex/mthds-form` and `@pipelex/sdk` to their latest published versions and re-pins `package.json` for both — if the user wants only this package restored, offer `npm install @pipelex/mthds-form@latest` instead. (`@latest` on purpose — the bare name would just re-resolve the stale caret range already in `package.json`.)

If the working tree is dirty, don't stop — this repo's checks (`make all`) don't require a clean tree — but note it, since the diff you produce at the end will sit alongside whatever else is already staged/unstaged. Ask before touching `package.json`/`package-lock.json` if either is already dirty, since your edit will land on top of unrelated in-flight changes to the same files.

## Step 2 — Determine Target Version

If both packages already equal their latest, tell the user there's nothing to bump and stop (unless they explicitly want to re-pin a specific older/newer version).

Otherwise use `AskUserQuestion` to confirm the target:

- **Latest (`{npm view version}`)** — the default, recommended path.
- **A specific version** — let the user type one (e.g. pinning to a version between current and latest, or ahead of latest if they published something not yet indexed).

Store the result as `TARGET_VERSION` (no `v` prefix, e.g. `0.3.0`). Warn if it's a downgrade from what's installed and confirm that's intended.

`UI_VERSION` is the latest `@pipelex/mthds-ui` whose `@pipelex/mthds-form` range admits `TARGET_VERSION`. When none does yet, tell the user: waiting for that release keeps one kernel, while moving the kernel alone installs a second copy of it. When only `@pipelex/mthds-ui` is behind, it moves alone and `TARGET_VERSION` is the kernel already installed.

## Step 3 — Read What Changed

You need the kernel's `CHANGELOG.md` entries for every version strictly after the current one, up to and including `TARGET_VERSION`. Get it from whichever source is available, in this order:

1. **Local sibling checkout**, if this workspace has one: `../mthds-form/CHANGELOG.md`. Fast, no network, and it's the canonical source when present.
2. **GitHub raw**, otherwise: fetch `https://raw.githubusercontent.com/Pipelex/mthds-form/main/CHANGELOG.md` (the repo is `Pipelex/mthds-form`, confirmed via `npm view @pipelex/mthds-form repository.url`). Don't assume the npm tarball ships a `CHANGELOG.md`.

Extract the entries between `## [v{CURRENT}]` (exclusive) and `## [v{TARGET_VERSION}]` (inclusive) and present them to the user, grouped by version, newest first.

**This changelog does not use a "Breaking —" bullet convention** (unlike the SDK's). It writes `### Added` / `### Changed` / `### Fixed` sections with a bold lead phrase per bullet, and flags impact in prose — "visible on the wire", a renamed export, a changed default. So instead of scanning for a marker, read each bullet against the seams this repo actually consumes, and call out every bullet that touches one:

- **The gate and readiness** — the two halves of one rule set, and the seam this repo leans on hardest. The server half is `src/lib/runInputs.ts`, which imports `gateRunInputs`, `getPipeIOContract`, `getPipeInputForm` and `describeValidationError`, plus the types `PipeIOContract`, `PipeIOContracts`, `InputForm`, `PipeInputFormDescriptor`, `RunInputsGateResult`, `Translate` and `ValidationMessageKey`; `requireContract` and `requireInputForm` are this repo's own throw-on-miss wrappers over the two lookups, not kernel exports. The browser half is `src/hooks/useRunInputs.ts`, which imports `fieldsForContract`, `computeReadiness` and `rjsfDataFromRunValues`. A semantics change on either side is what the browser/server invariant test (`src/lib/runInputs.test.ts`) exists to catch.

  Two things about this seam are worth knowing before you read the changelog against it. **`gateRunInputs` is a single call on purpose** — this repo must never re-assemble it from the kernel's lower-level steps, because the emptiness step is where such assemblies go wrong (`inputMustBeFilled` + `isFilled` agrees on every field kind the committed methods produce and diverges on a structured concept); if a release splits or renames it, that is a "needs manual review" item, never a mechanical rewiring. And **`ValidationMessageKey` fails loudly by design**: `VALIDATION_MESSAGES` in `runInputs.ts` is typed `Record<ValidationMessageKey, …>`, so a release that adds a message key breaks `make typecheck` here rather than rendering `undefined`. That is the seam working — the fix is to add this repo's English wording for the new key, not to loosen the type.

- **The wire format** — anything the changelog marks "visible on the wire" changes what the Server Action sends to the API. Unit tests mock the SDK, so only e2e sees this (Step 6).
- **The React controls** — `src/components/RunInputsForm.tsx` is the one composition: `isFilled` and the `RunField` type from the core entry, and `FieldRenderer`, `FieldPresentationProvider`, `OptionalToggle` and the `FieldEnv` type from `@pipelex/mthds-form/react`. The file seam is `src/hooks/useFileInputs.ts` (`setValueAtPath`), extracted out of `PdfForm.tsx` so a scaffolded form composes it rather than restating it — `PdfForm` now just calls the hook. Rendering changes can also break test selectors: labels come from `humanizeFieldName`, and this repo's tests query by role plus name.

  One cross-package detail worth knowing before a minor bump: `src/lib/fileInputs.ts` takes its `PipeInputFormDescriptor` and `InputFormItem` types from **`@pipelex/sdk`**, while `src/lib/runInputs.ts` takes `PipeInputFormDescriptor` from the kernel. That is not two descriptions of one artifact — both packages `export * from "mthds/protocol"`, so when their `mthds` ranges overlap npm dedupes to one copy and the two imports resolve to the _same_ type. The ranges do not always overlap, because each package moves to a new `mthds` minor in its own release (npm treats a leading `0` as the major, so `^0.25.0` and `^0.30.0` do not overlap), and then npm installs two copies and the same-named type comes from two places. TypeScript accepts one for the other as long as both copies declare it identically, so two copies can type-check clean; the day a minor changes that type, `make typecheck` fails where `fileInputs.ts` is handed a descriptor derived on the kernel side, with a message that names the type twice and explains nothing. `npm ls mthds` is the one-line diagnosis, and the cure is moving whichever package lags onto a release whose `mthds` range overlaps the other's, in the same commit.

- **Theming and Tailwind** — `src/app/layout.tsx` imports `@pipelex/mthds-form/theme.css`, and `src/app/globals.css` (Tailwind v4 is configured in CSS; there is no `tailwind.config.ts`) keeps a **mirror of the kernel's own `src/styles/tailwind-entry.css` token block** as an `@theme inline` mapping (the shadcn semantic colors and radii) plus `@source "../../node_modules/@pipelex/mthds-form/dist"`. A release that adds tokens, changes the form a token value takes, or moves the CSS entry points needs that mirror re-synced by hand — nothing automated catches it. A release that moves the kernel's own Tailwind major is the loudest case: 0.8.0 did, and a host on the previous major compiles the renamed utilities to nothing rather than failing.
- **The generated contracts type** — every `src/generated/*/contracts.ts` imports `type PipeIOContracts` from the kernel. Those files are generated and **never hand-edited** (see "Generated types" in this repo's `CLAUDE.md`): if a release renames or reshapes that type, the fix routes through the emitter upstream and `npm run codegen`, not through an edit to `src/generated/`.

- **The run timeline** — the one seam `@pipelex/mthds-ui` reaches. Read its own changelog the same way, up to `UI_VERSION`: `../mthds-ui/CHANGELOG.md`, or `https://raw.githubusercontent.com/Pipelex/mthds-ui/main/CHANGELOG.md`. This repo imports three of its entries: `./timeline` and `./timeline/react`, in the files `docs/run-timeline.md` lists, and `./static-graph`, in `scripts/lib/timeline.mts`. Its graph and its form panel reach nothing here. An entry that changes how a step is titled, read or staged changes what `npm run codegen` writes to each `timeline.ts`.

Everything else (internal refactors, non-breaking additions, docs) is FYI only — mention briefly, don't dwell.

## Step 4 — Apply What's Mechanical

For each bullet that renames an identifier written as `` `oldName` `` → `` `newName` `` (an export, an option, a CSS entry point):

1. Grep the **whole repo** for the old name — don't scope this to `src/` only. Kernel names leak into `README.md`, `CLAUDE.md`, `docs/input-form.md`, `docs/adopt-in-an-existing-project.md`, test files, and `src/app/globals.css` comments, not just the runtime import sites. Two places to leave alone: `CHANGELOG.md`'s **already-dated release entries** (`## [vX.Y.Z] - YYYY-MM-DD` — a historical record; Step 7 adds this change's entry), and **anything under `src/generated/`** — if the old name appears there, that tree needs `npm run codegen` after the bump (Step 6), never an edit.
2. **If found**: this repo needs the migration. Apply it with `Edit`, then show the diff. This matches the workspace's "no backward-compatibility shims — just change it" principle.
3. **If not found**: say so and move on — this repo is already using the new name (or never used the old surface), nothing to do.
4. **Run `make format` right after any rename**, before moving on. A literal find-and-replace changes string lengths, and this repo's Prettier config re-flows Markdown tables to keep columns aligned — a raw rename inside a `README.md` table will fail `make format-check` purely on column padding, which reads as a confusing false alarm if you hit it without knowing the rename caused it.

Not every impactful change is a mechanical rename — most of this kernel's changelog is behavior: a gate that prunes differently, a wire shape that changed, a control that renders differently. **Never guess at those.** List them clearly as a "needs manual review" checklist and let the user decide how (or whether) to adapt this repo's code before continuing. If any of these are unresolved and would break `make all`, say so explicitly — better to surface that now than have Step 6 fail with a confusing error.

## Step 5 — Apply the Version Bump

1. Run `npm install @pipelex/mthds-form@{TARGET_VERSION} @pipelex/mthds-ui@{UI_VERSION}`, both packages in the one command. It rewrites their lines in `package.json`, keeping the caret-pin style, and locks these versions themselves. Editing a range by hand and running a bare `npm install` would lock the highest release that range admits instead, which may be later than the changelog you read in Step 3. Don't add `--package-lock-only`: this needs the actual new package contents in `node_modules` (the `@source` directive and the CSS imports read the installed `dist/`, not the manifest).
2. Confirm it landed: `node -p "require('./node_modules/@pipelex/mthds-form/package.json').version"` should now read `TARGET_VERSION`, and the same line for `@pipelex/mthds-ui` should read `UI_VERSION`.

## Step 6 — Run Checks

Run `make all` (lint + format-check + typecheck + unit tests + build, per this repo's `CLAUDE.md`). The unit suite includes the browser/server invariant table (`src/lib/runInputs.test.ts`) and the form/hook tests over the kernel's real derivation — this is where a readiness or gate semantics change surfaces.

- **On success**: report and continue.
- **On failure**: show the errors. If they trace back to one of the "needs manual review" items from Step 4, connect the dots for the user rather than just dumping the error. Ask how to proceed (fix, skip, abort) — don't guess at a fix for a behavior change you flagged as needing human judgment.

Then, conditionally:

- **If any changelog entry is wire-visible or touches the gate**, offer `make test-e2e`. The wire shape a run submits only travels form → Server Action → live API on the e2e path; unit tests mock the SDK and can pass while the API rejects the new shape. It costs an LLM call per run and needs `PIPELEX_API_KEY`, so only run it with explicit user approval.
- **If any changelog entry touches the controls, `styles.css`/`theme.css`, or Tailwind classes**, the deterministic purge check now runs in `make test` as `src/app/globals.test.ts` (it compiles the stylesheet with and without the `@source` lines and requires the difference; `docs/input-form.md` explains why a class-name grep cannot serve here). Confirm it passed, then offer `make dev` for a visual pass over every example form. A styling regression here is silent: the form still renders, just subtly unstyled.
- **If any changelog entry renames or reshapes `PipeIOContracts`** (or anything else `contracts.ts` carries), run `npm run codegen` (needs `PIPELEX_API_KEY`) and commit the regenerated trees with the bump — never patch `src/generated/` by hand.
- **If `@pipelex/mthds-ui` moved**, run `npm run codegen` (needs `PIPELEX_API_KEY`) and commit the `timeline.ts` files it changed with the bump. Offer `make dev` for a look at a run's timeline in its three styles.
- **If the bump changed a minor, run `npm ls mthds @pipelex/mthds-form`** and read how many copies it reports of each. One deduped copy is the goal. Two copies of the kernel mean `@pipelex/mthds-ui` asks for another minor of it. Two copies of `mthds` mean the kernel, `@pipelex/sdk` and `@pipelex/mthds-ui` do not all sit on overlapping `mthds` ranges, which splits the shared protocol types — see the React-controls bullet in Step 3 — and a passing `make typecheck` does not settle it, since two copies can check clean. The fix is to move whichever package lags onto a release whose `mthds` range overlaps the other's: `@pipelex/sdk` alongside (the `bump-sdk` skill) when this kernel moved past it, a later kernel when the SDK is the one ahead, or a later `@pipelex/mthds-ui`. When no published release of the lagging package covers the other's range yet, the two copies stay until it does: say so to the user, and never work around the type.

## Step 7 — Update This Repo's CHANGELOG.md

This repo keeps an `## [Unreleased]` section at the top of `CHANGELOG.md` (see existing entries for the format). Add or extend a `### Changed` bullet under it, e.g.:

```markdown
- Bumped `@pipelex/mthds-form` to `{TARGET_VERSION}` (was `{OLD_VERSION}`).
- Bumped `@pipelex/mthds-ui` to `{UI_VERSION}` (was `{OLD_UI_VERSION}`).
```

If the bump changes something a consumer of this template would notice — a form control rendering differently, a wire shape their own API logs would show, a token they may have overridden — add a bullet describing it in this repo's own terms. Don't copy the kernel's changelog wording verbatim; restate it for someone reading _this_ repo's changelog who has never looked at the kernel's.

## Step 8 — Review & Commit

Present a full summary:

- `@pipelex/mthds-form`: `{OLD_VERSION} → {TARGET_VERSION}`
- `@pipelex/mthds-ui`: `{OLD_UI_VERSION} → {UI_VERSION}`
- Files changed: `package.json`, `package-lock.json`, `CHANGELOG.md`, plus any files touched by Step 4's migrations, plus any regenerated `src/generated/` trees from Step 6
- Any unresolved "needs manual review" items from Step 4

Ask the user to confirm. On confirmation:

1. Stage only the files actually touched by this bump — never `git add .` or `git add -A`. If the working tree already had unrelated changes to one of these files (flagged in Step 1), stage hunks carefully or ask the user how to separate them rather than bundling unrelated work into this commit.
2. Commit with message: `Bump @pipelex/mthds-form to {TARGET_VERSION}` (add a short body line if Step 4 applied migrations or Step 6 regenerated trees, naming them).
3. Show the commit result.

Then offer (but do not automatically execute) pushing and opening a PR — target branch `dev` per this repo's `CLAUDE.md`. Wait for explicit approval before either.

## Rules

- Never use `git add .` or `git add -A` — stage only the files this bump actually touches.
- Never push or create PRs without explicit user approval.
- Never guess at a fix for a non-mechanical change (gate semantics, wire shapes, rendering) — flag it and let the user decide.
- Never edit `src/generated/` — a kernel change that reaches those trees goes through `npm run codegen`.
- Don't assume the sibling `../mthds-form` checkout exists — always have the GitHub-raw fallback ready.
- If any step fails or the user wants to abort, stop immediately — do not continue the workflow.
