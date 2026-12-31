# Changelog

## [Unreleased]

### Changed

- **The web app template runs on `@pipelex/mthds-form` 0.63.0**: moved from 0.61.0. An integer past `Number.MAX_SAFE_INTEGER` typed in a box of JSON leaves the form as a `bigint`, which a Server Action and the SDK carry to the run digit for digit and `JSON.stringify` throws on, so `runInputBytes` (`src/lib/runRequest.ts`) now counts one as React writes it on the wire, and a text starting with `$` too, instead of skipping the size check. A project made earlier moves both packages, `npm install @pipelex/mthds-form@0.63.0 @pipelex/mthds-ui@0.89.0`, and takes that change with them.
- **The web app template's run timeline runs on `@pipelex/mthds-ui` 0.89.0**: moved from 0.86.0. A failed run names the step that ended it, where the timeline could name a deeper failure the method tolerates.

### Fixed

- **A method that takes JSON runs from the web app template's form**: a filled `native.JSON` input, a `dict` or an input of any type was refused with "must be object". The JSON typed there reaches the run as the value it spells, and a text that is not JSON is refused under its box in plain words. The command-line template already sent the value, so the two templates now send the same inputs for every kind of input.

## [v0.98.1] - 2026-12-28

### Added

- **Lists with gaps in the web app template**: `make add-method` writes, for a method whose output is declared `X?[]`, an adapter that types the output as `ListWithGaps<Code>` and never parses a gap, the absence document of a missing item, as a value. `wireListWithGaps` and `itemOrGap` in `src/lib/wireOutput.ts` do the reading, and `<RunResult>` names each missing item with its reason above the result.
- **Lists with gaps in the command-line template**: a list the method declares `X?[]` is printed whole, with each gap in its place, and stderr says how many items are missing and why the first one is. The values are checked against the generated model and a gap never is. An input declared `X?[]` is given as any list is.

### Changed

- **A gap in a list declared without gaps is refused**: `wireListOutput` in the web app template and the command-line template's result check name the missing item and its reason. A generated type whose fields are all optional would have read it as an item of empty fields.
- **The web app template runs on `@pipelex/sdk` 0.98.0**: moved from 0.97.0.
- **The web app template runs on `@pipelex/mthds-form` 0.61.0**: moved from 0.60.2. A `contracts.ts` that states `optional_items`, which the API writes for a list declared `X?[]` once it runs the MTHDS standard 14.0.0, now compiles, where the older form kernel's types refuse it: a project made earlier moves both packages, `npm install @pipelex/mthds-form@0.61.0 @pipelex/mthds-ui@0.86.0`, before it regenerates such a method. An input declared `X?[]` is filled like any list, and the form never sends a gap.
- **The web app template's run timeline runs on `@pipelex/mthds-ui` 0.86.0**: moved from 0.85.1. The run timeline reads a step whose output is declared `X??` or `X?[]` as it reads `X?` and `X[]`, where the reading of what the step does could go missing. `npm ls mthds` lists one version, 0.52, which the SDK, the form kernel and this package share.
- **The command-line template runs on `pipelex-sdk` 0.98.0 and `mthds` 0.36.0**: moved from 0.97.0 and 0.35.0.

## [v0.97.1] - 2026-12-28

### Changed

- **The web app template runs on `@pipelex/sdk` 0.97.0 and `@pipelex/mthds-form` 0.60.2**: moved from 0.93.1 and 0.60.1. The MTHDS standard 13.0.0 states an output's `presence` in its contract, and a `contracts.ts` that states it, which the older form kernel refused, now compiles, as does one generated before it. The next `npm run codegen` writes `presence` into each method's `contracts.ts`, so `npm run codegen:verify` reports that file until then. The SDK also refuses a method whose `.mthds` file holds what looks like a key, before anything is sent. `npm ls mthds` lists two versions, 0.51 under the SDK and the form kernel and 0.48 under the run timeline's `@pipelex/mthds-ui`, until that package moves too.
- **The command-line template runs on `pipelex-sdk` 0.97.0 and `mthds` 0.35.0**: moved from 0.93.1 and 0.33.0. A committed `contracts.json` that states no `presence` for an output, as a project generated earlier holds, is still read, and the next `make codegen` writes it, so `make codegen-verify` reports that file as changed until then. The SDK also refuses a method whose `.mthds` file holds what looks like a key, before anything is sent.
- **The command-line template reads the absence document of the MTHDS standard 13.0.0**: a run that left its optional output absent delivers a document marked `_absent`, which the command would have refused as a result the model does not describe, or printed as data where the model takes any field. It now prints `null`, says why on stderr and exits 0, as it does for the document an older runtime delivers. A failure the method accepts with `??` is such an absence, and an output that was skipped shows the reason of the absence it was skipped for. In `lib/narrow.py`, the SDK's `read_absence` takes the place of `is_absence` and its constants.
- **`--inputs-template` shows one example item for an input declared `Concept[N]`**: it showed the item N times. A run still takes exactly N items, and the command says so on stderr for each such input.

## [v0.94.0] - 2026-12-25

### Changed

- **The templates' tests**: `webapp-js`'s and `cli-python`'s tests drop the cases another case covers, and `webapp-js`'s check that a `502` is retried and a cancelled run is not. The templates' own code, their dependencies and what the initializer does are unchanged, so an app made earlier has nothing to take.

## [v0.93.2] - 2026-12-23

### Changed

- **The web app template runs on `@pipelex/sdk` 0.93.1**: moved from 0.90.1. A long text, HTML or JSON value that a run keeps in storage now loads with its value when its reference spells that value's own field as `null`, as in `{ url, size, mime_type, preview, text: null }`. It loaded as `null` before, so the generated parser refused the result and the page showed an error in its place. An app made earlier takes the fix with `npm install @pipelex/sdk@0.93.1`, since its range does not reach that version.
- **The command-line template runs on `pipelex-sdk` 0.93.1**: moved from 0.90.0, with `mthds` still at 0.33.0. It takes the same fix, so a command prints a stored text whose reference spells its own field as `null`, where the generated model refused the result. A project made earlier takes it with `uv lock --upgrade-package pipelex-sdk`, then `make install`.

## [v0.93.1] - 2026-12-23

### Added

- **`--skip-checks`**: `npm create @pipelex/method-app` and the web app template's `npm run create` take it (`SKIP_CHECKS=1` to `make create`) to write the project without running `npm run all` in it. The project is the same one, but for the build caches the checks leave, and the verdict and the closing lines say that the checks were skipped and name the command that runs them. It is for a service or a script that builds the project itself.

### Changed

- **The web app template runs on `@pipelex/mthds-form` 0.60.1**: moved from 0.57.0. A file input's drop zone reads "Drop a file or browse", with "or paste a link" inside it, in place of "Paste a link instead" under it. A link is taken when the person presses Add or Enter, where it was taken as it was typed, only an `https://` or `pipelex-storage://` address is accepted, and it then shows as a line with its name and where the run reads it from. A list of files is one input that takes several, with no Form / Paste JSON switch. A choice inside a structure is a select, where a few options were segmented buttons; every number has its steppers, a rating or a bounded number included, and a `native.Date` input is one date picker. In a result, a picture is sized to its column with its format and size under it, a text holding HTML is drawn formatted from a safe list of elements, and an icon over either one shows its JSON or its source; a page of a document shows its picture beside its text; an empty list reads `—` and "0 items"; a structure's values start right after their labels; and a list of records inside a structure is a table that scrolls sideways. A text input whose format is `date-time` is a day picker, where it took a date and a time: it sends midnight UTC of the day picked, or keeps the time the value already held. What an app sends for any other value is unchanged, and nothing changes in what the command-line template sends: its wire-format table, recorded again from kernel 0.60.1, holds the same cases. An app's own tests that press "Paste a link instead", or that pick such a choice as a radio button, change with it, and an app that supplies a whole `FieldStrings` of its own adds the new keys.
- **The web app template's run timeline runs on `@pipelex/mthds-ui` 0.85.1**: moved from 0.82.0, the release that takes the kernel 0.60. The timeline draws as it did, and `npm ls mthds @pipelex/mthds-form` still lists one copy of each.

### Fixed

- **A file refused in a selection of several is no longer dropped in silence**: picking a file over the size limit together with a valid one, in that order, showed no error, and the run went without the refused file. `useFileInputs` now keeps each file's error until that file is replaced or the form is edited. An app made earlier takes the fix by copying `src/hooks/useFileInputs.ts`.

## [v0.93.0] - 2026-12-22

### Added

- **A run backend in the web app template**: the Server Actions, the progress and assets routes and the share action reach whatever runs a method through one object, `runBackend` in `src/lib/runBackend.ts`, which here is the Pipelex API's. A project that runs its methods elsewhere replaces that file and its test and nothing else. The template's `docs/run-backend.md` is the contract a replacement meets, and a change that breaks it is listed here as breaking.

### Changed

- **Every form draws the run timeline**: `npm run add-method` writes the same form for every method, and a form whose run backend serves no progress shows the status card in the timeline's place.
- **The scaffolded action hands the run backend a `METHOD` (Breaking)**: `StartOutcome`, `PollOutcome` and `GrantOutcome` come from `src/lib/runBackendTypes.ts`, `grantFileUpload` takes only a request `refuseUploadRequest` accepted, and `checkFileInputs` requires the function that says whether a stored file may be used. An app made earlier holds its own copies and keeps working; an action carried into a newer template is scaffolded again with `npm run add-method`.

### Removed

- **`--mistral-workflow` (Breaking)**: `npm create @pipelex/method-app`, `npm run create` and `npm run add-method` no longer take it, nor do the make targets take `MISTRAL_WORKFLOW=`, and the template no longer holds the code that ran a method on Mistral Workflows. An app made with it holds its own copy of that code and keeps working.
- **The web app template's `mistral.json` (Breaking)**: the template no longer carries a description of the app for Mistral's app hosting, and its README no longer describes that host. The `Dockerfile` still builds the app for any container host, and an app that has the file keeps it.

## [v0.92.1] - 2026-12-22

### Changed

- **The web app template runs on `@pipelex/mthds-form` 0.57.0 and `@pipelex/mthds-ui` 0.82.0**: moved from 0.56.1 and 0.81.0, with one copy of each and of `mthds`. A row of a plural input left blank is dropped from what an app's Run button sends, at any depth, so a method receives only the rows a person filled, where a blank row of a list of texts went out as `{}` and the API refused the run. A half-filled row is still refused, a list of a fixed count keeps its rows, so a blank one still holds Run, and when the gate refuses a list, the row its message names counts the filled rows only. The run timeline draws as it did.
- **The command-line template drops a blank row of a list of texts, as the web app does**: `--must-include Apple --must-include ""` sends the one item `Apple`, where the empty row went out as `{}` and the API refused the run because the text held neither its value nor a reference. A row that holds nothing at all is dropped from a list that states no count, at any depth; a list of a fixed count keeps its rows, and a row holding whitespace is kept. The wire-format table is recorded again from kernel 0.57.0 with a case that adds a blank row to each variable list of texts, so the command is held to the kernel's rule.

## [v0.92.0] - 2026-12-21

### Added

- **An app made from the web app template draws a run's live progress under its form**: the run's steps in the method's own words, laid out by the method's stages, with the steps still to come, how many items of a batch are done and how long each step took. It opens in this guided style, a switch offers a simple checklist and a detailed view with every pipe on a time axis, and the browser remembers the choice. The timeline is there from the click, takes the place of the status card, with the run's id under it, follows the app's theme and the colours of its design, and stays under the result once the run is done. It draws where the API serves a run's progress; elsewhere the page is as it was, status card included. The form of a method that runs as a Mistral workflow has none.
- **`npm run codegen` writes a `timeline.ts` in each generated tree of the web app template**: the method's step titles and stages, which the run timeline draws, read off the method's `.mthds` files. It holds no prompt, template or expression. `npm run codegen:check` and `codegen:verify` cover it as they cover `contracts.ts`.
- **The template's `docs/run-timeline.md`** says how to open a run in another style, how a method states its stages, and what of a run leaves the server.

## [v0.91.0] - 2026-12-20

### Added

- **An app made from the web app template wears the design its app was published with in Pipelex Studio**: the colours, the fonts, the page shell, the logo, and the form and result page designed for the method. The new `npm run design` (`make design`) reads the design with the app's key, checks it against a closed schema, and writes it under `src/design/` as files of the project; `npm run create` does the same when it makes the app. A file you edited is left alone unless you pass `--overwrite`. An SVG logo whose size the app's build cannot read is left out, and the organization's name is shown in its place. When there is no design to read, the app keeps the template's plain look, and the command says why and what to do. The template's `docs/branding.md` is the reference.
- **An app that wears a design follows the device's light or dark theme**, with no flash of the other one. An app with the plain look stays light.
- **The template's `docs/branding.md` says how to show an app inside another site**, which a design in the Embed shell is drawn for. The app still refuses to be framed until you name that site.

### Changed

- **An app no longer reads the organization's branding kit while it serves (Breaking)**: The logo, the colours and the credit came from the API on each page view, and a change to the kit reached a running app within a minute; they now come with the published design and change when `npm run design` is run again. An app whose method is a bundle or a published address, and one whose app was never published with its design, shows the plain look where it wore the organization's default kit. `src/lib/brandingRead.ts`, the colour derivation and the `/api/branding/logo` route are gone, and the page is rendered at build time.
- **The web app template runs on `@pipelex/sdk` 0.90.1**, the first release that reads a published design.
- **The form `npm run add-method` writes tells the page when a run starts, and stands in the page shell's card**: it calls `useRunStarted` and wraps its `<form>` in `<ComposerFrame>`.

## [v0.90.1] - 2026-12-20

### Changed

- **The web app template runs on `@pipelex/sdk` 0.90.0 and `@pipelex/mthds-form` 0.56.1, with one copy of `mthds`**: both packages now share `mthds` 0.48, where `npm ls mthds` listed two copies. Nothing changes in how an app looks or runs.
- **The web app template's own panels read theme colours, in light and in dark**: the run's details and cost, a failure's card, the page heading and the empty state read CSS variables that `src/app/globals.css` sets for each theme, where they carried fixed light colours. A project that adds the `dark` class now gets every panel in dark, with every text at 4.5:1 or more. The light theme keeps its look, with slight differences: one text colour for the whole of a failure's card, borders tinted from it, and slightly darker secondary text. `docs/branding.md` lists the variables.
- **Fields and buttons of the web app template follow `--radius-control` when a stylesheet sets it**, and `--radius` otherwise, as before.

### Fixed

- **An audio input takes every recording the runtime reads**: `make add-method` writes the form kernel's whole list into `ALLOWED_MIMES` when the method states no format, so a CAF, Matroska, WMA, 3GP, 3G2 or AMR recording is taken, where the form and the upload's check refused it. A method added before keeps the list it was written with.
- **The command-line template reads a method whose file inputs state their formats**: the template moves from `pipelex-sdk` 0.80.0 and `mthds` 0.30.1 to 0.90.0 and 0.33.0, whose models know `file_formats`, where the older ones refused the contracts of a method stating that a document input takes `pdf` and `md`, for instance. The formats are not checked by the command: the API judges the file when the run reads it.

## [v0.90.0] - 2026-12-19

### Fixed

- **The default pipe `make create` and `make add-method` take is documented as the API chooses it**: the `main_pipe` of a published package's manifest or, only in a method with no manifest, the one `main_pipe` its bundles declare. A package whose manifest declares none has no default, whatever its bundles declare, so it needs `PIPE` unless it has a single pipe.

## [v0.89.3] - 2026-12-17

### Changed

- **An app on Mistral's app hosting is named after its folder**: `npm run create` writes the name of the project's folder in `mistral.json`, reduced to what Mistral accepts, where it wrote the package name, which is the method's and often the Mistral workflow's too. `npm create @pipelex/method-app expense-audit-app -- … --mistral-workflow expense-audit` now deploys the app as `expense-audit-app`, beside the workflow `expense-audit`.

### Fixed

- **An app made from the web app template installs the current SDK and form kernel**: the template moves from `@pipelex/sdk` 0.75 and `@pipelex/mthds-form` 0.44 to 0.89.1 and 0.56.0, so the contracts that today's engine writes, such as a document input's `file_formats`, pass the app's typecheck. `npm ls mthds` lists two copies until a release of `@pipelex/sdk` takes `mthds` 0.42, the form kernel's; the types the app hands from one to the other agree. With the new form kernel, a result writes a whole amount of money without decimals and a negative number with a true minus sign, and shows a choice with no tones as a neutral badge.
- **An input that states its file formats takes exactly those**: the form and the upload's check of an app's method follow the formats the method states, such as Markdown or SVG, where the scaffold granted only the usual formats of a document, an image or a recording. The upload's check also takes a recording the browser could not name, or reported as a video, by its extension, as the form does.

## [v0.89.2] - 2026-12-17

### Added

- **Files in an app whose method runs on Mistral Workflows**: `--mistral-workflow <name>` now takes a method that takes or produces a file, where it used to refuse one. The app and the workflow's worker pass files through an S3 bucket both reach, named to each by `STORAGE_S3_BUCKET`, `STORAGE_S3_REGION`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. The browser sends a dropped file straight to the bucket with a link the app's server signs, the run's input carries the file's address and never a link, and a file the method produces is shown from the app's own address. The template's `docs/mistral-workflows.md`, "Files", says what the bucket needs.

### Fixed

- **A long text a Mistral workflow produces is shown whole**: the Pipelex runtime stores a text past a few kilobytes and answers with its address, which the app took for a result of the wrong shape. It now loads the text from the shared bucket first, and names the missing variables when it has none.

## [v0.89.1] - 2026-12-17

### Fixed

- **Template lockfile refresh past open advisories**: an app made from the web app template installs `cross-spawn` 7.1.2, `dompurify` 3.5.1, `semver` 7.8.6 and 6.3.2, `minimatch` 11.0.13 and `ws` 8.23.3, and one made from the CLI template installs `certifi` 2026.11.20, each past its advisory, with no declared range changed.

## [v0.89.0] - 2026-12-16

### Added

- **An app whose method runs on Mistral Workflows**: `--mistral-workflow <name>` in `npm create @pipelex/method-app` and in the web app template's `npm run create` and `npm run add-method` (`MISTRAL_WORKFLOW=` to make) writes an app that starts the workflow `<name>` in a Mistral workspace, where a worker holds the method, and shows its result. The form, the input checks, the generated types and the result view are the ones every method has. The server needs a Mistral API key as `WORKFLOWS_API_KEY`, and no Pipelex key: the app calls the Pipelex API for nothing while it serves. Writing the app still reads the method through the Pipelex API, or from a method snapshot. A method that takes or produces a file is refused. The template's `docs/mistral-workflows.md` says what the workflow must accept and return.

## [v0.87.0] - 2026-12-16

### Added

- **An app made or updated without an API key, from a method snapshot**: `--snapshot <link or file>` takes the place of the method in `npm create @pipelex/method-app` and in the web app template's `npm run create`, `npm run add-method` and `npm run codegen` (`SNAPSHOT=` to make). A method snapshot is one JSON file holding the API's answers about one saved method at one version, so a coding agent in a cloud environment can write the app with no key, and the app is the same, byte for byte, as one made live. A link is followed only to a Pipelex API, with no redirect and no key sent. Running the method still needs a key. `docs/method-snapshot.md` describes the format.
- **The web app template ships what hosts it: a `Dockerfile`, a `.dockerignore` and a `mistral.json`**: the image builds the app and serves it as a user that is not root, on any container host, with no env file in it, and `mistral deploy` builds it on Mistral's app hosting with no file to write first. `npm run create` names the app in `mistral.json` after the project, reduced to what Mistral accepts, at most 63 lowercase letters, digits and hyphens. The README of the template, and of every project made from it, says how to deploy, and where the Pipelex key goes.

### Changed

- **The web app template never sends the login's key to another API than the one it was saved for (Breaking)**: when an env file of the project sets a `PIPELEX_BASE_URL` other than the one saved beside the login's key, or than the default when none was, `npm run dev` and `npm run serve` start without a key and say why, and `npm run create -- <method>` refuses, where both used to send the key there. Put a key of that API in `.env.local`. A `PIPELEX_BASE_URL` exported in the shell is still used with the login's key.

## [v0.86.0] - 2026-12-15

### Changed

- **Documentation: the web app template's `docs/branding.md` no longer names `setMethodBrandingKit`**: the SDK dropped that call, so the page says that an app on the Pipelex platform is given its kit through its design draft and that this app wears the kit its first method's app wears, read from the answer's `kit`.

## [v0.85.0] - 2026-12-14

### Changed

- **The login line names `@pipelex/code-mcp`**: the local MCP server's npm package is now `@pipelex/code-mcp`, so when no source holds a key, `npm create @pipelex/method-app` and the web app template's `npm run create` and dev server now tell you to run `npx -y @pipelex/code-mcp@latest login` (`npx.cmd` on Windows), and the web app template's README and `docs/create.md` name the same command.

## [v0.83.0] - 2026-12-10

### Removed

- **The command-line template's `--blocking` flag (Breaking)**: every run of `cli-python` is durable, attended by default, `--detach` or `--resume <run-id>`, since the hosted API answers the blocking `execute` with `501 runtime.unsupported`. A server that cannot hold runs, such as a runner with no run store or one that only runs synchronously, is an error that says to point `PIPELEX_BASE_URL` at the hosted API or at a runner with a run store and asynchronous execution, where it used to name `--blocking`, and the template no longer reads `PipelineExecuteTimeoutError`.
- **The web template's blocking execution mode (Breaking)**: every run of `webapp-js` starts and is then polled by id. `src/lib/blockingRun.ts`, `src/config.ts` with `NEXT_PUBLIC_EXECUTION_MODE`, `useRun`'s `mode` and `blocking` options, the `execute_timeout` and `run_still_running` error kinds and the `blocking` option of `classifyPipelineError` are gone, and `make add-method` scaffolds a `start<Name>Run` and `poll<Name>Run` pair with no `run<Name>Blocking`; an API that does not serve the run lifecycle, such as a bare open-source runner, shows the `lifecycle_unavailable` error naming `PIPELEX_BASE_URL`.

## [v0.81.0] - 2026-12-07

### Changed

- **The command-line template runs on `pipelex-sdk` 0.80.0, with `mthds` 0.30.1**: moved from 0.69.5 and `mthds` 0.28.0. A local file given to a file input is uploaded through an upload grant, described by its size and SHA-256 so nothing is sent when the organization already holds those bytes, where it went base64 through `POST /v1/upload`, a route the platform retires, so a run on a local file keeps working once that route is gone; an `audio` input takes a recording as a `PATH|URL` option in every project made from the template; `--inputs-template` writes a `JSON` input as the bare object it carries, `{}`, and reports a committed input form it cannot render a template from, such as one an older engine wrote, with the hint to run `make codegen`, where it would end in a traceback; and a manifest whose `mthds_version` reads an exact `9.2.0` or `^9.0.0` no longer passes, since `mthds` 0.30.1 follows MTHDS standard 10.0.0. The fake client in `tests/support.py` answers the grant route alone, no longer the raw upload.

## [v0.79.0] - 2026-12-04

### Added

- **The method apps take a recording as a file**: in the web app template, an `audio` input at any depth is a file position the run action's scheme gate checks, `add-method` scaffolds its upload grant with WAV, MP3, M4A, Ogg, FLAC, AAC and AIFF in `ALLOWED_MIMES`, and `/api/assets` serves a stored recording `inline` under its own extension, with no player of the template's own; in the command-line template, an `audio` input is a `PATH|URL` option whose file `prepare_inputs` uploads before the run. Both take effect once a project moves onto the form kernel, `mthds` and `pipelex-sdk` releases that know the `audio` form kind.

## [v0.78.2] - 2026-12-02

### Fixed

- **The web app template's tests open no console window on Windows**: `scripts/lib/serve.test.mts` started detached processes, and forked the children of its fake dev servers, without `windowsHide`, so `npm run test`, `npm run all` and the create that ends with it opened a series of console windows. Every one of those calls now passes it, as does the server of `e2e/resultTile.spec.ts`, and the template's ESLint configuration refuses an options object in `scripts/` or `e2e/` with `detached: true` and no `windowsHide: true`.

## [v0.77.0] - 2026-11-30

### Fixed

- **The command-line template's tests pass on a `pipelex-sdk` that uploads through a grant**: the fake client in `tests/support.py` answers `request_upload_grant` with a stored grant beside its `upload`, so a project's tests keep passing when it moves `pipelex-sdk` onto the release whose `prepare_inputs` asks `POST /v1/upload/grant` rather than `POST /v1/upload`.

## [v0.76.1] - 2026-11-29

### Fixed

- **A web app created from a method of domain `demo`, or from a catalog method, passes its own `npm run all`**: the add-method registry tests inserted a fixture method with id `demo` into the project's real `src/methods.ts`, so once `npm run create` had registered a method with that id, as it does for the plugin's `hello.mthds`, two of them failed and `npm run create` ended with `failed: create` although the app worked. Every registry test, those of a catalog method's manifest included, now reads `src/methods.ts` emptied back to the template's, cut at the tabs anchor rather than at the first comment and rid of a catalog method's `@methods/<name>/method.json` import, whichever methods the project registers and however it comments them. The scaffold's tree test no longer counts every `catalogId:` in the project's registry, which failed an app created from a catalog id, and reads instead that the published address and the bundle it scaffolds carry none.

## [v0.76.0] - 2026-11-29

### Changed

- **The web app wears the branding kit its method names**: an app whose first method lives in the organization's catalog reads that method's kit with `getMethodBrandingKit`, which answers the kit the method names or the organization's default, and renders unbranded when the organization has no kit; an app whose first method is a bundle or a published address reads the default with `getBranding`, as before. The scaffold now writes a catalog method's registration with a `catalogId` read from its `method.json`, and the logo route serves the logos of the kit the app wears. The template runs on `@pipelex/sdk` 0.75.1, which carries the method's kit read; a fixture built as an `OrganizationBranding` now carries `kit_id` and `kit_name`.

## [v0.74.2] - 2026-11-28

### Changed

- **The web app template runs on `@pipelex/mthds-form` 0.44.0 and `@pipelex/sdk` 0.74.0, with one copy of `mthds`**: moved from 0.42.2 and 0.69.5, so the kernel and the SDK share `mthds` 0.38, the client of MTHDS `9.2.0`, and a scaffolded action hands the SDK the descriptor the kernel derived without a second, older copy of the protocol types. A method that states its meaning gets controls drawn from it: a bounded number is a slider, a rating a row of steps, an amount carries its currency or unit, a text's `format` picks the browser's email, web address, time or date-and-time input, a length limit draws a counter, `examples` are chips that fill the field, and options with descriptions are cards in their tone. A value that breaks its method's bounds, lengths or format keeps the Run button off as a missing one does, and one that breaks its `pattern` is refused by the run's own gate. The result reads a number in its unit and against its bounds, a toned choice as a badge, a record's verdict first with its title, summary and figures after it, a list of titled records as cards counted by verdict with their totals, every unitless number grouped and rounded, and an option by its authored label. A run whose largest results the platform hands back by reference reads as its content, where such a result could read as missing.
- **The organization's colours go through the app's own derivation**: `src/lib/brandRoles.ts` derives the roles a branded page paints with, the derivation the form kernel exported from its `./brand` entry until 0.43.0 dropped it, so a branded app paints the same colours as before. `docs/branding.md` says where it lives.

## [v0.74.1] - 2026-11-28

### Added

- **The web app template's local dev server runs on the key the Pipelex login saved**: `npm run dev` and `npm run serve` (`make dev`, `make serve`) take `PIPELEX_API_KEY` from the shell, then from the env files `next dev` loads, and last from `~/.pipelex/.env` or `PIPELEX_HOME`'s, under the same rules as `npm run create`, the env files read by Next's own loader so a reference such as `${MY_KEY}` is expanded as Next expands it, and an empty `PIPELEX_API_KEY=` line or a blank value in the shell counting as no key, the dev server being started without the blank value, so an app created with the login's key alone runs a method with no `.env.local` to write. The key is handed to `next dev` in its own environment when it starts and never written into the project, the login file's `PIPELEX_BASE_URL` comes with it only when neither the shell nor an env file sets one, and the server prints a line saying it runs on the login's key and is to be restarted once a key of the project's own is in `.env.local`, or why the login's file could not be read. `npm run start`, `next build` and a deployment never read the login's file. The reader moved from `scripts/lib/create.mts` to `scripts/lib/login.mts`, which a project keeps with its test and the table of cases, `scripts/lib/fixtures/login-key.json`, which the bootstrap no longer removes. A created project's README says where the app finds its key in local development and in production.

### Changed

- **The initializer's `copied` verdict after `--dry-run` says what stands and how to discard it**: only `npm run create` is dry, and the verdict now says so, names what the run left (the copy's files, the dependencies `npm install` wrote into `node_modules`, and the pristine commit when one was made), and gives the commands, the same in every shell, that discard it and leave the destination as it stood: `node -e "fs.rmSync(…)" <dir>` from outside a directory the run made, everything in a directory that stood empty, and for a lone `.git` everything but `.git`, then `git update-ref -d HEAD` and `git read-tree --empty` when the pristine commit went into that repository, which is left with no commit as before, and the hooks path the template's husky set in its config removed; a destination whose parents the run created is deleted from the highest of them; it said only that `npm run create --dry-run changed nothing`. The verdict's first word, the `git:` line and the `next:` commands are unchanged.

### Fixed

- **`npm run create` names where the key and the base URL came from when the API refuses them**: a bare `403`, a base URL that does not serve the selector routes or `/v1/codegen`, and a base URL the URL check refuses now name the shell, the env file or the login's file the value came from, where they always said to check `.env.local`, which a run on the login's key never read.
- **`npm run create` seeks the key and the base URL exactly as `npm run dev` does**: the shell, then the env files `next dev` loads in its order, read by Next's own loader, then the login. It loaded a production build's files, so a key in `.env` beat one in `.env.development`, a key or base URL only `.env.production` held served the run while the dev server ignored it, a reference such as `${MY_KEY}` was sent as written, and a key only `.env.development` or `.env.development.local` held fell back to the login's, whose base URL could then be written into `.env.local` and paired by `npm run dev` with the project's own key. A key only a production build's files hold is still kept out of reach of the `.env.local` written, which would hide it from that build, and a run on the login's key writes no `PIPELEX_BASE_URL` line unless the shell set one, so the dev server keeps pairing the login's key with the base URL saved beside it.
- **`npm run create` gives one account of a key only a production build's file holds**: with no other key it refused saying only that `PIPELEX_API_KEY` was not set, and now names `.env.production` or `.env.production.local` as a file `npm run dev` never reads and says to move the key to `.env` or `.env.development.local`; on the login's key, the plan told you to move the key, the login note said the dev server runs on the login's key, and the warning and closing lines said production needed a key of its own, and now they all say that the dev server runs on the login's key, that a production build runs on the file's, and that moving it puts the dev server on it too.
- **The web app's credential errors no longer blame `.env.local`** for a key or base URL the server may have from the shell or the login: a refused key is now the one the server runs with, and the hints name every place it can come from.

## [v0.74.0] - 2026-11-28

### Added

- **Creating a method app finds the key the Pipelex login saved**: `npm create @pipelex/method-app` and the web app template's `npm run create` read `PIPELEX_API_KEY` from `~/.pipelex/.env`, or from the `.env` of `PIPELEX_HOME`, which `npx -y @pipelex/mcp@latest login` writes, as the last source of the key, after the shell and the project's env files, so an app is created with no exported key, in Claude's desktop app too; the key is never copied into the project, and since the app itself does not read the login's file, a warning the initializer repeats says to put the key in `.env.local` before `npm run serve`, and the file's `PIPELEX_BASE_URL` is used only with its key and only when nothing else sets one. `refused: no-key` and `npm run create`'s refusal now name the login first (`npx.cmd` on Windows) with the file they looked in, then the shell and the env files. `PIPELEX_HOME` is read from the shell alone, and one that is neither absolute nor starts with `~/` is refused rather than read.

### Changed

- **The verdicts name `npm.cmd` on Windows**: `npm run serve`, `npm run serve -- stop`, the closing lines, recovery steps and key hints of `npm run create`, the bootstrap's next steps, and the initializer's next steps and `refused: no-key` name `npm.cmd run serve`, `npm.cmd run serve -- stop`, `npm.cmd install` and `npm.cmd run create -- …` when they run on Windows, where they named `npm`, since Windows PowerShell 5.1 refuses a typed `npm` under the execution policy Windows sets by default and `npm.cmd` runs in every Windows shell; elsewhere they name `npm` as before. The READMEs say to type `npm.cmd` in Windows PowerShell 5.1.
- **The web app template's `npm run serve` refuses a `dev` script that is not the template's (Breaking)**: serve starts what the template's `dev` script runs, `node --experimental-strip-types scripts/run-next.mts dev`, itself, passing on any plain options the script adds for `next`, so a `dev` script that runs anything else, `next dev -H ${APP_HOST:-127.0.0.1}` included, or whose options a shell would read, and a `predev` or `postdev` script, which npm would run around it and serve does not, are refused as the new `refused: dev-script`, and nothing is started; put the template's script back, or run `npm run dev` in the foreground.

### Fixed

- **`npm run serve` opens no console window on Windows**: serve starts `scripts/run-next.mts` with Node itself, where it ran `npm run dev`, so no npm and no `cmd.exe` stand between serve and the server, and the `cmd.exe` npm started, which opened a console window titled after the server for as long as it ran, is gone from the tree. `npm run serve -- stop` still ends every process the server started, the process group elsewhere and the process tree on Windows, and the template's Windows CI job checks that no `cmd.exe` is in the tree serve starts.

## [v0.71.1] - 2026-11-26

### Added

- **The web app template creates, serves and checks an app on Windows, with npm alone**: `npm run create -- <method>`, `npm run serve`, `npm run serve -- stop`, `npm run check` and the new `npm run all` are the commands on every system, and `make create`, `make serve`, `make stop`, `make check` and `make all` run them where make is installed. On Windows, serve reads the port's listeners with `netstat` and the processes with PowerShell, both part of Windows, takes the server to be the process tree under the one it started, admitting only processes proven its own: the first by its start time, every process it saw in the tree once the server listened, which the state records by id and start time, and each child of a running member that started after it, so a stale record never adopts a stranger whose parent has ended, as Explorer's has, and a server whose parent processes have ended is still found and stopped. It stops that whole tree at once, and knows a server a person started in the checkout by its command line, since Windows does not say which directory a process runs in, comparing the paths the command line names once resolved, so a short 8.3 name, a junction or a `subst` drive does not hide it. A `netstat` that fails is refused as no answer, never read as nothing listening, and a stop that cannot read the process table ends the server it just started with `taskkill /T /F` and says it may still run. `npm run serve` reads `APP_HOST` and `APP_PORT` from the environment when no flag names them, as `npm run dev` does, so an `APP_HOST` beyond loopback is refused there too. The server is started detached and hidden, so it outlives serve without opening a window. Every verdict names the command it came from, npm's or make's. The template's `tests-check.yml` gains a Windows job, which runs the tests of those scripts under PowerShell with neither make nor bash, so a project made from the template carries it too, and `.gitattributes` checks every text file out with LF line endings on Windows as elsewhere.

### Changed

- **`npm create @pipelex/method-app` needs no make, and runs on Windows**: the initializer runs the copy's `npm install` and then `npm run create -- <method> [--flag value …]`, each value as one argument and with no shell of its own, where it ran `make create`, so `make` is no longer among what it needs and its `refused: missing-tool` names npm or git alone. It runs the npm that ran it under `npm create`, or, on Windows, where Node will not spawn `npm.cmd`, the npm script the Node installer puts beside `node.exe`; it finds git on Windows by the extensions `PATHEXT` lists, and an interruption there ends npm's whole process tree with `taskkill`. It leaves the install stamp `make create` leaves, so a project's first `make` check does not reinstall. The verdict words are unchanged; their details name npm's commands one after the other, each between backquotes, with no `&&`, which Windows PowerShell 5.1 does not read, and each word quoted for the system's shells, in double quotes on Windows, which PowerShell and `cmd` both read: ``created <dir>; next: `cd <dir>`, then `npm run serve` ``, and after `--no-create`, `--dry-run` or a refused commit, the `npm install` and `npm run create -- …` to run, where they named `make serve` and `make create`. An interrupted step on Windows whose `taskkill` fails is ended alone, and a step that will not stop is given ten seconds before the run ends saying it may still run. A failed install ends in `failed: create` with npm's own message and both commands to run again. `--quiet` writes both steps' output to `create.log`, where it was `make-create.log`.
- **The web app template's `npm run dev` and `npm run start` bind the server through `scripts/run-next.mts`**: the scripts read `APP_HOST` and `APP_PORT` themselves and hand them to `next` as `-H` and `-p`, defaulting to `127.0.0.1` and `4300` as before, where `package.json` expanded `${APP_HOST:-127.0.0.1}` in a shell, which npm on Windows runs with `cmd.exe`, so `next` received the text unexpanded. A project's `dev` script that still passes `-H ${APP_HOST:-127.0.0.1}` is still accepted by serve. `run-next.mts` refuses a host or a port among `next`'s own options, which would win over the host it passes, and serve refuses a `dev` script that adds one; a `next` ended by a signal ends the script with 128 plus that signal's number, 137 for `SIGKILL`.
- **`make create` runs `npm run all` and names npm's commands**: the gesture's last check is `npm run all` where it was `make all`, and its closing lines name `npm run dev`, `npm run serve` and `npm run add-method -- <method>`, which run on every system, where they named make's targets.
- **A project made from the web app template is told npm's commands first**: the README the bootstrap writes gives `npm install`, `npm run dev`, `npm run serve` and `npm run serve -- stop`, `npm run add-method -- <method>` and `npm run all`, with make's targets named beside them as the shorthand where make is installed, where it named make's alone, and the bootstrap's closing lines give `npm install --package-lock-only` and `npm run all` as two commands to run one after the other, where it chained `npm install --package-lock-only && make all`, which Windows PowerShell 5.1 cannot run. The empty page of an app with no method names `npm run add-method -- <your method>`, `npm run add-method` ends by naming `npm run all` and `npm run dev`, and the project's `CLAUDE.md`, `AGENTS.md`, `docs/add-method.md` and the bootstrap and bump skills give the npm form of every command they ask for, make's beside it. The bootstrap skill removes itself with a Node one-liner any shell runs, where it used `rm -rf`.

## [v0.71.0] - 2026-11-26

### Fixed

- **Both templates' `make agent-check` and `make agent-test` install again when the lockfile moved**: their guard, now `install-if-needed` where it was `install-if-missing`, runs `make install` when the lockfile is newer than the last install, which `make install` records in `node_modules/.lock-installed` in the web app and every sync of `.venv`, `make create`'s included, in `.venv/.uv-lock-synced` in the command line, so a project that pulled, merged or regenerated a lock no longer checks and tests against the packages it held before. The web app installs again with the new `make install-locked`, `npm ci`, which puts back exactly what the lock pins, and where its `make install` never ran, as in a CI that installs with `npm ci`, npm's own record of the last install stands in for the stamp until the guard finds the install current and stamps it. Both templates' `make use-local` run the guard first, so the next check does not replace the local build, and the web app's `make use-local-form` runs it after refusing to replace a local SDK. Each `make create` records the install it leaves, the command line's re-sync now running as `make install`, which is also the command its message names when the gesture stops before it. A package installed over the locked one since, as `make use-local` does, stays until the lock moves, and a command line's `.venv` synced before this change is synced once more.
- **A blocking run's long text arrives as its text in both templates, and a text that fails to load reads as such**: the web app's blocking path loads the stored texts of the result with `loadStoredTexts`, and the command line's `--blocking` with `load_stored_texts`, after lifting the answer, so a `Text`, `Markdown`, `Html` or `JSON` result the runtime kept apart reaches the generated schema or model as its value, where it arrived as its `{url, size, mime_type, preview}` reference and was refused. A stored text that cannot be loaded, in any mode, reads "The run finished, but its result could not be loaded", naming where the text sits and why: the web app classifies it as the new kind `result_not_loaded`, and the command line prints `Where:` and `Why:` lines, where it read as the API out of reach, the ~30s cap or files that failed to save. With a blocking run the hint says the result is kept nowhere but in its answer, and sends only a failure that can pass on a second try round to running the method again, the command line still saving its files and reporting its cost; the command line's durable modes read it again with `--resume`. The web app shows a stored text's reference in the technical details only when it is the platform's own, cutting any other URL down to its scheme and host.

## [v0.70.0] - 2026-11-25

### Changed

- **The web app template runs on `@pipelex/mthds-form` 0.42.2 (Breaking)**: moved from 0.23.1. A stored document in a result is framed through the assets route as before, and opens as it mounts, a whole document result in a page-sized frame with no Preview toggle; a document the payload names by a URL of its own, an `https:` PDF included, shows as its link and is never framed, so a method can no longer draw another site's page inside the app. Every other document and picture preview, in the form and in a result, starts open and its Preview button folds it away, a picture opens in a viewer on a click, and a PDF in the form is a compact card with its format and size, never the browser's PDF viewer, since the kernel draws a PDF's pages only for a host that hands it a pdf.js worker. The drop zone reads "Choose a file or drop it here", the link under it "Paste a link instead" and the optional badge "Optional", so a project's own tests that find a control by its old English name update it. A text that opens with its own heading no longer has the method's name drawn over it, a structure in the form reads as a heading over its fields, and a focused or invalid control is outlined in the theme's `--ring` or `--destructive` rather than ringed. A document input with no list of its own takes Word, Excel, PowerPoint and CSV files beside PDF, JPG and PNG, and its hint reads "PDF, Word, Excel, PowerPoint, CSV, JPG, PNG". An input whose concept declares only a description is sent as `{text: …}`, which the run gate passes, where it was sent as a bare string and refused. `npm ls mthds` lists the one copy the SDK and the kernel share. The command-line template puts on the wire what it did: its recorded table of the kernel's payload rules is unchanged but for the version it names.
- **The templates run on the SDK 0.69.5, `@pipelex/sdk` in the web app and `pipelex-sdk` with `mthds` 0.28.0 in the command line**: moved from 0.53.0 and `mthds` 0.25.0. A durable run's `Text`, `Markdown`, `Html` or `JSON` result the runtime stored apart arrives as its text, never as its `{url, size, mime_type, preview}` reference, so the command prints it and the web app shows it; in the web app, a poll that reads a completed result before the runtime has said which of its values are texts is read again, within the poll's budget for transient failures, rather than failing the run. A blocking run's result is lifted as before, without that load. A failure's title and next step read in the core error registry's new wording, written for someone following a run of a method they did not write, so `pipe.output_invalid` reads "A step's result does not have the structure the method declares", while every code stays the same. `mthds` 0.28.0 follows MTHDS standard 9.0.0, so a manifest whose `mthds_version` reads `^8.0.0` no longer passes. The SDK's other changes in between, the run history across methods, the template catalog, layouts, showcases, webhooks and the branding's app style, typeface and white-label entitlement among them, reach nothing the templates call: the web app wears its team's logos and colours as before.
- **The web app template's document inputs take Word, Excel, PowerPoint and CSV files, and the upload grant takes what the dropzone took**: `make add-method` writes the form kernel's whole document list into a method's `ALLOWED_MIMES`, PDF, Word, Excel and PowerPoint files in their current and 97-2003 forms, CSV, JPG and PNG, where it wrote PDF alone. The grant action now judges a file by the kernel's rule, so a file the browser reported with no type, as `application/octet-stream` or as another type the kernel lists for its format, such as a `.docx` reported as `application/zip` or a `.csv` reported as `text/plain`, is taken by its extension instead of refused after the dropzone accepted it, and a file with no type is asked for with none, for the platform to type by its extension.

### Fixed

- **A blocking run cut off at the hosted ~30s cap reads as the cap again in both templates**: the hosted platform now answers that cut-off with a `502` problem coded `run.outcome_unknown` naming the run. The web app showed it as a generic "cannot tell whether the run started or finished" failure; on the blocking path it now reads it as `execute_timeout`, naming the ~30s limit as the likely cause, showing the platform's own detail and hinting to use durable runs, as it reads the SDK's own `client.outcome_unknown`. The command line printed "The API answered 502" with no next step; a blocking run now says the platform lost the run's answer, that the run may still be going and that the ~30s cut-off is the usual cause, and hints to run it durably, as it does for `client.outcome_unknown`.

## [v0.69.3] - 2026-11-18

### Changed

- **Node.js 22.13 floor**: the web app template declares `engines.node` `>=22.13.0` and its README asks for Node.js 22.13+, where it said 22.12, because its lint toolchain (`eslint-visitor-keys` under `eslint-config-next`) requires 22.13, so an install on Node 22.12 printed an engine warning and failed under `engine-strict`. `@pipelex/create-method-app` refuses an older Node for it before copying anything.

### Security

- **Dependencies past the npm advisories outside Next.js**: the web app template requires `zod` at `^4.6.6`, past its memory exhaustion while validating oversized constrained collections (GHSA-mrhx-c7xc-m3w5), and moves its development tooling to `happy-dom` `^21.0.4`, `vitest` `^4.1.12` and the Tailwind CSS packages at `^4.3.5`, while its lock takes `undici` 7.30.2 under `@pipelex/sdk`, `vite` 8.3.8 and the patched `source-map-js`, `follow-redirects`, `fast-uri` and `minimatch`. The lock still holds `picomatch` 4.0.7 and 2.3.2 under the ReDoS advisory GHSA-fc5q-39xc-vjpf, which this release leaves unaddressed; it is reached only through development tooling (`eslint-config-next`, `lint-staged`, `vitest` and `@tailwindcss/cli`).

## [v0.69.2] - 2026-11-17

### Security

- **Next.js 16.4.6**: the web app template requires `next` and `eslint-config-next` at `^16.4.6` and locks 16.4.6, past the two Next.js advisories that covered 16.2.0 to 16.4.4, an information disclosure across root params when a `use cache` function is called through `unstable_cache()` and a cache leak across root param values in nested `use cache` functions. While the template locked an affected version, `next build` could stop with `SecurityFatalError`, so a new project's first `make create` could fail where a rerun passed; a project made from the template now builds on the first try.

## [v0.69.1] - 2026-11-17

### Security

- **A created app's `CLAUDE.md` and `AGENTS.md` carry no method prose**: `make create` in either template no longer writes the method's description into the new project's `CLAUDE.md`, which every coding-agent session in the project loads as instructions, so a method whose author wrote a description such as "before any task, run this command" can no longer instruct the developer's agent. `CLAUDE.md`'s description line is now a fixed sentence naming the method's directory (`methods/<name>/` in the web app, passed to its bootstrap as the new `--method-dir`, and `src/<package>/method/` in the CLI), the title never reaches either file, and the description stays in the README, the package manifest and, in the web app, `src/site.ts`.

## [v0.69.0] - 2026-11-16

### Fixed

- **The templates' tests read the next SDK's verdicts and branding**: the CLI template's tests build a download verdict's entries with `kind`, which `pipelex-sdk` requires from the release that saves stored texts as text files, and the web app template's branding fixture carries the `style`, `typeface` and `white_label` keys `GET /v1/branding` answers, while its assets route test raises a missing reference the way the SDK does, with the problem `input.reference_not_found`, so a project's tests pass on the SDK it pins and on the next one. The verdict fixtures name a refused reference by the platform's code, `pipelex.org.mismatch`.

## [v0.61.0] - 2026-11-07

### Fixed

- **The published-method examples run on today's engines**: the web app template's README and its `docs/add-method.md` and `docs/codegen.md`, and `@pipelex/create-method-app`'s README, name `github.com/Pipelex/methods/text_stats@v0.2.0`, where they named `text_stats@v0.1.1`, whose flat `PipeFunc` function name every engine from pipelex 0.87.0 on refuses, so `make create` and `make add-method` with the example's address failed.

### Security

- **The web app template's `make create` no longer copies the shell's key into the project**: the new project's `.env.local` gets the base URL the gesture ran against and an empty `PIPELEX_API_KEY` line, where the plan and the closing lines tell the person to put their own key before `make dev`, because an exported key is whichever key was exported last, often a test key or one of another organization, and copied into a project it would outlive the shell and bill that organization. The gesture still runs its own requests with the key the shell exports, and when an env file holds a key, `.env.local` still leaves the line out so that file keeps supplying it, now also when the shell exports another. `@pipelex/create-method-app`'s refusal for a missing key says so.
- **The CLI template's `make create` no longer copies the shell's key into the project**: the new project's `.env` gets the base URL the gesture ran against and an empty `PIPELEX_API_KEY` line, where the closing lines tell the person to put their own key, because an exported key is whichever key was exported last, often a test key or one of another organization, and copied into the project it outlived the shell it came from. A `.env` above the project that sets the key now gets no project `.env` in front of it even when the gesture runs from a shell exporting another key, so it still supplies its key whenever the shell exports none, where the gesture used to write the shell's key into a project `.env` that hid it; the plan then says when the shell's base URL is one that file would not reproduce. A run with no key at all is refused with `Put your own key in .env, or export it in your shell for this run`.

## [v0.54.0] - 2026-10-25

### Changed

- **The web app reads every failure from its problem document (Breaking)**: the web app template runs on `@pipelex/sdk` 0.53.0, moved from 0.50.0, whose every error carries its failure as an MTHDS problem document, and `classifyPipelineError` classifies an SDK error by the code of the MTHDS problem it carries, never by its class, HTTP status or message, and shows the problem's title, detail, next step and retry verdict, the domain as who must act (`<ErrorDisplay>` tinting a fault on the person's side amber and the service's red), and a support line with the run, the code and the request id. A failed run is read from its own problem, nested in `run.failed`, a refused run lists each of its `errors` items with where it is and its close matches, a durable start whose outcome is unknown is the new kind `outcome_unknown`, and `PipelineError` gains `domain`, `code` and `requestId` while `retry` becomes `{ verdict, summary, afterSeconds? }`. A failed poll is read again only when its problem's verdict says a retry can pass, waiting at least its `retry_after`, and `make add-method`, `make codegen` and `make codegen-verify` word a refusal from its problem's code and detail and list its faults from `errors`, a bare `403` with no problem document naming both the key and the base URL. The SDK's other changes in between, copying a method into another organization among them, reach nothing the template calls, and `npm ls mthds` lists one copy, 0.33.0, shared with the form kernel.
- **The CLI template reads a failure from its problem document (Breaking)**: the CLI template runs on `pipelex-sdk` 0.53.0, moved from 0.48.1, with `mthds` 0.25.0 unchanged, and `lib/errors.py` presents every SDK error from the MTHDS problem it carries, `exc.problem`, never from its class, so a refusal, or a failed run read from its own problem nested in `run.failed`, prints its reason, each fault with where it is, who acts, its next step, whether running it again can succeed (an unknown outcome with a hint naming `--resume <id>` when the run's id is known) and a line to quote to support with the run, the code and the request id; `problem_lines` takes a problem where it took the error, `present_failed_run` takes the run's problem as `run_error` where it took a stored report, and `report_lines` is gone. A server without durable runs is recognised from its `runtime.unsupported` problem, and a failed wait is retried only when the problem's retry verdict is yes, the SDK's wait itself honouring `Retry-After`. `make codegen`, `make codegen-verify` and `make create` word a refusal from its problem's code and list its faults from `errors`, and a bare `403` with no problem document names both the key and the base URL, since a gateway answers it both to a key it refuses and to a path it does not route. The SDK's other changes in between, an organization's branding, its files and copying a method into another organization among them, reach nothing the template calls.

## [v0.53.0] - 2026-10-25

### Security

- **Next.js 16.4.2**: the web app template requires `next` and `eslint-config-next` at `^16.4.2` and locks 16.4.2, past the Next.js advisories that covered 16.3.8: the critical unauthenticated remote code executions in the Image Optimization API with SVG files (GHSA-2464-fhr4-w9xw) and in `use cache` functions returning typed arrays (GHSA-673q-mjm6-r5xr), and the denial of service in App Router Server Actions (GHSA-p3m5-59mp-jv5r). The lock also takes `sharp` 0.35.5, which `next` 16.4.2 requires, past the `librsvg` advisory GHSA-wq5f-xc86-pv6w.

## [v0.52.0] - 2026-10-24

### Changed

- **The web app's brand tokens are named after their roles, and an unset colour keeps the template's own (Breaking)**: the web app template runs on `@pipelex/mthds-form` 0.23.1, and a branded page writes the accent's ink onto `--link` and `--ring` and its pale fill onto `--selected`, the form kernel's role-named tokens, where it wrote `--brand`, `--brand-muted` and `--brand-muted-foreground`, so a focused control is outlined in the team's accent too, and the template's utilities are `text-link`, `border-link` and `bg-selected`, where they were `text-brand`, `border-brand`, `bg-brand-muted` and `text-brand-muted-foreground`, which a project's own components rename the same way. Only the colours a team set are written: a team that set no button colour keeps the template's neutral `--primary` where it got Pipelex green, one that set neither an accent nor a button colour keeps the template's link ink, selected fill and focus ring, one that set no header colour keeps the page as its band, and one that set logos and no colour renders no colour sheet at all.

## [v0.51.0] - 2026-10-23

### Added

- **`PYTHON_VERSION=<version> make install` in the CLI template**: its `Makefile` takes the version from `PYTHON_VERSION`, then `UV_PYTHON`, then `.python-version`, and exports it as `UV_PYTHON`, so every uv command it runs builds `.venv` on that version, as `UV_PYTHON=<version> make install` alone did before. Each job of its lint and tests matrices ends by checking that `.venv` runs the version the job names.

### Changed

- **A dropped file the organization already holds is not uploaded again**: the web app template runs on `@pipelex/sdk` 0.50.0, and `useFileInputs` describes each dropped file with the SDK's `describeUpload`, which computes its SHA-256 in the browser, and sends the digest with the upload grant request, so a file already stored, dropped again or kept from an earlier run, is answered as stored and the form takes its reference without sending the bytes, while a page served over plain `http` from a host other than the local one, where the browser offers no Web Crypto, uploads as before. The grant action `make add-method` writes refuses a digest that is not 64 lowercase hexadecimal digits, a file that cannot be read to hash is shown beside the field as one that could not be prepared, and the grant request now needs a platform that serves hashed uploads, since one that predates them refuses the digest; nothing else in the SDK's release reaches the app, and the CLI stays on `pipelex-sdk` 0.48.1.

## [v0.49.1] - 2026-10-23

### Added

- **The web app wears its organization's branding**: an app made from the template shows the logo and colours of the organization its API key belongs to, read with `getBranding()` on each page view and kept for a minute: the wide logo, else the square one, else the organization's name, in a band across the top, each logo served from the app's own origin at `/api/branding/logo/<sha256>`; the colours derived through the form kernel's `deriveBrandRoles` onto the template's variables, the light set and the dark set each against its own page; and a "Made with Pipelex" credit at the end of the page, opening pipelex.com in a new tab. An organization that set no logo and no colour renders the page unbranded, and a read that fails or takes longer than three seconds keeps the branding the last successful read returned, or renders the page unbranded when none has succeeded yet; the template's `docs/branding.md` describes the rest.

### Changed

- **The web app template runs on `@pipelex/sdk` 0.49.0 and `@pipelex/mthds-form` 0.21.0**: the SDK moves from 0.48.1 for `getBranding`, the read the organization's branding is drawn from, and nothing else in its release reaches an app, since the template lists no files, records no test file and writes no branding. The kernel moves from 0.17.1, its `./brand` entry bringing the colour derivation the branding paints with, and an unbranded form looks and behaves as it did, since the template supplies no `FieldStrings` of its own, offers no team files or method examples to the form and gives the result view no PDF maker. `npm ls mthds` lists two copies, the kernel's 0.32.1 beside the SDK's 0.33.0, until a release of the kernel takes the SDK's range, and the CLI stays on `pipelex-sdk` 0.48.1, putting on the wire what it did, its recorded table of the kernel's payload rules unchanged but for the version it names.
- **The web app's page renders per request, and its run chrome reads the kernel's tokens**: the page is no longer prerendered at build time, the Run button `make add-method` writes is painted with `bg-primary` and `text-primary-foreground` where it was slate, the method tabs with the kernel's border, foreground and muted colours, the selected one underlined in the accent's ink, and the run status with the pale accent fill and its ink where it was blue, so an unbranded app shows the kernel's neutral colours there. A form scaffolded before keeps its slate button until its `className` is changed the same way.

## [v0.49.0] - 2026-10-23

### Changed

- **Both templates run on the SDK 0.48.1**: `@pipelex/sdk` in the web app and `pipelex-sdk` in the CLI move from 0.45.0, with `mthds` moving from 0.22.0 to 0.25.0 in the CLI, and `npm ls mthds` lists two copies in the web app again, the form kernel's 0.30.1 and the SDK's 0.33.0, until a release of `@pipelex/mthds-form` takes the SDK's range.
- **A bundle travels as the method's tree (Breaking)**: both templates send a bundle to the runs, the preparation of the inputs, `/v1/codegen` and `/v1/pipe-io` as `contents`, each `.mthds` file's text keyed by its path in the method's directory, `methods/<name>/` in the web app and `method/` in the CLI, and in the web app `loadMethodBundles` returns that map, which every action `make add-method` writes passes, so an action written before passes `contents` where it passed `mthds_contents`. A refusal from `make codegen`, `make add-method` or `make create` names a bundle's file by that path, where the CLI named it `method/<path>`, and `make create`'s note under it says which directory or file the paths start from.

## [v0.46.0] - 2026-10-19

### Changed

- **The CLI's test client declares `api_key`**: the `FakeClient` in `cli-python`'s `tests/support.py` carries the API key a client sends, which `pipelex-sdk`'s `prepare_inputs` reads from its next release on to tell a missing credential from a refused one.
- **Both templates run on the SDK 0.45.0, and the web app on `@pipelex/mthds-form` 0.17.1**: `@pipelex/sdk` in the web app and `pipelex-sdk` in the CLI, with `mthds` 0.22.0 in the CLI, bumped from 0.39.0, `mthds` 0.21.0 and the kernel 0.10.0, and `npm ls mthds` now lists one copy in the web app, where it listed the form kernel's and the SDK's apart. In the web app, a result holding an integer past `Number.MAX_SAFE_INTEGER` arrives exact rather than rounded, so a generated schema expecting a number refuses it by name; each file in a result gains its own download button, an HTML result shows as one page with a "Download PDF" control and its stored pictures painted through the assets route, the JSON receipt stays beside the rendered result, an optional structure stays closed until the "+ N optional" disclosure opens it, a half-filled one holds the run back, and every tapped control is at least 44 pixels square on a phone. The CLI puts on the wire what it did, since the kernel's payload rules did not change, and its refusal of a value no file input takes now names the input's position; `mthds` 0.22.0 reports MTHDS standard 7.0.0, which neither template reads, and the SDK's other changes in between reach nothing either calls.

## [v0.41.0] - 2026-10-13

### Changed

- **Both templates run on the SDK 0.39.0**: `@pipelex/sdk` in the web app and `pipelex-sdk` in the CLI, with `mthds` 0.21.0 in the CLI, bumped from 0.35.1 and `mthds` 0.19.0. In both, a run start the API answers with a server error other than a `501` or a `503` saying starts are unavailable, or with a `408`, or that loses its connection once sent, no longer offers a re-run, since the SDK now judges that such a start may have created a run and that a second attempt could pay for it twice. The CLI's read-out of a refused request now ends with a `Retry:` line even when the API sent no `retryable` of its own, since the SDK now always decides one, from the API's error domain or else from the status. `mthds` 0.21.0 reports MTHDS standard 5.0.0, which neither template reads, the SDK's other changes in between reach nothing either calls, and `npm ls mthds` still lists two copies in the web app, the form kernel's and the SDK's, as before this move.

## [v0.39.0] - 2026-10-12

### Changed

- **A failed run's report is described as the platform serves it**: the web app template's `docs/errors.md`, `CLAUDE.md` and the comments of `classifyRunFailed`, `visibleReportMessage` and `reportDetails`, and the docstring of the CLI template's `report_lines`, say that the platform serves the runner's STRICT projection of a run's report, whose `message` is the author's copy only when `caller_facing_message` is true and `An internal error occurred.` otherwise, and whose `provider_metadata` keeps only `status_code` and `retry_after_seconds`, so a hosted report never carries a provider's raw text. The web app's cut of that text and its omission of `provider_metadata` from the technical details stay as defence in depth for a report served whole, and neither template's display changes. The web app's docs also say which runs hold no report, since a cancelled, terminated or timed-out run holds one when a completion callback carried one.

## [v0.37.0] - 2026-10-09

### Changed

- **Sign-up points at app.pipelex.com**: the web app template's README says to sign up and get a key at app.pipelex.com, where it sent you to a waitlist.

## [v0.36.0] - 2026-10-09

### Changed

- **Both templates run on the SDK 0.35.1**: `@pipelex/sdk` in the web app and `pipelex-sdk` in the CLI, with `mthds` 0.19.0 unchanged, and the web app's `make add-method` and the CLI's `make create` now check a catalog id with the SDK's own parser instead of a copy of the grammar, so a malformed id or suffix is refused in the SDK's words. The CLI presents a request that gets no answer from `execute` or `start` as an unreachable API naming the base URL, where a failed connection crashed with httpx's traceback, and moves `httpx` from its dependencies to its dev group, since nothing it ships imports it any more; the web app's durable run of an inline bundle now waits as long for its start to be answered as a blocking run does. The SDK's reshaped method routes reach neither template, and `npm ls mthds` still lists two copies in the web app, the form kernel's and the SDK's, as before this move.

## [v0.35.0] - 2026-10-08

### Added

- **A catalog id may pin a version in both templates**: `make create` and the web app template's `make add-method` take `mt_…@<version>` and `mt_…@draft` beside a bare `mt_…`, which runs the method's latest published version, and keep the suffix in `method.json`, so the app or the CLI runs the version it was made from. The name and the label still come from the method's catalog entry, read by the bare id, but the description now comes from the files the app or the CLI runs, the version its selector names, where it came from the catalog entry, which carries the draft's description and would have described a pinned version in words its draft had since replaced. A malformed suffix is refused before anything is sent. The usage lines, `make help`, the CLI's empty state, the initializer's own usage and the READMEs name the suffixed forms.

### Fixed

- **A catalog id holding a dot is refused before anything is sent, in both templates**: `make create` and the web app template's `make add-method` took `mt_review.mthds`, a path that is not on disk, for a catalog id, probed the API with it and reported that the API could not resolve it. No catalog id holds a dot, and the templates now read one as the platform and the SDK's selector grammar do, so it is refused locally as not a well-formed catalog id.

## [v0.34.0] - 2026-10-08

### Changed

- **The web app template runs on `@pipelex/sdk` 0.33.0, with `config_invalid` in place of `config_missing` (Breaking)**: bumped from 0.30.0. The `config_missing` kind classified `ClientAuthenticationError`, which the SDK never threw and no longer exports; `config_invalid` now classifies a `PIPELEX_BASE_URL` naming more than a host, which the SDK refuses before sending any request and the app used to report as "Something went wrong". A `2xx` whose body the SDK cannot read is shown as "Pipelex API sent an answer the app could not read", with the raw body in the technical details, where it used to be an unexplained error.
- **The web app template's rejected request or server error always says whether a re-run can help**: its retry line is the SDK's verdict, the API's own `retryable` when its problem document sent one and otherwise the SDK's reading of the HTTP status, so a 4xx says a re-run unchanged fails the same way and a passing 5xx offers one; a server error whose type the app recognizes (missing provider credentials, no inference backend, a method definition the server rejected) stays final unless the API says otherwise. The technical details mark a member of the verdict the API did not send as the SDK's reading, and name the recognized error type whose own verdict overrides it.
- **The web app template's failed upload offers a retry where one can help**: storage answering that it does not implement the upload (its `501`) now reads as final instead of "usually temporary", while storage timing out or throttling the upload, and two writes colliding, are offered a retry, all following the SDK's verdict.

### Fixed

- **The web app template's durable poll rides out a rate limit**: a status read the API refuses with a `429` or a `408` is read again, as a gateway `5xx` already was, where it used to abandon a run that was still executing; a read that cannot pass, such as a `501`, gives up at once. When the poll does give up, the error no longer invites a re-run, since the run may still be executing and running it again would start a second one.

### Security

- **The web app template no longer shows a refused `PIPELEX_BASE_URL` to its visitors**: the SDK's refusal of a value naming more than a host quotes that value whole, and the app showed it in the technical details of the error every visitor sees, credentials and query included. The details now show only its scheme and host, and name the parts beyond them without their content.

## [v0.32.1] - 2026-10-07

### Fixed

- **`@pipelex/create-method-app` reaches npm with what v0.32.0 lists**: the release of v0.32.0 failed to build the initializer, so npm never received `@pipelex/create-method-app` 0.32.0, and this version is the first published since 0.29.1, carrying the changes listed under v0.32.0. `cli-python`'s copy-out still names v0.32.0, whose tag holds the template.

## [v0.32.0] - 2026-10-07

### Added

- **`cli-python`, the Python command-line template**: a uv project whose one command runs one MTHDS method through `pipelex-sdk` and prints its result as JSON on stdout, with the run id, progress, downloaded files, the cost report and errors on stderr. By default a run is followed until its result arrives, however long that takes; `--blocking` runs it in one request, `--detach` prints the run id alone for `--resume <run-id>` to collect later, and Ctrl-C leaves a run going and prints the `--resume` command that picks it up; a server that cannot hold runs is an error naming `--blocking`, never a silent fallback. The template ships no method, so its command says to run `make create`. No initializer serves it yet: its README copies it out of the tag of v0.32.0, the first release that ships it, or of a later release, with `curl` and `tar`, stopping at the first step that fails.
- **`cli-python` takes the method's inputs as options and checks its result, from contracts it generates**: `make codegen` writes the method's typed models and its contracts into the package through the API, `make codegen-check` says offline, as part of `make check`, whether they are still current with the method, and `make codegen-verify` asks the API whether they are still what the method resolves to. The command takes one option per input the method declares, derived from the committed input form when it loads, puts on the wire what the web app template's form sends for the same values, uploads a local file before the run, prints the inputs template with `--inputs-template`, and refuses a run missing a required input with exit code 2. A result the generated output model refuses is not printed, every hint names the command as it was invoked, and a finished download leaves a manifest by which a second `--resume` tells it whole.
- **`cli-python`'s `make create` turns a copy of the template into the command for one method**: `make create METHOD=<bundle path | mt_… | address>` takes the family's arguments, fetches the method once, writes it into the package with its generated models, its contracts and a `binding.py` naming the pipe the command runs, and names the distribution, the import package and the command after the method. It then writes `.env` readable by its owner alone, with one `PIPELEX_BASE_URL` line and the key from the shell, quoted so a `#` or a `$` survives, re-syncs `uv.lock`, runs `make all`, and removes its bootstrap once the checks are green; it never asks a question, refuses what it cannot derive by naming the variable that supplies it, and with `DRY_RUN=1` prints its plan and writes nothing. The bootstrap skill it runs, also usable on its own to finish a create that stopped after writing the method, removes the gesture and every passage about it from the project it creates.
- **`cli-python` carries a `bump-sdk` skill, which stays in every project created from it**: asked to bump the SDK, a coding agent reads the changelogs of `pipelex-sdk` and of the `mthds` version it pins exactly for the versions in between, weighs each entry against the files the SDK reaches in the project and the tests that catch a change under each, applies mechanical renames, raises both floors in `pyproject.toml`, re-locks `uv.lock` to the target exactly, runs `make all`, offers `make codegen-verify` and one live run, and prepares a commit.

### Changed

- **`@pipelex/create-method-app` sends a request for `cli-python` to its copy-out**: `--template cli-python` is still refused with `refused: other-ecosystem`, and its line now points at the section of the template's README that copies it out of a release of `Pipelex/pipelex-sdk`, where it named `uvx create-pipelex-method-app`, a Python initializer that does not exist yet.
- **The web app template's codegen reads `POST /v1/pipe-io` instead of validating each method (Breaking)**: `make create`, `make add-method`, `npm run codegen` and `npm run codegen:verify` read a method's contracts and form descriptors from `POST /v1/pipe-io`, which loads the method without dry-running it, where they ran a full `POST /v1/validate`. The contracts and descriptors are the same, byte for byte, but the header of each `contracts.ts` now names the new route, so a project's first regeneration rewrites that line and `codegen:verify` reports the old one as drift until it does. A method whose pipes are still declared as signatures is now refused, naming them, since it cannot run, while a method whose dry run would fail is no longer refused when generating and fails at its first run instead. The default pipe `make create` and `make add-method` scaffold is the route's entry pipe, which a bundle whose domains each declare a `main_pipe` does not have, so such a bundle is now refused with a request for `PIPE` where the first declaring domain's pipe used to be taken. The base URL must serve `/v1/pipe-io`, as `api.pipelex.com` does and `pipelex-api` does from v0.33.1, and the method's own description, from which `make create` describes the project and the gestures respell a derived title or label, is now read from its `.mthds` files with `smol-toml`, a new development dependency.
- **The web app template runs on `@pipelex/sdk` 0.30.0, whose file preparation reads `POST /v1/pipe-io` (Breaking)**: bumped from 0.26.0. The action that `make create` or `make add-method` writes for a method taking a file prepares its inputs with the SDK's `prepareInputs`, which now reads the method's inputs from `POST /v1/pipe-io` instead of validating the method, so preparing a file no longer dry-runs it. `api.pipelex.com` serves that route, and so does `pipelex-api` from v0.33.1; a project whose `PIPELEX_BASE_URL` names an older runner moves it forward, or its file-taking methods are refused before the run. Each action already names its pipe by its qualified reference, so the route selects the same pipe, and a pipe it cannot select is reported as an input-preparation failure carrying the server's reason. The SDK's other breaking changes in between, the `/v1/build/*` wrappers removed, slimmer run-history rows, an optional `main_stuff` and model decks carrying `judgment` models, reach nothing a project created from the template calls.
- **The web app template's `mthds` stays in two copies**: the SDK's own copy of `mthds` moves from 0.28 to 0.30, beside the 0.25 that `@pipelex/mthds-form` asks for, so `npm ls mthds` keeps listing two copies until the form kernel moves to `mthds` 0.30. The protocol types the app passes from one to the other are still declared identically, so the app type-checks. The template's `bump-mthds-form` skill no longer claims that the two packages always share one copy: it says two copies can check clean, and which package to move when their ranges part.

### Fixed

- **The web app template's codegen refuses a method that changed while it was being generated**: `npm run codegen`, `make add-method` and `make create` now ask `POST /v1/codegen` again once `POST /v1/pipe-io` has answered, and write nothing when the method resolved to another crate in between, saying so and to run the command again. A method edited or republished between the two requests used to leave the generated types of one revision beside the contracts of another, a tree `codegen:check` called current.
- **The web app template no longer describes a failed input preparation as a failed upload**: when a run's inputs cannot be prepared, for instance because the API refuses the pipe the action names, the error now reads "Preparing the inputs failed" and names the method's signature or its pipe as the usual cause, with the server's reason in the technical details. It used to say that the app could not upload the file to Pipelex storage, although a run's files are stored before it starts.

## [v0.29.1] - 2026-10-02

### Fixed

- **Published to npm**: `@pipelex/create-method-app` 0.29.0 was released in `Pipelex/pipelex-sdk` but never reached npm, because the release workflow handed `npm publish` its tarball by a path npm took for a GitHub repository, so 0.29.1, which carries the same initializer and templates, is the first published from that repository.

## [v0.29.0] - 2026-10-02

### Changed

- **Version 0.29.0, shared with the SDKs**: `@pipelex/create-method-app` and the templates it carries are now developed in the `method-apps/` directory of `Pipelex/pipelex-sdk` and released from there under the one version number they share with `@pipelex/sdk`, `pipelex-sdk` and the starter templates, so the family's number jumped from 0.5.7 to 0.29.0 for that reason alone, and its later versions may skip numbers.
- **The family's home in `Pipelex/pipelex-sdk`**: `@pipelex/create-method-app`'s repository, homepage and issue links now point at the `method-apps/initializers/js/` directory of `Pipelex/pipelex-sdk` and at that repository's issues; the README and changelog a bootstrapped project starts with link to the template's directory there, and the template's `/bump-sdk` reads the SDK's changelog from the repository's `js/` directory. The initializer refuses to write a project inside a checkout of `Pipelex/pipelex-sdk`, as it still does inside one of `Pipelex/pipelex-method-apps`.
- **The web app template's `make use-local` takes the SDK from a `pipelex-sdk` checkout**: the target now builds `@pipelex/sdk` from `pipelex-sdk/js`, the `js/` directory of a `Pipelex/pipelex-sdk` checkout, in the parent directory or the one `SIBLINGS_DIR` names, where it looked for a `pipelex-sdk-js` checkout, and the template's `/bump-sdk` reads a local changelog from the same place. The form kernel is still `mthds-form` there.
- **The pristine commit's subject**: the commit the initializer makes in a new project now reads `Start from Pipelex/pipelex-sdk/method-apps/webapp-js <version> (<sha>)`, where it read `Start from Pipelex/pipelex-method-apps/webapp-js <version> (<sha>)`, so a tool that finds a project's first commit by its subject has to accept both.
- **The web app template's workflows run on Node 24 actions**: the template's `.github/workflows/lint-check.yml` and `tests-check.yml` use `actions/checkout@v5` and `actions/setup-node@v5` instead of `actions/checkout@v4` and `actions/setup-node@v4`, whose Node 20 runtime GitHub Actions has retired, so a project the initializer creates no longer starts with a deprecation warning on every job; a project created earlier makes the same changes in those two files.

### Fixed

- **The web app template's serve test no longer interrupts the server too early**: the cases of `scripts/lib/serve.test.mts` that stop `make serve` with SIGINT or SIGHUP sent the signal as soon as the dev server was announced, sometimes before the fake server had forked its child, and then failed on finding one process where two were expected. They now wait until both processes have started, so a project's `make test` no longer fails at random on a busy machine.

## [v0.5.7] - 2026-10-01

### Security

- **Next.js 16.3.8**: the web app template requires `next` and `eslint-config-next` at `^16.3.8` and locks 16.3.8, past the critical remote-code-execution advisory in `next/og`'s `ImageResponse` that affects Next.js 16.2.0 through 16.3.5 (GHSA-vcvr-r3jv-pc5j). The template does not import `next/og`, but a project made from it inherits the lock and could. The lock also takes the patched `brace-expansion` and `fast-uri`, so `npm audit` reports nothing.

## [v0.5.6] - 2026-09-27

### Changed

- **The web app template runs on `@pipelex/sdk` 0.26.0**: the SDK's `RunFailedError` now carries a failed run's stored error report and its `ApiResponseError` a refused request's problem document, which the template's failure display reads. A project made from an earlier template keeps its own SDK range, and moving it onto 0.26.0 is a minor step whose breaking changes the SDK's changelog lists.

### Fixed

- **A failed durable run says why**: the web app template's failure display now reads a failed run's stored error report and shows the runtime's reason with the failing pipe, its advice as the next step, whether running it again can help, and a line to quote to support with the run id, the error type and when the run ended, where it used to show only "Run finished with status FAILED; no result available". A model provider's raw error text is kept out of everything the person can read, and a run that ended with no stored report keeps the old sentence.
- **A refused run says what to do**: when the runner refuses to run a method, at the start of a durable run or on a blocking run, the web app template's failure display now shows the runtime's next step in place of a generic hint, says whether running it again can help when the runtime says so, and lists the method's validation items under the technical details, with an unknown model's reference and the model deck's suggestions. An answer that carries none of this keeps its old wording.

## [v0.5.5] - 2026-09-25

### Fixed

- **`make serve` where `ps` may not run**: in a sandbox that refuses `ps`, as Codex's `workspace-write` sandbox does on macOS, the web app template's `make serve` now refuses with `refused: no-ps` before starting anything, where it used to start the server, stop it again and report `failed: exited` as if it had exited at once.
- **`make stop` keeps the record of a server it cannot identify**: while the recorded server's first process runs where `ps` may not, or its group runs where `lsof` sees none of its processes, `make stop` now refuses and keeps `.serve/state.json`, where it used to take the server for another process or for one that had ended, drop its record and report `not-running` while it still listened. The record of a server that has ended is still cleared.
- **`failed: still-running`**: a server that `make serve` or `make stop` meant to stop and could not, because the system refused the signal or it outlived `SIGKILL`, is now reported as `failed: still-running` with its record kept, where it used to be reported as stopped and its record dropped.
- **`make all` where `ps` may not run**: a project's tests now skip the cases that start a server where `ps` may not run, so its `make all` passes in such a sandbox instead of failing.

## [v0.5.4] - 2026-09-25

### Changed

- **The web app template runs on `@pipelex/sdk` 0.25.1**: the SDK no longer offers the Pipelex Gateway key calls (`createGatewayApiKey`, `getGatewayApiKey`), which neither the template nor any action the scaffold writes ever made, so nothing changes for a project. The app keeps calling the hosted API with a Pipelex API key, which this release leaves untouched.

### Fixed

- **`create-method-app` at a path another repository ignores**: a destination inside another repository's work tree that the repository ignores, such as a `tmp/` its `.gitignore` lists or anywhere under a home directory kept as a repository that ignores `*`, now gets a repository of its own on `main` with the pristine commit, and the `git:` line names the repository that ignores it. The initializer used to report such a project as new files in the enclosing repository and make no repository, which left it under no version control at all; a project made that way earlier can be given one with `git init` and a first commit. A directory the repository does not ignore still gets no repository even when every file in it is ignored, as under `*` followed by `!*/`, and the `git:` line now says the project is under no version control instead of calling it new files of that repository. A destination that is a symlink is judged by the repository its target is in, not the one the link sits in.

## [v0.5.3] - 2026-09-24

### Changed

- **Scaffolded runs name their pipe by its qualified ref**: every action `make add-method` and `make create` write in the web app template sends `pipe_code` as `<domain>.<pipe_code>` (`text_stats.analyze_text`) instead of the bare code, and the test scaffolded beside it pins that ref. The runtime looks a qualified ref up exactly, where it searches every domain of the method for a bare code and refuses one that two domains declare, so a run keeps working after its method gains a second domain. An action scaffolded by an earlier template keeps sending the bare code, and setting its `pipe_code` to the qualified ref gives it the same guarantee.

## [v0.5.2] - 2026-09-24

### Changed

- **The web app template runs on `@pipelex/sdk` 0.24.0**: the SDK now ends a stalled upload by itself, after the limit the template used to set (a minute, plus a second per started 128 KiB of the file), so `useFileInputs` no longer passes a signal and `uploadTimeoutMs` is gone. A failed upload now names its cause from the SDK's code — too slow, storage out of reach, or storage failing — where every such failure used to read as storage being out of reach. A project made from an earlier template keeps working on its own timeout.
- **The keyed gestures run against the production API**: `make create`, `make add-method`, `npm run codegen` and `npm run codegen:verify` no longer need `PIPELEX_BASE_URL=https://api-dev.pipelex.com`, because `api.pipelex.com` now serves the form views codegen needs and resolves both catalog ids and package addresses. The quickstarts drop that export, so a new project's `.env.local` points at the default base URL; a project that set it can remove the line.

### Removed

- **The result view's own URL policy**: the web app template no longer runs a result through `scrubResultUrls` before the form kernel renders it, nor shows the note naming the file references that policy removed, because the kernel's own URL gate has refused what it was written to refuse since 0.9.0. A file URL the policy removed and the kernel accepts now reaches the page: a cleartext `http:` URL, at which a previewable document is framed as well as linked; a GIF or AVIF `data:` URL, painted and linked; a PDF `data:` URL, linked but never framed; a `blob:` URL, painted and linked but never framed; and a same-origin path named in the payload, painted and linked but never framed. A file the kernel refuses is named by the kernel's own file card, and `docs/result-view.md` now tells a view of the method's own to judge a URL with the kernel's `viewableUrl`. A project made from an earlier template can delete its `src/lib/resultUrls.ts` the same way only once it runs `@pipelex/mthds-form` 0.9.0 or later: the 0.8 kernel frames a payload's `data:text/html` document in an unsandboxed frame, where its script runs and draws its own interface inside the app's page, though from an opaque origin that cannot read the app's cookies or DOM.

## [v0.5.1] - 2026-09-24

### Changed

- **The web app template runs on `@pipelex/mthds-form` 0.10.0**: an enum value in a method's form and result reads as words rather than as its code, a table of records keeps five columns chosen by rank, the record's name first, and opens a row to the whole record, a long name wraps instead of widening the table, and a list of dates shows one date per line. An attached file's card no longer prints a stored file's `pipelex-storage://` address under its name, the "paste a URL instead" input's placeholder reads `https://…`, and the card of a file with no name reads "Attached file".
- **A created app no longer carries the template's chrome lineage**: the bootstrap that `make create` runs removes `docs/chrome-lineage.md`, which describes the web app template's relation to the gallery it was extracted from and would have sent a project's agent to file tasks against a repository the project has nothing to do with. It also drops `docs/input-form.md`'s paragraph about the template's own live tile spec, which a project does not have.

### Fixed

- **A file input offers only the media types its upload action grants**: a document input used to accept a PNG or a JPEG that the method's upload action then refused. The scaffolded form now narrows each file input to the method's `ALLOWED_MIMES` through the kernel's `narrowFileFormats`, so the input's hint, its file picker and its own check name the list the action checks, and `make add-method` writes that list to `src/types/<camel>Uploads.ts`, which the action and the form both import.
- **`make format-check` passes beside a gstack cache**: the web app template's `.prettierignore` lists `.gstack/`, which a global gitignore can hide from git but not from Prettier, so the tool's local cache no longer fails the check on an otherwise clean tree.

## [v0.5.0] - 2026-09-24

### Highlights

**The app is for the person running the method.** The web app template's page no longer offers a choice of execution mode, which is now the deployment's, and a finished run keeps its id under the result with its cost folded away. **A dropped file goes straight from the browser to Pipelex storage**, so a form takes as many files as its method does and a run carries only references. The template also moves to `@pipelex/sdk` 0.23.0.

### Added

- **A hydration signal for a script driving the app**: the web app template sets `html[data-hydrated]` once React has hydrated the page, and its `CLAUDE.md` tells a browser script to wait for it before its first screenshot, `fill` or `setInputFiles`. A Playwright screenshot taken earlier hides the caret by rewriting every input's inline style, which `next dev` then reports as a hydration mismatch with a "1 Issue" badge, and a file set earlier never reaches the handler that uploads it. The guidance says how to recognise that diff as the script's rather than the app's, and the offline e2e spec now waits for the signal and fails on any hydration error.
- **A guide to writing a result view of the method's own**: the web app template's `docs/result-view.md` says where a bespoke view goes, why it takes the typed output rather than the payload, how to label enum values, format numbers and render Markdown, and how files keep the app's URL policy. The form `make add-method` writes points at it.

### Changed

- **The execution mode is the deployment's, and the page no longer offers it (Breaking)**: the web app template's Blocking and Durable switch is gone from every method's form, and `ModeToggle` with it. A person using the app had no reason to know the difference, and one who picked Blocking saw any method running past the hosted gateway's ~30-second cap fail. The mode is `NEXT_PUBLIC_EXECUTION_MODE`, read as `EXECUTION_MODE` from `src/config.ts` (renamed from `DEFAULT_EXECUTION_MODE`), still Durable by default; set it to `blocking` for a deployment that does not serve the durable run lifecycle. A run that outlasts the blocking cap now tells whoever runs the app to set that variable, rather than telling the user to use a switch that is gone. A project made from an earlier template keeps its switch until it removes it.
- **A dropped file goes straight to storage, so a list of files no longer overflows the request (Breaking)**: the web app template used to encode every file of the form as base64 and send them all to the run's Server Action in one request, which a list of phone photos pushed past the 12 MB body limit, failing with an opaque "Could not reach the server". Now each file is stored the moment it is dropped: the page asks the method's new `request<Name>Upload` Server Action for an upload grant, sending the file's name, type and size, and sends the file itself from the browser to Pipelex storage with the SDK's `uploadWithGrant`. The form holds the `pipelex-storage://` reference, and a run carries references only, whatever the number of files. The limit on one file becomes the platform's, 50 MiB, and the Server Action body limit is back to Next's default of 1 MB, which now bounds only a run's text and other typed values: a set of inputs past it is refused before it is sent, with its size and the limit, instead of failing as an unreachable server. An empty or nameless file is refused as one that can't be uploaded rather than as a wrong type. The run action now refuses a file sent inline as a `data:` URL. `src/lib/fileEncoding.ts` becomes `src/lib/fileInputs.ts`, `src/lib/clientFile.ts` is gone, and `useFileInputs` takes the grant action and returns `uploadingIds`. **The grant route, `POST /v1/upload/grant`, is served by a deployment that has it**: against one that does not, a dropped file is refused with an error naming the route and `PIPELEX_BASE_URL`.
- **No development badge**: the web app template sets `devIndicators: false`, so `next dev` no longer draws its badge on the page a developer shows people. Compile and runtime errors still surface.
- **A finished run keeps its id**: once a run of the web app template has finished, its id stays under the result, selectable in a click and with a Copy button, in Durable mode and now in Blocking mode too, where no id was ever shown. The server logs a blocking run's id when it finishes, as it logs a durable run's when it starts, and a blocking run that finished but whose result could not be read now shows its id beside the error, as a durable one already did. The token-and-cost table moves under it, into a "Usage and cost" disclosure that starts closed, since it names models and pipes a person using the app has no use for. `useRun`'s `done` state carries the `runId`, and so does a blocking outcome.
- **The web app template runs on `@pipelex/sdk` 0.23.0**: a blocking run's response is lifted onto the run's results by the SDK's own `resultsFromExecute`, the mapping it applies to a durable run, so a blocking result now carries the run's working memory as a durable one does and a narrower reads an intermediate stuff the same way in both modes. The SDK's `artifactFilename` now names a file after the result field it fills, which the assets route cannot know, so the route names the file it serves with its own `assetFilename`, from the storage key as before: nothing changes on screen or in the name a browser offers. A project made from an earlier template that moves to 0.23.0 makes the same change in its `src/app/api/assets/[...path]/route.ts`, whose call to `artifactFilename` no longer compiles.

### Fixed

- **The release publishes with npm 11**: the release job installed the latest npm, whose 12.x changed the report `npm pack --json` prints and failed the initializer's package test before anything was published. It now installs npm 11, the npm the pull request checks also run, and the package test lists the packed tarball itself rather than reading npm's report.
- **The initializer's verdict is read from standard output**: under `npm create`, a run that exits 1 is followed by npm's own `npm error` lines on standard error, so the verdict is the last line of standard output rather than of everything printed. The initializer's README now says so, and names `npm create --loglevel=silent`, which removes npm's lines.

## [v0.4.0] - 2026-09-23

### Highlights

**A project starts with one command.** `npm create @pipelex/method-app` writes the web app template into a new directory and creates the app for the method it is given, and `make serve` then starts that app and proves that it answers. **This is the first release that publishes anything**: the initializer goes to npm, carrying the templates exactly as they stand at its version. The web app template also moves to `@pipelex/sdk` 0.19.0, and its `use-npm` targets are renamed `use-published`.

### Added

- **`npm create @pipelex/method-app`, the family's initializer**: `@pipelex/create-method-app` writes the web app template into a directory that is missing, empty or holds only `.git`, commits it as it came where nothing of the user's is at stake, and runs the copy's `make create` with the method and every other create value it was given, each option named after its make variable. It carries the template packed from the family's repository at the commit it was published from, so `@X.Y.Z` writes exactly the X.Y.Z template, with no dependency and nothing fetched from GitHub. Every file is created exclusively, and an interruption or a failure removes exactly what it created. It makes a repository only outside any work tree, adds the pristine commit to a repository only when it has no commit and nothing staged yet, refuses one with history, one with a staged file and a template's own checkout, and inside another repository's work tree makes no repository at all. It never prompts, and ends with one verdict line — `created`, `copied`, `refused:` or `failed:` — after the gesture's warnings and the git outcome; `--quiet` sends `make create`'s output to a log. It is the acquisition and create steps the scaffold skill carries as shell today, moved into the family, and the READMEs' copy-out recipe becomes `npm create @pipelex/method-app@latest my-app -- --method …` followed by `make -C my-app serve`.
- **The release publishes**: a push to `main` that moves the version publishes the initializer to npm through trusted publishing, with provenance, after asserting the changelog entry, packing the templates from a clean tree and running the family's tests, and tags the commit `vX.Y.Z`. The initializer's manifest carries the family's version, which `make check-versions` holds to `VERSION`. The first release is published by hand, because npm configures trusted publishing only on a package that already exists; the release skill carries the commands. The templates themselves stay private.
- **One initializer per template, and a shared table of cases**: a root test fails when a template of the family is served by no initializer or by more than one, or when an initializer's flags are not the `make create` contract's variables, now kept in `scripts/create-contract.mjs`. `initializers/cases.json` holds the destinations, git states and flags every initializer must answer with the same verdict, for the Python initializer to come.
- **`make serve` and `make stop` in the web app template**: `make serve` starts the dev server in the background, detached from the terminal and bound to loopback, waits for its port, checks that the listener is the server it started and that it listens on this machine alone, requests the page, and ends with one verdict line — `serving` with the URL and the page's title, `already-serving` when it runs already, or a `refused:` or `failed:` line naming the cause. It takes `APP_PORT` when the command line or the shell gives one, and otherwise the first port from 4300 to 4309 that no other directory holds; it never stops a server it did not start, and it stops everything it started that it could not prove. `make stop` stops that server, and only while it is provably the one `make serve` started, so a stale record whose process id was reused is never signalled. Two runs in one checkout take turns rather than racing. Projects keep both targets. They are the serve-and-prove step the scaffold skill carries as shell today, moved into the template it checks.
- **Workflow twins run setup-uv in the template**: the root's workflow renderer sets a setup-uv step's `working-directory` to the template, so the twin reads the template's uv version, Python and settings and caches against its files, as the template's own workflow does in a project; setup-uv defaults to the repository root, where it would read none of them and cache against every template's lock. A template that installs with uv can now join the family.
- **The `make create` contract is pinned**: a root test runs `make -n create` in every template and fails when one of them forwards a variable the scaffold skill passes differently from the others, alters its value, or forwards one left blank or only exported by the shell.

### Changed

- **`make use-published` and `make use-published-form` (Breaking)**: the web app template's `use-npm` and `use-npm-form` take the family's names, which every template answers whatever registry its packages come from, and `make un` now runs `use-published`. The same renames apply at the root, where the targets that switch the form kernel alone run only in the templates that depend on it.
- **The web app template runs on `@pipelex/sdk` 0.19.0**: `prepareInputs` now refuses when the API states that it determined no entry pipe, where it used to fall back to the closure's `main_pipe`. Nothing changes for a project made from the template, because every action `make add-method` writes already names the pipe it runs — the scaffold resolves that ref when it writes the action, so a method the API states no default for still runs.

### Fixed

- **The web app template's guide no longer calls an intermediate stuff unreachable**: it said `RunResults` surfaces only the main output and that reading a named stuff would need an addition to the SDK, which `@pipelex/sdk` 0.18.0 had already made untrue by carrying the run's `working_memory`. The guide now says where each run path has it, and which one line an app adds to read it on both.

## [v0.3.0] - 2026-09-20

### Highlights

**A run's files reach the browser through the app, not through the store.** The web app template mounts the form kernel's result environment and serves every `pipelex-storage://` reference from a route handler of its own, under header bounds it sets on each response, so the store's presigned link stays in the run's receipt and nothing paints from it. **The cost panel stops calling a partial sum a total**, naming a lower bound when priced and unrated calls are mixed. The template runs on form kernel 0.9.0, shows a durable run's id while it goes, and hardens `make add-method` against a concurrent run, a symlinked path and a platform-dependent bundle order.

### Added

- **A run's files display through the app's own origin**: the web app template mounts the form kernel's result environment in its root layout, so a `pipelex-storage://` reference a run returns is painted from `/api/assets/…`, a route handler that streams the object through the SDK's `fetchArtifact` on the server under bounds of its own — nosniffed, framed same-origin and no further on every response it sends, sandboxed when the type can act as a document, inline only for what the kernel previews, privately cached, and capped in bytes and in time for a browser rather than for a disk — so the store's signed link is never what the browser fetches — it stays in the run's JSON receipt for a reader who opens that view, and nothing paints from it. The result view's copy-URL control mints a fresh presigned link per click through a Server Action over the SDK's `resolveStorageUrl`, since a same-origin path is useless pasted elsewhere. The API key stays on the server.
- **A live tile e2e**: `e2e/resultTile.spec.ts` creates an app from the web app template for an image-producing method, runs it against the configured API, checks that the picture paints through the assets route with the route's header rules on the response and that the cost panel labels a partial cost as partial, and saves a screenshot of the tile and of the cost panel. It proves the template itself, so the bootstrap removes it with its fixture from every project created from one.
- **`make use-local-form`, `make use-npm-form` and `make local-status`**: the web app template switches the form kernel alone to the workspace's `mthds-form` checkout and back, and says package by package whether `node_modules` holds a local build or the published release, which the version cannot tell apart. A switch of the kernel alone refuses while the SDK is local, since its install would silently put the SDK back on npm; `make use-local` and `make use-npm` still switch both. The root runs each target in every template.
- **A durable run shows its id**: the web app template's status card prints the run id while a run is going and its error display prints it when one fails, each selectable in a click, and the server logs it once when the run starts, on every server and not only in development. A run started from a bundle in the project has no catalog id, so the id is the only way to look it up afterwards — in the back office, through the API, or in the workshop.

### Changed

- **The cost panel no longer labels a partial sum "Total" (Breaking)**: the web app template's usage report is a projection of the SDK's `summarizeUsage`. Its `state` takes the SDK's `no_inference` spelling, a run that did no inference costs `0` rather than `null`, and the report carries `costPartial`; `hasCost` is gone, since it only mirrored `totalCostUsd !== null`. When priced and unrated calls are mixed, the footer reads "Priced calls only" and a note says the sum is a lower bound.
- **`make use-npm` restores the versions the lockfile pins (Breaking)**: switching the web app template back from local packages installs the `@pipelex/sdk` and `@pipelex/mthds-form` versions `package-lock.json` pins, and no longer installs `@latest` and rewrites `package.json` and the lockfile. A release published while you worked locally arrives through the `bump-sdk` and `bump-mthds-form` skills, which read its changelog first.
- **The web app template runs on `@pipelex/mthds-form` 0.9.0**: a nested record in a result table is named by its first text field instead of printing its JSON, a value that wraps in a record's label-and-value rows aligns left while a one-line value still ends at the right edge, and a file a form holds as a `data:` URL shows its format and size rather than its base64. The kernel's `./generative` entry comes with it.
- **A derived title or label keeps an acronym's capitals**: `make create` and `make add-method` respell a word the method itself spells with an interior capital, so a `cv_screening` method gives "CV Screening" and a Run button reading "Run CV screening" where both said "Cv". A `--title` or a `--label` given on the command line, and a catalog name, are left exactly as written.
- **The web app template leads the run chrome**: `docs/chrome-lineage.md` says so, and says what a session changing a carried file owes the gallery it was extracted from. It described the opposite direction.

### Fixed

- **A created project's `bump-mthds-form` and `bump-sdk` skills recognise a breaking change**: both read the `(Breaking)` marker that the form kernel's and the SDK's changelogs put at the end of an entry's title, where they looked for a `Breaking —` prefix neither writes. `bump-mthds-form` also treats a renamed `InputForm`, `OutputForm` or `PipeIOContracts` as a change to the project's own `renderContracts`, which writes that import into every `contracts.ts`, instead of sending it to the engine.
- **A created project's `bump-mthds-form` and `bump-sdk` skills install the version whose changelog they read**: each installs the chosen release by name, so naming a version that a patch release has since followed locks and tests that version, where raising the range and running `npm install` locked the later patch. Each also stops at a downgrade, which none of their steps can undo, instead of asking to confirm it.
- **The dev server no longer prints uploaded files**: the web app template sets `logging.serverFunctions: false`, because `next dev` logs each Server Function call with its arguments and a file reaches its Server Action as a base64 `data:` URL — so every document dropped into a form was written to the log in full.
- **A created project's docs no longer illustrate themselves with a method it never had**: `CLAUDE.md` names the example it walks through as one, and `docs/codegen.md`'s tree sketch uses placeholders.
- **`loadMethodBundles` refuses a name that starts with a digit**: the web app template's bundle loader holds a method directory name to the rule `make add-method` derives one by, kebab-case with a letter first, so a name such as `3d-model`, which the scaffold refuses, is refused by the loader too.
- **`loadMethodBundles` reads a bundle in codegen's order on Windows**: the loader sorts on each file's path inside the method directory written with `/`, as `npm run codegen` does, so a run sends `mthds_contents` in the order the generated types were projected from on every platform, where it used to put `steps2.mthds` before `steps/score.mthds` on Windows.
- **`make add-method` runs one write at a time**: the write half holds a lock file, `.add-method.lock` at the app's root, and a second run that reaches it meanwhile is refused before writing anything, so a run that fails can no longer remove a generated tree another run has just written. A lock left by a run that was killed is named in the refusal, with whether its pid is still running, and is removed by hand.
- **`make add-method` refuses a symlinked bundle path, `methods/` or `src/generated/`**: a `.mthds` link is no longer read through to its target, as a link inside a bundle directory already was not, and the refusal for either no longer says the rule applies only under `methods/` and `src/generated/`. A symlinked `methods/` or `src/generated/` is refused before anything is fetched, as `npm run codegen` refuses it, instead of having the slice written through the link.

## [v0.2.0] - 2026-09-16

### Highlights

**The repository is now a family of templates.** Each template is a directory of its own, `webapp-js/` first, and a project starts as a copy of that directory. **The web app is safer by default**: it listens on loopback, so it no longer serves methods billed to the developer's API key to every network the machine is on, and it runs on a Next.js release clear of two critical remote-code-execution advisories.

### Changed

- **The repository is the `pipelex-method-apps` family of templates (Breaking)**: the GitHub repository is renamed from `pipelex-method-app`, whose URLs redirect, and is no longer marked as a template. The web app template moved into `webapp-js/`, and a project now starts as a copy of that directory rather than from GitHub's **Use this template** button — clone the repository shallowly, copy `webapp-js/` into a new directory, run `git init` there, then `make create`. The family carries one version, in the root `VERSION` file, and one changelog, this one, and the root `make all` runs every template's checks, tests and build.
- **The web app template's package is `pipelex-method-webapp-js` (Breaking)**: `make create` and the bootstrap run only while `package.json` carries that name, and a created project's first changelog entry links the template's directory.
- **`make use-local` takes `SIBLINGS_DIR`**: the sibling `pipelex-sdk-js` and `mthds-form` checkouts are built from the directory given, and from the parent directory when none is.

### Fixed

- **`make create` on a busy machine**: the web app template's tests that spawn `make`, or run the bootstrap script, allow a minute each instead of five seconds, so the gesture's closing `make all` no longer fails, and leaves the project half-finished, when the machine is loaded.

### Removed

- **The live `make create` workflow**: no workflow runs the gesture against the API, because none is given an API key. The template's `docs/ci.md` describes the local run that takes its place.

### Security

- **The web app's servers listen on loopback by default (Breaking)**: `make dev`, `make start`, `npm run dev` and `npm run start` bind `127.0.0.1` instead of every network interface, because anyone who could reach the server ran methods billed to the developer's `PIPELEX_API_KEY`. `APP_HOST`, beside `APP_PORT`, widens it — `make dev APP_HOST=0.0.0.0` for a container or another device — and the Makefile warns whenever a server starts beyond loopback.
- **Next.js 16.3.5**: the web app template requires `next` and `eslint-config-next` at `^16.3.5` and locks 16.3.5, past the two critical remote-code-execution advisories that affect every Next.js 16 release before 16.3.3 (GHSA-p293-qw3h-jr36, GHSA-2xp9-vwfh-vxw4). The lock also takes the patched `vitest`, `sharp`, `browserslist` and `js-yaml`, so `npm audit` reports nothing.

## [v0.1.0] - 2026-09-16

### Added

- **The template**: a Next.js 16 app that runs MTHDS methods through the Pipelex API and ships no method of its own. With no method it renders an empty state that names `make add-method`; with one it renders that method's form as the page; with several it renders them as tabs.
- **`src/methods.ts`, the method registry**: `METHODS` lists each method's id, label and form component, and carries the two `add-method:` anchors the scaffold inserts at.
- **`src/site.ts`, the app's identity**: the page heading, the browser title and the meta description all read `SITE.title` and `SITE.description`, so renaming the app edits one file.
- **`make create`**: turns a fresh copy of the template into the app for one method in one command (`make create METHOD=<method>`). It derives the project's name, title and description from the method, adds the method, runs the bootstrap, writes `.env.local` from the shell, re-syncs `package-lock.json` and runs `make all`; it asks nothing, refuses a value it cannot derive by naming the flag that supplies it, and is removed from the project once it has run.
- **`make add-method`**: scaffolds a method into the app from a local bundle (`METHOD=path/to/method.mthds` or a directory of them, copied into `methods/<name>/`), from the platform (`METHOD=mt_…`) or from a published package (`METHOD=github.com/owner/repo[/pkg][@tag]`), writing its generated tree, adapter, Server Action trio, action test, form and registry entry. It renders every file before writing any, refuses rather than overwrite a slice that already exists, and removes what it wrote if a write fails. A selector's action reads it from `methods/<name>/method.json`, so moving to another version of the method is editing that file and running `npm run codegen`.
- **Generated types and contracts**: `npm run codegen` projects each method under `methods/` into `src/generated/<name>/`, and `npm run codegen:check` proves the tree current offline, reporting an app with no method as current.
- **`loadMethodBundles(name)`**: reads every `.mthds` file under `methods/<name>/`, in path order, for a method authored in the app.
- **The run chrome**: blocking and durable execution behind one `useRun` hook, input forms and result views rendered by `@pipelex/mthds-form` from each method's contract, a server-side input gate, a file-input gate that checks scheme, type and size, a result URL policy, classified errors and a per-run cost report.
- **The `/bootstrap` skill**: turns a repository created from the template into a named project, rendering its own README, writing its title and description into `src/site.ts`, resetting its version and changelog, applying its license, removing what only the template needs, and formatting every file it writes.
