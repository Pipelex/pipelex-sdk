# Changelog

## [Unreleased]

### Changed

- **The starter runs on `@pipelex/mthds-form` 0.63.0**: moved from 0.61.0. An integer past `Number.MAX_SAFE_INTEGER` typed in a box of JSON leaves the form as a `bigint`, which a Server Action and the SDK carry to the run digit for digit and `JSON.stringify` throws on, so `runInputBytes` (`src/lib/runRequest.ts`) now counts one as React writes it on the wire, and a text starting with `$` too, instead of skipping the size check. A project made earlier moves both packages, `npm install @pipelex/mthds-form@0.63.0 @pipelex/mthds-ui@0.89.0`, and takes that change with them.
- **The starter's run timeline runs on `@pipelex/mthds-ui` 0.89.0**: moved from 0.86.0. A failed run names the step that ended it, where the timeline could name a deeper failure the method tolerates.

### Fixed

- **A method that takes JSON runs from the form**: a filled `native.JSON` input, a `dict` or an input of any type was refused with "must be object". The JSON typed there reaches the run as the value it spells, and a text that is not JSON is refused under its box in plain words.

## [v0.98.1] - 2026-12-28

### Added

- **Lists with gaps**: `make add-method` writes, for a method whose output is declared `X?[]`, an adapter that types the output as `ListWithGaps<Code>` and never parses a gap, the absence document of a missing item, as a value. `wireListWithGaps` and `itemOrGap` in `src/lib/wireOutput.ts` do the reading, and `<RunResult>` names each missing item with its reason above the result.

### Changed

- **`wireListOutput` refuses a gap**: a list the method declares without gaps that holds one is refused, naming the item and its reason. A generated schema whose fields are all optional would have read it as an item of empty fields.
- **The starter runs on `@pipelex/sdk` 0.98.0**: moved from 0.97.0.
- **The starter runs on `@pipelex/mthds-form` 0.61.0**: moved from 0.60.2. A `contracts.ts` that states `optional_items`, which the API writes for a list declared `X?[]` once it runs the MTHDS standard 14.0.0, now compiles, where the older form kernel's types refuse it: a project made earlier moves both packages, `npm install @pipelex/mthds-form@0.61.0 @pipelex/mthds-ui@0.86.0`, before it regenerates such a method. An input declared `X?[]` is filled like any list, and the form never sends a gap.
- **The run timeline runs on `@pipelex/mthds-ui` 0.86.0**: moved from 0.85.1. The run timeline reads a step whose output is declared `X??` or `X?[]` as it reads `X?` and `X[]`, where the reading of what the step does could go missing. `npm ls mthds` lists one version, 0.52, which the SDK, the form kernel and this package share.

## [v0.97.1] - 2026-12-28

### Changed

- **The starter runs on `@pipelex/sdk` 0.97.0 and `@pipelex/mthds-form` 0.60.2**: moved from 0.93.1 and 0.60.1. The MTHDS standard 13.0.0 states an output's `presence` in its contract, and a `contracts.ts` that states it, which the older form kernel refused, now compiles, as does one generated before it. The demo methods' trees are regenerated and state it, and the next `npm run codegen` writes it into the trees of your own methods, which `npm run codegen:verify` reports until then. The SDK also refuses a method whose `.mthds` file holds what looks like a key, before anything is sent. `npm ls mthds` lists two versions, 0.51 under the SDK and the form kernel and 0.48 under the run timeline's `@pipelex/mthds-ui`, until that package moves too.

## [v0.94.0] - 2026-12-25

### Changed

- **The starter's tests of the run inputs**: `src/lib/runInputs.test.ts` drops the cases another case covers and checks the whole error of a refused input. The starter's own code and its dependencies are unchanged, so a project made earlier has nothing to take.

## [v0.93.2] - 2026-12-23

### Changed

- **The starter runs on `@pipelex/sdk` 0.93.1**: moved from 0.90.0. A long text, HTML or JSON value that a run keeps in storage now loads with its value when its reference spells that value's own field as `null`, as in `{ url, size, mime_type, preview, text: null }`. It loaded as `null` before, so the generated parser refused the result and the form showed an error in its place. A project made earlier takes the fix with `npm install @pipelex/sdk@0.93.1`, since its range does not reach that version. Nothing else changes in what the starter does.

## [v0.93.1] - 2026-12-23

### Changed

- **The starter runs on `@pipelex/mthds-form` 0.60.1**: moved from 0.57.0. The PDF input's drop zone reads "Drop a file or browse", with "or paste a link" inside it, in place of "Paste a link instead" under it. A link is taken when the person presses Add or Enter, where it was taken as it was typed, only an `https://` or `pipelex-storage://` address is accepted, and it then shows as a line with its name and where the run reads it from. A choice inside a structure, as "Audience" in the "Complex inputs" tab, is a select, where it was segmented buttons; every number has its steppers, a rating or a bounded number included, and a `native.Date` input is one date picker. In a result, a picture is sized to its column with its format and size under it, a text holding HTML is drawn formatted from a safe list of elements, and an icon over either one shows its JSON or its source; a page of a document shows its picture beside its text; an empty list reads `—` and "0 items"; a structure's values start right after their labels; and a list of records inside a structure is a table that scrolls sideways. A text input whose format is `date-time` is a day picker, where it took a date and a time: it sends midnight UTC of the day picked, or keeps the time the value already held. What the form sends for any other value is unchanged. A project's own tests that press "Paste a link instead", or that pick such a choice as a radio button, change with it, and a project that supplies a whole `FieldStrings` of its own adds the new keys.
- **The run timeline runs on `@pipelex/mthds-ui` 0.85.1**: moved from 0.82.0, the release that takes the kernel 0.60. The timeline draws as it did, and `npm ls mthds @pipelex/mthds-form` still lists one copy of each.

### Fixed

- **A file refused in a selection of several is no longer dropped in silence**: picking a file over the size limit together with a valid one, in that order, showed no error, and the run went without the refused file. `useFileInputs` now keeps each file's error until that file is replaced or the form is edited. A project made earlier takes the fix by copying `src/hooks/useFileInputs.ts`.

## [v0.92.1] - 2026-12-22

### Changed

- **The starter runs on `@pipelex/mthds-form` 0.57.0**: moved from 0.56.1. A row of a plural input left blank is dropped from what the Run button sends, at any depth, so a method receives only the rows a person filled; a half-filled row is still refused, and a list of a fixed count keeps its rows, so a blank one still holds Run. When the gate refuses a list, the row its message names counts the filled rows only. Nothing else changes in how the form looks or runs.
- **The run timeline runs on `@pipelex/mthds-ui` 0.82.0**: moved from 0.81.0, the release that takes the kernel 0.57. The timeline draws as it did, and `npm ls mthds @pipelex/mthds-form` still lists one copy of each.

### Fixed

- **A blank row of a plural text input no longer fails the run**: adding a row to the "Complex inputs" tab's "Must include" list and leaving it empty sent `{}`, since a text's value is optional beside the reference that may replace it, and the API refused the run because the text held neither. The blank row is now left out, as it is for a list of Markdown, HTML or JSON and of any concept refining one.

## [v0.92.0] - 2026-12-21

### Added

- **The run timeline has a style switch, and remembers the choice**: three buttons in the timeline's corner offer the simple style, the run's steps as one checklist, the guided style, and the detailed style, the rows and time axis the timeline drew until now. The style a person picks is kept in their browser for every run.
- **`npm run codegen` writes a `timeline.ts` in each generated tree**: the method's step titles and stages, which the run timeline draws, read off the method's `.mthds` files. It holds no prompt, template or expression. `npm run codegen:check` and `codegen:verify` cover it as they cover `contracts.ts`.

### Changed

- **A run's timeline opens in the guided style**: the run's steps in the method's own words, laid out by the method's stages, with the steps still to come, where it opened on one row per pipe labelled by its code. The "Check claims" method now says each step's stage and words its steps for a person following the run, so its tab shows an analysis, a judgment and a drafting stage.
- **A run shows from the click, in one display**: the timeline appears as soon as a form is submitted, with the method's steps listed as still to come, where it came seconds later under a status card that said the same thing. The run's id and the note shown when polling is in trouble now stand under the timeline. The status card shows only where there is no timeline to draw, as on an API that serves no progress.
- **`<RunProgressPanel>` takes the method's `TIMELINE_METHOD` and the pipe the form runs, and shows the status card itself (Breaking)**: a form renders `<RunProgressPanel state={state} method={TIMELINE_METHOD} entryPipeRef="<domain>.<pipe_code>" />`, importing `TIMELINE_METHOD` from `@/generated/<method>/timeline`, and no `<RunStatus>` beside it. `make add-method` writes it. `<RunTimelineView>` takes the page's `theme`, the style with `timelineStyle` and `onTimelineStyleChange`, and the method's `pipeRegistry`, `readingsByPipe` and `entryPipeRef`, with a `fallback` and a `footer`, all optional. `useRunProgress` answers `{ snapshot, unavailable, stale }`, where it answered the snapshot alone.

- **The "Text entities", "Image generation", "Complex inputs" and "Text stats" tabs' generated files match today's engine**: regenerated, so each tree's `types.ts` and `binder.ts` add `TextWireSchema`, `parseTextWire` and `serializeTextWire`, the shape of a text the runtime stores and hands back as a reference (`url`, `size`, `mime_type`, `preview`) instead of its value, and each `contracts.ts` lets a text arrive in that shape, where its `text` was required. The "PDF summary" tree is restamped with no change. `make codegen-verify` passes again on every tree.

### Fixed

- **A progress snapshot whose optional members are `null` is drawn**: such a member is left out, as an absent one is, where the read failed.

## [v0.90.1] - 2026-12-20

### Changed

- **The starter runs on `@pipelex/mthds-form` 0.56.1 and `@pipelex/sdk` 0.90.0, with one copy of `mthds`**: moved from 0.44.0 and 0.74.0, so the kernel, the SDK and `@pipelex/mthds-ui` share `mthds` 0.48, the client of MTHDS `12.0.0`. The form is drawn anew: a text, a number or a date is a filled well, a long text grows as it is typed, a number has its steppers on either side, a few options are segmented buttons, a yes or no is a switch, and an optional input carries an "Optional" pill. A filled document is one line, its name with Replace and Remove, with no preview, and a filled picture is the picture itself. A document input whose method marks it as a web page asks for its address first, and a recording shows its length and plays. In a result, a whole amount of money has no decimals, a negative number takes the true minus sign (`−`), an absent value shows `—`, a choice with no tones is a neutral badge, a table ends on its totals, and a transcript is drawn beside its player. A project's own tests that find a file's preview in the form, or that read such an amount as text, change with it. The SDK's breaking changes in between reach nothing the starter calls.
- **The run timeline runs on `@pipelex/mthds-ui` 0.81.0**: moved from 0.61.0. The timeline keeps its detailed style, under a new headline: "Working on it · 12s" while the run goes, above the platform's one-line summary, then "Done in 6.4s" and how many steps that took. Its axis ticks in whole seconds with a faint gridline at each, and a duration reads with one decimal above a second ("42.0s") and in seconds up to eight minutes. The component's simple and guided styles still need the starter to pass `timelineStyle` and a pipe registry, which it does not yet.

### Fixed

- **An audio input takes every recording the runtime reads**: `make add-method` writes the form kernel's whole list into `ALLOWED_MIMES` when the method states no format, so a CAF, Matroska, WMA, 3GP, 3G2 or AMR recording is taken, where the form and the upload's check refused it. A method added before keeps the list it was written with.
- **An input that states its file formats takes exactly those**: `make add-method` writes a method's `ALLOWED_MIMES` from the formats each input states, such as Markdown or SVG, where it wrote the usual formats of a document, an image or a recording, so the form and the upload's check take the same files.
- **The upload's check takes a recording by its extension, as the form does**: a recording the browser could not name, or reported as a video or under an older name such as `audio/x-wav`, is granted its upload, where it was refused after the dropzone took it.

## [v0.90.0] - 2026-12-19

### Fixed

- **The default pipe `make add-method` takes is documented as the API chooses it**: the `main_pipe` of a published package's manifest or, only in a method with no manifest, the one `main_pipe` its bundles declare. A package whose manifest declares none has no default, whatever its bundles declare, so it needs `PIPE` unless it has a single pipe.

## [v0.89.1] - 2026-12-17

### Fixed

- **Lockfile refresh past open advisories**: a project made from the template installs `cross-spawn` 7.1.2, `dompurify` 3.5.1, `semver` 7.8.6 and 6.3.2, `minimatch` 11.0.13 and `ws` 8.23.3, each past its advisory, with no range changed in `package.json`.

## [v0.83.0] - 2026-12-10

### Removed

- **The blocking execution mode (Breaking)**: every example now starts its run and polls it by id, the only way the hosted API runs a method, since it answers the blocking `execute` with `501 runtime.unsupported`. The Blocking/Durable toggle (`ModeToggle`), `src/config.ts` with `NEXT_PUBLIC_EXECUTION_MODE`, `src/lib/blockingRun.ts`, each action's `run<Name>Blocking`, `useRun`'s `mode` and `blocking` options and the `execute_timeout` and `run_still_running` error kinds are gone, and `make add-method` scaffolds a `start<Name>Run` and `poll<Name>Run` pair; a project built on the starter drops `mode` and `blocking` from its `useRun` calls and removes `NEXT_PUBLIC_EXECUTION_MODE` from its environment.

## [v0.79.0] - 2026-12-04

### Fixed

- **An audio input is gated and scaffolded as a file**: the run action's `checkFileInputs` now checks the reference at an `audio` input, at any depth, as it checks a document or an image, so a local path given there is refused rather than read by `prepareInputs` once the starter runs on a `@pipelex/sdk` that uploads recordings; `npm run add-method` scaffolds an `audio` input's upload grant with WAV, MP3, M4A, Ogg, FLAC, AAC and AIFF in `ALLOWED_MIMES`.

## [v0.76.1] - 2026-11-29

### Fixed

- **A project that scaffolded a method named `demo` passes its own tests**: the add-method registry tests inserted a fixture tab with id `demo` into the project's real `src/components/ExampleTabs.tsx`, so once `npm run add-method` had registered a method with that id, as it does for a method of domain `demo`, two of them failed. They now run on `ExampleTabs.tsx` emptied of its tabs, cut at the tabs anchor rather than at the first comment, so a project's own comments inside `TABS` no longer keep its tabs in either.

## [v0.74.2] - 2026-11-28

### Changed

- **The starter runs on `@pipelex/mthds-form` 0.44.0 and `@pipelex/sdk` 0.74.0, with one copy of `mthds`**: moved from 0.42.2 and 0.69.5, so the kernel, the SDK and `@pipelex/mthds-ui` share `mthds` 0.38, the client of MTHDS `9.2.0`, and the descriptor the form derives reaches the SDK without a second, older copy of the protocol types. A method that states its meaning gets controls drawn from it: a bounded number is a slider, a rating a row of steps, an amount carries its currency or unit, a text's `format` picks the browser's email, web address, time or date-and-time input, a length limit draws a counter, `examples` are chips that fill the field, and options with descriptions are cards in their tone. A value that breaks its method's bounds, lengths or format keeps the Run button off as a missing one does, and one that breaks its `pattern` is refused by the run's own gate. The result reads a number in its unit and against its bounds, a toned choice as a badge, a record's verdict first with its title, summary and figures after it, a list of titled records as cards counted by verdict with their totals, every unitless number grouped and rounded, and an option by its authored label. A run whose largest results the platform hands back by reference reads as its content, where such a result could read as missing.
- **The run timeline runs on `@pipelex/mthds-ui` 0.61.0**: moved from 0.58.0. It depends on the same `@pipelex/mthds-form` 0.44 as the starter, so `npm ls mthds` lists one copy of `mthds`. The timeline keeps its detailed style and draws what it drew before: one row per invocation under its pipe code, a condition's chosen outcome and a branch's outcome named by their keys in a row's tooltip. A method's `activity` titles, its outcome labels and hidden plumbing steps belong to the simple style, which needs the starter to pass `timelineStyle` and a pipe registry, which it does not yet.

## [v0.71.0] - 2026-11-26

### Fixed

- **`make agent-check` and `make agent-test` install again when `package-lock.json` moved**: their guard, now `install-if-needed` where it was `install-if-missing`, runs `make install` when `package-lock.json` is newer than the last install, which `make install` records in `node_modules/.lock-installed`, so a project that pulled or merged a new lock, or regenerated it with `make lock`, no longer checks and tests against the packages it held before. That install is the new `make install-locked`, `npm ci`, which puts back exactly what the lock pins. Where `make install` never ran, as in a CI that installs with `npm ci`, npm's own record of the last install stands in for the stamp until the guard finds the install current and stamps it, and `make use-npm` stamps its own install. `make use-local` runs the guard first, so the next check does not replace the local build. A package installed over the locked one since, as `make use-local` does, stays until the lock moves.
- **A blocking run's long text arrives as its text, and a text that fails to load reads as such**: `executeBlockingRun` loads the stored texts of the result with the SDK's `loadStoredTexts` after lifting the answer, so a `Text`, `Markdown`, `Html` or `JSON` result the runtime kept apart reaches the narrower as its value in Blocking mode too, where it arrived as its `{url, size, mime_type, preview}` reference and the generated schema refused it. A stored text that cannot be loaded, on either path, is classified as the new kind `result_not_loaded`, "The run finished, but its result could not be loaded", naming where the text sits and why, where it read as the API out of reach or, in Blocking mode, as the ~30s cap; in Blocking mode its hint says the result is kept nowhere but in its answer, and sends only a failure that can pass on a second try round to running the method again. The technical details show a stored text's reference whole only when it is the platform's own, cutting any other URL down to its scheme and host.

## [v0.70.0] - 2026-11-25

### Changed

- **The starter runs on `@pipelex/mthds-form` 0.42.2, and a document result is its link (Breaking)**: moved from 0.17.1. The kernel now frames a document only when a host's resolver answered it on the page's own origin, and the starter mounts none, so a document a method returns, even an `https:` PDF, shows as its name, its link and its download, never in a frame. Every document and picture preview starts open, in the form and in a result, and its Preview button folds it away; a picture opens in a viewer on a click rather than in a new tab, and a PDF in the form, dropped, sampled or pasted, is a compact card with its format and size, never the browser's PDF viewer, since the kernel draws a PDF's pages only for a host that hands it a pdf.js worker. The drop zone reads "Choose a file or drop it here", the link under it "Paste a link instead" and the optional badge "Optional", so a project's own tests that find a control by its old English name update it. A text that opens with its own heading no longer has the tab's name drawn over it, a structure in the form reads as a heading over its fields, and a focused or invalid control is outlined in the theme's `--ring` or `--destructive` rather than ringed. A document input with no list of its own takes Word, Excel, PowerPoint and CSV files beside PDF, JPG and PNG, and its hint reads "PDF, Word, Excel, PowerPoint, CSV, JPG, PNG". An input whose concept declares only a description is sent as `{text: …}`, which the run gate passes, where it was sent as a bare string and refused. `npm ls mthds` lists the one copy the SDK, the kernel and `@pipelex/mthds-ui` share, and `@pipelex/mthds-ui` shares the starter's kernel too.
- **The starter runs on `@pipelex/sdk` 0.69.5**: moved from 0.53.0. A durable run's `Text`, `Markdown`, `Html` or `JSON` result the runtime stored apart arrives as its text, never as its `{url, size, mime_type, preview}` reference, and a poll that reads a completed result before the runtime has said which of its values are texts is read again, within the poll's budget for transient failures, rather than failing the run; a blocking run's result is lifted as before, without that load. A failure's title and next step read in the core error registry's new wording, written for someone following a run of a method they did not write, so `pipe.output_invalid` reads "A step's result does not have the structure the method declares", while every code stays the same. The SDK's other changes in between, the run history across methods, the template catalog, layouts, showcases and webhooks among them, reach nothing the starter calls.
- **The run timeline runs on `@pipelex/mthds-ui` 0.58.0, and a step's failure travels as a problem (Breaking)**: moved from 0.35.0. An invocation's `last_failure` is `{ problem, at }`, an MTHDS problem document, where it was `{ message, at }`: the progress route replaces each with the registry's `runtime.unexpected` problem whose detail is "An attempt at this step failed.", so the timeline's tooltip shows that title and sentence and still nothing of the platform's own text, and the browser's reader refuses a snapshot whose failure carries no problem. A project that lifted the timeline's view and wrote its own `ProgressReader`, or builds snapshots in its tests, writes the problem in place of the message. A wide batch now draws its items a page at a time.
- **A scaffolded method's document inputs take Word, Excel, PowerPoint and CSV files, and the upload grant takes what the dropzone took**: `make add-method` writes the form kernel's whole document list into a method's `ALLOWED_MIMES`, PDF, Word, Excel and PowerPoint files in their current and 97-2003 forms, CSV, JPG and PNG, where it wrote PDF alone. The grant action now judges a file by the kernel's rule, so a file the browser reported with no type, as `application/octet-stream` or as another type the kernel lists for its format, such as a `.docx` reported as `application/zip` or a `.csv` reported as `text/plain`, is taken by its extension instead of refused after the dropzone accepted it, and a file with no type is asked for with none, for the platform to type by its extension. The PDF example still takes PDF alone.

### Fixed

- **A blocking run cut off at the hosted ~30s cap reads as the cap again**: the hosted platform now answers that cut-off with a `502` problem coded `run.outcome_unknown` naming the run, which the starter showed as a generic "cannot tell whether the run started or finished" failure; in Blocking mode it now reads it as `execute_timeout`, "The blocking request ended without the run's result", naming the ~30s limit as the likely cause, showing the platform's own detail and hinting to switch to Durable mode, as it reads the SDK's own `client.outcome_unknown`.

## [v0.69.3] - 2026-11-18

### Changed

- **Node.js 22.13 floor**: the starter declares `engines.node` `>=22.13.0` and its README asks for Node.js 22.13+, where it said 22.12, because its lint toolchain (`eslint-visitor-keys` under `eslint-config-next`) requires 22.13, so an install on Node 22.12 printed an engine warning and failed under `engine-strict`.

### Security

- **Dependencies past the npm advisories outside Next.js**: the starter requires `zod` at `^4.6.6`, past its memory exhaustion while validating oversized constrained collections (GHSA-mrhx-c7xc-m3w5), and moves its development tooling to `happy-dom` `^21.0.4`, `vitest` `^4.1.12` and the Tailwind CSS packages at `^4.3.5`, while its lock takes `undici` 7.30.2 under `@pipelex/sdk`, `vite` 8.3.8 and the patched `source-map-js`, `follow-redirects`, `fast-uri` and `minimatch`. The lock still holds `picomatch` 4.0.7 and 2.3.2 under the ReDoS advisory GHSA-fc5q-39xc-vjpf, which this release leaves unaddressed; it is reached only through development tooling (`eslint-config-next`, `lint-staged`, `vitest` and `@tailwindcss/cli`).

## [v0.69.2] - 2026-11-17

### Security

- **Next.js 16.4.6**: the starter requires `next` and `eslint-config-next` at `^16.4.6` and locks 16.4.6, past the two Next.js advisories that covered 16.2.0 to 16.4.4, an information disclosure across root params when a `use cache` function is called through `unstable_cache()` and a cache leak across root param values in nested `use cache` functions. While the starter locked an affected version, `next build` could stop with `SecurityFatalError` where a rerun passed.

## [v0.61.0] - 2026-11-07

### Fixed

- **The "Text stats" example runs on today's engines**: `methods/text-stats/method.json` names `github.com/Pipelex/methods/text_stats@v0.2.0`, whose `PipeFunc` names its function by its import path, where `text_stats@v0.1.1`'s flat function name is refused by every engine from pipelex 0.87.0 on, so the tab's run, `make codegen` and `make codegen-verify` all failed on it. Its generated tree is regenerated from the new release, and the docs' published-method examples of `make add-method` name it too.

## [v0.54.0] - 2026-10-25

### Changed

- **The starter reads every failure from its problem document (Breaking)**: the starter runs on `@pipelex/sdk` 0.53.0, moved from 0.50.0, whose every error carries its failure as an MTHDS problem document, and `classifyPipelineError` classifies an SDK error by the code of the MTHDS problem it carries, never by its class, HTTP status or message, and shows the problem's title, detail, next step and retry verdict, the domain as who must act (`<ErrorDisplay>` tinting a fault on the person's side amber and the service's red), and a support line with the run, the code and the request id. A failed run is read from its own problem, nested in `run.failed`, a refused run lists each of its `errors` items with where it is and its close matches, a durable start whose outcome is unknown is the new kind `outcome_unknown`, and `PipelineError` gains `domain`, `code` and `requestId` while `retry` becomes `{ verdict, summary, afterSeconds? }`. A failed poll is read again only when its problem's verdict says a retry can pass, waiting at least its `retry_after`, the progress route reads a run it does not know yet from `run.not_found` and a final refusal from the problem's verdict and domain, and `make add-method`, `make codegen` and `make codegen-verify` word a refusal from its problem's code and detail and list its faults from `errors`, a bare `403` with no problem document naming both the key and the base URL. The progress route reads an invocation's `last_failure`, now a problem too, and still sends the timeline only its fixed sentence and its time; the SDK's other changes in between, copying a method into another organization among them, reach nothing the starter calls.

## [v0.53.0] - 2026-10-25

### Security

- **Next.js 16.4.2**: the starter requires `next` and `eslint-config-next` at `^16.4.2` and locks 16.4.2, past the Next.js advisories that covered 16.3.8: the critical unauthenticated remote code executions in the Image Optimization API with SVG files (GHSA-2464-fhr4-w9xw) and in `use cache` functions returning typed arrays (GHSA-673q-mjm6-r5xr), and the denial of service in App Router Server Actions (GHSA-p3m5-59mp-jv5r). The lock also takes `sharp` 0.35.5, which `next` 16.4.2 requires, past the `librsvg` advisory GHSA-wq5f-xc86-pv6w.

## [v0.51.0] - 2026-10-23

### Changed

- **A dropped file the organization already holds is not uploaded again**: the starter runs on `@pipelex/sdk` 0.50.0, and `useFileInputs` describes each dropped file, the sample PDF included, with the SDK's `describeUpload`, which computes its SHA-256 in the browser, and sends the digest with the upload grant request, so a file already stored is answered as stored and the form takes its reference without sending the bytes, while a page served over plain `http` from a host other than the local one, where the browser offers no Web Crypto, uploads as before. The PDF example's grant action, and every one `make add-method` writes, refuses a digest that is not 64 lowercase hexadecimal digits, a file that cannot be read to hash is shown beside the field as one that could not be prepared, and the grant request now needs a platform that serves hashed uploads, since one that predates them refuses the digest; nothing else in the SDK's releases since 0.48.1 reaches the starter.

## [v0.49.0] - 2026-10-23

### Changed

- **The starter runs on `@pipelex/sdk` 0.48.1 and sends a bundle as its tree (Breaking)**: moved from 0.45.0, it sends a bundle to the runs, `prepareInputs`, `/v1/codegen` and `/v1/pipe-io` as `contents`, each `.mthds` file's text keyed by its path inside `methods/<name>/`, which `loadMethodBundles` now returns and every bundle-sourced tab and every action `make add-method` writes passes, so an action of a project's own that passed `mthds_contents` passes `contents` instead. A refusal from `make codegen` or `make add-method` names a bundle's file by that path, under the line naming the method. `npm ls mthds` lists two copies again, the form kernel's 0.30.1 and the SDK's 0.33.0, until a release of `@pipelex/mthds-form` takes the SDK's range.

## [v0.46.0] - 2026-10-19

### Added

- **A durable run's live timeline under every tab**: while a run started in Durable mode goes, its form draws the run's progress with `RunTimeline` from `@pipelex/mthds-ui`, a new dependency, one row per pipe the run has reached, nested under the controller that ran it, and keeps it under the result or the error once the run ends; it never decides how a run ends, and no failure to read progress reaches the person. The browser reads it from the app's own `GET /api/runs/{runId}/progress` route, which reads the snapshot on the server, keeps a provider's raw failure text there, and answers `unavailable` where the base URL serves no progress, as production does not yet, so the timeline draws today against `https://api-dev.pipelex.com` and every tab elsewhere shows what it showed before. The view is a handful of files that never import the SDK, documented in `docs/run-timeline.md` with how to lift them into another app, and `make add-method` adds the timeline to every form it writes.
- **A "Check claims" demo tab**: `methods/check-claims` splits a text into its factual claims, checks each one in a batch and words the verdict through a condition, on a cheap model, so the run timeline has a sequence, a batch's items and a condition's outcome to draw; its tab was scaffolded by `make add-method`, and `e2e/run-timeline.spec.ts` drives it live wherever the base URL serves progress.

### Changed

- **The starter runs on `@pipelex/sdk` 0.45.0 and `@pipelex/mthds-form` 0.17.1**: bumped from 0.39.0 and 0.10.1, and `npm ls mthds` now lists one copy, where it listed the form kernel's and the SDK's apart. A result holding an integer past `Number.MAX_SAFE_INTEGER` now arrives exact rather than rounded, so a generated schema expecting a number refuses it by name; in the result view each file gains its own download button, an HTML result shows as one page with a "Download PDF" control, and the JSON receipt stays beside the rendered result. On the form, an optional structure stays closed until the "+ N optional" disclosure opens it, a half-filled one holds the run back, and every tapped control is at least 44 pixels square on a phone.

## [v0.41.0] - 2026-10-13

### Changed

- **The starter runs on `@pipelex/sdk` 0.39.0**: bumped from 0.35.1. A run start the API answers with a server error other than a `501` or a `503` saying starts are unavailable, or with a `408`, or that loses its connection once sent, no longer offers a re-run, since the SDK now judges that such a start may have created a run and that a second attempt could pay for it twice. The SDK's other changes in between reach nothing the starter calls, and `npm ls mthds` still lists two copies, the form kernel's and the SDK's, as before this move.

## [v0.39.0] - 2026-10-12

### Changed

- **A failed run's report is described as the platform serves it**: `docs/errors.md`, `CLAUDE.md` and the comments of `classifyRunFailed`, `visibleReportMessage` and `reportDetails` say that the platform serves the runner's STRICT projection of a run's report, whose `message` is the author's copy only when `caller_facing_message` is true and `An internal error occurred.` otherwise, and whose `provider_metadata` keeps only `status_code` and `retry_after_seconds`, so a hosted report never carries a provider's raw text. The cut of that text and the omission of `provider_metadata` from the technical details stay as defence in depth for a report served whole, and the display is unchanged. They also say which runs hold no report, since a cancelled, terminated or timed-out run holds one when a completion callback carried one.

## [v0.37.0] - 2026-10-09

### Changed

- **Sign-up points at app.pipelex.com**: the README's prerequisites say to sign up and get a key at app.pipelex.com, where they sent you to a waitlist.

## [v0.36.0] - 2026-10-09

### Changed

- **The starter runs on `@pipelex/sdk` 0.35.1**: `make add-method` checks a catalog id with the SDK's `parseMethodSelector` instead of its own copy of the grammar, so a malformed id or suffix is refused in the SDK's words, and a durable run of an inline bundle now waits as long for its start to be answered as a blocking run does, where a large bundle on a slow connection timed out after 30 seconds. The SDK's reshaped method routes reach nothing in the starter, so no project has to act. `npm ls mthds` still lists two copies, the form kernel's and the SDK's, as before this move, until a release of `@pipelex/mthds-form` takes the SDK's range.

## [v0.35.0] - 2026-10-08

### Added

- **A catalog id may pin a version**: `make add-method` takes `mt_…@<version>` and `mt_…@draft` beside a bare `mt_…`, which runs the method's latest published version, and keeps the suffix in `method.json`, so the tab runs the version it was scaffolded against; the slug and the label still come from the method's catalog name, read by the bare id. A malformed suffix is refused before anything is sent. `docs/add-method.md` describes the forms, and the Makefile's usage line and `make help` name them.

### Fixed

- **A catalog id holding a dot is refused before anything is sent**: `make add-method` took `mt_review.mthds`, a path that is not on disk, for a catalog id, probed the API with it and reported that the API could not resolve it. No catalog id holds a dot, and the starter now reads one as the platform and the SDK's selector grammar do, so it is refused locally as not a well-formed catalog id.

## [v0.34.0] - 2026-10-08

### Changed

- **`@pipelex/sdk` 0.33.0, and `config_invalid` in place of `config_missing` (Breaking)**: bumped from 0.30.0. The `config_missing` kind classified `ClientAuthenticationError`, which the SDK never threw and no longer exports; `config_invalid` now classifies a `PIPELEX_BASE_URL` naming more than a host, which the SDK refuses before sending any request and the starter used to report as "Something went wrong". A `2xx` whose body the SDK cannot read is shown as "Pipelex API sent an answer the app could not read", with the raw body in the technical details, where it used to be an unexplained error.
- **A rejected request or a server error always says whether a re-run can help**: its retry line is the SDK's verdict, the API's own `retryable` when its problem document sent one and otherwise the SDK's reading of the HTTP status, so a 4xx says a re-run unchanged fails the same way and a passing 5xx offers one; a server error whose type the starter recognizes (missing provider credentials, no inference backend, a method definition the server rejected) stays final unless the API says otherwise. The technical details mark a member of the verdict the API did not send as the SDK's reading, and name the recognized error type whose own verdict overrides it.
- **A failed upload offers a retry only where one can help**: storage answering that it does not implement the upload (its `501`) now reads as final instead of "usually temporary", and storage timing out or throttling the upload is offered a retry, both following the SDK's verdict.

### Fixed

- **A durable run's poll rides out a rate limit**: a status read the API refuses with a `429` or a `408` is read again, as a gateway `5xx` already was, where it used to abandon a run that was still executing; a read that cannot pass, such as a `501`, gives up at once. When the poll does give up, the error no longer invites a re-run, since the run may still be executing and running it again would start a second one.

### Security

- **A refused `PIPELEX_BASE_URL` no longer reaches the browser**: the SDK's refusal of a value naming more than a host quotes that value whole, and the starter showed it in the technical details of the error every visitor sees, credentials and query included. The details now show only its scheme and host, and name the parts beyond them without their content.

## [v0.32.1] - 2026-10-07

### Fixed

- **The template repository receives what v0.32.0 lists**: the release of v0.32.0 failed before it exported the starter, so `Pipelex/pipelex-starter-js` never received 0.32.0, and this version is the first it receives since 0.29.1, carrying the changes listed under v0.32.0.

## [v0.32.0] - 2026-10-07

### Changed

- **Codegen reads `POST /v1/pipe-io` instead of validating each method (Breaking)**: `npm run codegen`, `npm run codegen:verify` and `make add-method` read a method's contracts and form descriptors from `POST /v1/pipe-io`, which loads the method without dry-running it, where they ran a full `POST /v1/validate`. The contracts and descriptors are the same, byte for byte, but the header of each `contracts.ts` now names the new route, so the first regeneration rewrites that line and `codegen:verify` reports the old one as drift until it does. A method whose pipes are still declared as signatures is now refused, naming them, since it cannot run, while a method whose dry run would fail is no longer refused when generating and fails at its first run instead. The default pipe `make add-method` scaffolds is the route's entry pipe, which a bundle whose domains each declare a `main_pipe` does not have, so such a bundle is now refused with a request for `PIPE` where the first declaring domain's pipe used to be taken. The base URL must serve `/v1/pipe-io`, as `api.pipelex.com` does and `pipelex-api` does from v0.33.1, and the method's own description, which `make add-method` respells a derived label from, is now read from its `.mthds` files with `smol-toml`, a new development dependency.
- **`@pipelex/sdk` 0.30.0, whose file preparation reads `POST /v1/pipe-io` (Breaking)**: bumped from 0.26.0. The PDF example's run actions, and every action `make add-method` writes for a method that takes a file, prepare their inputs with the SDK's `prepareInputs`, which now reads the method's inputs from `POST /v1/pipe-io` instead of validating the method, so preparing a file no longer dry-runs it. `api.pipelex.com` serves that route, and so does `pipelex-api` from v0.33.1; a project whose `PIPELEX_BASE_URL` names an older runner moves it forward, or its file-taking methods are refused before the run. Each action already names its pipe by its qualified reference, so the route selects the same pipe, and a pipe it cannot select is reported as an input-preparation failure carrying the server's reason. The SDK's other breaking changes in between, the `/v1/build/*` wrappers removed, slimmer run-history rows, an optional `main_stuff` and model decks carrying `judgment` models, reach nothing the app calls.
- **`mthds` stays in two copies**: the SDK's own copy of `mthds` moves from 0.28 to 0.30, beside the 0.25 that `@pipelex/mthds-form` asks for, so `npm ls mthds` keeps listing two copies until the form kernel moves to `mthds` 0.30. The protocol types the app passes from one to the other are still declared identically, so the app type-checks. The template's `bump-mthds-form` skill no longer claims that the two packages always share one copy: it says two copies can check clean, and which package to move when their ranges part.

## [v0.29.1] - 2026-10-02

### Fixed

- **Exported to the template repository**: 0.29.0 was released in `Pipelex/pipelex-sdk` but never exported to `Pipelex/pipelex-starter-js`, because that release stopped before its export, so 0.29.1, which carries the same template, is the first version the template repository receives from `Pipelex/pipelex-sdk`.

## [v0.29.0] - 2026-10-02

### Changed

- **Version 0.29.0, shared with the SDKs**: the template is now developed in the `starter-js/` directory of `Pipelex/pipelex-sdk` and exported to `Pipelex/pipelex-starter-js` at each release that ships it, under the one version number it shares with `@pipelex/sdk`, `pipelex-sdk`, the Python starter and `@pipelex/create-method-app`, so its number jumped from 0.6.3 to 0.29.0 for that reason alone, and its later versions may skip numbers.
- **`/bump-sdk` reads the SDK's changelog from `Pipelex/pipelex-sdk`**: without a local checkout, the skill now fetches `@pipelex/sdk`'s changelog from the `js/` directory of `Pipelex/pipelex-sdk`, where the SDK is developed, and the documents that point at the method-app template link to its directory there.
- **`make use-local` takes the SDK from a `pipelex-sdk` checkout**: the target now builds `@pipelex/sdk` from `../pipelex-sdk/js`, the `js/` directory of a `Pipelex/pipelex-sdk` checkout beside the project, where it looked for a `../pipelex-sdk-js` checkout, and `/bump-sdk` reads a local changelog from the same place. The form kernel is still `../mthds-form`.
- **The workflows run on Node 24 actions**: `.github/workflows/lint-check.yml` and `tests-check.yml` use `actions/checkout@v5` and `actions/setup-node@v5` instead of `actions/checkout@v4` and `actions/setup-node@v4`, whose Node 20 runtime GitHub Actions has retired, so a project made from the template no longer starts with a deprecation warning on every job; a project made earlier makes the same changes in those two files.

## [v0.6.3] - 2026-10-01

### Removed

- **The `/wip/` ignore rule**: the template's `.gitignore` no longer ignores a `wip/` directory, and the `/bump-sdk` skill's rename check no longer names `wip/` notes. A project that keeps untracked notes in `wip/` adds the line back to its own `.gitignore`.

### Security

- **Next.js `^16.3.8`**: `next` and `eslint-config-next` move past the critical remote-code-execution advisory GHSA-vcvr-r3jv-pc5j in `next/og`'s `ImageResponse`, which the template does not import but a project made from it could, and the re-lock also fixes the transitive `brace-expansion` and `fast-uri` advisories, leaving `npm audit` clean.

## [v0.6.2] - 2026-09-27

### Changed

- **`@pipelex/sdk` 0.26.0**: bumped from 0.24.0, which carries a failed run's stored error report on `RunFailedError` and the whole problem document of a refused request on `ApiResponseError`, the two things the fixes below read. The other breaking change in between removes the gateway key surface, which this app does not use.

### Fixed

- **A failed durable run says why**: an example whose durable run fails now shows the runtime's reason with the failing pipe, its advice as the next step, whether running it again can help, and a line to quote to support with the run id, the error type and when the run ended, all read from the run's stored error report, where it used to show only "Run finished with status FAILED; no result available". A model provider's raw error text is kept out of everything the person can read, and a run that ended with no stored report keeps the old sentence.
- **A refused run says what to do**: when the runner refuses to run a method, at the start of a durable run or on a blocking run, an example's failure display now shows the runtime's next step in place of a generic hint, says whether running it again can help when the runtime says so, and lists the method's validation items under the technical details, with an unknown model's reference and the model deck's suggestions. An answer that carries none of this keeps its old wording.

## [v0.6.1] - 2026-09-24

### Changed

- **Runs name their pipe by its qualified ref**: every action, and every action `make add-method` scaffolds, sends `pipe_code` as `<domain>.<pipe_code>` (`extract_entities.extract_entities`) instead of the bare code. The runtime looks a qualified ref up exactly, where it searches every domain of the method for a bare code and refuses one that two domains declare, so a run keeps working after its method gains a second domain.
- **The keyed scripts run against the production API**: `npm run codegen`, `npm run codegen:verify` and `make add-method` no longer need `PIPELEX_BASE_URL=https://api-dev.pipelex.com`, because `api.pipelex.com` now serves the form views codegen needs and resolves both catalog ids and package addresses. A `.env.local` or shell that set it for them can drop the line.

## [v0.6.0] - 2026-09-24

### Highlights

- **A dropped file goes from the browser straight to Pipelex storage**, through an upload grant, so a run carries a reference and never the file's bytes, and `make add-method` writes the same seam for any method with a file input.
- **Every finished run keeps its id**, shown under each tab's result with a Copy button in both modes, beside a closed usage-and-cost disclosure.

### Added

- **A finished run keeps its id**: under every tab's result, `<RunDetails>` shows the run's id, selectable with a Copy button, in Blocking mode too, and folds the token-and-cost table into a closed "Usage and cost" disclosure. `useRun`'s `done` state and `BlockingOutcome` carry `runId`, a blocking run that finished but could not be read keeps its id on the error, and the server logs `[pipelex] run finished: <id>` for every blocking run.
- **`html[data-hydrated]`, a hydration signal for browser scripts**: the root layout sets it once React has hydrated the page, so a script waits for it before clicking, dropping a file or taking a screenshot. The new offline `home` e2e spec waits for it and fails on a hydration error.

### Changed

- **`@pipelex/sdk` 0.24.0**: bumped from 0.20.1, which brings the upload grant (`requestUploadGrant`), the browser-safe `@pipelex/sdk/upload` entry, and an `uploadWithGrant` that bounds each upload by a time limit growing with the file's size. A failed upload is named by the SDK's own error `code`, so a refusal from storage, storage out of reach, and storage failing or giving up on the bytes each read as what they are. The other breaking changes in between are confined to the artifact-download helpers, which this app does not use.
- **`@pipelex/mthds-form` 0.10.1**: bumped from 0.8.0. An enum value reads as words in a form and a result ("Legal") while its code still travels on the wire, a table of records keeps five columns chosen by rank and opens a row to the whole record, a nested record in a cell is named by its first text field, and a stored file's card no longer prints its `pipelex-storage://` address, the "paste a URL instead" input reading `https://…` and "Attached file" titling a file with no name. The kernel now judges every URL it paints, a resolver's answer included, and shows an image in a text result's Markdown as a link rather than loading it, so the PDF example's preview of a stored reference settles on the kernel's placeholder where it used to show "Preview unavailable". It gets there with no resolver: `PdfForm` no longer passes the one that handed a storage reference straight back, which 0.10.0 still needed to keep that preview from spinning forever.
- **File inputs offer only what their upload action grants, and `useRunInputs` takes an options object (Breaking)**: the PDF example's dropzone used to accept a PNG or a JPEG that its action then refused, and `useRunInputs(CONTRACT, DESCRIPTOR, { allowedMimes, initialValues })` now narrows each file input to the method's `ALLOWED_MIMES` through the kernel's `narrowFileFormats`, the seed values moving from the third argument to `initialValues`. The list moves out of the action into `src/types/<camel>Uploads.ts` (`summarizePdfUploads.ts` for the PDF example), which the action and the form both import, and `make add-method` writes it for any method with a file input.
- **A dropped file goes straight to Pipelex storage (Breaking)**: the PDF example asks its new `requestSummarizePdfUpload` Server Action for an upload grant and sends the file from the browser with `uploadWithGrant`, so a run carries a `pipelex-storage://` reference and never the file's bytes, and `make add-method` emits the same grant action for any method with a file input. `src/lib/fileEncoding.ts` becomes `src/lib/fileInputs.ts`, whose `checkFileInputs` now refuses a `data:` URL; `MAX_PDF_BYTES` becomes `MAX_FILE_BYTES`, the platform's 50 MiB; `src/lib/clientFile.ts` is removed and `next.config.js` no longer raises the Server Action body limit. The upload needs an API that serves `POST /v1/upload/grant`, and against one that does not the page says so beside the field as `upload_unavailable`.
- **Inputs too large to send are refused with their size**: `useRun` measures a run's inputs before calling its action and refuses a set past `MAX_RUN_INPUT_BYTES` as `inputs_too_large`, where Next's body limit used to surface as "Could not reach the server".
- **The Next.js development badge is off**: `next.config.js` sets `devIndicators: false`; compile and runtime errors still surface.

### Removed

- **The result view's own URL policy**: `<RunResult>` no longer runs a result through `scrubResultUrls` before the form kernel renders it, nor shows the note naming the file references that policy removed, because the kernel's own URL gate has refused what it was written to refuse since 0.9.0. A file URL the policy removed and the kernel accepts now reaches the page: a cleartext `http:` URL, at which a previewable document is framed as well as linked; a GIF or AVIF `data:` URL, painted and linked; a PDF `data:` URL, linked but never framed; a `blob:` URL; and a same-origin path named in the payload, painted and linked but never framed. A file the kernel refuses is named by the kernel's own file card, and the image example's narrower still fails a run whose image URL it refuses before the result view sees it. A project made from an earlier release can delete its `src/lib/resultUrls.ts` the same way only once it runs `@pipelex/mthds-form` 0.9.0 or later: the 0.8 kernel frames a payload's `data:text/html` document in an unsandboxed frame, where its script runs and draws its own interface inside the app's page, though from an opaque origin that cannot read the app's cookies or DOM.

## [v0.5.0] - 2026-09-22

### Highlights

- **Nothing about a method's IO is hand-written any more.** Each tab's form and result view are rendered by `@pipelex/mthds-form` from the contracts `npm run codegen` commits, and the Server Actions gate their inputs with the same kernel the browser uses.
- **`make add-method` turns a method into a tab in one command** — from a bundle, a catalog id or a published address — and the new "Text stats" tab is its untouched output.

### Added

- **Input forms rendered from each method's contract**: `npm run codegen` asks `POST /v1/validate` for the pipe IO contracts and the `input_form` and `output_form` views and commits them as `src/generated/<method>/contracts.ts`, and every tab derives its fields, labels, controls and required-ness from `INPUT_FORM` through `<RunInputsForm>` and `useRunInputs(CONTRACT, DESCRIPTOR, seed?)`. Add an input to a bundle, regenerate, and it appears with no component edit; `docs/input-form.md` is the reference.
- **Results rendered from each method's output contract**: each tab builds `RESULT_FIELD = requireResultField(OUTPUT_FORM, CONTRACT, …)` and renders `<RunResult>`, the kernel's `<StuffViewer>` inside a labelled section, so nothing inspects a payload to decide how to lay it out.
- **A server-side input gate that shares the browser's rules**: every Server Action opens with `gateRunInputs(CONTRACT, data)` from `src/lib/runInputs.ts`, the kernel's own gate and a strict superset of the readiness rule that lights the Run button, and a test runs both sides over one table of inputs. `requireContract` and `requireInputForm` throw on a missed lookup instead of rendering an empty form with a live Run button.
- **`make add-method`**: `METHOD=<bundle path | mt_… | address>` scaffolds a new tab — the method directory, its generated tree, a narrower, the Server Action trio, an action test, a form and the tab entry — rendering and formatting every file before writing any, refusing rather than overwriting, and holding a lock so two runs cannot interleave. `DRY_RUN=1` prints the plan and `PIPE=`, `NAME=` and `LABEL=` override the derived choices; `docs/add-method.md` is the reference.
- **Selector-sourced methods, `methods/<name>/method.json`**: a method directory holds either `.mthds` bundles or exactly one `method_ref` or `method_id` selector naming a method that lives elsewhere, and codegen, `codegen:check` and `sources.json` treat both kinds alike. The keyed scripts read `GET /v1/version` first and refuse with the base URL and the missing capability named instead of surfacing a bare `403`.
- **Two new examples, "Complex inputs" and "Text stats"**: `methods/complex-form/` takes a required text, an optional structured input and a plural text input, so its form shows a nested card, an enum and a repeater while its component names no input; `methods/text-stats/` names the published `github.com/Pipelex/methods/text_stats@v0.1.1`, and its tab is `make add-method`'s output committed untouched, so every `make all` compiles and tests what the scaffold emits.
- **`wireListOutput` for plural outputs**: the runtime renders a list output as a `{ items }` envelope on the blocking path and as a bare array on the durable path, so a plural narrower parses `z.array(<Code>Schema)` over `wireListOutput(results, <Code>Schema)`, which unwraps the envelope when it sees one. It expires once the runtime settles on one rendering.
- **`useFileInputs`, the file seam**: drop, size early-exit, encode and write-back of a `FileValue` at the field's path, extracted from `PdfForm` so any form with a file input composes it.
- **A drift gate for `contracts.ts`**: the file carries no codegen stamp, so its SHA-256 rides in `sources.json`'s `derived` map for `codegen:check`, and `codegen:verify` re-fetches `/v1/validate` and compares the rendered bytes. `npm run codegen` also refuses a server artifact that would land on a file it writes itself.
- **A durable run shows its id**: the status card and the error display print the run id, selectable in one click, and the server logs it when the run starts, so a run started from a local bundle can be looked up afterwards.

### Changed

- **Server Actions take the method's schema-shaped input dict (Breaking)**: `runExtractEntitiesBlocking("some text")` becomes `runExtractEntitiesBlocking({ text: { text: "some text" } })` and the PDF trio takes `{ document: { url, filename } }`, with inputs travelling as `{concept, content}` envelopes. The hand-written per-input guards are deleted in favour of the gate.
- **One bundle loader, `loadMethodBundles(name)` (Breaking)**: it replaces the per-demo loaders and reads every `.mthds` file of `methods/<name>/` in the order `npm run codegen` projects them, on every platform, so a bundle split across several files runs as it was generated.
- **The committed trees are regenerated on engine `0.56.0` (Breaking)**: `contracts.ts` carries `json_schema` on each output contract, which the `mthds` protocol types now require, and every crate fingerprint is unchanged. Regeneration currently needs `PIPELEX_BASE_URL=https://api-dev.pipelex.com`, because `api.pipelex.com` serves neither form view nor `method_ref`; `codegen:check` stays offline, so `make all` needs no key.
- **Tailwind 4**: the form kernel is written in v4's vocabulary, which a v3 build compiles to nothing. `tailwind.config.ts` is retired for `@source`, `@theme inline` and `tw-animate-css` in `src/app/globals.css`, `@pipelex/mthds-form/theme.css` supplies the stock tokens a host overrides, and `src/app/globals.test.ts` compiles the stylesheet so a lost `@source` or a double-wrapped `hsl(hsl(…))` token fails `make test`.
- **The PDF example uses the kernel's dropzone**, including "paste a URL instead", so a document can be an `https://` or `pipelex-storage://` reference with no upload; the kernel shuts every way into the value while a file encodes.
- **The file gate checks the scheme before the bytes**: `checkFileInputs` accepts only `data:`, `https://` and `pipelex-storage://` — any other string would be read by `prepareInputs` as a server-side file path — and finds every file position by walking the method's wire descriptor, so a plural or nested file input is gated like a top-level one.
- **`blockingRun` and `durableRun` take `PipelexStartOptions`**, so an action can name a method by `method_ref` or `method_id`.
- **`ExampleTabs` is data-driven**: `TABS` carries each example's component, `// add-method:imports` and `// add-method:tabs` mark where `make add-method` inserts, and the tab row wraps on narrow screens.
- **The dev server port is `APP_PORT`, default `4300`**: it moved off `4100`, which the `pipelex-server` local stack holds, and a `port-check` before `run`, `start` and the e2e targets names the checkout already serving the port instead of printing a bare `EADDRINUSE`, and stops e2e from silently reusing another checkout's server.
- **`make use-local` and `make use-npm` cover `@pipelex/mthds-form`** alongside `@pipelex/sdk`, in one install.
- **`@pipelex/sdk` `^0.20.1` (was `^0.13.0`) and `@pipelex/mthds-form` `^0.8.0`**: the blocking path adapts its response through the SDK's `resultsFromExecute`, so every `RunResults` field, `working_memory` included, reads the same in both modes, and the PDF action names the `pipe_ref` that `prepareInputs` now requires.

### Fixed

- **A PDF between roughly 3.2 MB and the 8 MB cap crashed the Server Action**: the base64 shape check was a backtracking regex that overflowed V8's stack, which also made `file_too_large` unreachable. The check is now linear, and size is tested before shape.
- **The dev server no longer logs uploaded files**: `next.config.js` sets `logging.serverFunctions: false`, so a file input's base64 `data:` URL is no longer printed with every Server Action call.
- **`make help` lists the e2e targets again**: its pattern allowed no digits, so `test-e2e` and `test-e2e-ui` never matched.
- **The `bump-mthds-form` skill names the seams this template actually imports**, rather than a hand-rolled gate it no longer has.

### Removed

- **The hand-written result components (Breaking)**: `EntityResult`, `PdfSummaryResult` and `ImageResult` are gone, replaced by `<RunResult>`. The narrowers in `src/types/` are untouched, and a bespoke view is still open to an output that earns one.

### Security

- **The app's servers listen on loopback by default (Breaking)**: `make dev`, `make start`, `npm run dev` and `npm run start` bind `127.0.0.1`, because anyone who could reach the server ran methods billed to the developer's `PIPELEX_API_KEY`. `make dev APP_HOST=0.0.0.0` widens it, and the Makefile warns whenever a server starts beyond loopback.
- **Next.js `^16.3.5`**: `next` and `eslint-config-next` move past the critical remote-code-execution advisories GHSA-p293-qw3h-jr36 and GHSA-2xp9-vwfh-vxw4, and the re-lock leaves `npm audit` clean.
- **The result view keeps its own URL policy**: `scrubResultUrls` (`src/lib/resultUrls.ts`) removes any file URL the kernel would paint, link or frame that is not `https:` or a PNG, JPEG or WebP `data:` URL, and `<RunResult>` says what it removed. It is a stopgap until `@pipelex/mthds-form` narrows its own policy, and does not cover Markdown inside a `native.Text` result.

## [v0.4.0] - 2026-08-21

### Added

- **Type generation from the `.mthds` bundles.** `npm run codegen` (`make codegen`) sends every method under `methods/` to the API's `/v1/codegen` route and writes what comes back, byte-for-byte, to `src/generated/<method>/`: zod schemas with their inferred TypeScript types, binders over those schemas, and a `codegen.lock`. The trees are committed, so `git clone && make all` passes without an API key. This replaces the hand-written output shapes the template used to keep in `src/types/`, so the types can no longer drift from the bundles that declare them. One caveat while it lasts: `/v1/codegen` is served by `api-dev.pipelex.com` and `api.pipelex.com` still answers `403` pending its deploy, so regeneration needs `PIPELEX_BASE_URL` pointed at api-dev today.
- **Two staleness gates over the generated trees.** `npm run codegen:check` (`make codegen-check`) is offline and needs no key: it verifies each tree against its own lock and compares a `sources.json` sidecar of source hashes against the `.mthds` files on disk, so editing a bundle without regenerating fails the build instead of shipping types that quietly lie. It is wired into `make check`. `npm run codegen:verify` (`make codegen-verify`) asks the question the offline check cannot — whether the committed tree still comes from the crate the method resolves to today — by comparing live `crate_fingerprint`s against the locks. It needs a key, writes nothing, and stays out of `make all`.
- **Security guards on the codegen scripts.** A plaintext `http:` guard refuses a non-loopback `PIPELEX_BASE_URL`, since the scripts send the API key as a bearer token and write server-supplied TypeScript into the repo. A containment guard checks every path the response names before anything is written, refusing the method whole if one resolves outside its tree.
- **`import "server-only"` in `src/lib/wireOutput.ts`**, so calling a generated narrower from a `"use client"` component fails the Next build instead of silently shipping zod plus every generated schema to the browser.
- **`tsconfig.scripts.json`**, which type-checks `scripts/` under `make typecheck` the way `tsconfig.e2e.json` covers the Playwright specs. The scripts are native-Node TypeScript, so the template gains no `tsx` or `ts-node` dependency.
- **A `docs/` directory, `AGENTS.md`, and a removal checklist.** `docs/codegen.md` is the design reference for the generated-types workflow and `docs/adopt-in-an-existing-project.md` is an executable checklist for transplanting the pattern into an existing app. `AGENTS.md` gives agents other than Claude Code the rules that matter. The README's new "Remove an example" section lists the full vertical slice a demo owns, so stripping one doesn't have to be assembled from compile errors.

### Changed

- **Breaking: output field names are wire-native snake_case.** `DocumentSummary` is now `{ title, doc_type, key_points }` and the image envelope carries `public_url`, `mime_type`, and `source_prompt`. The names travel unchanged from the bundle to the components, because a hand-maintained camelCase mirror is exactly the duplication this release removes.
- **Breaking: `src/lib/runOutput.ts` is gone**, replaced by `src/lib/wireOutput.ts`. The narrowers in `src/types/` are now thin adapters over the generated binders rather than hand-written shape-checkers; `findOutputContent`'s predicate search is subsumed by the generated schema's own `parse`, which rejects arrays, primitives, and `null` with a message naming the failing field.
- **A schema-guided wire-null normalization step, and it is a workaround with an expiry.** The projection emits a non-required concept field as `.optional()`, which in zod rejects `null`, while the runtime serializes an unset optional field as an explicit `null` — verified against a live image run. `dropWireNulls(value, schema)` strips a null-valued key only where the schema says a `null` there means absence, leaving a `null` inside a `z.record()`, a `.nullable()` field or a `.default()` field exactly as the pipeline sent it. It is deletable once the emitter emits `.nullish()`, and is reported upstream.
- **Bumped `@pipelex/sdk` to `^0.13.0`** (the declared range was `^0.5.1`) and added `zod` as a runtime dependency, since the generated binders validate run output inside Server Actions at request time. No migration was needed here: the intervening breaking changes are on the methods-catalog surface this template never calls, while `0.12.0` and `0.13.0` added the crate routes and the offline drift check the new scripts are built on.
- **`src/generated/` is excluded from Prettier and ESLint, deliberately.** The emitter targets Prettier's defaults while this repo prints at 100 columns, so formatting those files would rewrite their bytes and break every stamp. TypeScript still covers them in full.
- **The codegen scripts are thin CLI entries over a tested `scripts/lib/`.** All three ran their logic at module top level, so importing one executed a whole run and the orchestration could not be tested — including `writeTree`, the only code in the template that deletes files. Each module now owns its whole contract, exit code included.
- **The template assumes the hosted Pipelex API throughout — docs, error copy, comments, and specs.** Self-hosting is no longer offered as a supported path, and the localhost special case is gone: when a request doesn't reach a working Pipelex API, the error now says what the configured URL fails to provide and steers to verifying `PIPELEX_BASE_URL`.
- **The shared-helper tests no longer import any example's adapter.** `blockingRun.test.ts` and `durableRun.test.ts` now use inline fixture narrowers, so removing a demo example never touches the shared layer's tests.

### Fixed

- **Breaking: `parseGeneratedImage` gates a `data:` URL's media type against an allow-list, not just its scheme.** The validated URL feeds `<ImageResult>`'s download link as well as its `<img>`, so a saved payload runs on a `file://` origin once opened — which left `data:image/svg+xml` open as an active-content sink under a media type that passes for an image. Only `image/png`, `image/jpeg`, and `image/webp` are accepted, with a message of its own for a refused SVG. `http:` and `https:` outputs are unchanged, which is every image this template actually receives.
- **The codegen gate could be silently wrong in several ways, each now producing a loud, correct verdict.** Symlinks and special files were invisible to the walk and are now refused by name; lossy UTF-8 decoding let a corrupted artifact hash to its locked value and is now fatal; an empty `methods/` exited before orphan detection ever ran; a tree differing from its method's name in case only now gets a rename remedy rather than a delete one; and a stray `.DS_Store` no longer fails the check with a remedy naming a directory that does not exist.
- **`npm run codegen` deleted hand-written files parked in a generated tree.** Cleanup decided what it could remove with a filename test while the SDK's orphan rule also requires a codegen stamp, so a sibling module the generated header invites consumers to write was reported healthy by the check and destroyed by the next regeneration. Cleanup now defers to the SDK's own verdict, so the two agree by construction.
- **`codegen:check` reported every method stale on a Windows checkout.** Source hashes were taken over raw bytes, so a CRLF checkout disagreed with every committed hash. `hashSource` now normalizes line endings before hashing, the same normalization the SDK already applies to artifacts and locks. Nothing changes on an LF checkout.
- **A renamed lock file could have left the offline check validating the obsolete one.** The writer took whatever `lock_filename` the response named while the check has always opened `codegen.lock`; it now refuses any other name and writes nothing for that method.
- **`dropWireNulls` is depth-capped**, so a self-referential concept can no longer overflow the stack inside a Server Action. Past the cap the value passes through untouched and the generated schema still owns the verdict.
- **An empty-string `public_url` failed an image run that had a perfectly good `url`.** `public_url ?? url` let `""` win over the real URL; both that and `<ImageResult>`'s `alt` text now use `||`.
- **`make use-npm` restored a stale version instead of the current one.** It ran `npm install @pipelex/sdk`, which re-resolves the range already declared rather than fetching the current release — a silent downgrade, since a caret range never crosses a minor pre-1.0. It now installs `@pipelex/sdk@latest` and echoes the version it restored.
- **The README's "File & image inputs" section documented code deleted in v0.3.0.** It now matches the actual flow: validate the data URL server-side, hand it to `client.prepareInputs()`, and run against the `pipelex-storage://` reference it returns.

### Removed

- **Internal planning notes (`wip/`) are untracked again**, as v0.1.1 already decided before open-sourcing. The codegen design rationale they held now lives in `docs/codegen.md`.

### Security

- **Bumped `next` to `^16.3.1`** (was `^16.2.9`), clearing every high-severity advisory `npm audit --omit=dev` reported against this template's production tree. All of them came in through Next.js — Server Action denial of service, SSRF via rewrites and on custom servers, cache confusion, Image Optimization denial of service, disclosure of internal Server Function endpoints, a Turbopack middleware bypass — plus its pinned transitives `postcss`, `nanoid`, and `sharp`. `eslint-config-next` was raised alongside it to keep the linter in lockstep.
- **Bumped the `postcss` dev dependency to `^8.5.23`**, resolving arbitrary `.map` file disclosure and XSS through unescaped `</style>` in stringify output, so the full `npm audit` is clean with development dependencies included.

## [v0.3.0] - 2026-07-22

### Added

- **Cost Reports (`tokens_usages`)**: Added token usage and cost tracking for both blocking and durable runs, surfaced via a new `<CostReport>` component (rendered across the Entity, Image, and PDF example forms) that breaks down per-call token usage, model types, and computed USD costs. Backed by new `src/lib/usageReport.ts` utilities that parse and project raw `tokens_usages` and `usage_assembly_error` data into a render-ready format.
- **Upload Error Handling**: Added an `upload_failed` error kind in `src/lib/errors.ts` to classify SDK `InputPreparationError`s (e.g., `UnsupportedUploadCapabilityError`, `RejectedAssetError`, `UploadAuthenticationError`) with actionable, user-friendly UI messages.

### Changed

- **Cleaner File Uploads (Breaking)**: Replaced the hand-rolled base64 `Document` envelope in the PDF summarization pipeline with the SDK's `client.prepareInputs()`. Files now upload directly to Pipelex storage and pass to the run as lightweight `pipelex-storage://` URIs. This removes `buildDocumentInput` and `DocumentInput` from `src/lib/fileEncoding.ts` (pre-flight size and MIME validation remains intact).
- **Improved Polling Status UI**: Refactored the `useRun` hook and `<RunStatus>` component to replace the generic `degraded` boolean with a descriptive `health` state (`"reconnecting"` or `"retrying"`), providing cause-specific copy during transient network blips or server reconnects.
- **Development Port**: Changed the default local development and Playwright testing port from `3000` to `4100` (`package.json`, `README.md`, `playwright.config.ts`).
- **Dependencies**: Bumped `@pipelex/sdk` from `0.3.1` to `^0.5.1` (through `0.4.0` and `0.5.0`). `0.4.0`'s breaking changes are scoped to the `/v1/build/*` and tools routes this repo doesn't call; `0.5.0` delivered the typed `tokens_usages` and `prepareInputs` upload surface the two features above build on.
- **Testing**: Updated action-layer tests to use `toMatchObject` instead of `toEqual` to accommodate the new `usage` sibling property in run outcomes.

### Security

- **SDK Dependency Patch**: The final `0.5.1` hop inherits a patch for a transitive **dev** dependency (`brace-expansion`, CVE-2026-13149) in the SDK's own lockfile. That dependency is never shipped in the SDK's runtime surface, so no code changes were required here.

## [v0.2.1] - 2026-07-10

### Changed

- Bumped `@pipelex/sdk` to `0.3.1` (was `0.3.0`). A coordination-only bump — the SDK raises its own `mthds` dependency floor to `^0.18.0` (CLI/tooling changes that don't touch the `mthds/protocol` wire types the SDK imports); the SDK's own surface is unchanged, so no code changes were needed in this repo.

## [v0.2.0] - 2026-07-05

### Changed

- Breaking: swapped the Pipelex SDK from `mthds` (`MthdsApiClient`) to `@pipelex/sdk` (`PipelexApiClient`). `PipelexApiClient` reads `PIPELEX_API_KEY` / `PIPELEX_BASE_URL` natively, so the client is constructed bare with no env-var bridging. Error classes are imported from the `@pipelex/sdk` barrel (it has no `/errors` subpath; the barrel is client-bundle-safe).
- Breaking: renamed the env var `PIPELEX_API_URL` to `PIPELEX_BASE_URL` for consistency with the SDK's `baseUrl` naming. There is no read alias — update `.env.local` / your environment.
- `make use-local` / `make use-npm` now target the sibling `../pipelex-sdk-js` repo instead of `../mthds-js`.
- Bumped `@pipelex/sdk` to `0.2.0` (was `0.1.5`). No code changes needed for the `0.2.0` breaking renames (constructor option `apiToken` → `apiKey`, env var `PIPELEX_API_URL` → `PIPELEX_BASE_URL`): this repo constructs `PipelexApiClient` bare and already used `PIPELEX_BASE_URL`.
- Bumped `@pipelex/sdk` to `0.2.1` (was `0.2.0`), which makes the ESM-only SDK loadable from CommonJS (`default` export condition). The e2e specs now import `DEFAULT_API_BASE_URL` from the SDK directly instead of mirroring it as a local constant in `e2e/liveApi.ts`.
- Raised the minimum Node.js to 22.12 (`engines.node: ">=22.12.0"`, was `>=22`), matching the SDK's new floor: Playwright loads the e2e specs via CommonJS `require()`, and `require(esm)` is only unflagged from Node 22.12.
- Bumped `@pipelex/sdk` to `0.3.0` — one resolved output accessor across both execution modes. `RunResults.main_stuff` is now required (non-null), and the blocking `execute()` returns a `PipelexExecuteResult` whose `.main_stuff` the SDK resolves out of the working memory (via the response's `main_stuff_name`). `executeBlockingRun` therefore adapts the blocking response onto `RunResults` as `{ pipeline_run_id, main_stuff }`, and `findOutputContent` reads only `main_stuff` — the `pipe_output` working-memory search arm is gone, so both modes narrow the same resolved field.

### Fixed

- Blocking and durable modes now agree on which output is the "main" one. Previously the blocking path dropped the server's `main_stuff_name` and had `findOutputContent` guess the main output by predicate-shape-matching the first working-memory entry, so a pipeline with an intermediate stuff matching the same narrower predicate could render the wrong result in blocking mode while durable mode read the true `main_stuff` and was correct. With the SDK resolving `.main_stuff` on both paths, the shape-guessing is gone and the two modes can't disagree (closes the latent finding tracked in `wip/durable-runs-review-followups.md` #6).

## [v0.1.1] - 2026-05-21

### Added

- PDF summary example: `summarize-pdf` method, Server Action, and form/result components
- Image generation example: `generate-image` method with `gpt-image-1-mini`
- Sample PDF (`public/sample-invoice.pdf`) so the PDF example works out of the box
- Tabbed UI (`ExampleTabs`) to switch between the three examples
- Structured error handling: `classifyPipelineError`, `PipelineError`, `ErrorDisplay`, tagged `BadPipelineOutputError` subclasses
- Transport-level rejection handling via `classifyTransportError` for client-side `await` failures
- File input pipeline: client-side base64 encoding (`clientFile.ts`) + server-side validation/envelope (`fileEncoding.ts`)

### Changed

- Bumped `mthds` SDK to `0.7.1`
- Server Actions now return discriminated `{ ok: true } | { ok: false, error }` unions instead of throwing across the server→client boundary

### Fixed

- README docs for `make use-local` corrected to match the tarball install (Turbopack does not follow symlinks)

### Repository

- Added MIT `LICENSE` (Evotis S.A.S.) and refreshed the README license section ahead of open-sourcing
- Added CI workflows `lint-check` (runs `make check`) and `tests-check` (runs `make agent-test` + `make build`) on PRs to `main` and `release/vX.Y.Z`
- Removed internal-only planning docs (`TODOS.md`, `wip/`)
- Gitignored `.claude/settings.local.json` so per-user Claude Code settings don't get committed
