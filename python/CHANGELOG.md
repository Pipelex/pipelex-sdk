# Changelog

## [v0.100.0] - 2026-12-31

### Changed

- **Requires `mthds` 0.36.1 (Breaking)**: the exact pin moves from `mthds==0.36.0` to `mthds==0.36.1`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. The client's own behaviour is unchanged.

## [v0.99.0] - 2026-12-29

### Added

- **`RunResults.unread_artifacts`**: a `dict[RunArtifact, str]` naming each of `pipe_io_contracts`, `input_form` and `output_form` that the answer carried and this version of the SDK could not read, with the path of each refused member and what is wrong with it, never its value. It is empty when everything was read.
- **`StoredTextLoadError` reason `concepts_unreadable`** (`STORED_TEXT_CONCEPTS_UNREADABLE`): a result holds a stored text and the form that would say so cannot be read by this version of the SDK. It is raised at once, with no further poll, and carries the result as it was answered on `wire_results`, on a durable run too.

### Changed

- **Requires `pydantic` 2.12 (Breaking)**: the floor moves from `pydantic>=2.10.6` to `pydantic>=2.12.0`, so a project that holds an older pydantic has to upgrade it.
- **An unknown member in `pipe_io_contracts`, `input_form` or `output_form` is ignored (Breaking)**: a run's results and the verdicts of `validate` and `pipe_io` read an artifact that states a member the pinned `mthds` does not define without that member, and log a warning on the `pipelex_sdk` logger, where they refused the whole answer. A program that relied on that refusal watches that logger.
- **`StoredTextLoadError.wire_results` no longer means that nothing else holds the result (Breaking)**: it is also set for `concepts_unreadable`, whose run may well be stored, so code that reads it as "this result is kept nowhere else" has to check `reason` first.
- **An answer the SDK cannot read names what it refused**: the message of the `ApiResponseError` ends on the first refused members, each with its path and what is wrong with it, such as `(pipeline_run_id: missing)`, and never a value. `pipelex-sdk run` prints it as its reason.

### Fixed

- **A run's main output is delivered whatever is wrong with its description**: when `pipe_io_contracts`, `input_form` or `output_form` cannot be read, `get_run_result`, `wait_for_result` and `start_and_wait` set that one field to `None` and return the rest, where they raised and lost the output of a completed run.

## [v0.98.0] - 2026-12-28

### Added

- **Lists with gaps, `read_list_with_gaps` and `without_gaps`** (`pipelex_sdk.absence`): an output declared `X?[]` holds one entry per item, a value or a gap, the absence document that says why the item is missing. `read_list_with_gaps(content, item_type)` reads it as a `ListWithGaps[X]` without ever validating a gap as a value, so `zip(inputs, entries, strict=True)` pairs it with the inputs, and `without_gaps(entries)` keeps the values. `list_entries(content)` gives the raw entries of either rendering of a list. `docs/run-results.md` has the example.
- **`pipelex-sdk run` says when a list result has gaps**: the list is printed whole on stdout, and a line on stderr says how many items are missing and why the first one is. The run completed, so the exit code is 0.

### Changed

- **Requires `mthds` 0.36.0 (Breaking)**: the exact pin moves from `mthds==0.35.0` to `mthds==0.36.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `AbsenceKind` gains `NOT_ATTEMPTED`, an item a batch never started, so a `match` over it that names every case needs the new arm. Contracts and form descriptors carry `optional_items` on a list declared `X?[]`, and leave it out of any other, so an existing contract stays valid.
- **`prepare_inputs` copies the gaps of an input declared `X?[]` through**: an absence document standing for a missing file, decoded or read by `read_list_with_gaps`, is no longer refused as a value no file input takes.

## [v0.97.0] - 2026-12-28

### Added

- **`read_absence` and `absence_reason`** (`pipelex_sdk.absence`): a run whose output is declared `?` or `??` can complete without a value, and its `main_stuff` is then the standard's absence document. `read_absence(value)` answers that document, or `None` when the value is one the method produced, and `absence_reason(absence)` the reason to show a person. A failure the method accepted with `??` is an absence of the kind `failed`, with its `problem`. Both the document of MTHDS standard 13.0.0, marked `_absent`, and the one older runtimes write, marked `absent`, are read, and the answer has the present form (`docs/run-results.md`).

### Changed

- **Requires `mthds` 0.35.0 (Breaking)**: the exact pin moves from `mthds==0.34.0` to `mthds==0.35.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. The `output` of a contract in `pipe_io_contracts` gains `presence`, an `OutputPresenceMarker` (`plain`, `optional`, `tolerant`), so code that builds a `PipeOutputContract` has to state it. A `Problem` dumps without its members that have no value, where `model_dump` wrote them as `null`.
- **An output contract without `presence` still reads**: the `validate` and `pipe_io` verdicts, a run's results and a showcase give an output that states only `optional`, as an older runtime writes it, the `presence` it says. Any other member the standard does not define still fails the parse.
- **`pipelex-sdk run` prints an accepted failure as an absent output**: `null` on stdout, the failure's reason on stderr and exit code 0, since the run completed. An output that was skipped is now explained by the absence that caused it, where the line said only that a step was skipped.

### Fixed

- **A blocking run whose output is absent delivers its absence**: on a bare runner, `main_stuff` on the result of `execute`, on `results_from_execute` and on a run the client followed there is now the absence document its working memory records, which `read_absence` reads, where it raised `MissingMainStuffError` although the run had completed. `pipelex-sdk run` prints `null` with the reason there too.

## [v0.95.0] - 2026-12-27

### Changed

- **Files that look like secrets are left out of what a call sends, and named**: every call that sends a method's tree given as `tree` or `contents` (`validate`, `execute`, `start`, `start_and_wait`, `resolve`, `codegen`, `pipe_io`, `prepare_inputs`, `create_method`, `write_draft`) now leaves out each file that looks like a secret, by its name or by a key it holds. It names them: the answer, the acknowledgement `on_started` receives and every `PipelexRequestError` have `withheld_files`, each file's `path` and the `reason`, never the text found. A `files` map is still sent as given; `pipelex_sdk.secret_guard.secret_findings` holds a caller's own files to the same guard.
- **`SecretFileRefusedError`**, a `RequestArgumentError`: a `.mthds` bundle or the root `METHODS.toml` that looks like a secret refuses the call before anything of the tree is sent, since the method without it is another method. So does a tree whose every file looks like a secret. Its `files` lists each one and why.
- **`prepare_files` and `prepare_files_from_contents` leave the same files out**: they answer a `PreparedFiles`, a `dict` as before, whose `withheld_files` names them.
- **`pipelex-sdk run` refuses a bundle holding a file that looks like a secret**: it names each file and why as a usage error, exit code 2, and sends nothing.

## [v0.94.0] - 2026-12-25

### Changed

- **Requires `mthds` 0.34.0 (Breaking)**: the exact pin moves from `mthds==0.33.0` to `mthds==0.34.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `TreeLimits`, which `method_tree_limits()` returns, gains `max_match_steps`, left at `None`, and `TreeLimitKind` gains `MATCH_STEPS`, so a `match` over it that names every case needs the new arm. The `mthds.method_tree.gitignore` module is a new implementation with another API, which reaches only a project that imports it. No name `pipelex-sdk` exports moves.
- **`pipelex-sdk run --inputs-template` shows one example element for a list of a fixed count (Breaking)**: an input declared `Concept[N]` was written with N identical elements, and is now written with one, as `Concept[]` is. A run still takes exactly N elements, so the command says on stderr how many each such input takes: repeat the element until there are N before running. `mthds`' `render_inputs_template` and `project_inputs_template` do the same.

## [v0.93.1] - 2026-12-23

### Fixed

- **A stored text whose reference carries its value field as `null` loads its value**: a reference such as `{"url", "size", "mime_type", "preview", "text": null}` loaded as `{"text": None}`, which the generated parser refuses. The loaded value now wins over the reference's own `text`, `inner_html` or `json_obj`, and the reference's other members are kept as before.

## [v0.90.1] - 2026-12-20

### Added

- **The design export of a method app: `get_method_app_design_export`**: reads `GET /v1/methods/{id}/app/design-export`, the design a method app was last published with, as data. The answer, a `MethodAppDesignExport`, is discriminated on `status`: `MethodAppDesignExportAvailable` with the `design_export`, the method version and the date it was published with, `MethodAppDesignExportNoApp`, or `MethodAppDesignExportNotExported`. A document of schema version 1 reads as a `DesignExport` (the shell's trees, the stylesheet, the fonts, the logos and the designed pages), and one of another version as an `UnknownDesignExport`. A logo's bytes are read with `fetch_artifact`. It needs a release of the hosted platform that serves the route (`docs/method-app-design-export.md`).

## [v0.90.0] - 2026-12-19

### Fixed

- **`PipelexValidationReport.default_pipe_ref` is documented as the runner sends it**: a string names the method's entry pipe, and `None` means the runner left the field out because the method has none, as when several bundles declare a `main_pipe` and no `METHODS.toml` chooses. It never means an older runner, nor the first of those pipes, as the documentation said.
- **The default pipe of `pipe_io()` and `prepare_inputs` is documented as the API chooses it**: a request naming no `pipe_ref` gets the pipe a run naming none starts at, the `main_pipe` of the method's `METHODS.toml` or, only in a method with no manifest, the one `main_pipe` its bundles declare. A manifest that declares none leaves the method with no default, where the documentation said the bundles' own was read in its place, so such a request is refused with `request.pipe_unspecified` and needs a `pipe_ref`.

## [v0.89.1] - 2026-12-17

### Added

- **What a run was charged**: `read_run_charges(run_ids)` reads `POST /v1/billing/run-charges` and returns a `RunCharges` per run found, in the order given: its inference credits (`inference.amount` in US dollars, `calls`, `unpriced_calls`, a lower bound when some calls found no price), its usage credits (`usage.amount`, `pipes`, `calls` and `unpriced_calls` for the model calls of a run of one of Pipelex's own methods, `amount_usd`), `total_usd`, and whether the figures are `settled`, with `settles_at` and `ended_at`. Any number of runs is read, `RUN_CHARGES_BATCH_SIZE` per request, a repeated id once; a run the caller cannot reach is left out, a `run_ids` that is not a list of strings, a lone id included, is refused with `RequestArgumentError` before any request, and a caller who builds in no workspace, a Runner everywhere, is refused with `403` (`docs/architecture.md`, "Billing").

### Fixed

- **`pylint` 4.0.9 in the `dev` extra, and a lockfile refresh**: the `dev` extra pins `pylint==4.0.9`, past its advisory, and `uv.lock` moves `anyio` to 4.14.2 and `certifi` to 2026.11.20. The runtime dependencies' ranges are unchanged.

## [v0.88.0] - 2026-12-16

### Added

- **A method version's `note`**: `MethodVersionSummary`, and so `MethodVersion` and a method's `latest_published`, types `note: str | None`, the line saying where a version the platform published itself came from, such as "Copied from the template Invoices" on version 1 of a copy made from a template. It is `None` on a version a person published, and when another organization reads a public method.
- **Every filter of the run history, on `list_runs` and `iterate_runs`**: `method_id` and `created_by` take one value or any iterable of them, `created_by` naming members by user id as well as `"me"`; `method_version` keeps the runs of one or several versions, numbers or `"draft"`; `status` takes a single status as well as an iterable; and `q` searches by run id. An empty iterable of any of them, or a `method_version` that is neither a positive integer nor `"draft"`, raises `RequestArgumentError` before any request. `q`, `method_version`, several `method_id` and a `created_by` other than `"me"` need a release of the hosted platform that takes them.
- **The counts of the run history's filters**: `list_runs` takes `include=RunListInclude.FACETS`, with exactly one `method_id`, and the page then carries `facets`, a `RunListFacets`: the method's runs (`total`), those the filters keep (`matched`), and how many each choice of version, member, status and date would show (`RunChoiceCount`), with `is_exact` saying whether they are exact or lower bounds. `facet_created_from` sends the instants of the date choices to count. `iterate_runs` never asks for them. They need a release of the hosted platform that serves them, and `facets` is `None` on a page from one that does not (`docs/architecture.md`, "The counts of the filters").

### Changed

- **A single `RunStatus` is a `status` filter of `list_runs` and `iterate_runs`**: it raised `TypeError`, where it now lists the runs in that one status.

## [v0.86.0] - 2026-12-15

### Added

- **`list_branding_templates` reads a workspace's or a project's kit, `workspace_id` and `project_id`**: beside `kit_id`, it takes the workspace whose own kits are read or the project whose app's kits are read, sent as the `workspace_id` or `project_id` query parameter, so a `kit_id` of a workspace's or a project's kit is no longer refused as outside the organization's. Naming both is refused with a `RequestArgumentError` naming `project_id` before any request, and a call naming neither reads the organization's kits as before (`docs/organization-branding.md`, "A kit's document templates").
- **`list_branding_kits` and `get_branding_kit` read a workspace's or a project's kits, `workspace_id` and `project_id`**: both take the workspace whose own kits are read or the project whose app's kits are read, sent as the `workspace_id` or `project_id` query parameter, so a caller can list a workspace's or a project's kits and read one of them by id. Naming both is refused with a `RequestArgumentError` naming `project_id` before any request, and a call naming neither, `get_branding_kit(kit_id)` included, reads the organization's kits as before (`docs/organization-branding.md`, "Several kits").

### Removed

- **`set_method_branding_kit` (Breaking)**: the call that named the kit a method's app wears is gone, because the platform retires the route it called: an app is given its kit through its design draft. `get_method_branding_kit` stays and answers the kit the method's app wears.

## [v0.85.1] - 2026-12-14

### Added

- **An upload can name its workspace, `workspace_id`**: `request_upload_grant`, `upload_file` and `prepare_inputs`, the last as `upload=UploadKindOptions(workspace_id=…)` for every file it uploads, take the id of the workspace the file goes to (`UploadGrantInput.workspace_id` and `UploadKindOptions.workspace_id`), the organization's Default one when it is left out, in which case nothing is sent for it. `upload_file` and `prepare_inputs` refuse an empty or non-string value before any file is read, and a workspace the platform refuses is an `UploadAuthenticationError` whose message names it, except for a test file's `403`, which stays a `TestFileRefusedError` naming the workspace in its message. It needs a release of the hosted platform that takes the field (`docs/input-preparation.md`, "Uploading to a workspace").
- **A run of a tree or of a published address can name its workspace, `workspace_id`**: `start`, `execute` and `start_and_wait` take it as a `workspace_id` argument, on the blocking fallback too, and send nothing for it when it is left out, when the run lives in the organization's Default workspace. It is nothing to run on its own, it is refused inside `extra`, and an empty or non-string value is refused before anything is sent. It needs a release of the hosted platform that takes the field (`docs/architecture.md`, "A run's workspace").

### Changed

- **Documentation: a `pipelex-storage://` address is opaque**: the documentation of a logo's address and of a refused method copy no longer spells the path inside an address, which is the platform's to choose. Pass an address on as it is and read nothing from its path.

## [v0.85.0] - 2026-12-14

### Changed

- **Requires `mthds` 0.33.0, which carries MTHDS standard `12.0.0` and the `construct_field` site (Breaking)**: the exact pin moves from `mthds==0.32.0` to `mthds==0.33.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `MethodOptionalUnhandledSite` gains `CONSTRUCT_FIELD`, the site of a `method.optional_unhandled` error where a PipeCompose construct reads an optional input into a field that needs a value, so a `match` over it that names every case needs the new arm, and the standard version `12.0.0` no longer satisfies a manifest capped below it, such as `mthds_version = "^11.0.0"`. Nothing in `pipelex-sdk`'s own surface moves.

## [v0.84.0] - 2026-12-10

### Changed

- **Requires `mthds` 0.32.0, which carries MTHDS standard `11.2.0`, the pipe hints and the file formats (Breaking)**: the exact pin moves from `mthds==0.31.0` to `mthds==0.32.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `HintKey` gains `STAGE`, `TASK`, `FOCUS` and `STAKES` and `MethodHintInvalidReason` gains their `unknown_…` and `inapplicable_…` reasons, so a `match` over either that names every case needs the new arms; the input-form and output-form `document`, `image` and `audio` nodes carry an optional `file_formats`, named by the new `mthds.protocol.file_formats`; and the standard version and core error registry `11.2.0` no longer satisfy a manifest capped below them, such as `mthds_version = "~11.1.0"`. Nothing in `pipelex-sdk`'s own surface moves.

## [v0.83.0] - 2026-12-10

### Changed

- **`execute()` refuses the hosted API (Breaking)**: it now asks the `/v1/version` handshake first, as `start_and_wait` does, and when the handshake names the Pipelex Hosted API (`pipelex-hosted`) raises the new `ExecuteUnsupportedError` (`runtime.unsupported`, `retry` `no`) from `pipelex_sdk.errors` before sending the run, uploading nothing; any other runner gets the request, and a `501` `runtime.unsupported` answer from `/v1/execute` naming `synchronous execution` raises the same error, its answer as the `__cause__`, while any other `501` stays an `ApiResponseError`. A run naming nothing to run is refused before the handshake, sending nothing. Run a method on the hosted API with `start_and_wait`, or `start` then `wait_for_result`.
- **`start_and_wait` never falls back to the blocking execute on the hosted API, and falls back on a runner declining asynchronous execution (Breaking)**: on a target whose handshake names `pipelex-hosted`, a start it refuses, a `404` included, is raised as it is, where a missing-route `404` fell back to `/v1/execute`; on any other target that is not a bare `pipelex-api` runner, a start answered `501` `runtime.unsupported` naming `asynchronous execution`, an open runner on direct orchestration, now falls back to the blocking execute for that call, as a missing-route `404` does; the client remembers the missing route, and not the `501`, since an open runner resolves its orchestration per request. A missing-route `404` from the start, the status read or the results read of a target whose handshake names `pipelex-hosted` is no longer read as a bare runner's, whichever call reads the handshake first. A handshake that answered no usable version is no longer kept for the client's lifetime: it is asked again on the next call.

### Removed

- **`PipelineExecuteTimeoutError` and `pipelex_sdk.client.is_gateway_cut_off` (Breaking)**: they read the hosted gateway cutting off a blocking execute at about 30 seconds, which `execute()` no longer sends to the hosted API; a handler that caught the error catches `ExecuteUnsupportedError` instead.

## [v0.82.0] - 2026-12-08

### Changed

- **Requires `mthds` 0.31.0, which carries MTHDS standard `11.1.0` and the `webpage` intent word (Breaking)**: the exact pin moves from `mthds==0.30.1` to `mthds==0.31.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `IntentWord` gains `WEBPAGE`, so a `match` over it that names every case needs a `webpage` arm, and the standard version `11.1.0` no longer satisfies a manifest capped below it, such as `mthds_version = "^10.0.0"`; nothing in `pipelex-sdk`'s own surface moves.

## [v0.81.0] - 2026-12-07

### Added

- **A `files` map's inline entries travel by hash past 256 KiB, and `prepare_files_map` prepares one for a route of the caller's own**: every call taking `files` weighs its inline entries as the platform counts them against its `max_inline_bytes`, hash entries left out, and past 256 KiB, against an API keeping a blob store, hashes the ones it can read as bytes, asks `POST /v1/blobs/missing` which of those the organization lacks, uploads their bytes to the targets it answers and sends them as `HashFileEntry`s, passing the map's own hash entries through unread, where it was sent as given and refused `413` `request.too_large`. A map at or under 256 KiB is still sent as given with no handshake, so a deployment announcing a `max_inline_bytes` below 256 KiB can still refuse one; the hosted platform announces 256 KiB. `prepare_files_map(files, *, read_scope=None)` returns that map for a caller posting to a route the client does not call, such as the build assistant's session runs (`docs/method-trees.md`, "A `files` map").

### Removed

- **`PipelexAPIClient.upload`, the raw base64 upload to `POST /v1/upload` (Breaking)**: the platform retires that route, so the client no longer offers the method, and `pipelex_sdk.product_models` no longer has `UploadInput` or `UploadedFile`; store a file with `upload_file` or `prepare_inputs`, or with `request_upload_grant` and `upload_with_grant` where the bytes and the credential sit apart.

## [v0.80.0] - 2026-12-06

### Changed

- **Requires `mthds` 0.30.1 (Breaking)**: the exact pin moves from `mthds==0.30.0` to `mthds==0.30.1`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `mthds` 0.30.1 matches a method tree's `.gitignore` and `[package] exclude` patterns holding `**/` with less work, every pattern still matching exactly as git matches it; nothing in `pipelex-sdk`'s own surface moves.

## [v0.79.0] - 2026-12-04

### Added

- **Audio inputs and the two audio model categories**: `prepare_inputs` uploads the value at an `audio` input, a `native.Audio` or a concept refining it, at any depth, as it does at a `document` or `image` one; `upload_file` and `prepare_inputs` send an M4A as `audio/mp4`, an MP3 as `audio/mpeg`, a WAV as `audio/wav`, an Ogg, `.oga` or `.opus` file as `audio/ogg`, FLAC, AAC and AIFF under `audio/flac`, `audio/aac` and `audio/aiff`, and CAF, WebM (`.webm`, `.weba`), Matroska audio, WMA and AMR under `audio/x-caf`, `audio/webm`, `audio/x-matroska`, `audio/x-ms-wma` and `audio/amr`, the names the runtime gives those formats, from the SDK's own table rather than the system's guess; `ModelCheckCategory` gains `TRANSCRIPTION` and `SPEECH_GEN`, the categories of `PipeTranscribe` and `PipeSpeechGen`, which `models` also takes through the `mthds` it is built on; a run's `native.Audio` output that no form describes is read as an `audio` node; and a recording downloaded from a key with no extension is named by its type (`.mp3`, `.ogg`, `.wav`, `.m4a`, …).

### Changed

- **The `mthds` dependency moves to `mthds==0.30.0`, which carries the `audio` form kind (Breaking)**: `FieldKind`, `InputFormItem` and `ModelCategory` now name `AUDIO`, `AudioItem` and `AudioField`, `TRANSCRIPTION` and `SPEECH_GEN`, so a `match` over them that names every case needs an arm for each.

## [v0.78.1] - 2026-11-30

### Changed

- **Documentation: a kit's templates are bound at run time by role**: `docs/organization-branding.md`, "Templates bound at run time", no longer says that nothing reads a kit's template at run time. A hosted run binds the running organization's kit templates by role, the oldest per role and format and only the office ones, from the kit the method wears for that organization, else its default kit, and a `PipeDocGen` step naming a `template_role` prints on the bound template when it fits the shapes of the step's declared inputs, and on its `template_file` or its auto-layout, with a warning, when it does not; the SDK needs no new call.

## [v0.78.0] - 2026-11-30

### Changed

- **A stored layout names the page shell it was designed for, `provenance.shell`, in place of `style` (Breaking)**: `LayoutProvenance.shell` and `LayoutProvenanceInput.shell` replace `style`, `store_method_layout` sends `shell`, and a read takes it as `None` when it is missing or not a string. The platform's write body is closed and refuses `style` from platform 0.152.0, and from platform 0.153.0 a layout's identity includes its shell, so a write for one shell never replaces another shell's layout of the same pipe and catalog (`docs/method-layouts.md`).

## [v0.77.0] - 2026-11-30

### Added

- **The upload grant: `request_upload_grant` and `upload_with_grant`**: `request_upload_grant(UploadGrantInput)` asks `POST /v1/upload/grant` for a grant for one file described by its name, size and SHA-256, answering an `UploadGrant` that is either `stored: true` or a presigned, create-only `PUT`, and `pipelex_sdk.upload_grant.upload_with_grant(grant, data, label=...)` sends the raw bytes to storage with exactly the grant's headers, reading storage's answers as `@pipelex/sdk`'s `uploadWithGrant` does (`docs/input-preparation.md`, "How a file reaches storage").

### Changed

- **`upload_file` and `prepare_inputs` upload through a grant (Breaking)**: each file is described by its size and SHA-256, nothing is sent when the organization already holds those bytes, and otherwise the bytes go straight to storage under a time limit of 60 s plus 1 s for every started 32 KiB (`upload_timeout_seconds`), so a file of several megabytes on a slow link no longer fails at the 30-second poll timeout reported as an unreachable API; a failure on the way to storage now says the upload to storage failed. A custom client passed to `upload_file` or `prepare_inputs` must now offer `request_upload_grant` rather than `upload`.
- **The raw `upload` takes a time limit that grows with its body**: `POST /v1/upload` now runs under the same size-scaled limit, counted on its base64 text, rather than the 30-second poll timeout, and a timed-out upload says it timed out and after how many seconds rather than that the API could not be reached; `ApiUnreachableError` gains `timeout_seconds`, the limit that ran out.

## [v0.76.2] - 2026-11-29

### Added

- **An app's fixed inputs: `get_method_fixed_inputs`, `fix_method_input` and `unfix_method_input`**: a builder fixes the value of an input once on a method's app, so the host shows its runners only the other inputs and merges the fixed values into every run under the person's own. `GET /v1/methods/{id}/fixed-inputs` reads the map, every member included, and `PUT` and `DELETE /v1/methods/{id}/fixed-inputs/{input_name}` fix and unfix one input, each answering the whole `MethodFixedInputs`, keyed by input name, of `MethodFixedInput` entries whose `value` is a `FixedInputValue` in the run wire's `{concept, content}` shape, in the new `pipelex_sdk/method_fixed_input_models.py`. The map is read entry by entry, one it cannot read left out, the fix sends the closed `{concept, content}` alone, a content holding a number that is not finite is refused before sending, and both writes take an `idempotency_key` (`docs/method-fixed-inputs.md`).

## [v0.76.0] - 2026-11-29

### Added

- **A branding write's precondition, `expected_revision`**: `OrganizationBrandingUpdate` and `BrandingKitUpdate` gain an optional `expected_revision`, the `revision` of the kit the caller read (an explicit `None` on `OrganizationBrandingUpdate` for an organization read with no kit), sent only when set, so the write lands only over that kit and a kit written since is refused `409` `pipelex.org.not_manageable` with the new `BrandingKitRefusalReason.KIT_CHANGED` (`branding_kit_changed`), naming `expected_revision` in `location.field`. Left unset, a write lands as before (`docs/organization-branding.md`, "Writing over the kit that was read").
- **Every kit answer carries its `revision`**: `OrganizationBranding`, `BrandingKit` and `BrandingKitSummary` gain `revision`, a string fresh on every write of the kit, `None` for an organization with no kit and read as `None` from a platform that predates it.

### Changed

- **The kit writes no longer extend `OrganizationBrandingUpdate` (Breaking)**: the branding fields the three writes share are the new `BrandingFieldsUpdate`, which `OrganizationBrandingUpdate` extends with `expected_revision`, `BrandingKitUpdate` with `name` and an `expected_revision` that refuses `None`, and `BrandingKitCreate` with `name` alone, so a `BrandingKitCreate` or a `BrandingKitUpdate` is no longer an `OrganizationBrandingUpdate`, and a `match` over `BrandingKitRefusalReason` must handle `KIT_CHANGED`.

## [v0.75.1] - 2026-11-29

### Added

- **A kit's document templates: `list_branding_templates`, `add_branding_template`, `update_branding_template` and `delete_branding_template`**: a branding kit holds the team's Word, Excel, PowerPoint and HTML templates, each under a role, and the client now lists them (`GET /v1/branding/templates`, the default kit's unless `kit_id` names another, for any role by web session or API key, answering a `DocumentTemplateList`) and writes them under `/v1/organizations/{org_id}/branding/templates` (`DocumentTemplateCreate`, `DocumentTemplateUpdate`, answering a `DocumentTemplate`, and a `DocumentTemplateDeletion` for the deletion). The addition and the deletion take an `idempotency_key`, since either sent again without one is refused, and `DocumentTemplateFormat` and `DocumentTemplateRole` name the formats and roles the platform knows, both read open, and `pipelex_sdk.errors` gains `DocumentTemplateRefusalCode`, the reasons a refused file carries, and `DocumentTemplateRefusalReason`, the reasons of a `409` `pipelex.org.not_manageable`; `get_branding` carries no template.

## [v0.75.0] - 2026-11-29

### Added

- **Branding kits: `list_branding_kits`, `get_branding_kit`, `create_branding_kit`, `update_branding_kit`, `set_default_branding_kit` and `delete_branding_kit`**: an organization keeps several branding kits, one of them the default, and the client now reads them (`GET /v1/branding/kits[/{kit_id}]`, answering `BrandingKitList` of `BrandingKitSummary` and `BrandingKit`) and writes them under `/v1/organizations/{org_id}/branding/kits` (`BrandingKitCreate`, the branding write plus a required `name`; `BrandingKitUpdate`, plus an optional one that refuses `None` at construction; `BrandingKitDeletion`, naming the methods moved to the default). `create_branding_kit` and `delete_branding_kit` take an `idempotency_key`, and `BrandingKitRefusalReason` names the `params.reason` of a `409` `pipelex.org.not_manageable` refusal: `default_branding_kit`, `branding_kit_name_taken`, `branding_kit_limit` and `personal_organization` (`docs/organization-branding.md`, "Several kits").
- **The kit a method's app wears: `get_method_branding_kit` and `set_method_branding_kit`**: `GET` and `PUT /v1/methods/{id}/branding/kit` answer a `MethodBrandingKit`, the `kit_id` the method names and the `kit` it wears, the named one or the default; `set_method_branding_kit(method_id, None)` makes the app follow the default.

### Changed

- **`OrganizationBranding` names the default kit it answers**: `get_branding` and `update_organization_branding` now read `kit_id` and `kit_name`, both `None` for an organization with no kit and read as `None` from a platform that predates several kits. Its branding fields move to the new `BrandingFields` base, which `BrandingKit` shares. The logo fields of a branding write also take the URI of a logo of one of the organization's kits, which the platform copies, and the documentation of `logo_not_an_upload` and `logo_not_found` says so.

## [v0.74.0] - 2026-11-28

### Added

- **`RunResults.artifact_links`, `follow_artifact_links`, `fetch_run_artifact` and `parse_run_artifact`**: a hosted results read that hands its largest artifacts back by reference, because inline they would take the body past the API Gateway's limit, now exposes each one's signed link as the typed `artifact_links`, a `dict[str, RunArtifactLink]` (`url`, `expires_at`) read by `results.artifact_link(artifact)`, where it rode `model_extra`. `get_run_result`, `wait_for_result` and `start_and_wait` follow those links by default, before the main-stuff check and the stored-text load, so a referenced artifact reads as its content; `follow_artifact_links=False` hands the links back untouched for a caller that must not pull the file through itself, `client.follow_artifact_links(results)` follows them later, `client.fetch_run_artifact(artifact, link)` fetches one, and the pure `parse_run_artifact(artifact, content)` in `pipelex_sdk.artifacts` reads a file the caller fetched itself, with the usage envelope unpacked (`docs/run-results.md`, "Artifacts handed back by reference").

### Fixed

- **A result handed back by reference no longer reads as missing**: a referenced `main_stuff` no longer raises `MissingMainStuffError`, which is now raised only for a `None` main stuff with no link; a referenced `working_memory` no longer makes the stored-text load raise `StoredTextLoadError` (`concepts_missing`) after `wait_for_result` polled again for it; and a referenced `graph_spec` or usage envelope no longer reads as not written. A `RunTimeoutError` raised while a completed run's artifacts or texts load says so.
- **`load_stored_texts` and `download_artifacts` read a result whose artifacts came back by reference**: `load_stored_texts` follows a referenced `main_stuff` into the result and fetches a referenced working memory or form for the load alone, where it raised `concepts_missing`; `download_artifacts` follows its scope's link and the concept links its walk needs under its own `max_bytes`, `timeout_seconds` and `allow_http`, where a result read without following raised `ScopeUnavailableError`. `follow_artifact_links` refuses an empty selection, and a followed file that does not validate names its own artifact. `ArtifactFetchError` now documents the `unreadable` reason. The `run` command no longer says a completed run whose output could not be fetched may still be going.

## [v0.73.0] - 2026-11-28

### Changed

- **`OrganizationBranding` and `OrganizationBrandingUpdate` carry the branding kit, and `style` is gone (Breaking)**: both models gain `dark_square_logo` and `dark_wide_logo` (a dark-mode logo, `None` falling back to the slot's light logo), `preset` and `shell` (ids of the shape `^[a-z0-9-]{1,32}$`) and `design_system`, a DTCG token document typed by the new `BrandingDesignSystem` alias, which a write replaces whole and `None` removes; `style` is removed from both, since the platform no longer answers it and refuses a write naming it, so `OrganizationBrandingUpdate(style=…)` is now refused when it is built and a caller sets `preset` instead. `get_branding` and `update_organization_branding` read each new field as `None` when the answer leaves it out or, for the ids and the design system, sends another type (`docs/organization-branding.md`).

### Fixed

- **A refused logo is documented as the platform sends it**: `docs/organization-branding.md`, `docs/errors.md`, `update_organization_branding` and `LogoRefusalCode` now say that a logo the platform read and refused is a `422` `request.unsupported` naming the slot in `location.field` and `params.field` and the `LogoRefusalCode` in `params.reason`, with one item per broken rule in `errors` only when several rules are broken, and that a logo URI refused before any read names its slot on the problem itself; they used to promise an item per refused logo whose `code` was the `LogoRefusalCode` and whose `detail` was the sentence to show, which the platform never sends.

## [v0.72.0] - 2026-11-28

### Changed

- **Requires `mthds` 0.29.0, the release that follows MTHDS standard 9.2.0 (Breaking)**: the exact pin moves from `mthds==0.28.0` to `mthds==0.29.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `mthds` 0.29.0 reports `MTHDS_STANDARD_VERSION` `9.2.0`, so a manifest's `mthds_version` of an exact `9.0.0` or a `~9.1.0` no longer passes while `>=9.2.0` does, reads a manifest's `result_line` and `examples`, and reads problems against the core error registry `9.2.0`, which adds `method.contract_fact_invalid` and the warning `method.choice_option_dubious`; `PROTOCOL_VERSION` stays at `2.0.1`. The input- and output-form descriptors this client parses from `pipe_io`, `validate` and a run's results now carry a `number` node's `unit` and `aggregate` and an `enum` node's `options`, and are typed more closely: a text node's `format` must be one of the standard's `ContractFormat` values, its `min_length` and `max_length` non-negative integers and its `examples` a non-empty list of strings and numbers, so an answer carrying another shape no longer parses.
- **`pipelex-sdk run --inputs-template` writes a `JSON` input as a bare object (Breaking)**: the template prints a `JSON` input, or one whose concept refines `JSON`, as the object it carries, `{}` to fill in, where it printed `{"concept": "native.JSON", "content": {"json_obj": {}}}`, since a run reads a bare object at a `JSON` position literally; inputs written in the explicit envelope still run.

### Fixed

- **A `JSON` input the inputs template cannot render is a malformed input form**: `pipelex-sdk run --inputs-template` and `pipelex-sdk script` refuse a pipe I/O answer describing a `JSON` input, or one whose concept refines `JSON`, as anything but an object carrying `json_obj`, with the malformed-input-form error, where `--inputs-template` ended in an unexpected failure and `script` wrote its script.

## [v0.71.0] - 2026-11-26

### Changed

- **A plain `http:` link on the client's own origin is fetched without `allow_http`**: `load_stored_texts`, the result readers that load stored texts, `fetch_artifact` and `download_artifacts` accept a resolved link on plain `http:` when its origin (scheme, host and port) is the origin of the client's configured base URL, so a self-hosted runner listening on plain http hands back its stored texts, images and documents with no option set; a plain `http:` link on any other origin is still refused unless `allow_http` is set.
- **`fetch_artifact`, `load_stored_texts` and `download_artifacts` take a client carrying `origin_url` (Breaking)**: the client handed to them states the origin of its configured base URL, as `PipelexAPIClient.origin_url` already does, through the new `ArtifactFetchClient` protocol, which `ArtifactCapableClient` now extends; a fake or a wrapper passed to them adds the member. `resolve_artifacts` still takes a `BulkResolveClient`, which only resolves.

### Fixed

- **A self-hosted runner's refusals read as the platform's**: a reference a self-hosted runner's bulk resolve route refuses as outside the caller's scope, `auth.forbidden` whose `params.requirement` is `read_scope_under_caller`, now gives `StoredTextLoadError` and `ArtifactFetchError` the problem `input.reference_not_found`, as the platform's `pipelex.org.mismatch` does, instead of `runtime.unexpected`; an `auth.forbidden` naming any other requirement still reads as `runtime.unexpected`. `ArtifactItemError` carries the refusal's `params` and its `requirement`, on the resolve route's items and on the download verdict's, `artifact_fetch_problem` takes the `requirement`, and `ArtifactFetchError` and `StoredTextLoadError` take it beside their reason and keep it as their `requirement`, `None` when the refusal names none, so a caller tells a scope refusal from another `auth.forbidden`, whose problem keeps no requirement.

## [v0.69.5] - 2026-11-20

### Added

- **`LoadStoredTextsOptions.max_total_bytes`**: one load of a result's stored texts is bounded as a whole, 256 MiB by default (`DEFAULT_STORED_TEXT_MAX_TOTAL_BYTES`), checked against the sizes the references state before anything is sent and then counted as the bytes arrive, so a list of long texts raises `StoredTextLoadError` with the reason `total_limit_exceeded` instead of exhausting the process; each text's own `max_bytes` is now also checked against its stated size first, and a `data:` URL's decoded size is bounded from its length before it is decoded (`docs/run-results.md`).

### Fixed

- **A result that does not say which values are texts no longer hands their references on**: when `working_memory` names no main stuff, or the main stuff's concept is the method's own and no form describes it, while `main_stuff` holds something shaped like a stored text's reference, `load_stored_texts` and the result readers raise `StoredTextLoadError` with the reason `concepts_missing` instead of returning `{url, size, mime_type, preview}` where a text was promised; `wait_for_result` and `start_and_wait` first poll again a few times, since the runtime writes `output_form` after `main_stuff`. `pipelex_sdk.artifacts.lacks_stored_text_concepts` and `STORED_TEXT_CONCEPTS_MISSING` are added.
- **A stored text's link about to expire is resolved again before its read**: a load of many texts no longer fails with a storage refusal when a text's turn comes after its signed link has expired; a link within ten seconds of its `expires_at` is resolved again first, and the first text that fails stops the other reads in flight.
- **A `data:` URL's base64 is read as the TypeScript SDK reads it**: ASCII whitespace inside the payload is dropped and missing padding is accepted, as `atob` does, so a wrapped or unpadded `data:` URL that loads in `@pipelex/sdk` no longer fails here as `unsupported_url`; its size is still bounded before anything is decoded or copied.

## [v0.69.4] - 2026-11-19

### Added

- **`UploadKind` and `FileKind` gain `ATTACHMENT`**: a file attached to a conversation, such as a build assistant's chat, is uploaded as `kind="attachment"` and is not an input; the platform records it as `uploaded` once a run or a method's example uses it. `upload_file` and `prepare_inputs` accept the new kind.

## [v0.69.0] - 2026-11-16

### Added

- **Stored texts loaded by default**: `get_run_result`, `wait_for_result` and `start_and_wait` load every stored text of `main_stuff`, a `Text`, `Markdown`, `Html` or `JSON` value the runtime holds as its reference `{url, size, mime_type, preview}`, into its inline form (`{text}`, `{inner_html}`, `{json_obj}`) through the bulk resolve route and a bounded fetch of each signed link, or by decoding a `data:` URL, refusing a stored text under any other URL as `unsupported_url` without fetching it, so the generated parser reads the loaded shape; `load_stored_texts=False` returns the wire shape, `pipelex_sdk.artifacts.load_stored_texts(client, results)` loads one later, `wait_for_result`'s `timeout_seconds` bounds the load and says when a completed run's texts did not load in time, and a text that cannot be loaded raises `StoredTextLoadError` naming its `uri`, `path` and `reason`, carrying the completed result as `wire_results` on the blocking fallback, where there is no run to read again (`docs/run-results.md`). `pipelex-sdk run` says such a run completed, never that it may still be going, and prints the run's answer first when the error carries it (`docs/cli.md`).
- **Stored texts told from files by concept**: `locate_artifacts` and `collect_artifacts` take the walked value's descriptor node (`main_stuff_node(results)`) and then skip stored texts, `locate_stored_references` answers both kinds with each text's `kind`, `size`, `mime_type` and `preview`, and `pipelex_sdk.stored_texts` holds the concept tests and the node finders (`docs/artifact-download.md`).

### Changed

- **`download_artifacts` saves stored texts as text files (Breaking)**: each verdict entry carries `kind`, a `DownloadedKind`, `FILE` or `TEXT`, a stored text, in either scope, is saved under a name whose extension comes from the MIME type its reference states, never its storage key, and a download by `run_id` reads the run's `working_memory`, `output_form` and `input_form` beside its scope when the scope may hold one.
- **A result read by default holds no stored-text reference (Breaking)**: code that read a stored text's `url` or `preview` off `main_stuff` now passes `load_stored_texts=False`, and a narrowed `artifacts` read whose output holds a stored text's reference makes a second read for the run's concepts, never one for images or documents alone.

### Fixed

- **The bulk resolve route's refusals read as a missing reference**: a reference the platform refuses as `pipelex.storage.uri_invalid` or `pipelex.org.mismatch`, the codes it actually sends, now gives `ArtifactFetchError` the problem `input.reference_not_found` instead of `runtime.unexpected`, and the documented codes of the bulk route and of `link_files` are the platform's registry codes.

## [v0.68.0] - 2026-11-15

### Changed

- **Requires `mthds` 0.28.0, the release that follows MTHDS standard 9.0.0 (Breaking)**: the exact pin moves from `mthds==0.27.0` to `mthds==0.28.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `mthds` 0.28.0 reports `MTHDS_STANDARD_VERSION` `9.0.0`, so a manifest's `mthds_version` of `^8.0.0`, `8.*` or an exact `8.x` no longer passes while `>=9.0.0` does, and reads problems against the core error registry `9.0.0`, whose codes did not change; `PROTOCOL_VERSION` stays at `2.0.1`. Nothing in `pipelex-sdk`'s own surface moves.

## [v0.67.1] - 2026-11-10

### Added

- **Methods by their author**: `list_methods` and `iterate_methods` take a keyword `created_by`, `"me"` for the caller's own methods or a member's user id, sent as `created_by` and combined with `q` and `published`, and each `MethodSummary` row carries `created_by_user_id`, the member who created the method, `None` from a platform that predates it.

## [v0.67.0] - 2026-11-10

### Added

- **A conditional rename**: `rename_method` takes an optional keyword `expected_name`, sent to `PATCH /v1/methods/{id}`, and the rename then lands only while the method still holds that name, a `409` `pipelex.catalog.update_conflict` naming `expected_name` otherwise, with nothing written.

## [v0.66.0] - 2026-11-09

### Added

- **A method's showcases**: `freeze_method_showcase` freezes a completed run into a showcase and answers a `MethodShowcaseFreezeResult` discriminated on `outcome` (`MethodShowcaseFrozen`, `MethodShowcaseUnchanged`, or `MethodShowcaseRefused` with a `reason` and a `message`), `withdraw_method_showcase` takes one down, `list_method_showcases` and `get_method_showcase` read the holder's, across every tree, and `list_method_version_showcases` and `get_method_version_showcase` read those of a published version for every reader (`docs/method-showcases.md`).
- **`list_method_draft_layouts`**: reads `GET /v1/methods/{id}/draft/layouts`, the layouts stored for the content of a method's draft, for the organization that holds it, as a `MethodLayoutList`.
- **Fields reserved for showcases**: `MethodExample.showcase_id`, `SHOWCASE_MISSING` among the `MethodPublishRefusalReason` members, and `showcases_copied` and `layouts_copied` on `MethodCopied`, each read as `None` or `0` from a platform that predates it.

## [v0.65.0] - 2026-11-08

### Added

- **`list_method_layouts`**: reads `GET /v1/methods/{id}/versions/{n}/layouts`, the layouts stored for a published version's content, newest first, as a `MethodLayoutList`, with no call to the runner, so a host opening a page no longer pays for a validate's dry run; an entry that does not read as a layout is left out, and an answer whose `items` is not a list is one the SDK cannot read (`docs/method-layouts.md`).
- **`sample_json` on a layout**: `MethodLayoutInput` takes a written sample of the result the layout was designed over, one JSON text of at most 64 KiB that is never a run's output, sent only when not `None`, and `MethodLayout` reads it as a `str` or `None`, a platform that predates it reading as `None`.
- **`set_method_layouts_off`**: writes `PUT /v1/methods/{id}/layouts-off`, the whole list of catalogs whose layouts no host draws, and returns the method; it acts at once with no publish, keeps the layouts and never moves the draft token, a `catalogs` that is not a list is a `RequestArgumentError` before any request, and a keyword-only `idempotency_key` is sent as the `Idempotency-Key` header.
- **`layouts_off` on a method**: `MethodData`, and so `MethodDetail`, and `PublicMethodDetail` carry the catalogs switched off, empty from a platform that predates it.

### Fixed

- **The layout docs on a publish**: they say that a publish carries the previous version's layouts forward under the new tree, rather than that the new tree holds none of them.

## [v0.64.0] - 2026-11-08

### Added

- **`store_method_layout`**: stores a layout a producer designed for one pipe of a published version, `POST /v1/methods/{id}/versions/{n}/layouts`, and returns it as a `MethodLayout` with the `stored_at` the platform stamped; the write, a `MethodLayoutInput` with its `LayoutProvenanceInput` in `pipelex_sdk.method_layout_models`, is closed at both levels, `MethodLayoutInput.from_layout` turns a layout read back into the write while leaving out `stored_at` and any field a later platform adds, `repair_rounds` is a strict `int`, a keyword-only `idempotency_key` is sent as the `Idempotency-Key` header so a write whose answer was lost is sent again under the same key and answered as the first was (sent again without one, a write runs again, restamping the layout and applying the bound again), a write of the same `tree_digest`, `pipe_ref`, `catalog` and `prompt_hash` replaces the layout, and the platform's refusals (`422` `request.invalid` naming the field, `tree_digest` for a tree that is not the version's, `403` `auth.forbidden` for a runner, `404` `pipelex.catalog.not_found` naming the method or the version, `409` `pipelex.catalog.being_deleted`) raise `ApiResponseError` (`docs/method-layouts.md`).
- **`layouts` on `PipelexValidationReport`**: a validate by `method_id` whose `views` names `layouts`, `VALIDATION_VIEW_LAYOUTS`, reads the layouts stored for the resolved tree, newest first, each entry read as the write's answer is and one that does not read as a layout left out; the field is `None` when there are none.

### Fixed

- **The `views` docstring of `validate`**: it names every token the SDK knows, `output_form` and `layouts` beside `input_form`, rather than calling `input_form` the only one.

## [v0.63.0] - 2026-11-08

### Added

- **`labels` on `MethodCategory` (Breaking)**: each category of a `list_method_templates` page carries `labels`, a `dict[str, str]` of its label by language tag, such as `{"en": "Human resources", "fr": "Ressources humaines"}`, which lacks a language the platform added after the category was stored, so a client shows `labels.get(locale, label)`, `label` staying the English one. The field is required: code that builds a `MethodCategory` itself now supplies it, and an answer without it, as a platform that predates it sends, is one the SDK cannot read (`docs/public-methods.md`).
- **`list_method_categories`**: reads `GET /v1/method-categories`, the catalog's whole list of categories in its order, a category no template shows included, as a `MethodCategoryList` of `MethodCategory` models with their labels; an answer the models cannot validate raises an `ApiResponseError`.

### Changed

- **A method's `categories` are its manifest's**: the docstrings and docs of `categories` on a method, a version summary and another organization's public method say that the platform keeps every well-formed slug the manifest declares, on the catalog's list or not, and that the catalog shows a template under those on the list alone.

### Fixed

- **The template catalog's refusals**: the docstring and docs of `list_method_templates` say that it raises `403` `pipelex.org.required` without an active organization.

## [v0.62.0] - 2026-11-07

### Added

- **`style`, `typeface` and `white_label` on `OrganizationBranding`**: `get_branding` and `update_organization_branding` answer the app style and the typeface the team chose, each an id or `None`, and whether the organization holds the white-label entitlement, which Pipelex staff grant; an answer that leaves them out, as a platform that predates them sends, or sends another type reads as `None`, `None` and `False` and still validates (`docs/organization-branding.md`).
- **`style` and `typeface` on `OrganizationBrandingUpdate`**: an id of the shape `^[a-z0-9-]{1,32}$` sets each, an explicit `None` clears it and a field left unset keeps it; the platform refuses another shape with a `422` `request.invalid` naming the field. The update has no `white_label` field, so naming it is refused when the update is built.

### Fixed

- **The branding docs and docstrings**: they say that a member may write the branding as well as an admin, that `get_branding` raises `403` `pipelex.org.required` without an active organization, and that a colour refused alone is named by the problem's own `location.field` and `params.field` rather than an item of `errors`.

## [v0.61.0] - 2026-11-07

### Added

- **The template catalog**: `list_method_templates` reads `GET /v1/method-templates` with its optional `ordering`, `category`, `limit` and `cursor`, answering a `MethodTemplatePage` with the templates in the platform's order, the `ordering` served and the `categories` at least one template shows, and `iterate_method_templates` follows the cursor with the same ordering and category; each `MethodTemplate` carries its thumbnails as `MethodTemplateThumbnail`s behind short-lived links, left out of their `repr` and redacted from an answer the SDK cannot read (`docs/public-methods.md`).
- **`visibility` and `categories` on a method**: a method read (not a list row) carries `visibility`, a `MethodVisibility` (`INTERNAL` or `PUBLIC`) read open, `INTERNAL` when absent, and `categories`, the catalog slugs its manifest declares, empty when absent; each `MethodVersionSummary` carries the version's `categories` and its `thumbnails`, each a `MethodThumbnail` with its path, media type, size in pixels and SHA-256.
- **A public method's publish refusals**: `MethodPublishRefusalReason` gains `STORAGE_REFERENCE`, `THUMBNAIL_MISSING` and `THUMBNAIL_INVALID`, each still a `MethodPublishRefused` verdict that `publish_method` returns rather than raises.
- **`MethodCopiedFrom.version`**: a copy of another organization's public method names the published version it took, its `draft_digest` `None`.

### Changed

- **`get_method` returns `MethodDetail | PublicMethodDetail` (Breaking)**: another organization's public method reads as a `PublicMethodDetail`, its latest published version with that version's files and nothing of its draft, so code that reads the draft's `updated_at`, `draft_digest`, `input_data` or `copied_from` from `get_method` narrows first with `isinstance(method, MethodDetail)`; `pipelex_sdk.product_models.read_method` reads a body into the right model, and an answer without `updated_at` that carries a member only the owner's read has is refused as a `MethodDetail` missing its token rather than read as public.
- **`MethodVersionSummary.published_by` is optional (Breaking)**: it defaults to `None`, since another organization reading a public method's versions gets no publisher.
- **`MethodPublishRefused.reason` is read open (Breaking)**: it is typed `MethodPublishRefusalReason | str`, so a reason a later platform adds arrives as its raw `str`, still a verdict, instead of making the answer unreadable, and a `match` over it needs a branch for a plain string.

## [v0.60.0] - 2026-11-06

### Added

- **`replay_run_webhook_delivery` takes an `idempotency_key`**: the new keyword argument is sent as the replay's `Idempotency-Key` header, so a replay sent again under the same key, as after an answer lost to a time limit, gets the stored answer naming the same attempt and the delivery is not sent twice; a key that is not 1 to 255 visible ASCII characters is a `RequestArgumentError` before anything is sent, and without one no header is sent (`docs/webhooks.md`).

### Changed

- **Requires `mthds` 0.27.0, the release that accepts a manifest's `categories` and follows MTHDS standard 8.1.0 (Breaking)**: the exact pin moves from `mthds==0.26.0` to `mthds==0.27.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `mthds` 0.27.0 reads the optional `categories` key of a manifest's `[package]`, and reports `MTHDS_STANDARD_VERSION` `8.1.0`, so a manifest's `mthds_version` of an exact `8.0.1` or a `~8.0.0` no longer passes, and reads problems against the core error registry `8.1.0`, whose codes did not change. Nothing in `pipelex-sdk`'s own surface moves.

### Removed

- **`list_method_copies` (Breaking)**: the client no longer lists the copies made of a method, since the hosted API retires `GET /v1/methods/{method_id}/copies` and the record of copies behind it; `list_method_copies` goes with the `MethodCopyPage` and `MethodCopyMarker` models only it used. Copying is unchanged: `copy_method` and its result models stay, and a copy still names its original through `copied_from` (`docs/method-copy.md`).

## [v0.59.0] - 2026-10-30

### Added

- **A run can register webhooks to call once it has ended**: `execute`, `start` and `start_and_wait` take `callback_urls`, a sequence of URLs such as a list or a tuple, sent as a Pipelex API extension beside `method_ref`, kept on the blocking fallback and reserved on `extra`; a value that is no sequence of strings, or is text or bytes, raises `RequestArgumentError` before anything is sent, an empty one is not sent, and webhooks alone are no run source, a run naming nothing else meeting the refusal of a run naming nothing. `PipelexRunResultStart`, `RunRead` and `RunDetail` gain `callback_urls`, the URLs redacted, `None` for a run that registered none, whose acknowledgement leaves it out and whose reads answer `null` (`docs/webhooks.md`).
- **`pipelex_sdk.webhooks.verify_webhook` verifies a call to a caller webhook and reads its event**: it checks the `webhook-id`, `webhook-timestamp` and `webhook-signature` headers by the caller-webhook contract's procedure under one secret or the two live during a rotation, and returns the `run.finished` event as a `RunFinishedEvent`, whose `data` reads both the protocol's status read a self-hosted runner sends and the hosted status read with its uppercase statuses and `null` members, or an `UnknownWebhookEvent` to acknowledge. It reads the headers of a `dict` or of any framework's `Headers`, Werkzeug's for Flask included, a value in bytes as Latin-1, and a `webhook-signature` sent more than once and joined by a comma; it refuses a `webhook-timestamp` past 2**53 - 1 as `@pipelex/sdk` does, whatever its length, and a naive `now` with a `RequestArgumentError`. A refused call raises `WebhookVerificationError`, whose `refusal` is a `WebhookRefusal`, and a verified body that is no event `WebhookEventUnreadableError`, both in `pipelex_sdk.errors`. Its tests run a byte-identical copy of the contract's known-answer vectors (`docs/webhooks.md`).
- **The hosted delivery log**: `list_run_webhook_deliveries`, `get_run_webhook_delivery` and `replay_run_webhook_delivery` read a run's webhook deliveries with every attempt and send a settled one again, typed `WebhookDeliveryList`, `WebhookDeliveryDetail` and `WebhookReplayAccepted` (`docs/webhooks.md`).
- **The organization's webhook signing secret**: `get_webhook_secret` reads it and `rotate_webhook_secret`, which takes an `idempotency_key`, rotates it, both answering a `WebhookSecret` that keeps the secret out of its `repr` (`docs/webhooks.md`).

## [v0.58.0] - 2026-10-29

### Added

- **A run-history row says whether its results are stored**: `RunHistoryItem`, each row of `list_runs` and `iterate_runs`, gains `results_stored`, `True` exactly when the run is `COMPLETED` with its results stored, so `get_run_result` can read them, and `False` otherwise. Only while the run is queued or running does `False` mean "not yet"; it is `False` for good on a run that ended any other way than `COMPLETED`, and on a `COMPLETED` run whose result went inline to the caller that started it, as a blocking `execute` run's does, whose results read answers `404 run.results_not_stored`, so a history asks for no results on such a row. Where the results are stored stays off the list, the field defaults to `None`, so a row from a platform that predates it still validates and does not read as `False`, and it is read strictly, so a value that is not a boolean, such as the string `"true"`, is never coerced and makes the row an answer the SDK cannot read (`docs/architecture.md`).

## [v0.57.0] - 2026-10-29

### Changed

- **Requires `mthds` 0.26.0, the release that follows MTHDS standard 8.0.1 (Breaking)**: the exact pin moves from `mthds==0.25.0` to `mthds==0.26.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `mthds` 0.26.0 reports `MTHDS_STANDARD_VERSION` `8.0.1`, so a manifest's `mthds_version` of exactly `8.0.0` no longer passes, and `PROTOCOL_VERSION` `2.0.1`, which only states the order of a files map's refusals, and reads problems against the core error registry `8.0.1`, whose titles and next steps for the codes a run can raise are written for someone following a run of a method they did not write, `pipe.output_invalid` now reading "A step's result does not have the structure the method declares" where it read "A pipe's output does not fit its concept". No code, domain, retry verdict or step kind changes, and the problems this client builds itself keep their wording, so nothing in `pipelex-sdk`'s own surface moves.

## [v0.56.0] - 2026-10-28

### Changed

- **`list_runs` and `iterate_runs` take the method as an optional filter (Breaking)**: `method_id` is a keyword-only argument among the filters, `None` by default, where it was a required first positional argument, and without it they list the organization's runs of every method, newest first, with `created_by`, `status`, `created_from` and `created_to` applying as they do with a method. Call `list_runs(method_id=method_id, …)` where you called `list_runs(method_id, …)`, and pass a cursor back with the same `method_id`, since the cursor of one list is refused on another.
- **A run-history row names its method and its author (Breaking)**: `RunHistoryItem` gains `method_id`, the bare catalog id of the method the run ran, and `created_by_user_id`, the canonical user id of the member who started it, both required, so a list across methods can name each row's method from the catalog and its author from the organization's members; a row served without either is an answer the SDK cannot read, raised as `ApiResponseError`.

### Fixed

- **`iterate_runs` checks its `status` at the call**: a `status` given as a one-shot iterable, such as a generator, is checked and copied once and filters every page, where the second page found it exhausted and raised `RequestArgumentError`; an empty or unknown `status` raises `RequestArgumentError`, and a bare `str` `TypeError`, at the call rather than once iterated, as `iterate_files` checks its filters. `list_runs` and `iterate_runs` type `status` as `Iterable[RunStatus]`, which they read once, where it was typed `Sequence[RunStatus]`.

## [v0.55.0] - 2026-10-26

### Added

- **The method version of each file use's run**: `FileUse`, each use in the page `get_file` answers, gains `method_version`, the published version number its run ran or `"draft"` for a run of the draft, so a client tells a run of a published version from a run of the draft without reading any run; it is `None` on an example's use, on a run of an inline source and on a use recorded before the platform carried it, and a use answered without it, by a platform that predates it, or with anything but an integer or `"draft"`, which is never coerced, reads as `None` and still validates (`docs/files.md`).

### Changed

- **A method version is never coerced (Breaking)**: every field naming a method version takes only an integer, with `"draft"` and `None` where the field allows them, where a boolean, a numeric string or a float was coerced into a version (`True` read as `1`, `"3"` as `3`): the `method_version` of `FileOrigin`, `PipelexRunResultStart`, `PipelexExecuteResult`, `RunPublic`, `RunRead`, `RunHistoryItem` and `PipelineRun`, which `RunDetail` inherits, `MethodVersionSummary.version`, the `latest_version` of `MethodData` and `MethodSummary`, and `ParsedMethodSelector.version`. An answer carrying such a value is now one the SDK cannot read (`client.response_unreadable`).

### Fixed

- **A file use's `created_by` that is not a string reads as `None`**: `FileUse.created_by` reads a member of another type as `None`, as `@pipelex/sdk` reads it, where it failed the whole `get_file` answer as one the SDK cannot read.

## [v0.54.1] - 2026-10-25

### Added

- **Who made each file use's holder**: `FileUse`, each use in the page `get_file` answers, gains `created_by`, the member who started the run or saved the example, so a client tells its own runs among a file's uses without reading any run; it is `None` on a use recorded before the platform carried it, and on a use answered without it, by a platform that predates it, which still validates (`docs/files.md`).

## [v0.53.0] - 2026-10-25

### Added

- **`pipelex_sdk.answer_reading`, `pipelex_sdk.problem_items` and `pipelex_sdk.transport_reading`**: `read_hosted_answer` reads an answer that is not the route's result as its problem, `read_problem_items` reads a verdict's `errors` or `warnings` as the standard's `ProblemItem`s member by member, and `request_may_have_left` reads whether a request that got no answer may have left this machine, each the twin of `@pipelex/sdk`'s module of the same name.
- **`RunFailedError.run_error` and `RunResultFailed.problem`**: a failed run's error and the `failed` arm of `get_run_result` carry the results read's `run.failed` document as `problem`, and the run's own problem, which it nests as `run_error`, as `run_error` on the error and `error` on the arm, under its own code (`run.cancelled`, `model.unavailable`, `method.invalid`, …); `nested_run_error` reads it off any `run.failed`.
- **A shared case file of the problems the SDK builds**: `tests/fixtures/sdk-problems.json`, copied from `@pipelex/sdk`, pins every failure the SDK detects itself, every class's problem and the reading of every bare answer to its problem code, and both suites run it.

### Changed

- **Every error's problem is its verdict (Breaking)**: every error the SDK raises carries its failure as the standard's `Problem`, `problem`, never `None`: a hosted refusal is the problem document the API answered, its `pipelex.*` code and every member the standard does not name on `problem.model_extra`, a failed run's problem is the one the platform stored, and a failure the SDK detects itself, such as a refused argument, a request that got no answer, an answer it cannot read or a start whose outcome is unknown, is a problem it builds under a `client.*` code or another core code. Branch on `problem.code`, `problem.effective_domain` and `problem.effective_retry`, never on the class, the status or the message.
- **`ApiResponseError` reads the answer as its problem (Breaking)**: its `problem` is the body as received when it is a problem document, and otherwise the reading of the edge's bare answer by its status, `client.outcome_unknown` for a `start` or an `execute` the gateway cut off; `status`, `status_text`, `response_body`, `headers`, `request_url`, `api_url` and `request_id` keep the answer itself, and it takes `problem` and `may_start_run` when built by hand.
- **A start whose outcome is unknown reads as `retry` `outcome_unknown` (Breaking)**: an error from a `start` or a blocking `execute` that may have created a run although the call failed carries `client.outcome_unknown`, whose `retry` is `outcome_unknown`, where it carried `run_may_have_started=True`; `PipelineExecuteTimeoutError` always carries it.
- **A failed run's error is the run's problem (Breaking)**: `RunRead.error`, `RunResultFailed.error`, `RunHistoryItem.error` and `PipelineRun.error` are the run's own `Problem`, or `None`, read leniently so that anything but a problem document reads as `None`, where they were the stored `RunErrorReport`; `RunFailedError` loses `error` for `run_error`.
- **A progress invocation's `last_failure` carries its problem (Breaking)**: `ProgressFailure` loses `message` for `problem`, the standard's `Problem` in the caller's view: the problem that ended the invocation, or that of the latest failure of an attempt being tried again; a `last_failure` whose `problem` is not a problem document reads as `None`, and an `at` that is not a string reads as `None` with its problem kept, so read `last_failure.problem` and branch on its `code`.
- **Verdicts list their faults as problem items (Breaking)**: `PipelexInvalidReport.errors` and `CrateInvalidReport.errors`, a valid verdict's `warnings`, and `MethodLoadError`'s `problem.errors` are the standard's `ProblemItem`s, read from the answer's `errors` member by member and kept as they are when a verdict built in code is given `ProblemItem`s, where they were `validation_errors` of `ValidationErrorItem`s; `MethodLoadError` loses `validation_errors`, and the `pipelex-sdk` command lists a method's faults from them.
- **The results read's `409` is read by its code (Breaking)**: `get_run_result` reads a `409` `run.failed` as the `failed` arm and a `409` `run.not_finished` as the `running` arm, whose `retry_after_seconds` is the problem's `retry_after` rounded up to whole seconds, else the `Retry-After` header's, and raises any other `409` as an `ApiResponseError`, where every `409` was the `failed` arm.
- **A refused credential reads by its status**: `UploadAuthenticationError` and `ArtifactAuthenticationError`, raised by `upload_file` and `download_artifacts`, carry the server's problem when the route answered one, and otherwise read a bare `401` as `auth.missing_credential` and a bare `403` as `auth.invalid_credential`, whether or not the client holds an API key, as `@pipelex/sdk` reads them; `ArtifactCapableClient` no longer asks for `api_key`.
- **A missing route is a 404 that names no code of its own, or `request.not_found` (Breaking)**: the lifecycle start and reads, progress included, raise `RunLifecycleUnavailableError` for a `404` whose body is not a JSON object naming a non-empty string `code`, such as a bare runner's `{"detail": "Not Found"}`, and for a `request.not_found` problem document, the one a runner answers for a path no route serves from pipelex-api 0.90 on, where a body carrying any `code` or `error_type` member was an `ApiResponseError`; every other coded `404`, such as `run.not_found` or a method that does not exist, stays an `ApiResponseError`.
- **The method and idempotency codes are registry codes (Breaking)**: `MethodErrorCode` is `UPDATE_CONFLICT`, `BEING_DELETED`, `NOT_PUBLISHED`, `NOT_FOUND`, `ORGANIZATION_NOT_FOUND` and `COPY_TOO_LARGE`, valued `pipelex.catalog.*` and `pipelex.org.not_found`, and `IdempotencyErrorCode` is `KEY_IN_USE` and `CONFLICT`, valued `request.idempotency_key_in_use` and `request.idempotency_conflict`.
- **A failure's own vocabulary is its `reason` (Breaking)**: `RejectedAssetError`, `TestFileRefusedError`, `UploadTransportError`, `ArtifactFetchError` and `MethodFileTransferError` name why they failed as `reason`, typed `RejectedAssetReason`, `TestFileRefusalReason`, `UploadTransportReason` and `MethodFileTransferReason`, and `ApiUnreachableError` names its network failure `network_code`.
- **The codegen errors carry problems**: `CodegenError` and `CodegenLockError` carry `problem` as every other error does, each raise site stating its cause: `client.file_unreadable` for a malformed lock, `client.tool_outdated` for a format this build does not read, `client.write_failed` and `client.target_exists` for a tree the writer cannot write.

### Fixed

- **A download failure the SDK cannot place reads as `unknown`**: an item of `download_artifacts` that failed for a reason neither the fetch nor the write of its file names carries the `error.code` `unknown`, where it carried `network`, which read as a failure a retry can pass, as `@pipelex/sdk` labels it.

### Removed

- **The verdict vocabulary (Breaking)**: `pipelex_sdk.error_verdicts` (`error_verdict_of`, `fallback_verdict`, `ErrorVerdict`, `ErrorDomain`, `run_may_have_started_of`) and `pipelex_sdk.run_may_have_started` are gone, as is every error's `retryable`, `error_domain` and `run_may_have_started`; read `effective_domain` and `effective_retry` off the problem.
- **The hosted members of `ApiResponseError` (Breaking)**: `error_type`, `server_message`, `code`, `type_uri`, `title`, `instance`, `error_category`, `user_action`, `errors`, `validation_errors` and `problem_document` are gone; every one of them is a member of `problem`, read there.
- **The hand-written error and verdict types (Breaking)**: `pipelex_sdk.error_models` (`RunErrorReport`, `UserAction`, `ProviderErrorMetadata`, `MigrationErrorBlock`, `FieldError`, `ProblemUserAction`, `HostedProblemMembers`) and the validation models' `ValidationErrorItem`, `ValidationErrorCategory`, `SuggestedFix`, `FixSafety`, `FixOpKind` and `FixOp` variants are gone, replaced by the standard's `Problem`, `ProblemItem`, `SuggestedFix` and `FixOp` from `mthds.protocol.problem.models`.

## [v0.52.0] - 2026-10-24

### Changed

- **A duplicate refused for a bundle naming the original's run files**: `MethodCopyRefused`, `MethodCopyRefusalReason.BUNDLE_NAMES_OTHER_STORAGE`, `BundleStorageReference`, `copy_method` and `docs/method-copy.md` describe the refusal the platform now answers a duplicate too, when a `.mthds` file names a stored file under the original method's own run files (`pipelex-storage://<org_id>/<method_id>/…`), which erasing the original would remove, beside the references the destination cannot read; the verdict, its reason `bundle_names_other_storage` and its shape are unchanged, so a caller branching on `outcome` needs nothing new.

### Fixed

- **The copy's documented refusals**: `copy_method`'s docstring and `docs/method-copy.md` match the platform's answers: the `409` `conflict` of a tree the organization no longer holds whole is `runtime` and told from a reused key's `input` one by `error_domain`, the `413` also refuses a `name` that leaves the copy's row no room for a publish, the `500` is not retryable when the platform has no storage credentials, and the `503` also covers a DynamoDB failure, its `detail` naming the copy's method id when the row could not be confirmed, a copy that may stand and that a retry may make twice; a copy of an empty draft, and its `copied_from`, carry a `None` `draft_digest`.

## [v0.51.0] - 2026-10-23

### Added

- **A method copied into another organization**: `copy_method(method_id, destination_org_id=, name=, expected_draft_updated_at=, idempotency_key=)` sends `POST /v1/methods/{method_id}/copy`, which makes a new, unpublished method in an organization the caller may change methods in, the method's own for a duplicate, holding the original's draft tree, its form inputs and its saved examples, with the stored files they name copied into the destination, and leaves the original as it was. It answers a `MethodCopyResult`, read by `MethodCopyResultAdapter` and discriminated on `outcome`: `MethodCopied` with the copy as `method`, `examples_copied` and `stored_files_copied`, or `MethodCopyRefused` naming every `BundleStorageReference` of a `.mthds` file that names storage the destination cannot read, nothing written. Only a web session may copy. The `idempotency_key`, held to a start's rule, is sent as the `Idempotency-Key` header, so a copy whose answer was lost can be sent again and makes one copy (`docs/method-copy.md`).
- **The copies of a method**: `list_method_copies(method_id, limit=, cursor=)` reads `GET /v1/methods/{method_id}/copies`, a `MethodCopyPage` of the `MethodCopyMarker` rows the original keeps, each naming the copy, its destination by id alone, the member who made it and when.
- **`copied_from` on a method**: `MethodData`, and so every method read, gains `copied_from`, a `MethodCopiedFrom` naming the original organization, method and draft digest on a copy, and `None` on a method created afresh or from a platform that predates copies.
- **The copy's codes**: `MethodErrorCode` gains `ORGANIZATION_NOT_FOUND`, a destination the caller does not belong to or that does not exist, answered alike, and `METHOD_COPY_TOO_LARGE`, a copy past its bounds on the stored files it copies, whose problem document's `limit` the new `MethodCopyLimit` reads. `MethodCopyOutcome` and `MethodCopyRefusalReason` name the verdict's wire values.

### Fixed

- **A request body holding a lone surrogate**: a product request whose body holds a surrogate standing alone, such as a `rename_method`, `create_method_example` or `copy_method` name ending in `\ud800`, is sent with the surrogate escaped, as `@pipelex/sdk` sends it, and the platform's `422` `validation_failed` is raised as an `ApiResponseError`, rather than a raw `PydanticSerializationError` raised before any request.

## [v0.50.0] - 2026-10-23

### Added

- **An organization's files, listed**: `list_files(...)` reads `GET /v1/files`, one `FilePage` of `FileSummary` rows, newest first, filtered by `method_id`, `run_id`, `created_by`, `kind`, `formats`, `media_types`, `created_from`, `created_to` and `q`, the repeated filters sent as one `format` or `media_type` parameter per value, and `iterate_files(...)` follows the cursor through a filtered page that is empty and still carries one; an empty `formats` or `media_types` is refused with `RequestArgumentError` before any request, and a bare `str` raises `TypeError` (`docs/files.md`).
- **One file read, renamed and linked**: `get_file(file_id, uses_limit=, uses_cursor=)` reads `GET /v1/files/{file_id}`, a `FileDetail` holding the whole `FileRecord` (the row's fields with `source_uri`, `original_name`, `sha256`, `role` and `state`), the `method_ids` whose lists hold it and one page of its uses; `get_files_by_uri(uri, run_id=)` reads `GET /v1/files/by-uri`, every record holding an address, the one a surface shows first; `rename_file(file_id, name)` sends `PATCH /v1/files/{file_id}` and answers the record under the name the platform's rule saved; and `link_files(files)` takes `FileLinkTarget`s, each naming exactly one of `file_id` and `uri`, sends `POST /v1/files/links` and answers one `FileLinked` or `FileLinkRefused` per file, in order, a `200` either way, with every link hidden from the error of an answer the SDK cannot read.
- **A zip of files**: `request_file_archive(file_ids=, run_id=, name=)` asks `POST /v1/files/archives` for one zip of chosen files, or of a run's inputs and outputs, and answers the `FileArchive`, `queued`; `get_file_archive(archive_id)` reads it until its `state` is `ready`, with a fresh link to the zip, or `failed`, with its `failure`. A request naming both or neither of `file_ids` and `run_id` is refused with `RequestArgumentError` before sending, and a selection past a cap is a `422` `file_archive_too_large` whose problem document's `limit`, read by `FileArchiveLimit`, names the cap and how far over the selection is.
- **A run's files**: `list_run_files(run_id, limit=, cursor=)` reads `GET /v1/runs/{run_id}/files`, a `RunFilesPage` of what went in, what came out, what was made along the way and the inputs given as web links, each entry with its `mark` and the `FileRecord` a surface shows, its `state` `listing` until every file of the run is recorded.
- **Adding a file to a method's draft**: `copy_file_into_draft(method_id, file_id=, path=, expected_updated_at=)` sends `POST /v1/methods/{method_id}/draft/files/from-file`, which copies one of the organization's files into the draft at `path` without its bytes crossing the client, and answers a `DraftFileFromFileResult` discriminated on `blob`, `copied` or `already_held`, with the file as the tree names it and the method carrying the new draft token.
- **An upload recorded as a method's test file**: `UploadInput` gains `kind`, an `UploadKind` (`uploaded` or `test`), and `method_id`, which `upload` sends to `POST /v1/upload` only when given; `upload_file` takes the same pair as keyword arguments and `prepare_inputs` as its `upload` argument, an `UploadKindOptions`, for every file it uploads, each checked before any file is read, `kind="test"` requiring a bare `method_id` and only a test file naming one. The upload route's refusals of a test file, a role that may not change methods, an unknown method or one being erased, are a `TestFileRefusedError` with a `TestFileRefusalCode`, rather than a refused credential or a deployment without upload (`docs/files.md`).
- **The build assistant's save**: `save_assistant_method_example(method_id, name=, inputs=, example_id=, input_revision=)` sends `POST /v1/methods/{method_id}/examples/assistant-save`, which writes the inputs into the named example only while it is still the assistant's at the revision read, and otherwise saves them as a new example flagged as the assistant's, never writing over a person's edit, and answers a `MethodExampleAssistantSaveResult`, `MethodExampleAssistantKept` or `MethodExampleAssistantCreated`, with the example (`docs/method-examples.md`).
- **The file's record on the upload answer**: `UploadedFile`, the answer of `upload` (`POST /v1/upload`), gains `file_id`, the record the platform wrote for the file, `None` from a deployment that predates file records.

### Changed

- **`MethodExample` carries `kept_by_assistant` (Breaking)**: `MethodExample` gains the required `kept_by_assistant`, a strict boolean, true on the example the build assistant keeps current and false from a person's first inputs edit, so an example answered without it, by a platform predating it, is an `ApiResponseError` of an answer the SDK cannot read, and code building a `MethodExample` by hand, such as a test fixture, adds the field.

## [v0.49.0] - 2026-10-23

### Added

- **An organization's branding, read and written**: `get_branding()` reads the active organization's name, light and dark colour sets and square and wide logos (`GET /v1/branding`), for any role and by API key too, and `update_organization_branding(org_id, update)` is an admin's write of them (`PATCH /v1/organizations/{org_id}/branding`), which sends only the fields its `OrganizationBrandingUpdate` sets, an explicit `None` clearing one. Both answer an `OrganizationBranding`, whose logo `uri` is the platform's own copy under `branding/`, which sent back unchanged keeps the logo, with the models `BrandingColors`, `LogoDescriptor` and `BrandingColorsUpdate` in `pipelex_sdk.product_models` (`docs/organization-branding.md`).
- **`LogoRefusalCode`, the codes of a refused logo**: a branding write that refuses a logo names its slot in `ApiResponseError.errors`, each entry's `field` being `square_logo` or `wide_logo`, its `code` a member of this `StrEnum` in `pipelex_sdk.errors`, and its `detail` the sentence to show under that slot; a refused colour is named by its dotted key, such as `colors.action`.

## [v0.48.1] - 2026-10-22

### Fixed

- **`--inputs -` on a detached stdin**: when the program running the command detached `sys.stdin` before it ran, the command says it cannot read stdin, with the reason `EBADF` and exit code 2, as it does for a closed one, on every supported Python; on Python 3.14.9 and later it reported an unexpected failure instead.

## [v0.48.0] - 2026-10-20

### Added

- **The method's tree on the run routes and `validate`**: `execute`, `start`, `start_and_wait` and `validate` take the method as a save does, as `files`, the standard's map of file entries sent as given, or by name as `tree` or as `contents`; a `tree` or `contents` travels inline when small or when the API keeps no blob store, and otherwise by hash, after `POST /v1/blobs/missing` names the blobs the API lacks and the client uploads those, all before the request, so an upload that fails raises `MethodFileTransferError`, and then no run starts and no validation is sent. `start_and_wait` prepares the tree once, and its blocking fallback sends the same map. A tree given in two forms, beside a `method_ref`, or in a form of the wrong type, a `files` or `contents` that is not a map or a `tree` that is neither a `MethodTree` nor a path, is refused with `RequestArgumentError` before anything is listed, uploaded or sent (`docs/method-trees.md`).
- **A directory as the method's tree**: wherever a tree is taken, the runs, `validate`, `create_method`, `write_draft`, the crate requests and `prepare_inputs`, `tree` also takes the path of a directory or of a `.mthds` file, as a `Path` or a `str`, which the client lists with `mthds`'s lister under the limits the deployment announces, so the standard's membership rule decides what is sent and a run's `inputs.json` or `inputs.toml` never is. `prepare_inputs` raises a refusal of that listing as an `InputPreparationError` refusing `tree`, after the version handshake that announces the limits and before the pipe I/O request.
- **The inline limit the API announces**: a `tree` is sent inline only when its inline map weighs no more than 256 KiB and no more than the API announces it takes inline (`limits.method_tree.max_inline_bytes` in its version handshake), and otherwise by hash, at the cost of one handshake per request, which also serves the listing of a path and a tree past the threshold. `contents` keeps the 256 KiB threshold alone, so a small one costs no round trip.
- **The files each validated step reads, typed**: `PipelexValidationReport` parses `tree_files_read`, mapping each validated step's `pipe_ref` to the files of the method's tree it reads, each a `TreeFileRead` with its `tree_path` and its `use`, a `TreeFileUse` member (`template`, `template_asset` or `python_module`) or the raw string of a use a later runner adds, and `tree_file_readers`, mapping each of those files to the steps that read it. Both default empty, so a body from a runner predating them still parses (`docs/architecture.md`).

### Changed

- **The run routes no longer take `mthds_contents` (Breaking)**: `execute`, `start` and `start_and_wait` take the method as its tree, so a call that passed `mthds_contents=[bundle]` passes `contents={"main.mthds": bundle}`, or `tree=Path(directory)`. While the Pipelex API still reads `mthds_contents`, a caller that must send it passes it through `extra={"mthds_contents": [...]}`, which the client sends as given, with none of the checks it makes on the tree; `extra` no longer refuses it.
- **`validate` takes the method's tree (Breaking)**: its signature is `validate(files=None, allow_signatures=False, *, tree=None, contents=None, method_ref=None, method_id=None, render=None, views=None)`, so the method arrives as its tree in place of `mthds_contents`, each diagnostic naming its file by tree path, `mthds_sources` is gone, and `render` and `views` are taken by name. The refusal of zero or several selectors names `files` as the argument at fault, and an empty `files` is refused before sending. The hosted platform validates a tree only for a caller acting in an organization.
- **The crate routes take the method's tree (Breaking)**: `ResolveRequest`, `CodegenRequest` and `PipeIORequest`, and `prepare_inputs`, take the method as `files`, the MTHDS protocol's map from tree path to `FileEntry`, or as a `tree` or `contents` that `resolve`, `codegen` and `pipe_io` send inline or by hash as a save sends them, with `dependencies`, the method packages it calls by address, and `read_scope` beside it, which the hosted platform stamps itself and drops when a caller sends it (`docs/architecture.md`). A request carrying a `read_scope` asks `POST /v1/blobs/missing` under it, so its blobs land in the store its hash entries are read from; a `tree` holding no file raises `RequestArgumentError` before any request; and the three request models refuse a member they do not declare, `resources` among them, rather than dropping it from the wire, a step's files riding in the tree itself. A file of the tree that could not be uploaded raises `MethodFileTransferError`, and the request is then not sent. `MthdsFileItem` and the list of `content` and `source` items are gone, so a call that sent `files=[MthdsFileItem(content=…, source=…)]` sends `files={source: content}`, `prepare_inputs` given the old list, a `contents` or `dependencies` that is not a map of what it holds, a `tree` that is neither a `MethodTree` nor a path, or holds no file, or any other selector the request refuses raises `InputPreparationError` before any request, and `PipeIOValidReport.files` echoes a map from tree path to bundle text.

### Removed

- **`validate_files` and `MthdsFile` (Breaking)**: files validated under their names are sent as the method's tree, `validate({name: content, …})` or `validate(tree=Path(directory))`, whose diagnostics name each file by its tree path.

## [v0.47.0] - 2026-10-20

### Added

- **A saved method's tree, saved by hash**: `create_method` and `write_draft` take the method's tree as `files`, the MTHDS standard's map of file entries sent as given, as `tree`, a tree listed from a directory by the new `list_method_tree`, or as `contents`, each file's bytes or text by tree path; the last two travel inline when small and otherwise by hash, after `POST /v1/blobs/missing` names the files the organization lacks and the client uploads those once, so a large method saves in a small request (`docs/method-trees.md`). An answer of that route this SDK cannot read, or one asking for a blob the tree does not hold, is an `ApiResponseError` of an answer the SDK cannot read, as are the same answers to `prepare_files`.
- **A saved method's tree, read and written to disk**: `get_method` answers a `MethodDetail` and `get_method_version` a `MethodVersion` whose `files` list the tree, each `SavedMethodFile` with its `path`, `sha256`, `size` and a link to its bytes valid for about fifteen minutes, and `write_method_tree(files, destination=…)` downloads them, each under `request_timeout_seconds` for its whole exchange, checks each against its size and SHA-256, stops at the first failure, and writes the tree into a fresh directory that takes its name only once complete, leaving nothing behind when it fails or is cancelled; a relative `destination`, `Path(".")` included, names the directory it means. An answer of these routes the SDK cannot read, a `sha256` that is not 64 lower-case hex digits among them, reaches its `ApiResponseError` with every link redacted in `response_body`, and chains at most a copy of pydantic's refusal with its links redacted, a link being a bearer credential that a `SavedMethodFile`'s `repr` leaves out too.
- **`method_tree_limits`**: the limits the deployment announces for a method's tree in its version handshake, as `mthds`'s `TreeLimits`, which `list_method_tree` applies so a tree the platform would refuse is refused while it is listed.
- **`MethodFileTransferError`**: raised when a file of a method's tree could not be uploaded before a save or downloaded by `write_method_tree`, with its `operation`, a `code` (`unreachable`, `storage_error`, `refused` or `mismatch`) deciding whether it is retryable, the file's `sha256` and `path`, storage's `status`, and as `problem` the reading of that status, never a problem document storage answered with, which can quote the signed request, or the standard's reading of an upload that got no answer, and never the link, which is a bearer credential, nor a cause or a context holding it: httpx's error, a body it could not decode included, becomes this error.
- **`files` on the run routes**: `execute`, `start` and `start_and_wait` take `files`, the standard's map of file entries, beside `mthds_contents`, now a keyword-only argument this client sends as the Pipelex API's extension, and only when it holds a bundle, so an empty list never reaches the wire beside another source; `method_ref` beside `files` is refused before sending, as beside `mthds_contents`.
- **`RunDetail.tree_digest` and `RunDetail.crate_fingerprint`**: the digest of the method tree a run sent and the crate the runner loaded it into, each `None` for a run that recorded none.

### Changed

- **A saved method is a tree, and its source fields are gone (Breaking)**: `MethodData` loses `mthds` and `python`, `MethodWriteInput` and `MethodDraftInput` refuse them, and `MethodVersionSummary.source_digest` is now `tree_digest`, so code reading a method's source reads its `files` instead, and a draft is unchanged since its latest version when `draft_digest` is not `None` and equals `latest_published.tree_digest`. `draft_digest` is the draft's tree digest, `sha256:` and 64 hex digits, and `None` for an empty draft.
- **`start_and_wait` takes every argument but `pipe_code` by name (Breaking)**: `files`, `mthds_contents`, `inputs`, `wait_options` and the rest are keyword-only, so a call that passed `mthds_contents` or a later argument positionally names it instead, and no positional call reads one run source as another; `execute` and `start` keep the protocol client's positional order, with `files` second.
- **`write_draft` replaces the whole tree (Breaking)**: a draft write always sends `files` and refuses a `MethodDraftInput` that gives the tree in no form, so keeping the stored files means sending them again; `files=None` empties the draft.
- **Requires `mthds` 0.25.0 (Breaking)**: the exact pin moves from `mthds==0.22.1` to `mthds==0.25.0`, the release that carries both the problem document 0.22.1 brought and the method-tree library and the blob routes the saves are built on, and whose client takes a run's method as `files`; `mthds_contents` given positionally to `execute` or `start` must now be given by name, and a run's `inputs.json` or `inputs.toml` is never part of a listed tree.

### Removed

- **The catalog-source readers (Breaking)**: `method_source_to_contents`, `MethodFile`, `parse_method_files` and `serialize_method_files` are gone with the fields they read; a method's files come back as `MethodDetail.files`.

## [v0.46.0] - 2026-10-19

### Added

- **`problem` on every error raised over a request, the standard's reading of the failure**: an `ApiResponseError` carries the same answer as the MTHDS standard reads it, typed as the standard's `Problem` and equal to the problem `mthds`'s own `ApiResponseError` carries, so a caller handling both clients branches on `problem.code`, except that on `start` and `execute` `run_may_have_started` decides: `client.outcome_unknown`, naming the run when the body names one, wherever a run may have started, even when the body is a core problem document, which a runner inviting a retry would otherwise have the error carry beside `run_may_have_started=True`, and the reading of an answer to a request that creates no run wherever none did; every other error raised over a request carries the core problem that states its failure, and `argument_invalid_problem` and `response_unreadable_problem` in `pipelex_sdk.errors` build the two a hand-built error most often needs. The hosted members read exactly as before, and the platform's `code` and `errors` stay on the error, apart from the registry's `problem.code` and the problem items of `problem.errors` (`docs/errors.md`).
- **`UploadAuthenticationError` and `ArtifactAuthenticationError` tell a missing credential from a refused one**: their `problem` is `auth.missing_credential` when the client sent no API key and `auth.invalid_credential` only when it sent one, so an anonymous caller is told to supply a key rather than that its key is wrong. Both constructors take `credential_sent`, `True` by default.
- **`HostedProblemMembers` and `ProblemUserAction`**: `pipelex_sdk.error_models` reads the hosted problem document's members itself, as the standard's client no longer does, and `ProblemUserAction` is the type of `ApiResponseError.user_action`.

### Changed

- **`ApiResponseError.problem` is the standard's problem, and the decoded document is `problem_document` (Breaking)**: code that read a member off `err.problem` as a dict reads it off `err.problem_document`, and an `ApiResponseError` built by hand passes the document as `problem_document`; the error is no longer generic over its validation item, and its `user_action` is a `ProblemUserAction` rather than the `mthds` `UserAction`.
- **`RequestArgumentError`, `InputPreparationError` and `ArtifactOperationError` take an optional `problem`**: a caller raising one of them by hand may pass the standard's problem it states, such as `argument_invalid_problem(argument=..., reason=...)`, as a keyword; one built from a message alone, as before, carries a default problem stating its verdict: `client.argument_invalid` naming `arguments` for a `RequestArgumentError` and `inputs` for an `InputPreparationError`, with the reason `unspecified`, and `runtime.unexpected` for an `ArtifactOperationError`.
- **`upload_file`, `prepare_inputs` and `download_artifacts` read the client's `api_key` (Breaking)**: the protocols typing their client, `ArtifactCapableClient` among them, now declare the `api_key` property `PipelexAPIClient` has, read to word a refused credential, so a stand-in client passed to them, such as a test's fake, declares one too.
- **`ApiUnreachableError` is the standard's `ApiTransportError`**: a handler written against the standard's client catches it, and it carries `request_url` and the standard's reading of the failure, `client.unreachable`, `client.timeout` or `client.outcome_unknown`.
- **The validate verdict's types stand alone (Breaking)**: `PipelexValidationReport` and `PipelexInvalidReport` no longer subclass the standard's `ValidationReport` and `InvalidValidationReport`, which list problem items since protocol 2.0.0 while the hosted plane still sends `validation_errors`, and `ValidationErrorItem` no longer subclasses the standard's `ValidationDiagnostic`; every field they carried stays.
- **`error_verdict_of` reads an `mthds` error by its problem, and `problem_verdict` translates the standard's verdict**: the standard's client now carries its verdict on its problem, as `domain` and `retry`, so `error_verdict_of` reads an `mthds` error as that problem's verdict in this SDK's vocabulary rather than from the `error_domain` and `retryable` a runner sent: `input` and `method` read as `input`, `account` and `operator` as `config`, `runtime` as `runtime`, and only a `retry` of `yes` is retryable. `problem_verdict` in `pipelex_sdk.error_verdicts` applies the same mapping to any problem of the standard.
- **A `request_timeout_seconds` that is not a finite number of seconds is refused (Breaking)**: the standard's client now refuses a time limit that is not finite or is negative, and the constructor raises it as a `RequestArgumentError` carrying the standard's problem, where such a limit used to be accepted.
- **Requires `mthds` 0.22.1, the release that carries the problem document (Breaking)**: the exact pin moves from `mthds==0.22.0` to `mthds==0.22.1`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. `mthds` 0.22.1 makes every error it raises carry a problem coded from the MTHDS core error registry 8.0.0 while a method still travels as `mthds_contents`, the reading this SDK's errors and verdicts now follow; code of your own that calls `mthds`'s client directly follows `mthds`'s changelog, where `ClientNotConfiguredError` replaces `ClientAuthenticationError` and a validate verdict lists its faults in `errors`.

### Fixed

- **A body the protocol refuses as JSON is an answer the SDK cannot read**: a `2xx` body nested deeper than the protocol's limit, or holding `NaN`, `Infinity` or a number past the range of a double, raises the `ApiResponseError` of an answer the SDK cannot read instead of a bare `RecursionError` or a value holding a non-finite float, and a refusal whose body is such JSON carries no hosted member, as `@pipelex/sdk` reads both.
- **A base URL httpx cannot make a URL of is refused at construction**: a host holding a control character raises the `config` `RequestArgumentError` of a refused base URL when the client is built, as `@pipelex/sdk` refuses it, rather than failing every request.

## [v0.45.0] - 2026-10-16

### Changed

- **`Membership.role_in_org` reads the `runner` role, and any later role, open (Breaking)**: `OrgRole` gains `RUNNER`, and a role this SDK does not know reads as its raw `str` instead of failing the whole `list_memberships`, `create_organization` or `rename_organization` answer with `ApiResponseError`, so a `match` over a membership's role needs a branch for `OrgRole.RUNNER` and one for a plain string.
- **Requires `mthds` 0.22.0, the release that carries the method tree and reports MTHDS standard 7.0.0 and Protocol 1.0.0 (Breaking)**: the exact pin moves from `mthds==0.21.0` to `mthds==0.22.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. Nothing in `pipelex-sdk`'s own surface changes, and a run or a validation still sends an inline bundle as `mthds_contents`: the release's breaking changes sit in parts of `mthds` this client never uses, so code of your own that reads a `methods.lock` (whose entries now carry `digest` instead of `hash`), uses the package cache (now in a versioned layout) or checks a manifest's `mthds_version` (now evaluated against `7.0.0`) follows `mthds`'s changelog.

## [v0.44.0] - 2026-10-14

### Added

- **A run's progress, `get_run_progress`**: reads the run's progress snapshot on the hosted API's `GET /v1/runs/{id}/progress` and returns it as `RunProgress` (`pipelex_sdk.runs`): the run's `status` (`RunProgressStatus`), a `version` and an `assembled_at` to compare snapshots by, a one-line `summary`, the status read's `degradation` when the run reads degraded, and every invocation of a pipe in the run as a `ProgressInvocation`, named by its path, with its status (`ProgressInvocationStatus`), its times, a batch's counts (`ProgressBatch`), a condition's outcome (`ProgressCondition`) and the health annotations `attempts`, `last_failure` (`ProgressFailure`) and `degradation`, the last reusing `RunDegradation`. Both statuses are read open, a snapshot missing a member the freshness rule or a timeline leans on raises the `ApiResponseError` of an answer the SDK cannot read, any other member that does not fit its type reads `None`, and a server without the route raises `RunLifecycleUnavailableError` (`docs/run-results.md`).
- **`on_progress` on `WaitForResultOptions`**: given, each poll of `wait_for_result`, and of `start_and_wait` on the hosted path, that finds the run still running also reads the progress route and calls `on_progress` with the snapshot when it is fresher than the last one delivered, so a caller can show the run advancing while it waits. A failed progress read skips that poll's snapshot and never fails the wait, a server without the route is not asked again during the wait, the read is bounded by the time the wait has left so it never holds the wait past `timeout_seconds`, and without `on_progress` no progress request is made.
- **`is_fresher_run_progress`**: says whether a snapshot just read should replace the one held, by the platform's rule: a snapshot of the run still going never replaces one of the run ended, then the higher `version`, then at the same version the later `assembled_at`, compared as instants. `on_progress` delivers by it, and a caller reading the route itself keeps the fresher by it.

## [v0.43.0] - 2026-10-13

### Added

- **A method's saved examples**: `create_method_example`, `list_method_examples`, `iterate_method_examples`, `get_method_example`, `update_method_example`, `record_method_example_latest_run` and `delete_method_example` read and write the named sets of inputs saved on a method, on the hosted API's `/v1/methods/{id}/examples` routes, with the `MethodExample` and `MethodExamplePage` models; the fields of the writes are keyword-only arguments. An edit of the inputs raises `input_revision` and clears `latest_run_id`; the list is paged oldest first, and `iterate_method_examples` follows its cursor through the loop the other iterators share. An example id that is empty, `.` or `..`, a create whose `name` or `inputs` is `None` or whose `run_id` is given but empty, an edit naming neither `name` nor `inputs`, and a latest-run write without a run id or a positive integer revision raise `RequestArgumentError` before any request, and a method id `iterate_method_examples` cannot take raises it at the call itself. `MethodExample` reads its fields strictly, as `@pipelex/sdk` checks them: `latest_run_id` is required, `None` when there is no latest run, no field is coerced from another type (an `input_revision` of `"2"`, `True` or `2.0` is no revision), and `input_revision` lies within 2^53 - 1 either way, so an example breaking a field raises the `ApiResponseError` of an answer the SDK cannot read, as `@pipelex/sdk` refuses it.
- **The latest-run verdict**: `record_method_example_latest_run` records a run against the revision whose inputs it used and answers a `MethodExampleLatestRunResult` discriminated on `outcome` (`MethodExampleLatestRunOutcome`), `MethodExampleLatestRunRecorded` or `MethodExampleLatestRunStale`, each carrying the `example` as it stands, so a run that outlasted an edit of the inputs is a verdict to branch on rather than a raised error; an answer off the union raises the `ApiResponseError` of an answer the SDK cannot read.

### Changed

- **`next_cursor` is required on every page model (Breaking)**: `MethodPage`, `MethodVersionPage` and `RunPage` declared `next_cursor: str | None = None`, so a page answer without the key read as the last page and `iterate_methods` and `iterate_runs` stopped early without a word, where `@pipelex/sdk` refuses such a page. The field is now `str | None` with no default, on the new `MethodExamplePage` too: the platform always sends it, and a page without it raises the `ApiResponseError` of an answer the SDK cannot read. Code that builds a page model by hand passes `next_cursor` explicitly.

### Fixed

- **An id a route puts in its path is refused when the URL would resolve it**: a method id given to `get_method`, `write_draft`, `rename_method`, `publish_method`, `list_method_versions`, `get_method_version` or `delete_method`, a run id given to `get_run_status`, `get_run_result`, `get_run_detail` or `update_run`, an organization id given to `rename_organization` and an API key id given to `revoke_pipelex_api_key` or `rotate_pipelex_api_key` that is empty, `.` or `..` now raises `RequestArgumentError` before any request, as does one that is not a `str` and one holding a lone surrogate, for which `quote` raised a bare `UnicodeEncodeError`. `quote` leaves the dot alone, so `.` and `..` reached the URL as dot segments, which httpx resolves before the request leaves: `get_run_detail("..")` sent `GET /v1`, `delete_method(".")` sent `DELETE /v1/methods`, and an empty id addressed the route above it, `get_run_detail("")` sending `GET /v1/runs/`. Every one of these ids now goes through one guard, whose refusal names what it got: `got None.` for a `None` id, and the type's name for any other value that is not a `str`.

## [v0.42.0] - 2026-10-13

### Added

- **An idempotency key on a run start**: `start` and `start_and_wait` take the keyword argument `idempotency_key: str | None`, sent as the `Idempotency-Key` header of `POST /v1/start` and never in the body, and with no key there is no header. The hosted API binds the key to the run it starts and answers the same start sent again under it with that run, so a caller whose start failed with `run_may_have_started` recovers the run by sending the same start again under the same key instead of risking a second run. A key that is not 1 to 255 visible ASCII characters raises `RequestArgumentError` before anything is sent, the blocking `execute` fallback of `start_and_wait` sends none, and a bare runner ignores it (`docs/errors.md`).
- **`IdempotencyErrorCode`**: the enum naming the code `idempotency_key_in_use`, which the hosted API sends on a `409` when an earlier start under the same key is still being handled.

### Changed

- **The fallback verdict of a `409` with the code `idempotency_key_in_use`**: it is `runtime` and retryable, since the earlier request releases the key by finishing; every other `409` the table does not name stays `input` and not retryable.

## [v0.41.0] - 2026-10-13

### Added

- **The methods list's publish state and `published` filter**: `MethodSummary` carries `latest_version`, `latest_published` (a `MethodVersionSummary`) and `draft_digest`, each defaulting to `None`, `draft_digest` being `None` on a row that never stored one until its next draft write, so a list tells a never-published method, one whose draft matches its latest version and one whose draft is ahead apart without reading each method. `list_methods` and `iterate_methods` take `published: bool | None`, sent as `published=true` or `published=false` only when given.
- **The run history's `created_by` and `status` filters**: `list_runs` and `iterate_runs` take `created_by: Literal["me"] | None`, sent as `created_by=me`, which keeps the caller's own runs, and `status: Sequence[RunStatus] | None`, sent as one repeated `status=` parameter per status in the enum's order, which keeps the runs in any of them; an empty `status` or a name that is no `RunStatus` raises `RequestArgumentError` before any request, and a bare `str` raises `TypeError`. Under these filters, as under `q` and `published` on the methods list, a page can come back empty and still carry a `next_cursor`, and only a `None` cursor ends the list.

### Changed

- **`iterate_runs` follows the cursor through an empty page**: it stopped at the first empty page, which under the new filters is not the end of the history, and now runs the same loop as `iterate_methods`, following the cursor until it is `None` or stops advancing and raising `PagingNotTerminatingError` past the same page ceiling.

## [v0.40.0] - 2026-10-12

### Changed

- **`InvalidInputValueError` names the input (Breaking)**: the error carries `input_name` and `input_path`, as `UploadNotAllowedError` does, and its constructor takes them as required keyword arguments, `InvalidInputValueError(message, input_name=…, input_path=…)`. Its message names the position and describes the value by its kind (`Input "dossier.attachments[1]" holds a number, which no file input takes: …`), a malformed `data:` URL's message no longer quotes the URL, and under `allow_uploads=False` the message offers only the two forms that pass, an `http(s)` URL or a `pipelex-storage://` reference.

### Fixed

- **`pipelex-sdk run --inputs-template` and `pipelex-sdk script` name a malformed input form**: a pipe I/O answer with an input-form entry the client refuses prints `Error: the API's pipe I/O answer describes the pipe it selected with a malformed input form.`, and one that names no pipe or carries no input form prints `Error: the API's pipe I/O answer does not describe the pipe it selected.`, as `@pipelex/sdk`'s command does, where both printed that the answer said neither that the method loads nor why it does not.

## [v0.39.0] - 2026-10-12

### Added

- **`run_may_have_started` and `run_may_have_started_of`**: every SDK error carries `run_may_have_started`, `True` when a failed `start` or blocking `execute`, the ones `start_and_wait` sends included, may have created a run whose id never reached the caller, and `False` otherwise; `pipelex_sdk.error_verdicts.run_may_have_started_of` reads it from anything an `except` holds. It is `True` for an answer the SDK could not read, a `408`, every `5xx` but a `501` and the platform's `503` coded `pipeline_start_unavailable`, a transport failure that does not prove the request never left, and `PipelineExecuteTimeoutError`, whatever the timing (`docs/errors.md`).
- **`RunRead.degradation` and `DegradationReason`**: `get_run_status` types the `degradation` the platform sends with `degraded`, as `RunDegradation` (`reason`, `message`, `failed_attempts`, `failing_since`, `ends_at`) in `pipelex_sdk.runs`, read leniently so a malformed one never fails the poll. `degraded` no longer means only that the platform could not reach the workflow engine (`STATUS_UNAVAILABLE`): `WORKFLOW_TASK_FAILING` means the run is stuck and the platform ends it `FAILED` at `ends_at`, so code that branches on `degraded` now reads `degradation.reason` as well (`docs/run-results.md`).
- **`request_id` on a run**: `RunRead.request_id` and `RunDetail.request_id` type the id of the request that started the run, the one to quote to support.
- **`prepare_inputs` without uploads**: `allow_uploads=False` makes `prepare_inputs` refuse every value at a file input that would need an upload — a local path (a `str` or a `Path`), a `data:` URL, `bytes` — with the new `UploadNotAllowedError`, which names the input (`input_name`), where inside it the value sits (`input_path`, such as `dossier.attachments[1]`) and what it is (`value_kind`, an `UploadNotAllowedKind`), before anything is read from disk, decoded or uploaded; `http(s)` URLs and `pipelex-storage://` references pass through as before. A server preparing inputs on a caller's behalf uses it to never read a file of its own because the caller named it (`docs/input-preparation.md`).

### Changed

- **A run that may have started is not retryable (Breaking)**: on an error whose `run_may_have_started` is `True`, `retryable` is `False`, whatever the problem document sent and whatever the status says, so a caller that retries on `retryable` alone no longer starts a second paid run; `error_domain` is unchanged and the server's members stay on `problem`. A `start` or `execute` answered with a `500`, a `502`, an uncoded `503`, a `504` or a `408`, or cut off once the request had left, was retryable and no longer is.
- **The command's "a run may have started" line follows the SDK**: `pipelex-sdk run` prints it when the failed request's error says `run_may_have_started`, so it now prints it for a `500`, a `503` without the platform's `pipeline_start_unavailable` code however soon it came, and a `408`, and no longer times the start itself.
- **A failed run's report is documented as the platform's STRICT projection**: the docstrings of `RunErrorReport`, `ProviderErrorMetadata`, `RunFailedError`, the run records' `error` and `RunDegradation.message`, with `docs/run-results.md`, `docs/architecture.md` and the README, now say what the hosted platform serves, where they said it served the runner's VERBOSE report: `message` and `user_action` are the author's only when `caller_facing_message` is `True` and the placeholder `An internal error occurred.` otherwise, `provider_metadata` keeps only `status_code` and `retry_after_seconds`, `model`, `provider` and `migration` are `None`, and a `WORKFLOW_TASK_FAILING` degradation's `message` does not quote the worker's failure. They also say that a cancelled, terminated or timed-out run holds a report when a completion callback carried one, and a timed-out run otherwise the platform's timeout report; the models are unchanged.

### Fixed

- **An acknowledgement that names no run is an answer the SDK could not read**: an `execute` `202` whose body is not JSON, or does not carry a non-empty string `pipeline_run_id`, raises an `ApiResponseError`, `runtime`, not retryable and `run_may_have_started`, where it raised a retryable `RunStillRunningError` with an empty `run_id`, and a `start` acknowledgement whose `pipeline_run_id` is empty raises the same error, where it was returned naming no run, as `@pipelex/sdk` now does too.

## [v0.38.0] - 2026-10-10

### Changed

- **Requires `mthds` 0.21.0, the release that reports MTHDS standard 5.0.0 (Breaking)**: the exact pin moves from `mthds==0.20.0` to `mthds==0.21.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. The release's one behavioural change is `MTHDS_STANDARD_VERSION` going from `4.0.0` to `5.0.0`, which this client never reads, so nothing in `pipelex-sdk`'s own surface changes and `PROTOCOL_VERSION` stays where it was. Code of your own that checks a manifest's `mthds_version` with `mthds` now evaluates it against `5.0.0`, where a constraint of `^4.0.0`, `~4.0.0`, `4.*` or exactly `4.0.0` no longer passes.

## [v0.37.0] - 2026-10-09

### Changed

- **Requires `mthds` 0.20.0, the release that reports MTHDS standard 4.0.0 (Breaking)**: the exact pin moves from `mthds==0.19.0` to `mthds==0.20.0`, so every environment holding this `pipelex-sdk` installs exactly that `mthds`, and a project that also pins `mthds` itself has to move with it. The release's one behavioural change is `MTHDS_STANDARD_VERSION` going from `3.0.0` to `4.0.0`, which this client never reads, so nothing in `pipelex-sdk`'s own surface changes and `PROTOCOL_VERSION` stays where it was. Code of your own that checks a manifest's `mthds_version` with `mthds` now evaluates it against `4.0.0`, where a constraint of `^3.0.0`, `~3.0.0` or exactly `3.0.0` no longer passes.
- **The `pipelex-sdk` command names `~/.pipelex/.env`**: its help and its missing-key error say that the key `pipelex login` saves in `~/.pipelex/.env`, or under `PIPELEX_HOME` when that is set, is not read, and how to load it into the shell, `set -a; . "${PIPELEX_HOME:-$HOME/.pipelex}/.env"; set +a`. The README and `docs/architecture.md` say the same of the client, and give the other way in when `pipelex` is installed, importing `pipelex.system.environment` first.

## [v0.36.0] - 2026-10-09

### Added

- **A verdict on every error**: every class `pipelex_sdk.errors` defines now carries `retryable`, whether asking again can succeed, and `error_domain`, who can fix the failure (`input`, `config` or `runtime`), both always decided and the same, class for class, as `@pipelex/sdk`'s. The new `pipelex_sdk.error_verdicts` module holds `ErrorDomain`, the `ErrorVerdict` pair, `error_verdict_of`, which reads the pair off anything an `except` holds and returns `None` for an error that carries none, and `fallback_verdict`, the table a refused request falls back to. See `docs/errors.md`.
- **`PipelexRequestError` and `RequestArgumentError`**: every error raised over a request derives from the new `PipelexRequestError`, itself a `PipelineRequestError`, and an argument the client refuses before sending anything raises `RequestArgumentError`, `input` and not retryable, or `config` for a base URL that is not host-only. `InputPreparationError`, `ArtifactOperationError` and `FieldNotIncludedError` take an optional `verdict`, so a subclass of your own can declare another.
- **Codes on upload failures**: `RejectedAssetError` and `UploadTransportError` carry a `code` from the closed vocabularies `RejectedAssetCode` and `UploadTransportCode`, shared with `@pipelex/sdk`; `upload_file` sets `too_large` on a `413`, and `timeout`, `unreachable`, `server_error` or `unexpected` on a transport failure, whose verdict is the one of the client error it wraps, so a `402` plan limit is `config` and not retryable.
- **`ABORT_TIMEOUT_CODE`**: the `ApiUnreachableError.code` of the client's own request timeout is public, as `pipelex_sdk.errors.ABORT_TIMEOUT_CODE`.

### Changed

- **`ApiResponseError` decides its verdict (Breaking)**: `retryable` and `error_domain` are no longer `None` when the server sent no valid member: each is the server's member when it is valid, and otherwise read from the status, the platform `code` and whether the body names what it refused, a sent `input` or `config` domain without `retryable` being not retryable. What the server sent stays on `problem`.
- **Refused arguments raise `RequestArgumentError` (Breaking)**: the refusals `execute`, `start`, `validate`, `validate_files`, the run reads, the method routes, `publish_method`, `get_method_version`, `parse_method_selector` and the constructor made with a bare `PipelineRequestError`, and those the inherited protocol client makes (nothing to run, a protocol arg in `extra`), now raise `RequestArgumentError`, still a `PipelineRequestError`; the standard client's error is kept as `__cause__`.
- **`health` raises `ApiResponseError` (Breaking)**: a non-2xx `health` answer raises `ApiResponseError` naming `/health`, with its problem members and verdict, where it raised a bare `PipelineRequestError`, as `@pipelex/sdk`'s `health` does.
- **`RunStillRunningError` is this SDK's own (Breaking)**: `execute`'s `202` degrade and `download_artifacts` raise `pipelex_sdk.errors.RunStillRunningError`, which subclasses `mthds`'s class of the same name and carries a verdict, where `pipelex_sdk.errors` re-exported `mthds`'s.
- **An answer the SDK cannot read raises `ApiResponseError` (Breaking)**: a `2xx` whose body is not UTF-8 or not JSON, an empty one where the route answers JSON, or JSON that is not what the route answers, such as a publish result naming no known `outcome`, an `upload` answer with no non-empty `uri` or run results whose artifacts drift from the pinned `mthds`, raises on every route an `ApiResponseError` carrying the `2xx` status, `runtime` and not retryable, with the `json.JSONDecodeError`, `UnicodeDecodeError` or pydantic `ValidationError` as `__cause__`, where those escaped bare; `upload_file` wraps it as an `UploadTransportError` with code `unexpected`, as `@pipelex/sdk` does. Its message names what could not be read in `@pipelex/sdk`'s words, `a body that is not an object` for JSON such as `null` or a list where the route answers an object.
- **The command names what it could not read**: under an answer the SDK could not read, the `pipelex-sdk` command prints `Error: the API's answer could not be read (status <n>).`, then a `Reason:` line that is the SDK's message, naming the route and what could not be read (`API POST /v1/start answered 202 with a body that is not JSON`), where it printed the first line of the parser's error, so it says what the JavaScript command says.

### Fixed

- **An unknown artifact name is refused**: `get_run_result`, `wait_for_result` and `start_and_wait` raise `RequestArgumentError` before any request for an `artifacts` selection naming something that is no `RunArtifact`, such as a misspelt plain string, where they dropped it and sent a narrower selection or an empty one, as `@pipelex/sdk` refuses it. A bare `str` given as the selection, a single `RunArtifact` included, raises `TypeError` before any request, as `@pipelex/sdk` throws one for a value that is not an array, where its characters were read as names.

## [v0.35.1] - 2026-10-08

### Changed

- **A suffixed `method_id` beside inline `mthds_contents` is refused locally**: `execute`, `start` and `start_and_wait` raise a `PipelineRequestError` before the run request is sent for a `method_id` carrying a version suffix (`mt_…@3`, `mt_…@draft`) beside `mthds_contents`, where the id is run-history linkage and the platform answers a `422`. Send the bare id, or drop the inline source to run the version the selector names.

### Fixed

- **The method and error docs match the platform's contract**: `list_method_versions` says a `limit` outside 1 to 100 is a `422` rather than capped; `write_draft` and `create_method` say their `413` comes for a method that would leave no room for a publish, below the store's item limit; `validate`'s `method_id` says the platform injects the `.mthds` files of the version the selector names; and `ApiResponseError`, the README and `docs/architecture.md` say a client of the platform may branch on `code`, which reads the same answer as `type_uri` there, while a problem the platform relays from the runner carries no `code`.

## [v0.35.0] - 2026-10-08

### Added

- **The `pipelex-sdk` command reads a catalog id's version suffix**: `run --method` and `script --method` take `mt_…@<n>` and `mt_…@draft` beside a bare `mt_…` and send the suffix whole, and a suffix that is neither a positive number without a leading zero nor `draft`, or a number past 2^53 − 1, is a usage error made before any request, as `parse_method_selector` reads it, so both commands answer the same value with the same line. `script` reads the method's name by its bare id and keeps the suffix in the script it writes. `docs/cli.md` describes it.
- **Publishing a saved method: `publish_method`, `list_method_versions` and `get_method_version`**: `publish_method(method_id, expected_draft_updated_at=…)` publishes the draft the caller last saw as the method's next immutable version, refusing a token that is not a `str` with a `PipelineRequestError` before anything is sent, and answers a `MethodPublishResult` discriminated on `outcome`: `MethodPublished` with the new version, `MethodPublishUnchanged` when the draft's digest equals the latest version's, or `MethodPublishRefused` with a `reason`, a `message` and the runner's validation verdict. `list_method_versions` pages a method's versions newest first and `get_method_version` reads one with its sources. `docs/architecture.md` describes the model.
- **`parse_method_selector`**: `pipelex_sdk.method_selector` splits a method selector, `mt_…`, `mt_…@<n>` or `mt_…@draft`, into its bare id and the version it names (an `int`, `"draft"` or `None` for the latest published version), and refuses a malformed suffix, or a value that is not a `str` at all, with a `PipelineRequestError` before anything is sent, for a caller that reads by its bare id the method a pinned id names.
- **Which version a run ran**: every run record (`RunPublic`, `RunRead`, `PipelineRun`, `RunDetail`, `RunHistoryItem`) carries `method_version`, an `int`, `"draft"` or `None` for an inline source, and `source_digest`, the digest of what ran; the start acknowledgement `PipelexRunResultStart` and the blocking `PipelexExecuteResult` carry `method_version` for a `method_id` run. Both default to `None`, so a platform that does not record them yet still parses. `list_runs` and `iterate_runs` take the bare id, under which the history lists the runs of every version and of the draft together.
- **`MethodErrorCode`**: a `StrEnum` in `pipelex_sdk.errors` naming the platform codes a method caller branches on in `ApiResponseError.code`: `method_update_conflict`, `method_being_deleted`, and the new `method_not_published`, a bare id of a method never published, and `method_version_not_found`, a version the method never published.

### Changed

- **A saved method has a draft and published versions, and `update_method` is replaced by `write_draft` and `rename_method` (Breaking)**: the whole-method `PUT` is gone. `write_draft(method_id, MethodDraftInput(mthds=…, python=…, input_data=…, expected_updated_at=…))` replaces the draft without validating it, sending only the fields set, and with `expected_updated_at` refuses a draft that moved since with a `409` `method_update_conflict`, writing nothing; `rename_method(method_id, name)` changes the name alone. `MethodData` gains the required `draft_digest`, `latest_version` and `latest_published`, its `updated_at` is the draft's token, moved by a draft write only, and `MethodWriteInput` is the create payload alone. A bare `method_id` on a run or tooling route now runs the latest published version, and the method calls take a bare id, refusing a suffixed one with a `PipelineRequestError` before anything is sent.
- **The script `pipelex-sdk script` writes**: its line now runs `exec uvx --quiet pipelex-sdk@X.Y.Z run …`, so the script's stderr carries the command's own lines without the download and install lines uv prints wherever its cache starts empty; uv's errors still print, and a first run on a cold machine now waits without a word while uv fetches Python and the packages. A script written before keeps its line, and takes the same quiet by adding `--quiet` after `uvx`.

## [v0.34.1] - 2026-10-08

### Added

- **`check_model_reference`**: `client.check_model_reference(reference, category=...)` asks the runner whether one model reference resolves, as what kind and to which model (`GET /v1/models/check`, served by `pipelex-api` from pipelex 0.78.0 and on the hosted API), and returns the typed `ModelReferenceVerdict` from the new `pipelex_sdk.model_reference_models`, one arm per reference kind so that narrowing it types its `matches`; a reference that resolves nowhere is a `NOT_FOUND` verdict carrying the names the caller may have meant, and one the runner cannot read raises `ApiResponseError` whose `error_type` is `InvalidModelReference` or `InvalidModelCategory`. `docs/architecture.md` describes it.

## [v0.34.0] - 2026-10-08

### Highlights

**A method runs from the shell, with no project around it.** `uvx pipelex-sdk run` runs a method on the hosted API through the SDK's durable run lifecycle and prints its main output as JSON, and `uvx pipelex-sdk script` writes a shell script that runs it with this version pinned. `@pipelex/sdk` on npm ships the same command, and both are held to one recorded table of cases. **Every route now reports a missing answer the same way**: a request that gets no answer raises `ApiUnreachableError`, whose `code` tells a read or write timeout from a failure to connect.

### Added

- **`is_gateway_cut_off`**: the rule the blocking `execute` applies to tell the hosted gateway's ~30-second cut-off from a refusal is now public, as `pipelex_sdk.client.is_gateway_cut_off(exc, elapsed_seconds)`: a `503` or `504` answer, or the client's own read or write timeout (`ABORT_TIMEOUT`), at least ~28 seconds after the request was sent. A caller timing its own start, from `start_and_wait`'s `on_starting` for one, reads it to learn that a start the gateway gave up on may still create the run, as the `pipelex-sdk` command does. `docs/architecture.md` describes it.
- **The `pipelex-sdk` command**: the package now declares a console script, so `uvx pipelex-sdk run --method <address | mt_id | bundle> --inputs inputs.json` runs a method on the hosted API through the SDK's durable run lifecycle and prints its main output as JSON on stdout, the run id, each uploaded file and every error going to stderr; `--inputs-template` prints the object `--inputs` takes; Ctrl-C leaves the run going and names it, and a failure that leaves a run going, or possibly created, says so. `uvx pipelex-sdk script --method <address | mt_id>` checks the method and writes a shell script that runs it with this SDK's version pinned (`exec uvx pipelex-sdk@X.Y.Z run …`). The key comes from `PIPELEX_API_KEY` only and no `.env` file is read. The command adds no dependency, and nothing in the library imports it. It is the twin of `@pipelex/sdk`'s command of the same name, which it shares no code with: both run every case of one recorded table, `tests/fixtures/cli-cases.json`, so they take the same flags and print the same lines. `docs/cli.md` describes it, and `make test-package` runs the built wheel's command through `uvx` in CI.
- **`InvalidInputValueError` and `MethodLoadError`**: `prepare_inputs` now tells the inputs' own mistakes from a method that does not load by class. A `data:` URL at a file input that does not decode, and a value of a type no file input takes, raise `InvalidInputValueError`, where they raised a plain `InputPreparationError`; a pipe I/O answer saying the method does not load (`is_valid: false`) raises `MethodLoadError`, carrying the answer's `validation_errors` and its own message as `server_message`, where only the first item's message reached the caller, inside the error's sentence. Both derive from `InputPreparationError` and keep their messages, so an `except` on the base is unchanged. They are the twins of `@pipelex/sdk`'s classes of the same names; `docs/input-preparation.md` lists each preparation failure.
- **`filename` and `status` on upload failures**: `UnsupportedUploadCapabilityError`, `UploadAuthenticationError` and `UploadTransportError` now carry `filename`, the file `upload_file` was sending, as `RejectedAssetError` already did, and `UploadTransportError` carries the answer's `status` when one came back, so a caller preparing several files says which one failed without parsing the message. They are the twins of `@pipelex/sdk`'s fields; `docs/input-preparation.md` lists them.
- **`on_started` and `on_starting` on `start_and_wait`**: `on_started` takes a callable that is called once with the start acknowledgement, a `PipelexRunResultStart`, as soon as the durable run exists and before the first poll, so a caller that waits through `start_and_wait` holds the run's id while it waits, to show it, log it or resume the run by it after cancelling the wait; it is never called on the blocking path, which has no run id to give. `on_starting` takes a callable with no argument, called right before each request that may create a run is sent, the start or the blocking execute, so a caller that stops waiting before then knows that no run was started. An exception either raises propagates before the next request. They are the twins of `@pipelex/sdk`'s `onStarted` and `onStarting`; `docs/run-results.md` describes them.

### Changed

- **A connection or pool timeout keeps its own code (Breaking)**: `ApiUnreachableError.code` is `ABORT_TIMEOUT` only for a read or write timeout, a request that reached the API and outlasted its time limit; a timeout while connecting, or while waiting for a pooled connection, now carries `ConnectTimeout` or `PoolTimeout`, where every timeout carried `ABORT_TIMEOUT`, and a blocking `execute` that could not connect is no longer taken for one the gateway cut off. A caller that branched on `ABORT_TIMEOUT` for every timeout branches on the httpx names too.
- **`pipe_io` sends only what a request sets**: the body of `POST /v1/pipe-io` now leaves out every field at its default as well as every `None`, so the route gets what `@pipelex/sdk` sends for the same call and applies the same defaults.

### Fixed

- **`execute`, `start`, `validate`, `models` and `version` raise `ApiUnreachableError` when no answer comes back (Breaking)**: a refused connection, a DNS failure, a TLS failure or a timeout on the protocol routes the client inherits from `mthds` escaped as httpx's own exception, outside `PipelineRequestError`, while the run reads and the product routes already raised `ApiUnreachableError`. Every route now raises it, `start_and_wait` included, so a caller that caught `httpx.TransportError` or `httpx.TimeoutException` from these routes catches `ApiUnreachableError` and reads its `code` (`ABORT_TIMEOUT` for a read or write timeout, the httpx failure's name otherwise). A blocking `execute` cut off by a timeout after about 28 seconds still raises `PipelineExecuteTimeoutError`, whose cause is now that `ApiUnreachableError`. A body httpx cannot decode, such as a broken gzip stream, raises it too, with the code `DecodingError`, where httpx's `DecodingError` escaped, as `@pipelex/sdk` reports one (`Z_DATA_ERROR`).
- **A refused base URL is no longer echoed whole**: the `PipelineRequestError` the constructor raises for a base URL that is not host-only quoted the value verbatim, so the credentials, the path, its `;` parameters or the query token the rule exists to keep out reached logs and any page that shows an error's message. The refusal now shows the scheme and the host alone and names the parts beyond them without their text (`Invalid API base URL "https://api.example.com" with credentials and a query (not shown): it must be host-only …`), and a value that is not an http or https URL is not shown at all, word for word as `@pipelex/sdk` refuses it.
- **`InvalidLocalSourceError` names the system's error code**: a local file that input preparation cannot read is now reported as `Local file cannot be read: "<path>" (ENOENT).`, naming the code (`ENOENT`, `EACCES`, …) where it named the Python exception class, as `@pipelex/sdk` reports it.
- **The version handshake and a plain start no longer wait as long as a blocking run**: `version()`, the handshake of `start_and_wait`, and a `start` sending neither a bundle nor a `method_ref` waited `request_timeout_seconds` for an answer, the blocking execute's ceiling by default; they now have `request_timeout_seconds` capped at the poll's per-request limit, the hosted gateway's own cut-off, so a caller who set a shorter limit to fail fast keeps it, while a start carrying a bundle, inline as `mthds_contents` or as `files` or `bundle_b64`, or a `method_ref`, which the server resolves before it answers, keeps `request_timeout_seconds`. A handshake that gets no answer now raises its `ApiUnreachableError` at once, sends no start and caches nothing, so the next call asks again, where it was taken for a hosted API for the client's lifetime; one answered with a body that is not JSON or not UTF-8, such as a gateway's HTML page, which escaped as `json.JSONDecodeError` or `UnicodeDecodeError` and sent no start, is now taken for a hosted API, as an error status, a body that is no version and a body that does not decode already were, and as `@pipelex/sdk` takes them.
- **A cancelled `start_and_wait` or `upload_file` sends nothing more**: a task cancelled while the version handshake's answer was read could go on to send the start or the blocking execute, and one cancelled while `upload_file` read and encoded a file could go on to upload it; each now raises `asyncio.CancelledError` before that request, as `@pipelex/sdk` stops on an aborted `signal`.
- **`typing-extensions` 4.4.0 or later**: the package imports `typing_extensions.override`, which first shipped in 4.4.0, yet declared `typing-extensions>=4.0.0`, so an environment holding an older release failed at import. It now requires 4.4.0 or later.
- **`wait_for_result` stops when its task is cancelled, on Python 3.11 too**: on Python 3.11, cancelling the task awaiting `wait_for_result` or `start_and_wait` in the loop step where a poll answered was swallowed, and the wait polled on until the run ended or `timeout_seconds` ran out. It now raises `asyncio.CancelledError` on every supported Python version, so an `asyncio.timeout` around the wait, a cancelled request handler or Ctrl-C under `asyncio.run` stops it.

## [v0.31.0] - 2026-10-05

### Changed

- **A stuff's `concept` is its ref string, on `mthds` 0.19.0 (Breaking)**: `pipelex-sdk` now pins `mthds==0.19.0`, moved from `==0.18.0`, the release that narrows `DictStuffAbstract.concept` back to `str` and removes `DictConcept`. `RunResults.working_memory` (a `DictWorkingMemoryAbstract`) and the blocking `execute` result (a `DictRunResultExecute`) inherit that narrowing, so a working memory whose stuff carries the concept object instead of its ref string now fails validation; code that read `stuff.concept.code` reads the ref string from `stuff.concept`. The pin also matches the one `pipelex` holds, so the two packages install together again.

## [v0.30.0] - 2026-10-04

### Changed

- **`models()` reads a deck carrying a `judgment` model, on `mthds` 0.18.0 (Breaking)**: `pipelex-sdk` now pins `mthds==0.18.0`, the MTHDS Protocol 0.7.0 release, where `mthds` 0.17.0 failed the whole `models()` call with a `ValidationError` on a single `judgment` entry. A `judgment` entry reads as `ModelCategory.JUDGMENT` and `models(ModelCategory.JUDGMENT)` lists the models a `PipeJudge` names, while an entry whose category this version does not define keeps its raw string, since `ModelInfo.type` is now `ModelCategory | str | None`; code that treats `type` as a `ModelCategory` handles the `str` case too.

## [v0.29.0] - 2026-10-02

### Changed

- **Version 0.29.0, shared with `@pipelex/sdk`**: `pipelex-sdk` is now developed and released from the `python/` directory of `Pipelex/pipelex-sdk`, together with the TypeScript SDK `@pipelex/sdk`, the starter templates and `@pipelex/create-method-app`, under one version number, so its number jumped from 0.16.0 to 0.29.0 for that reason alone, and its later versions may skip numbers. When both SDKs ship in the same release they carry the same number, which says they cover the same API. The jump changes no API.
- **The project's links on PyPI**: the repository and documentation links now point at the `python/` directory of `Pipelex/pipelex-sdk`, where the SDK's source lives, the changelog link at `python/CHANGELOG.md` there, and a new `Issues` link at that repository's issues.

## [v0.16.0] - 2026-10-01

### Added

- **`pipe_io()`, a method's inputs and outputs in one call**: `PipelexAPIClient.pipe_io(PipeIORequest(...))` calls `POST /v1/pipe-io` and returns, with no dry run, the selected pipe's `pipe_io_contracts`, `input_form` and `output_form` typed from `mthds.protocol`, beside the resolved `pipe_ref`, the method's `default_pipe_ref`, `pending_signatures` and `is_runnable` (`PipeIOValidReport`, or the `CrateInvalidReport` verdict). It takes `files`, `method_ref` or `method_id` like `resolve`, plus `pipe_ref`, `all_pipes` (every pipe instead of one) and `include_files` (echo the closure's `.mthds` files); a refused selection raises `ApiResponseError`.

### Changed

- **`prepare_inputs` reads its signature from `POST /v1/pipe-io`, which selects the pipe (Breaking)**: it needs an API that serves the route and raises `ApiResponseError` against one that does not. The pipe is the server's choice — your `pipe_ref`, else a package manifest's `main_pipe`, else the closure's single `main_pipe` declaration — so a method declaring no entry pipe or several now needs `pipe_ref` even when it has a single pipe, and a package naming its entry pipe in its manifest alone no longer does. A `pipe_ref` naming a dependency package's pipe (`alias->domain.pipe_code`) is refused before any request, as a bare one already was. A selection the API refuses with the runner's entry-lookup `error_type` (`pipelex-api` v0.33.1 and later) raises `InputPreparationError` with the server's reason. The route runs no dry run, so a method whose dry run fails still prepares, but it refuses an address-based cross-package dependency that `validate` loaded, so a closure carrying one no longer prepares.

## [v0.15.0] - 2026-10-01

### Added

- **Reading only some of a run's artifacts**: `get_run_result`, `wait_for_result` and `start_and_wait` take `artifacts=`, a sequence of the new `RunArtifact` enum, sent as one comma-separated `?artifacts=` parameter so the hosted API reads and re-signs only those artifacts; `None` still reads them all, and an empty selection raises `PipelineRequestError` before any request. `RunResults.carries(artifact)` tells an artifact the read did not ask for (absent) from one it asked for that was never written (`None`), and `download_artifacts` by `run_id` now asks only for the artifact its scope walks. See `docs/run-results.md`.

### Changed

- **Run-list rows are `RunHistoryItem` (Breaking)**: `list_runs` and `iterate_runs` yield `RunHistoryItem` rows carrying only `pipeline_run_id`, `status`, `created_at`, `finished_at`, `pipe_code` and `error`, which is all the hosted API now sends on `GET /v1/runs`; read `org_id`, `created_by_user_id`, `method_id`, `workflow_id` and `result_url` from `get_run_detail` instead. `PipelineRun` stays as the whole record and the base of `RunDetail`.
- **`RunResults.main_stuff` is optional (Breaking)**: it defaults to `None` so a selection without `MAIN_STUFF` parses; a read that asks for the main stuff (no selection, or one naming it) still raises `MissingMainStuffError` when a completed run delivers none.

### Removed

- **`PipeStatus` and `PipelineRun.pipe_statuses` (Breaking)**: the hosted API never sent a per-pipe status map on a run record, so the field and its enum are gone.

## [v0.14.0] - 2026-09-27

### Changed

- **Every route raises `ApiResponseError`, and a refused run says why (Breaking)**: the protocol routes (`execute`, `start`, `validate`, `models`, `version`), the run status and results reads and `start_and_wait` raise `ApiResponseError` on a non-2xx answer instead of `httpx.HTTPStatusError`, so a method the plane refuses to run raises an error whose message gives the reason and, on its own line, the next step (`Next step: …`), and whose `validation_errors[0].pipe_code` names the failing pipe. A caller that caught `httpx.HTTPStatusError` catches `ApiResponseError` and reads `exc.status`, `exc.headers` and `exc.request_url` where it read `exc.response.status_code`, `exc.response.headers` and `exc.request.url`; the gateway-timeout translation of `execute` and the bare-runner `404` translation of `start` are unchanged.
- **`ApiResponseError` is `mthds`'s own error narrowed (Breaking)**: `pipelex_sdk.errors.ApiResponseError` now subclasses `mthds.runners.api.exceptions.ApiResponseError[ValidationErrorItem]`, adding `code`, `error_category` and `errors`, so `except mthds.runners.api.exceptions.ApiResponseError` catches it too. It gains `instance`, `headers` and `request_url`; its message is the base's (`API <METHOD> /v1/<endpoint> failed (<status>): <reason>`, the reason falling back from `detail` to `title` to the raw body to the status text); its `user_action` is the `mthds` `UserAction`, kept only when the answer carries a string `kind` and a non-empty `detail`, so one missing either now reads as `None`; and an empty `code` or `error_category` reads as `None`.
- **Requires `mthds` 0.17.0 (Breaking)**: the exact pin moves from 0.16.0 to the release that adds the typed `ApiResponseError` this client builds on.

### Fixed

- **A runner's 404 on `start` is no longer read as a missing run store**: a 404 carrying the runner's `error_type` — a `method_ref` whose package does not exist, relayed by the hosted API without a platform `code` — raised `RunLifecycleUnavailableError`, and `start_and_wait` then moved the client onto blocking `execute` for the rest of its life. Only a 404 whose body carries neither `code` nor `error_type` now counts as a missing route; any other raises `ApiResponseError`, and the client keeps using the durable path.

## [v0.13.0] - 2026-09-27

### Added

- **A failed run's error report on `RunFailedError` and `RunResultFailed`**: `RunFailedError.error` and `RunResultFailed.error` carry the run's stored error report typed as `RunErrorReport`, so `wait_for_result`, `start_and_wait` and `download_artifacts` now raise with the reason the runner recorded, not only the status. The message of the error is the platform's `detail`, which names the status and then the report's message. `None` means the run ended with no report, such as a cancelled run. See `docs/run-results.md`.
- **`ApiResponseError` carries the problem document's members**: `request_id` (read from the body, or from the `X-Request-ID` header when the body has none), `type_uri` (the problem's `type`), `title`, `error_domain`, `error_category`, `retryable`, `user_action`, `errors` (the platform's field-level list, typed as `FieldError`) and `problem`, the decoded document whole, for any member the SDK does not name. Branch on `type_uri`, and on `error_domain` where a runner-rendered problem carries it, as the README now says; `code` and `error_type` remain each surface's native code.

### Changed

- **`RunErrorReport` carries every field of the runner's report and moves to `pipelex_sdk.error_models` (Breaking)**: import it from `pipelex_sdk.error_models` instead of `pipelex_sdk.product_models`. Beside `message` and `error_type` it now declares `title`, `type_uri`, `error_domain`, `error_category`, `retryable`, `user_action`, `model`, `provider`, `provider_metadata`, `caller_facing_message`, `validation_errors` and `migration`, every one optional, the model open to fields the runner adds, and each field read leniently — a value that does not fit its type reads as `None` rather than failing the status read, the run list or the results read that carries the report — so `PipelineRun.error` in the run lists reads the whole report too.
- **`RunRead.error` is the typed report, no longer a raw dict (Breaking)**: `error` is now declared on `RunPublic`, so the status read's report is a `RunErrorReport` rather than the dict that rode `model_extra`; read `run.error.message` where code read `run.error["message"]` or `run.model_extra["error"]`.
- **A failed run's status comes from the results read's `run_status` member (Breaking)**: `get_run_result` no longer parses the status out of the `409`'s `detail` sentence; it reads the problem document's `run_status` member, and a `409` without a status this SDK knows reads as `FAILED`.
- **Requires `mthds` 0.16.0 (Breaking)**: the exact pin moves from 0.15.0 to the version `pipelex` pins exactly, so `pipelex-sdk` and `pipelex` can be installed together again. Nothing in this client's own surface changes: `PipelexAPIClient` keeps building its `User-Agent` with `pipelex_sdk.user_agent` and its own `AppInfo`, and does not yet use the builder that `mthds` 0.16.0 adds to `MthdsAPIClient`.

### Removed

- **The Pipelex Gateway inference key is gone from the client (Breaking)**: `create_gateway_api_key` and `get_gateway_api_key`, with the `GatewayApiKey` and `GatewayApiKeyStatus` models, are removed — the `POST` and `GET /v1/gateway-api-key` routes behind them no longer exist on the hosted API. A caller brings its own provider keys, or runs against the hosted API with a Pipelex API key (`list_pipelex_api_keys` and friends, which are untouched). This has nothing to do with the hosted HTTP gateway's synchronous-execute ceiling, which is unchanged.

## [v0.12.0] - 2026-09-24

### Added

- **`locate_artifacts` and `ArtifactLocation`**: `pipelex_sdk.artifacts.locate_artifacts(value)` is the artifact walk with its paths — every `pipelex-storage://` reference in a JSON value, deduplicated in discovery order exactly as `collect_artifacts` returns them, each as an `ArtifactLocation` whose `found_at` lists every `$`-rooted path at which it sits (`$.rooms[3].staged_photo.url`, `$.items[0].url`, `$["a key"].url`), written the way `@pipelex/sdk`'s `locateArtifacts` writes them.

### Changed

- **`download_artifacts` names each file after the field it fills, and `artifact_filename` takes a location (Breaking)**: a saved file is named after the first path at which its reference sits — `$.rooms[3].staged_photo.url` is saved as `rooms-3-staged_photo.png`, and an output that is one image as `main_stuff.png` — instead of after the last segment of its storage key, which now supplies only the extension, so the same run saves under the same names from either SDK. `artifact_filename(location, content_type, scope)` replaces `artifact_filename(uri, content_type, index)` and raises `ArtifactOperationError` for anything but an `ArtifactLocation` whose first path is in the walk's notation; a field whose name Windows reserves for a device (`aux`, `nul`, `com1` and the like) is saved with a trailing `_` (`aux_.png`); the full rule is on `docs/artifact-download.md`.
- **`DownloadedArtifact` carries a required `found_at` (Breaking)**: every item of a `download_artifacts` verdict carries its reference's `found_at`, on the saved arm and the error arm alike, so a file that was not saved still says which field it would have filled. `DownloadedArtifact` is now an `ArtifactLocation`, so `artifact_filename` takes a verdict item as it is, and code that builds `DownloadedArtifact` values — a test fake standing in for `download_artifacts` — must now supply the field.
- **Requires `mthds` 0.15.0 (Breaking)**: the exact pin moves from 0.14.0, so `pipelex-sdk` can again be installed beside `pipelex`, which has pinned `mthds==0.15.0` exactly since its 0.60.0. Nothing in this client's own surface changes: the release's breaking cut to `ConceptAbstract` and `StuffAbstract` sits in protocol models this SDK does not build on, and `parse_method_files` / `serialize_method_files` stay beside the canonical `mthds.protocol.method_files` for the reason `docs/architecture.md` gives.

## [v0.11.0] - 2026-09-23

### Added

- **`User-Agent` client identification and `app_info`**: every request `PipelexAPIClient` sends, authenticated or anonymous, now carries a `User-Agent` of the form `[app_info] pipelex-sdk-python/<version> mthds-python/<version> python/<x.y.z> (<os>; <arch>)`, following the workspace client-identification spec, so the platform can attribute SDK traffic in its analytics. The new `app_info` constructor argument takes a `pipelex_sdk.user_agent.AppInfo` (`name`, `version`, `url`, `details`, shaped like Stripe's `appInfo`) that puts the integrator's own name first; an invalid token raises `ValueError` at construction, an empty `version`, `url` or `details` counts as absent, and the built header is readable as `client.user_agent`. See `docs/client-identification.md`.

## [v0.10.2] - 2026-09-22

### Added

- **`results_from_execute`, the lift from a blocking result onto `RunResults`, made public.** `pipelex_sdk.execute_result.results_from_execute(result)` turns a `PipelexExecuteResult` into the `RunResults` the durable path hands back, lifting the usage pair, the graph pair, the working memory and the three I/O artifacts off the runner's extension-open `pipe_output` onto their declared fields. It is the same mapping `start_and_wait` has always applied on its bare-runner fallback, which until now was private: a caller driving the blocking `execute()` itself had to re-read `pipe_output.model_extra` and re-validate the records by hand to reach `summarize_usage`, `collect_artifacts` or any parity field. `execute()` still returns `PipelexExecuteResult`, since that model carries the runner's whole typed envelope. The function is pure — no client, no network — and is documented in `docs/run-results.md` and `docs/run-usage.md`.

## [v0.10.1] - 2026-09-22

### Added

- **`RunResults.working_memory`, the run's whole memory declared on both paths.** A completed run now hands back every named stuff it held when it finished — the inputs it was given, the intermediates it produced and the main output — on one field that reads the same whichever path ran, typed as the standard's `DictWorkingMemoryAbstract` imported from `mthds` rather than restated: `root` maps a stuff name onto its `concept` and `content`, `aliases` maps a role such as `main_stuff` onto one of those names, and every level stays extension-open so a runner's per-stuff extras survive. On the hosted path it is the `working_memory.json` artifact the platform relays as its own key, no longer an unnamed value riding `model_extra`; on the blocking path it is lifted off `pipe_output.working_memory`, which the standard declares required, so it is always set there. The `None`-versus-absent reading the other optional fields follow applies to it too, and `download_artifacts` walks the declared field for its `working_memory` scope. This closes the last run-results gap against `@pipelex/sdk`. See `docs/run-results.md`.
- **`summarize_usage`, one run-level reading of what a run consumed.** `pipelex_sdk.usage.summarize_usage(results)` folds a completed run's `tokens_usages` / `usage_assembly_error` pair into a single `UsageSummary` — a `state` of `records`, `no_inference` or `unavailable`, the priced total in USD with `cost_partial` flagging a sum that mixes priced and unrated calls, the two additive token totals, the call count, the relayed assembly error and a `by_pipe` rollup ordered most expensive first, with the calls the runtime did not attribute grouped under a `None` pipe code. Every rule `docs/run-usage.md` states is applied in one place instead of re-derived by each consumer: an unrated call (`cost` of `None`) is kept apart from one priced at zero, only `input` and `output` are summed because the other categories are subsets, and an empty record list is a run that did no inference — a cost of `0` and zero tokens, never `None`. It is pure, so it needs no client and does no I/O. A results body that never carried `tokens_usages` raises the new `FieldNotIncludedError` rather than turning a key the read did not deliver into a run with no usage to show; a key relayed as `null` is a value and reads as `unavailable`. `TokensUsageRecord.cost` is now validated strict and finite, so a cost relayed as a string, a bool or a NaN fails the results body's parse instead of reaching a total as a number. This is the Python twin of `@pipelex/sdk`'s `summarizeUsage`, with the same summary shape.
- **`RunResults` describes a run's graph and its data.** Beside `graph_spec` it already carried, the results object now declares `graph_assembly_error` — the graph's twin of `usage_assembly_error`, non-`None` when the runner's graph assembly failed, which is the only thing that tells a broken graph apart from a run that produced none — and the three I/O artifacts that say what the graph's nodes hold: `pipe_io_contracts`, `input_form` and `output_form`, typed as the standard's `PipeIOContracts`, `InputForm` and `OutputForm` imported from `mthds.protocol` exactly as the validate report types them, built over the library the run executed against and keyed by namespaced `pipe_ref`, with `pipe_io_artifacts_error` beside them as their own "why is there none". Every one reads the same on both paths: the hosted results body relays each as an artifact, and the blocking path lifts each off `pipe_output`, unwrapping the runner's `pipe_io_artifacts` envelope onto the three sibling fields. The artifacts are closed shapes, so a member the pinned `mthds` does not define fails the parse of the whole results body — the same ruling the validate report follows. The hosted body relays neither error key yet, so on that path each is absent from `model_fields_set` rather than `None`, and that is the Python reading of the JS `undefined`. This is the Python half of what `@pipelex/sdk` shipped in 0.18.0 and 0.20.0.
- **`docs/run-results.md`** — "Reading a run's results", a page walking every field of `RunResults`: how an absent key differs from a relayed `null` in Python, the run id as the durable handle, `main_stuff` with a worked `get_run_result` example, what `graph_spec` is and how to keep it, the graph and artifact error twins, the three I/O artifacts and the rule that the contracts and the output form are taken together, the usage pair, `pipe_output`, and the produced files whose signed `public_url` must not be stored. Linked from `docs/architecture.md`, whose parity section now names what the run-results surface still lacks against the JS SDK.
- **`method_source_to_contents`, the reader for a stored method's bundle source**: `pipelex_sdk.product_models.method_source_to_contents(method.mthds)` turns the polymorphic string `get_method` hands back — the catalog `[{name, content}]` array the webapp editor writes, or a bare `.mthds` bundle as plain text — into the `list[str]` that `run`, `start` and `validate` take as `mthds_contents`. It never raises, and an empty list means the method carries no source rather than that reading it failed. It reads the array as the catalog form on key presence and then drops an entry whose `content` is not a non-blank string, keeping its siblings — the same reading the platform's own resolver and `@pipelex/sdk` apply to the same stored row, so one stored method reads the same way wherever it is read.
- **The artifact stack — a run's produced files, from its results to bytes on disk.** `pipelex_sdk.artifacts` carries the download twin of `prepare_inputs`, in four layers a consumer can stop at: `collect_artifacts(value)` lists the `pipelex-storage://` references inside any results value without touching the network, `resolve_artifacts(uris)` mints a fresh link for each through the platform's bulk route (`POST /v1/resolve-storage-url/bulk`, chunked at its bound, one verdict per reference with per-reference refusal as a value), `fetch_artifact(uri)` yields one bounded stream (a timeout, redirects refused, the byte cap enforced mid-stream, no credential of ours forwarded to the object store, the store's headers left neutral), and `download_artifacts(run_id | results, dir_path=…)` saves a whole run's files under a directory — by run id days after the run, or from a `RunResults` in hand — and answers a produced verdict naming every reference walked, errors included. Links are always minted fresh and never read off the content's expiring `public_url`, files are never overwritten, a partial file is unlinked on failure or cancellation, and the `working_memory` scope brings down the echoed inputs and intermediates too. The shapes, options and defaults live in `pipelex_sdk.artifact_models`, the typed failures in `pipelex_sdk.errors` (`ArtifactOperationError` and its subclasses, plus `FieldNotIncludedError`), and the whole contract is `docs/artifact-download.md`. This is the Python twin of what `@pipelex/sdk` shipped in 0.18.0.
- **`resolve_storage_urls_bulk`, one request for a whole list of storage references.** The client gained the raw bulk wire call under the artifact stack: `POST /v1/resolve-storage-url/bulk` takes at most the route's bound of references and answers one item per reference in request order, duplicates included, a refused reference carrying its `{code, detail}` inside a `200`. A run producing one file per page no longer costs one round trip per file, and `resolve_storage_url` stays for the caller with a single link to mint.

### Fixed

- **The blocking path stops dropping the executed graph.** Against a bare runner, `start_and_wait` now lifts `pipe_output.graph_spec` onto `RunResults.graph_spec` instead of writing `None` — the runner has always returned the graph there — so the field carries the same document whichever path ran.
- **A stored source nested too deeply to decode now fails as a `ValidationError`**: `parse_method_files` converts the JSON decoder's `RecursionError` into the `ValueError` its contract documents, so `MethodData`'s validator surfaces it as a `pydantic.ValidationError` like any other malformed response body instead of letting a bare `RecursionError` escape `get_method` past a caller's `except ValidationError`.

## [v0.10.0] - 2026-09-13

### Added

- **`run_codegen_check`, the offline codegen drift check**: `pipelex_sdk.codegen_check.run_codegen_check(root=…)` verifies a generated tree against its `codegen.lock` by hashing alone — no engine boot, no network, no API key, and no dependency on `pipelex`. That last point is the reason it exists: until now the only offline gate a Python project could use was the `pipelex` CLI, the whole runtime, which is exactly the dependency a hosted-API consumer took this SDK to avoid, so the same integration advice left a TypeScript project with a CI drift gate and a Python one without. It is the counterpart of `write_codegen_tree` and takes the directory that writer wrote into. The verdict rides a structured `CodegenCheckReport` — `lock_found`, `is_current`, and a `drifts` list whose categories are `missing`, `modified`, `hand-edited` and `orphan`, at most one per locked artifact, locked drifts first in ascending path order and then orphans — with the lock header's `crate_fingerprint` and `engine_version` surfaced so a caller can ask the one question the offline check cannot, whether the tree still matches what the method resolves to. A lock that cannot be read, or a tree whose paths are not safe and canonical, raises `CodegenLockError`: the absence of a verdict rather than a drift. It is a mirror of `pipelex`'s own `run_codegen_check` down to the drift sentences, so a consumer reads the same report from either, and the agreement was established by running both over scenario trees derived from real `pipelex codegen types` output, one drift class at a time. Two divergences are deliberate and documented: a relaxation inherited from `@pipelex/sdk`, which accepts a well-formed projection line whose axes are outside this SDK's vocabulary rather than report a tree generated by a newer engine as entirely hand-edited; and a tightening of this reader's own, which refuses a Python artifact declaring a PEP 263 source encoding, because that declaration chooses the codec CPython decodes the file with and so makes the header's comment-prefix gate unsound — a tree can otherwise read as current while importing it executes a statement hidden in the unhashed header. Unlike the JS export, which is pure because it must stay browser-bundleable, this one owns the tree walk and the decoding, so none of that SDK's caller obligations carry over; an unreadable file or directory under the root is therefore a `CodegenLockError` rather than the reference's bare `PermissionError`, leaving a CI caller one class to catch.
- **`pipelex_sdk.codegen_stamp` gains the stamp reader the check needs** — `parse_stamped`, `compute_content_hash`, `is_stampable_artifact_path` and the `ParsedStamp` model, beside the ownership predicate and stampable suffixes it already carried — and `CodegenLock` gains `hash_by_path()`. A `codegen.lock` is now read in text mode, so universal-newline translation folds a CRLF away before the TOML parser sees it, as `pipelex`'s reader does; the writer still compares raw bytes, deliberately, because translation there would make one response two different trees across platforms.
- **`write_codegen_tree`, the verbatim codegen tree writer**: `pipelex_sdk.codegen_writer.write_codegen_tree(report, output_dir=…)` writes a valid `codegen()` response to disk byte for byte — every artifact at its `path`, the lock as `codegen.lock` — so a Python project regenerates a tree identical to a local `pipelex codegen types` run without installing `pipelex`. Like that command it validates every path before writing, raises `CodegenError` rather than overwrite a file codegen does not own, rewrites only what changed, and prunes stamped artifacts the previous lock tracked; unlike it, it also checks the paths it is about to prune and requires the response's lock to track exactly its artifacts before the first write; the lock format and path rules it reads are public in `pipelex_sdk.codegen_lock` and `pipelex_sdk.codegen_stamp`.
- **`prepare_inputs` takes the method three ways.** Beside inline `files`, it accepts a `method_ref` address (resolved by the runner) or a stored `method_id` (resolved by the hosted platform) — exactly one per call, all three server-resolved, nothing expanded client-side. Empty is absent (`files=[]`, a blank `method_ref` / `method_id`) but the wrong type is not: none, several, or a non-string selector raises `InputPreparationError` before any request leaves the process — reading a mistyped selector as absent would let the exclusivity check pass and prepare against the wrong method. A non-string `pipe_ref` is refused on the same boundary, rather than being absorbed by the pipe defaulting. A method addressed by URL that declares a file input now has an input-preparation path; previously it had none, even though the request beneath accepted the address.
- **`PipelexValidationReport.default_pipe_ref`** — the qualified `pipe_ref` a caller gets by omitting the pipe selector, or `null` when the closure declares none or several. Optional and read leniently: a runner that predates the field sends nothing, and `prepare_inputs` falls back to the opaque `bundle_blueprint.main_pipe`.

### Changed

- **Breaking: `prepare_inputs` reads its signature from the input-form descriptor, not the inputs template.** It composes one `POST /v1/validate` with `views: ["input_form"]` and `allow_signatures=True`, and walks the standard's `InputForm` artifact — `document` / `image` mark a file position, `object` recurses through `fields`, `list` through `item`, everything else passes through. Source-compatible for every caller passing `files`; the SDK no longer calls `/v1/build/inputs` at runtime. A valid report carrying no descriptor is an error naming the pipelex-api floor, never a silent degrade to "no uploads".
- **Breaking: `build_inputs` and its models are removed.** `client.build_inputs`, `BuildInputsRequest`, `BuildInputsValidReport`, `BuildInputsResponse`, `BuildInputsResponseAdapter` and `InputsTemplateFormat` are gone — the route wrapper existed only to be the signature source `prepare_inputs` read, and nothing calls it now. This is the Python SDK's step of the workspace program retiring `/v1/build/*`; a caller that still needs a fill-in template projects one from the descriptor with `mthds.protocol.inputs_template` (`render_inputs_template` / `project_inputs_template`, in both the compact and explicit shapes, as JSON or TOML), which is also where `InputsTemplateFormat` now lives. The wrapper is not a capability lost but one relocated to the standard's own package — and projected client-side, so a method reached by `method_ref` or `method_id` gets a template with no server round-trip at all.
- **Breaking: the shared crate envelope moved to `pipelex_sdk.crate_models`.** `MthdsFileItem`, `CrateRequestBase` and `CrateInvalidReport` now live beside the routes that use them (`/v1/resolve`, `/v1/codegen`) and `pipelex_sdk/build_models.py` is deleted — a module named for the build routes could not go on holding the envelope after they left. The models themselves are unchanged; update the import path.
- **Breaking: a canonical file dict nested inside a `Dynamic` input is no longer uploaded.** Such an input is `kind: "unknown"` in the descriptor — the standard's escape hatch — and the walk does not enter it. Uploading on the strength of a `url` key is the value-shape guess this change removes; a caller with a Dynamic input uploads with `upload_file` first and passes the storage URI, which `docs/input-preparation.md` has always prescribed.
- **`prepare_inputs` accepts the explicit `{concept, content}` input envelope**, not only compact values, closing a parity gap with the JS SDK. An agent that fills an explicit template — the shape the hosted console and MCP hand out — can now hand it straight back; previously every file-bearing envelope position raised `InputPreparationError: Unsupported value at a file input … got dict`. The envelope's `content` is interpreted identically and preserved on output, so the concept annotation rides through to the run.
- **The documentation is rewritten around the descriptor.** `docs/input-preparation.md` now describes the three call shapes, the signature call, pipe selection and its manifest-only `main_pipe` gap, the envelope, and why the template was the wrong signature source; `docs/architecture.md` follows the removal. It also catches up with v0.9.0, which shipped `output_form` and the `mthds` 0.13.0 bump without touching the docs: the views list is no longer described as having one token, the report's typed fields now include `output_form` and `default_pipe_ref`, and the pipe I/O contracts no longer claim an output carries no schema — 0.13.0 made `json_schema` required there, reversing the reasoning the doc still quoted.
- **Requires `mthds` 0.14.0 (breaking).** The pin moves from 0.13.0. Nothing in this client changed with it: the release's substantive cut is `MTHDS_STANDARD_VERSION` going from `1.0.0` to `2.0.0`, which this SDK never reads — it stamps no crates and ships no manifest — and the new `is_mthds_version_satisfied` helper and the `parse_constraint` whitespace fix sit in `mthds.package.manifest.schema`, which nothing here imports. `PROTOCOL_VERSION` stays at `0.6.0`, so the routes and the wire contract are untouched. The move still matters to anyone installing this package: `pipelex` pins `mthds` exactly too and has already moved to 0.14.0, so two exact pins on different versions made the pair unresolvable — this is what lets `pipelex` and `pipelex-sdk` co-install again.

### Security

- **An optional nested file field is now uploaded.** The required-only inputs template never rendered one, so its file position was invisible and the caller's local path travelled to the runner as a literal string. The descriptor states `required: false` and the walk enters it.
- **A text field merely *named* `url` is no longer read from disk.** The template marked a file position by rendering a `url`-bearing dict — a side effect of the field's *name*, not of its concept — so a path-shaped text value was uploaded. `kind: "text"` ends that.

## [v0.9.0] - 2026-09-02

### Added

- **The validate report carries both structured views, and `validate` can ask for them.** `PipelexValidationReport` gains `input_form` and `output_form`, and `validate` / `validate_files` gain a `views` parameter with `VALIDATION_VIEW_INPUT_FORM` and `VALIDATION_VIEW_OUTPUT_FORM` beside it. Neither existed here before: `input_form` shipped in `pipelex-api` at 0.18.0 and never reached this SDK, and `output_form` followed it — so a caller had no route to the two artifacts a form or a result renderer needs.

  Both are typed by importing the standard's own models (`InputForm`, `OutputForm` from `mthds.protocol`) rather than restated as opaque dicts, matching what `pipe_io_contracts` already does: one declaration per language is what makes drift impossible.

  Both are `None` rather than an empty map when absent, and that distinction carries weight here where it does not on `pipe_io_contracts` — an opt-in view's absence means the request did not ask for it, not that the method has nothing to describe. `views` is sent **only** when asked, unlike `render` which this client always injects: the point of an opt-in view is that the default response stays byte-identical, and the highest-frequency callers should not pay for bytes they discard.

### Changed

- **Requires `mthds` 0.13.0 (breaking).** The pin moves from 0.11.1, which predated `mthds.protocol.output_form` entirely. The version it moves to makes `json_schema` required on `PipeOutputContract`, and the contracts are CLOSED shapes — so a verdict from a runner that predates the output payload schema now fails the parse rather than being read half-way. That closure is deliberate: version drift should be loud.

## [v0.8.0] - 2026-08-29

### Added

- **`method_ref` is a typed run source.** `execute`, `start`, and `start_and_wait` take a published method's address — `github.com/<owner>/<repo>[/<selector>][@<tag>]` — as a keyword parameter beside the protocol's inline source, mirroring `@pipelex/sdk` v0.16.0. It is a layer-2 Pipelex-API argument the RUNNER resolves (git fetch at the tag, package located by manifest identity), deliberately separate from the hosted-only `method_id`: an address is meaningful against a bare runner, a catalog id is not. Served by pipelex-api >= 0.21.0; on `api.pipelex.com` availability follows the platform deploy that forwards it. An empty string is treated as absent, a non-string raises at the boundary, `extra={"method_ref": …}` is rejected (the key joins the reserved set), and the selector survives `start_and_wait`'s blocking-execute fallback.
- **Provenance comes back typed.** A `method_ref` run's start ack is the new `PipelexRunResultStart` (`pipelex_sdk.runs`), carrying `method_provenance` — the new `MethodProvenance` shape `{address, tag, commit_sha}`, the SHA being what keeps the run explainable when a tag moves — and `PipelexExecuteResult` declares the same field on the blocking path. Both are `None` for inline-source and `method_id` runs.
- **Client-side exclusivity guards mirroring the server's 422s.** A `method_ref` is a complete run source, so it pairs with nothing: combining it with inline `mthds_contents` or with `method_id` raises `PipelineRequestError` whose wording mirrors the server's validator — before anything hits the wire. The documented run-route exception is untouched: inline source + `method_id` stays legal (the inline source runs; the id demotes to run-history linkage), and `pipe_code` beside a `method_ref` stays legal (it overrides the manifest's `main_pipe`).
- **`validate` takes method selectors.** `mthds_contents` is now optional, and the new keyword parameters `method_ref=` (runner-resolved by address, the package's real file names feeding the diagnostics' source labels) and `method_id=` (hosted-only, platform-resolved) select what is validated — under the tooling routes' strict three-way XOR: exactly one selector, no linkage exception, `mthds_sources` legal only beside inline contents. A selector validation sends no `mthds_contents` key at all. A selector-resolution failure (fetch failure, no package at the address, an unknown id) is a non-2xx, never an `is_valid: false` verdict.
- **The crate routes, with the typed `method_id` pass-through.** New `resolve()` and `codegen()` client methods for `POST /v1/resolve` (the normalized library crate) and `POST /v1/codegen` (stamped typed artifacts plus their `codegen.lock`), with the new `pipelex_sdk.crate_models` wire models (`ResolveRequest` / `ResolveResponse`, `CodegenRequest` / `CodegenResponse`, `GeneratedArtifact`, `CodegenKind` / `CodegenTarget`). Their closure is exactly one of inline `files` / an address-form `method_ref` / the hosted `method_id`, enforced at request construction as well as by the server — with an empty selector (`files=[]`, a blank or whitespace-only string) normalized to absent before the XOR counts, the same empty-as-absent rule as the run routes, so an unusable value never passes as the sole selector; `method_id` is a pure server pass-through the platform resolves (an unknown or foreign-org id is a `404`, a stored method with no MTHDS source a `422`). This closes the JS-parity gap the architecture doc carried for the two routes.
- **`build_inputs` takes a `method_ref` closure.** `BuildInputsRequest` now extends the shared `CrateRequestBase` envelope (`files` XOR `method_ref`); the address form is server-resolved, the registry form keeps its `501`.
- **A `method_ref` request gets a fetch-sized budget.** Resolving an address can make the server clone a repository before it answers, and the server-side clone timeout runs well past the client's 30s management budget on a cold cache — an abort there would report a healthy, still-cloning server as unreachable. A `method_ref`-carrying `build_inputs`, `resolve`, or `codegen` uses an internal 3-minute budget; it is internal (no new caller-facing parameter) and inert behind the hosted gateway's own cap. The run routes and `validate` need no such override — they already ride the 20-min blocking ceiling, unlike the JS SDK's short start budget.

### Changed

- **Breaking: `start` returns `PipelexRunResultStart`.** A widening of the previous `RunResultStart` return type (one typed optional field over the extension-open base) — no caller change needed unless a caller depended on the exact class.
- **Breaking: `BuildInputsRequest.files` is optional** (the closure is `files` XOR `method_ref`, checked at construction), and handing the model a `method_id` raises a teaching error naming the migration — the `/v1/build/*` projections are deliberately excluded from the hosted tooling selector, so a stored method is expanded by the caller (fetch it with `get_method` and pass its source as `files`). This SDK never had client-side by-id expansion legs to delete, so the JS release's deletions have no Python counterpart.
- **`extra` now also rejects `method_ref`**, for the same reason it rejects every named request option: `extra` merges last into the body, so a smuggled copy would overwrite the validated named option and bypass the selector-exclusivity checks. The guard's wording changed from "hosted args" to "reserved request args" now that it spans two layers.

## [v0.7.0] - 2026-08-28

### Added

- **Automation:** New Claude skill (`bump-mthds`) and companion script (`upstream_notes.py`) to automate bumping the `mthds` dependency, regenerating locks, and adapting the codebase to upstream protocol changes.

### Changed

- **Dependency:** Pinned `mthds` to an exact version (`mthds==0.11.1`) instead of a floor (`>=0.8.2`), ensuring the SDK and its strict `extra="forbid"` protocol models are always tested against the exact upstream version and preventing runtime parse failures from uncoordinated resolutions. `pipelex` pins the same version, so the two co-install; the two pins must now move in step, because two exact pins on different versions do not resolve at all. (Breaking)
- **Typing:** `PipelexValidationReport.input_form` and `pipe_io_contracts` are now strictly typed via the standard's own client models (`mthds.protocol.input_form.InputForm` and `mthds.protocol.pipe_io_contracts.PipeIOContracts`) rather than opaque dictionaries. As a result, reports with older contracts (e.g. boolean `optional` instead of `presence`, or missing `multiplicity`/`item_count`) no longer parse; the hosted API emits the reshaped contracts and there is intentionally no compatibility shim for older runners. The types are used, never re-exported — `mthds.protocol` stays the one import path for the vocabulary — and `bundle_blueprint` / `graph_spec` stay opaque, since nothing published declares them. (Breaking)
- **Parsing:** List items in input forms now parse into nameless unions (e.g. `DocumentItem` instead of `DocumentField`), so code narrowing a list's item must target the item layer (the named layer silently fails `isinstance` checks). Input-form parsing is also tightened to reject contradictory `required`/`presence` combinations, `gating` on optional slots, and explicit `null`s on wire slots (except `default_value`). (Breaking)
- **Strictness:** The imported artifacts are closed shapes, but the report envelope around them stays extension-open — an unrelated field a future server adds to the report still parses and still rides `model_extra`. The two regimes nest rather than spread, and a test pins both halves.
- **Linting:** Updated Ruff to include `mthds` models (`ValidationReport`, `InvalidValidationReport`, `ValidationDiagnostic`) in `runtime-evaluated-base-classes`, preventing Pydantic resolution errors from annotations mistakenly moved into `TYPE_CHECKING` blocks.
- **Documentation:** Updated `README.md` and `docs/architecture.md` to reflect the move from opaque dictionaries to typed MTHDS imports, detailing strictness boundaries and narrowing strategies, and `docs/ci-cd.md` to record that third-party actions are allowlisted at the enterprise level by exact commit SHA.

### Fixed

- **Serialization:** Generating a serialization-mode JSON Schema from `PipelexValidationReport` now outputs the real input-form field shapes instead of an opaque object (resolved via the bump to `mthds` 0.11.1).
- **CI/CD:** Fixed the GitHub Actions publish workflow by pinning `sigstore/gh-action-sigstore-python` to an enterprise-allowlisted SHA for v3.5.0 (`790bc6befb9d733738f18d8f895854b453640ec9`), resolving a deterministic `UnsignedMetadataError` caused by a Sigstore TUF trust-root rotation that broke the previous `v3.0.0` tag.

## [v0.6.0] - 2026-08-25

### Added

- **Paginated catalog surface**: Introduced `iterate_methods` and `iterate_runs` async generators that follow pagination cursors to fetch entire catalogs without silent truncation, backed by new product models (`MethodPage`, `MethodSummary`, `RunPage`, `RunDetail`, `RunErrorReport`, `MethodFile`). A runaway page backstop raises the new `PagingNotTerminatingError` instead of looping forever on a cursor that cycles across non-empty pages.
- **Run details**: Added `get_run_detail(run_id)` to fetch a single run's execution details, including `mthds_contents` and `inputs`, which are excluded from list views for performance.
- **Validation views & typed reports**: Added a `views` parameter to `validate` and `validate_files` for opt-in structured views (e.g. `VALIDATION_VIEW_INPUT_FORM`), and extended `PipelexValidationReport` with typed `warnings`, `liftable_pipes`, and `input_form` fields.
- **Structured repair proposals**: Added `SuggestedFix` and a fix-operation vocabulary (`FixOpKind`, `FixSafety`, etc.) to `ValidationErrorItem`, along with a new `missing_pipe_code` field.
- **Method file parsers**: Added `parse_method_files` and `serialize_method_files` to convert custom Python source files to and from the platform's at-rest catalog string format.
- **Typed `method_id`**: `execute`, `start`, and `start_and_wait` now accept `method_id` as a first-class, typed keyword parameter.

### Changed

- `list_methods` and `list_runs` now return page envelopes (`MethodPage` and `RunPage`) instead of bare arrays, with `q`, `limit`, and `cursor` query parameters forwarded based on presence rather than truthiness. (Breaking)
- `PipelineRun.method_id` and `pipe_code` are now nullable to accurately reflect platform behavior for ad-hoc runs and dynamic pipes. (Breaking)
- `MethodData.python` is now a typed `list[MethodFile]` instead of a raw string, converted automatically at the client boundary. (Breaking)
- `delete_method` now returns a `MethodDeletionAccepted` object instead of `None`, reflecting that deletion is an asynchronous cascade rather than an immediate synchronous action. (Breaking)
- The `extra` parameter on run methods now rejects `method_id`; it must be passed via the dedicated named parameter, and passing a non-string `method_id` raises a `PipelineRequestError` at the client boundary rather than delegating the failure to the server. (Breaking)
- Bumped the `mthds` dependency floor from `>=0.8.1` to `>=0.8.2`.
- **Linting & tooling**: Bumped the `ruff` dev dependency to `0.16.4` to match the version the VS Code extension bundles, converted `pyproject.toml` selector lists to rule names instead of codes, and explicitly ignored `too-many-statements-in-try-clause`.

### Fixed

- **Pagination crash**: Fixed a critical bug where `list_methods` and `list_runs` crashed against the deployed platform after the API shifted to `{items, next_cursor}` envelope responses; tests were updated to mock the correct paginated shape.
- **Docs – parity claims**: Updated `docs/architecture.md` to honestly reflect the parity gaps with the TypeScript `@pipelex/sdk` (e.g. deferring `lint`, `format`, `codegen`) instead of claiming a surface-complete client.
- **Docs – import paths**: Fixed a broken import path in the `README.md` quickstart (`PipelexValidationResult` is owned by this package, not `mthds`).
- **Docs – brand attribution**: Corrected docstrings and architecture docs to attribute `TokensUsageRecord` as a Pipelex runtime extension rather than an MTHDS protocol specification.
- **Docs – dead links**: Replaced unopenable internal repository citations in docstrings and comments with explicit, readable rule descriptions.

## [v0.5.0] - 2026-07-22

### Added

- **Input preparation: `upload_file` and `prepare_inputs` (hosted upload capability).** The Python counterpart of `@pipelex/sdk`'s `uploadFile` / `prepareInputs`, in parity. `client.upload_file(source, *, filename=None, content_type=None)` uploads one local asset — a filesystem path (`str`/`Path`) or raw `bytes` — and returns an `UploadRecord` (`uri`, `content_type`, `size`, `filename`) assembled client-side. `client.prepare_inputs(*, files, pipe_ref=None, inputs)` resolves the target pipe's declared signature from the explicit inputs template, interprets the caller's compact `inputs` top-down against it (the file signal is the canonical Image/Document content shape — a `{"url": …}` dict — mirroring the runtime's `input_normalizer`), uploads the file-bearing values, and returns `PreparedInputs`: a copy-on-write rewrite of `inputs` with each asset reference replaced by canonical content carrying `pipelex-storage://` in `url`, plus one `UploadRecord` per prepared asset. HTTP(S) URLs and existing `pipelex-storage://` URIs pass through unchanged; data URLs and local/byte sources are uploaded; the same source referenced twice uploads once (dedup by source identity); all failures are raised before any run is created. Failures are typed per category: `InvalidLocalSourceError`, `RejectedAssetError`, `UnsupportedUploadCapabilityError`, `UploadAuthenticationError`, `UploadTransportError` (all extend `InputPreparationError`). `prepare_inputs` takes the method closure as inline `files`; catalog `method_id` resolution and opt-in `http(s)` ingest are deferred and additive. See [`docs/input-preparation.md`](./docs/input-preparation.md).
- **`build_inputs` route (`POST /v1/build/inputs`).** Closes the `/v1/build/*` parity gap the Python SDK had — `client.build_inputs(BuildInputsRequest)` projects a pipe's declared inputs as a fill-in template, returning a 200 verdict discriminated on `is_valid` (`BuildInputsValidReport` | `CrateInvalidReport`); a no-verdict condition throws `ApiResponseError`. It is the signature source `prepare_inputs` reads (with `explicit=True`). Models live in `pipelex_sdk/build_models.py`.
- **Typed run usage: `RunResults.tokens_usages` + `RunResults.usage_assembly_error`.** The per-call usage records a run produces — token counts by category, the server-computed `cost` in USD, model name and id, the pipe that made the call, job-kind fields and timing, for LLM and img-gen/extract/search calls alike — are now first-class typed fields instead of riding `model_extra`. Records validate into a new `TokensUsageRecord` model (`pipelex_sdk/runs.py`) mirroring the wire contract specified in the MTHDS protocol spec. Both paths populate the pair: the hosted durable path reads it off `GET /v1/runs/{id}/results` (which unpacks the runner's `tokens_usages.json` artifact), and the blocking fallback lifts the same pair out of the execute response's extension-open `pipe_output` — so `result.tokens_usages` reads the same regardless of which path ran.

  Note that the rate table (`unit_costs`) no longer crosses the wire: a record now carries the computed `cost` for the call instead, which is `None` when the model has no rate table at all (own-GPU, mock, dry run) and `0` when a rate table priced it at zero. There is no run-level aggregate — sum the records.

  `tokens_usages` is `None` whenever usage assembly produced no list (it was off, it broke, or the run was delivered before the artifact existed) and `[]` when assembly ran and no inference happened; `usage_assembly_error` is the only field separating a broken assembly from an off one. `TokensUsageRecord` keeps every field optional and is extension-open, so durable artifacts written before the contract shipped — relayed verbatim, never migrated — still parse: `cost` and `pipe_code` come back `None`, and the legacy `job_metadata` / `unit_costs` survive in `model_extra`. Enum-ish fields (`model_type`, `job_category`, `unit_job_id`) are open sets typed as plain `str`, so runtime enum churn stays non-breaking.

### Changed

- **`RunResults.pipe_output` is now `DictPipeOutputAbstract | None`, was `dict[str, Any] | None` (breaking).** The blocking path already parsed the protocol model and then threw the types away with a `.model_dump()` round-trip; it now carries the parsed model straight through. Read the working memory as attributes — `result.pipe_output.working_memory.root["out"].content` — rather than nested dict keys. The durable path still leaves it `None`.

## [v0.4.0] - 2026-07-06

### Changed

- **Dropped Python 3.10 support (breaking).** The minimum supported Python is now 3.11, matching the `mthds>=0.8.1` base. `requires-python` is now `>=3.11,<3.15`, and the 3.10 leg is removed from the CI lint/test matrices. Deleted the `pipelex_sdk._compat` StrEnum/`Self` backport shim and dropped the `backports.strenum` dependency (and its mypy override) — `StrEnum` now imports directly from the stdlib `enum`. *(Migration: run on Python 3.11 or newer.)*
- Bumped the `mthds` dependency from `>=0.7.1` to `>=0.8.1`.
- Bumped the dev-only `pytest` constraint to `>=9.0.3` (from `>=8.0.0,<9.0.0`) and moved its `pyproject.toml` config from `[tool.pytest.ini_options]` to the newer `[tool.pytest]` table with `minversion = "9.0"`, matching `mthds-python`.

## [v0.3.0] - 2026-07-05

### Changed

- **One output accessor across both execution modes: `result.main_stuff` (Breaking).** Reading a run's output no longer depends on which path ran. Both the durable result (`RunResults`, from `wait_for_result` / `start_and_wait`) and the blocking result (now a `PipelexExecuteResult`, from `execute`) expose a resolved, non-null `.main_stuff` — so a caller writes `result = await client.<run>(...); output = result.main_stuff` uniformly, with no `main_stuff or pipe_output` fallback and no working-memory spelunking.
  - `RunResults.main_stuff` is now **required and non-null** for a completed run (was `Any = None`). On the hosted path it is the `main_stuff.json` S3 artifact; on the blocking path the SDK resolves it out of the returned working memory via the response's `main_stuff_name` extension field. The full working memory still rides `pipe_output` (blocking path only) for consumers that want it.
  - `execute()` now returns a `PipelexExecuteResult` — the protocol's raw execute response enriched with the same resolved `.main_stuff` accessor. It remains a `DictRunResultExecute` subtype, so existing field access (`pipeline_run_id`, `pipe_output`) is unchanged.
  - *(Migration: read `result.main_stuff` instead of digging through `pipe_output` / falling back from `main_stuff` to `pipe_output`.)*

### Added

- **`MissingMainStuffError`.** A completed run that cannot deliver a main stuff now raises this typed error (derives from `PipelineRequestError`, carries `run_id`) instead of silently yielding a null output: the hosted results endpoint answered a `200` that omits `main_stuff` or sends it null, or a blocking `execute` response named a `main_stuff_name` absent from its working-memory root. The results path checks the decoded payload before validating into the now-required `RunResults` model, so an omitted key surfaces as `MissingMainStuffError` rather than a raw Pydantic validation error. A falsy-but-present main stuff (empty list, `0`) is a valid output and does not raise.

## [v0.2.0] - 2026-07-02

### Added

- Added a `request_timeout_seconds` constructor parameter to `PipelexAPIClient`, setting a per-instance blocking-execute ceiling for the inherited protocol routes (`execute`, `start`, `validate`, `models`, `version`).

### Changed

- **BREAKING:** Renamed `PipelexAPIClient` constructor parameters and attributes to match the `mthds` base client and the `@pipelex/sdk` JavaScript counterpart: `api_token` → `api_key` and `api_base_url` → `base_url`. *(Migration: update all instantiations and property reads to the new names.)*
- **BREAKING:** Renamed the API URL environment variable for workspace-wide consistency: `PIPELEX_API_URL` → `PIPELEX_BASE_URL`. No read alias is kept for the old name.
- **BREAKING:** An empty base URL now raises `PipelineRequestError` instead of being treated as unset. Both layers of the `base_url` chain use presence semantics (matching the JS SDK's `??` chain): an explicit `base_url=""` argument or a set-but-empty `PIPELEX_BASE_URL` (e.g. an unfilled CI secret) fails fast at construction rather than silently targeting the hosted default with whatever API key is configured.
- **BREAKING:** `PipelexAPIClient` no longer reads the `mthds` resolver at all — `MTHDS_API_KEY`, `MTHDS_BASE_URL`, and `~/.mthds/config` are ignored. The mthds config stores a `(base_url, api_key)` credential pair for whatever runner the vendor-neutral `mthds` tooling targets; borrowing its key while ignoring its URL could send a key configured for another runner to `api.pipelex.com`. Resolution is now Pipelex-only, matching the JS SDK exactly: `api_key` argument → `PIPELEX_API_KEY` → anonymous, and `base_url` argument → `PIPELEX_BASE_URL` → the hosted default. *(Migration: set `PIPELEX_API_KEY` / pass `api_key`, and `PIPELEX_BASE_URL` / `base_url`, if you relied on `MTHDS_*` or `~/.mthds/config`.)*
- Bumped the `mthds` dependency from `>=0.6.1` to `>=0.7.1`.
- Updated documentation (`README.md`, `CLAUDE.md`, `docs/architecture.md`) and unit tests to reflect the new client signature, environment variables, and credential resolution.

### Fixed

- `PipelexAPIClient()` now targets the hosted API (`https://api.pipelex.com`) when nothing is configured, instead of leaking `mthds`'s local bare-runner default (`http://localhost:8081`) through the now-removed `mthds` resolver fallback.

## [v0.1.1] - 2026-07-01

### Fixed

- Ship a PEP 561 `py.typed` marker inside `pipelex_sdk`, so downstream type checkers (pyright/mypy) pick up the package's inline type hints. Without it the wheel's types were invisible to consumers despite the source being fully typed. Matches `mthds`'s `mthds/py.typed`.

## [v0.1.0] - 2026-07-01

The initial public surface of `pipelex-sdk` — the Python counterpart of `@pipelex/sdk`, built by inheritance on the `mthds` protocol base. Surface-complete against the TypeScript SDK (see `docs/architecture.md` → "Parity with `@pipelex/sdk`"); the `/v1/build/*` helpers and the WorkOS org-switch are consciously out of scope for this release.

### Added

- Initial repository scaffold: packaging (`pyproject.toml`), tooling (`Makefile`, ruff/pyright/mypy/pylint config mirroring `mthds-python`), and the empty `pipelex_sdk` package.
- GitHub Actions CI/CD mirroring `mthds-python`, adapted to the `Pipelex` org and the `pipelex-sdk` PyPI distribution: PR gates (`lint-check`, `tests-check`, `package-check`, `changelog-check`, `version-check`, `guard-branches`, `cla`) across the full Python matrix, plus `publish.yml` (build → PyPI Trusted Publishing → signed GitHub Release) on push to `main`. Root `CLA.md` and `docs/ci-cd.md` added alongside.
- `PipelexAPIClient` (subclass of `mthds`'s `MthdsAPIClient`): Pipelex-branded construction (resolves `PIPELEX_API_KEY` / `PIPELEX_API_URL`, falling back to the `mthds` resolver; token optional for anonymous access; host-only base-URL validation; origin URL for `health`).
- Transport extension layer: `_request_product` (typed `ApiResponseError` mapping, empty-body tolerant, PUT/PATCH/DELETE), `_request_json` (plainer error regime), transport-failure mapping to `ApiUnreachableError`, and the `problem+json` error-body parser.
- Errors: `ApiResponseError` (with the RFC 9457 `code` discriminant) and `ApiUnreachableError`, both deriving from the protocol-base `PipelineRequestError`.
- Durable run lifecycle (`pipelex_sdk/runs.py` + client methods): owned run-lifecycle models (`RunStatus`, `RunRead`, `RunResults`, the discriminated `RunResultState`, `WaitForResultOptions`, `PollInfo`) and the polling surface `get_run_status` / `get_run_result` / `wait_for_result`, mapping the platform's `202`/`503`/`200`/`409` results semantics to a typed union.
- `start_and_wait` self-heals across hosted and bare runners: a cached `GET /v1/version` handshake picks the durable start+poll path on the hosted API and falls back to the blocking `POST /v1/execute` on a bare runner (including the case where a base-only version response hides a missing run store — `start` then surfaces `RunLifecycleUnavailableError` before any run is created). This closes a gap versus `mthds-python` (whose `start_and_wait` raises on a bare runner).
- Lifecycle errors `RunFailedError`, `RunTimeoutError`, `RunLifecycleUnavailableError`; `RunStillRunningError` (the protocol `execute()` 202-degrade error) re-exported from `mthds` so all run/lifecycle errors share one import home.
- Pipelex product surface (`pipelex_sdk/product_models.py` + client methods): the hosted management routes — user profile (`get_me`), methods catalog CRUD (`list_methods` / `get_method` / `create_method` / `update_method` / `delete_method`), organizations (`list_memberships` / `create_organization` / `rename_organization`), billing (`get_subscription` / `list_plans` / `list_invoices` / `create_checkout` / `change_plan` / `get_billing_portal`), Pipelex API keys (`list_pipelex_api_keys` / `create_pipelex_api_key` / `revoke_pipelex_api_key` / `rotate_pipelex_api_key`), the gateway inference key (`create_gateway_api_key` / `get_gateway_api_key`), onboarding (`submit_onboarding`), storage (`resolve_storage_url` / `upload`), and run records (`list_runs` / `update_run`). Documented `409`-conflict behaviors surface through `ApiResponseError.code` (`change_plan` / `get_billing_portal` ⇒ `conflict`; `create_pipelex_api_key` ⇒ `pipelex_api_key_limit_reached`).
- Pipelex validation models (`pipelex_sdk/validation_models.py`): the SDK **owns** the Pipelex-branded narrowing of the `/v1/validate` 200-diagnostic union — `PipelexValidationReport`, `PipelexInvalidReport`, the `PipelexValidationResult` discriminated union + its `PipelexValidationResultAdapter`, and the supporting `ValidationErrorItem` / `ValidationErrorCategory` / `ValidatedPipeEntry` / `DryRunStatus`. These narrow the neutral protocol bases from `mthds.protocol.models`. (They previously lived in `mthds.runners.api.models`; moved here in lockstep with `mthds 0.7.0` to complete the brand boundary — `mthds`'s own `validate()` now returns the neutral `ValidationResult`. Mirrors `pipelex-sdk-js/src/models.ts`; resolves the brand-layering follow-up #9.)
- `validate` override + `validate_files`: the Pipelex-API `/v1/validate` surface — always injects `render: ["markdown"]` (so valid and invalid verdicts both carry `rendered_markdown`), accepts a parallel `mthds_sources` array, and `validate_files` synthesizes deterministic `inline://` source labels when any file carries a URI. Parses the 200 body into the SDK-owned `PipelexValidationResult` via the inherited `_post_validate` transport seam.
- `health()`: the origin-level liveness probe — `GET {origin}/health`, served at the origin (NOT under the `/v1` prefix) and out-of-protocol. Rides the plainer `_request_json` regime (`PipelineRequestError` on a non-2xx, `ApiUnreachableError` on transport failure), not the product `ApiResponseError`.
- `execute` override + `PipelineExecuteTimeoutError`: a blocking `POST /v1/execute` killed by the hosted gateway's ~30s synchronous ceiling (a `503`/`504`, or a client-side request timeout, observed at/after ~28s) is translated into a clear `PipelineExecuteTimeoutError` pointing at the durable start+poll path — closing a JS-parity gap (the inherited base `execute` does not do this). Every other non-2xx keeps the inherited `httpx.HTTPStatusError` regime, and the protocol's 202 async-degrade still raises `RunStillRunningError`.
- `__version__` (`pipelex_sdk.version`), derived from the installed distribution metadata so it cannot drift from the `pyproject.toml` source of truth, with a test asserting the two match.

### Changed

- Requires `mthds>=0.6.1` (protocol base floor).
- `CHANGELOG.md` version headers use the workspace-wide `## [vX.Y.Z]` convention (matching `mthds-python` / `pipelex-sdk-js`), which the changelog/publish workflows key off.

### Fixed

- `PipelexAPIClient` honors an explicit `api_token=""` as a request for anonymous access even when `PIPELEX_API_KEY` (or an mthds credential) is configured. Credential resolution tests `is not None` rather than truthiness, so the first *present* layer wins, restoring the documented "empty string = anonymous" contract and matching the JS SDK's `??` precedence chain.
- `guard-branches.yml` workflow-protection job checks out the PR head (`ref: pull_request.head.sha`) instead of the base branch, so its `git diff` actually detects fork edits to `.github/workflows/*`; it gates trust on the author's **effective repository permission** (resolved via `getCollaboratorPermissionLevel`, treating only `write`/`admin` as trusted, failing closed on non-404 API errors) rather than the spoofable `author_association` label, and drops to least-privilege `permissions: contents: read`. Matches `mthds-python`.
- `tests-check.yml` no longer grants `id-token: write` to the test matrix job, which runs untrusted PR code and never uses OIDC (least privilege).
