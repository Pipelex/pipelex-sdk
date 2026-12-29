# Changelog

## [Unreleased]

### Changed

- **A long text whose form the SDK cannot read says to upgrade it**: when a run's result fails with the reason `concepts_unreadable`, which the `pipelex-sdk` release after 0.98 raises when the API describes a result in a way it does not know, the hint says to upgrade `pipelex-sdk` and then read the result again, never that the result is lost.

## [v0.98.1] - 2026-12-28

### Added

- **Lists with gaps**: `make add-method` writes, for a method whose output is declared `X?[]`, a command that keeps each gap, the absence document of a missing item, in its place, prints the whole list as JSON, and says on stderr how many items are missing and why the first one is. `read_entries`, `dump_entries` and `print_missing_items` in `widget/outputs.py` do it.

### Changed

- **`list_items` refuses a gap**: a list the method declares without gaps that holds one raises a `TypeError` naming the item and its reason. A generated model whose fields are all optional would have read it as an item of empty fields.
- **The starter runs on `pipelex-sdk` 0.98.0 and `mthds` 0.36.0**: moved from 0.97.0 and 0.35.0.

## [v0.97.1] - 2026-12-28

### Changed

- **The starter runs on `pipelex-sdk` 0.97.0 and `mthds` 0.35.0**: moved from 0.93.1 and 0.33.0. `make add-method` reads a method's contracts whether or not they state an output's `presence`, which the MTHDS standard 13.0.0 adds and which the older SDK refuses. The SDK also refuses a method whose `.mthds` file holds what looks like a key, before anything is sent.

## [v0.93.2] - 2026-12-23

### Changed

- **The starter runs on `pipelex-sdk` 0.93.1**: moved from 0.90.0, with `mthds` still at 0.33.0. A long text, HTML or JSON value that a run keeps in storage now loads with its value when its reference spells that value's own field as `null`, as in `{"url", "size", "mime_type", "preview", "text": null}`. It loaded as `None` before, so the generated model a command reads the result with refused it. A project made earlier takes the fix with `uv lock --upgrade-package pipelex-sdk`, then `make install`. Nothing else changes in what the starter does.

## [v0.90.1] - 2026-12-20

### Changed

- **`make validate`, `make lint` and `make format` run `plxt` from `pipelex-tools` 0.16.0**: moved from 0.7.2. Its schema is that of MTHDS `11.2.0`, so it accepts what the standard added since, such as a `PipeTranscribe` step, a pipe's `action` and `hints` or an input's `file_formats`, and refuses what the standard no longer allows, such as a `PipeFunc` whose `function_name` is not an import path. `plxt` now also sends anonymous usage statistics, never a method, a file name or a path, and says so on its first run: turn them off with `plxt usage-stats disable`, `DO_NOT_TRACK=1` or `PIPELEX_USAGE_STATS=0`.

### Fixed

- **`make add-method` reads a method whose file inputs state their formats**: the starter moves from `pipelex-sdk` 0.80.0 and `mthds` 0.30.1 to 0.90.0 and 0.33.0, whose models know `file_formats`, where the older ones refused the answer of the API for such a method. `widget attended` also runs against an open-source runner that declines asynchronous execution: the SDK then sends the method in one request, where the command failed. On the hosted API nothing changes.

## [v0.89.1] - 2026-12-17

### Fixed

- **Lockfile refresh past open advisories**: a project made from the template installs `anyio` 4.14.2, `certifi` 2026.11.20 and `Pygments` 2.21.0, each past its advisory, with no range changed in `pyproject.toml`.

## [v0.83.0] - 2026-12-10

### Changed

- **`widget attended` runs through the SDK's `start_and_wait`, and runs against a self-hosted runner**: its lifecycle helper calls `client.start_and_wait`, printing the run id from `on_started` before the first poll, where it called `client.start` then `client.wait_for_result` itself. On the hosted API nothing changes: the run is durable, its id is printed first and a Ctrl-C still names `widget detached wait <id>`. Against a self-hosted open-source runner whose `/v1/version` answer names `pipelex-api`, as the open-source `pipelex-api` does, the pinned `pipelex-sdk` sends the method in one request and hands back the same result, so `widget attended` works there where it was refused, and there is no run id to print. A runner that names no implementation or another one, and declines the durable start with a `501` naming `asynchronous execution` rather than a missing route, is not yet sent the method in one request: that fallback arrives with a later `pipelex-sdk`. `widget detached` against such a runner now hints at `widget attended` where it hinted at `widget blocking`, and a server's refusal reaching `widget attended` now hints at `PIPELEX_BASE_URL` instead of sending you back to `widget attended`; `widget.errors.present_error` takes the failing group as `command`. A long text of a one-request result that fails to load says the result was kept nowhere and, only when a second try can pass, that trying again runs the method again.

### Removed

- **`widget blocking` is gone (Breaking)**: the hosted API refuses the blocking execute, since its gateway cuts a single request off at about 30 seconds, so the group, its `widget/blocking/` package, its `execute_pipe` helper and `MODE=blocking` in `make add-method` are removed, with the `blocking` flag of `widget.errors.present_error` and the error presentation that only served a blocking run cut off at the gateway. The CLI has two execution modes, `widget attended` and `widget detached`, and every demo runs in both. A command of your own under `widget blocking` moves to `widget attended`, which hands back the same `RunResults`.

## [v0.81.0] - 2026-12-07

### Changed

- **The starter runs on `pipelex-sdk` 0.80.0, with `mthds` 0.30.1**: moved from 0.69.5 and `mthds` 0.28.0. `summarize-pdf` uploads its document through an upload grant, describing the file by its size and SHA-256 so nothing is sent when the organization already holds those bytes and otherwise sending them straight to storage under a time limit that grows with the file, where it sent them base64 through `POST /v1/upload`, a route the platform retires, so a run on a local file keeps working once that route is gone. `mthds` 0.30.1 follows MTHDS standard 10.0.0, so a manifest whose `mthds_version` reads an exact `9.2.0` or `^9.0.0` no longer passes while `>=10.0.0` does. A run's result too large to come back inline, which the platform hands back by link, is fetched by `widget attended`'s and `widget detached`'s reads of the result and arrives as its content. `make add-method` refuses an `audio` input, the kind `mthds` 0.30.1 adds, as it refuses an `image` one, naming the input, where it would have ended in a `KeyError`. The SDK's other changes in between, branding kits and fixed inputs among them, reach nothing the starter calls.

## [v0.71.0] - 2026-11-26

### Fixed

- **`make agent-check` and `make agent-test` sync `.venv` again when `uv.lock` moved**: their guard, now `install-if-needed` where it was `install-if-missing`, runs `make install` when `uv.lock` is newer than the last sync of `.venv`, which `make install` and `make update` record in `.venv/.uv-lock-synced`, so a project that pulled or merged a new lock no longer checks and tests against the packages it held before. A `.venv` synced before this change is synced once more.
- **`make update` upgrades `uv.lock`**: it runs `uv lock --upgrade` and syncs `.venv` with the result, where it compiled a `requirements.lock` nothing read and left `uv.lock`, what `make install` and the CI install from, as it was. `make cleanlock`, which only deleted that file, is gone, and `make reinstall` is `cleanenv` then `install`.
- **A blocking run's long text arrives as its text, and a text that fails to load reads as such**: `widget blocking` loads the stored texts of the result with `pipelex_sdk.artifacts.load_stored_texts` after lifting the answer, so a `Text`, `Markdown`, `Html` or `JSON` output the runtime kept apart reaches the generated model as its value, where it arrived as its `{url, size, mime_type, preview}` reference and the model refused it. A stored text that cannot be loaded, in any mode, now opens with "The run finished, but its result could not be loaded", with `Where:` and `Why:` lines, where it read as the API out of reach or as files that failed to save; the read's verdict is folded into the hint rather than printed as a retry line: in blocking mode the result is kept nowhere but in its answer, and only a failure that can pass on a second try is sent round to running the method again, while in the durable modes such a failure is read again with `widget detached wait`.

## [v0.70.0] - 2026-11-25

### Changed

- **The starter runs on `pipelex-sdk` 0.69.5, with `mthds` 0.28.0**: moved from 0.53.0 and `mthds` 0.25.0. An attended run, and a detached run's `wait` and `result`, hand back a `Text`, `Markdown`, `Html` or `JSON` output the runtime stored apart as its text, never as its `{url, size, mime_type, preview}` reference, and a text that cannot be loaded is presented from its problem like any other failure; a blocking run's output is lifted as before, without that load. A failure's title and next step read in the core error registry's new wording, written for someone following a run of a method they did not write, so `pipe.output_invalid` reads "A step's result does not have the structure the method declares", while every code stays the same. `mthds` 0.28.0 follows MTHDS standard 9.0.0, so a manifest whose `mthds_version` reads `^8.0.0` no longer passes. The SDK's other changes in between, the run history across methods, the template catalog, layouts, showcases and webhooks among them, reach nothing the starter calls.

### Fixed

- **A blocking run cut off at the hosted ~30s cap reads as the cap again**: the hosted platform now answers that cut-off with a `502` problem coded `run.outcome_unknown` naming the run, which the starter printed as "The API answered 502" with no next step; a blocking run now says the platform lost the run's answer, that the run may still be going and that the ~30s cut-off is the usual cause, and hints to switch to a durable run, as it does for the SDK's own `client.outcome_unknown`.

## [v0.69.0] - 2026-11-16

### Fixed

- **The tests read the next SDK's download verdicts**: the tests build a download verdict's entries with `kind`, which `pipelex-sdk` requires from the release that saves stored texts as text files, so they pass on the SDK the starter pins and on the next one, and the verdict fixtures name a refused reference by the platform's code, `pipelex.org.mismatch`.

## [v0.61.0] - 2026-11-07

### Fixed

- **The docs' published-method example runs on today's engines**: `docs/add-method.md` and `docs/codegen.md` name `github.com/Pipelex/methods/text_stats@v0.2.0`, where they named `text_stats@v0.1.1`, whose flat `PipeFunc` function name every engine from pipelex 0.87.0 on refuses, so `make add-method` with the example's address failed.

## [v0.54.0] - 2026-10-25

### Changed

- **`widget/errors.py` reads a failure from its problem document (Breaking)**: the starter runs on `pipelex-sdk` 0.53.0, moved from 0.48.1, with `mthds` 0.25.0 unchanged, and every SDK error is presented from the MTHDS problem it carries, `exc.problem`, never from its class or from the `error_type`, `user_action`, `retryable` and `validation_errors` the SDK no longer has, so a refusal, or a failed run read from its own problem nested in `run.failed`, prints its reason, each fault with the pipe, field or file it names, who acts, its next step, whether running it again can succeed (an unknown outcome pointing at `widget detached status <id>`) and a line to quote to support with the run, the code and the request id. `problem_lines` takes a problem where it took the error, `present_failed_run` takes the run's problem as `run_error` where it took a stored report, `report_lines` is gone, and the blocking group passes `blocking=True` to `present_error`, which is how a run cut off at the gateway is told to rerun with `widget attended`. `make codegen` and `make add-method` word a refusal from its problem's code and list its faults from `errors`, and a bare `403` with no problem document names both the key and the base URL, since a gateway answers it both to a key it refuses and to a path it does not route. The SDK's other changes in between, an organization's branding, its files and copying a method into another organization among them, reach nothing the starter calls.

## [v0.51.0] - 2026-10-23

### Added

- **`.python-version` pins the project's Python to 3.13**: uv reads the file, as pyenv, mise and `actions/setup-python` do, so `make install`, `uv sync` and `uv run` build `.venv` on 3.13 rather than on the newest Python on the machine, and the next `make install` moves an environment built on another Python back to it. Each job of the lint and tests matrices in `.github/workflows/` sets `UV_PYTHON` to its version for the whole job and ends by checking that `.venv` runs that version.

### Fixed

- **`PYTHON_VERSION=<version> make install` moves an existing environment to that version**: the `Makefile` takes the version from `PYTHON_VERSION`, then `UV_PYTHON`, then `.python-version`, and exports it as `UV_PYTHON`, so the `uv sync` it runs builds `.venv` on that version, where an existing `.venv` used to keep the Python it was created with.

## [v0.49.0] - 2026-10-23

### Changed

- **The starter runs on `pipelex-sdk` 0.48.1, with `mthds` 0.25.0, and sends a bundle as its tree (Breaking)**: moved from 0.45.0 and `mthds` 0.22.0, its lifecycle helpers `execute_pipe`, `start_and_wait` and `start_pipe` take the bundle as `contents`, each `.mthds` file's text keyed by its path in the method's directory, where they took `mthds_contents`, a list of texts, so a command of a project's own passes `contents={"main.mthds": bundle}` where it passed `mthds_contents=[bundle]`. `make codegen` sends each method directory the same way, so a refusal names a file by its path inside `widget/methods/<name>/`, under the line naming the method, where it named it by its path from the repository's root.

## [v0.46.0] - 2026-10-19

### Changed

- **The starter runs on `pipelex-sdk` 0.45.0, with `mthds` 0.22.0**: bumped from 0.39.0 and `mthds` 0.21.0. `mthds` 0.22.0 reports MTHDS standard 7.0.0 and Protocol 1.0.0, which nothing in the starter reads, and its other breaking changes sit in the lock, cache and manifest of method packages, which the starter does not use. The SDK's changes in between reach nothing the starter calls.

## [v0.41.0] - 2026-10-13

### Changed

- **The starter runs on `pipelex-sdk` 0.39.0, with `mthds` 0.21.0**: bumped from 0.35.1 and `mthds` 0.19.0. A refused request read out in detail now ends with a `Retry:` line even when the API sent no `retryable` of its own, since the SDK now always decides one, from the API's error domain or else from the status. A run start the API answers with a server error other than a `501` or a `503` saying starts are unavailable, or with a `408`, or that loses its connection once sent, no longer says that running it again may succeed, since the SDK now judges that such a start may have created a run and that a second attempt could pay for it twice. `mthds` 0.21.0 reports MTHDS standard 5.0.0, which nothing in the starter reads, and the SDK's other changes in between reach nothing it calls.

## [v0.39.0] - 2026-10-12

### Changed

- **A failed run's report is described as the platform serves it**: `docs/cli-architecture.md` and the docstrings of `present_failed_run` and `report_lines` say that the platform serves the runner's STRICT projection of a run's report, whose `message` is the author's copy only when `caller_facing_message` is true and `An internal error occurred.` otherwise, so a provider's raw text no longer reaches the terminal from a hosted run; the report is still printed as it came. They also say which runs hold no report, since a cancelled, terminated or timed-out run holds one when a completion callback carried one.

## [v0.37.0] - 2026-10-09

### Changed

- **Sign-up points at app.pipelex.com**: the README and `.env.example` say to sign up and get a key at app.pipelex.com, where they sent you to a waitlist, and the self-hosted option names the API server's current home, the `api/` member of `Pipelex/pipelex`, published as `pipelex-api` and the `pipelex/pipelex-api` image.

## [v0.36.0] - 2026-10-09

### Changed

- **The starter runs on `pipelex-sdk` 0.35.1, with `mthds` 0.19.0 unchanged**: a request that gets no answer from `execute` or `start` is now presented as an unreachable API with the `PIPELEX_BASE_URL` hint, as on every other route, where a failed connection crashed with httpx's traceback, and a blocking run whose connection timed out is no longer reported as one the gateway cut off. `make add-method` checks a catalog id with the SDK's `parse_method_selector` instead of its own copy of the grammar, so a malformed id or suffix is refused in the SDK's words. The SDK's reshaped method routes reach nothing in the starter, so no project has to act.

## [v0.35.0] - 2026-10-08

### Added

- **A catalog id may pin a version**: `make add-method` takes `mt_…@<version>` and `mt_…@draft` beside a bare `mt_…`, which runs the method's latest published version, and keeps the suffix in `method.json`, so the command runs the version it was scaffolded against. A malformed suffix is refused. `docs/add-method.md` describes the forms, and the Makefile's usage line names them.

## [v0.34.0] - 2026-10-08

### Changed

- **`pipelex-sdk` 0.31.0 and `mthds` 0.19.0 are the floors (Breaking)**: bumped from 0.30.0 and 0.18.0, the `mthds` that both `pipelex-sdk` and `pipelex` now pin, so a project can install the two together again. `mthds` 0.19.0 reads a stuff's `concept` as its ref string, which nothing in the template reads; a project's own code that read `stuff.concept.code` reads `stuff.concept` instead.

## [v0.32.1] - 2026-10-07

### Fixed

- **The template repository receives what v0.32.0 lists**: the release of v0.32.0 failed before it exported the starter, so `Pipelex/pipelex-starter-python` never received 0.32.0, and this version is the first it receives since 0.29.1, carrying the changes listed under v0.32.0.

## [v0.32.0] - 2026-10-07

### Changed

- **`pipelex-sdk` 0.30.0 and `mthds` 0.18.0 are the floors**: bumped from 0.14.0 and 0.17.0. A project made from the template that lists the model deck with the client's `models()` no longer fails the whole call on a deck holding a `judgment` model: `mthds` 0.18.0 reads that category, and keeps the raw string in `ModelInfo.type` for a category it does not know. The SDK's breaking changes in between, run-history rows reduced to `RunHistoryItem`, `PipeStatus` removed, an optional `main_stuff` and `prepare_inputs` reading `POST /v1/pipe-io`, reach nothing the starter calls: it reads `main_stuff` only from a full results read, where a completed run without one still raises `MissingMainStuffError`.

## [v0.29.1] - 2026-10-02

### Fixed

- **Exported to the template repository**: 0.29.0 was released in `Pipelex/pipelex-sdk` but never exported to `Pipelex/pipelex-starter-python`, because that release stopped before its export, so 0.29.1, which carries the same template, is the first version the template repository receives from `Pipelex/pipelex-sdk`.

## [v0.29.0] - 2026-10-02

### Changed

- **Version 0.29.0, shared with the SDKs**: the template is now developed in the `starter-python/` directory of `Pipelex/pipelex-sdk` and exported to `Pipelex/pipelex-starter-python` at each release that ships it, under the one version number it shares with `pipelex-sdk`, `@pipelex/sdk`, the JavaScript starter and `@pipelex/create-method-app`, so its number jumped from 0.2.1 to 0.29.0 for that reason alone, and its later versions may skip numbers.
- **The tests workflow no longer grants an OIDC token**: `.github/workflows/tests-check.yml` asks for `contents: read` alone, since the tests never use OIDC and run the pull request's own code.
- **The workflows run on Node 24 actions**: `.github/workflows/lint-check.yml`, `tests-check.yml` and `package-check.yml` use `actions/checkout@v5`, `actions/setup-python@v6` and `astral-sh/setup-uv@v7` instead of `actions/checkout@v4`, `actions/setup-python@v4` and `astral-sh/setup-uv@v3`, whose Node runtimes GitHub Actions has retired, so a project made from the template no longer starts with a deprecation warning on every job; a project made earlier makes the same changes in those three files.

## [v0.2.1] - 2026-10-01

### Fixed

- **A project made from the template no longer runs Pipelex's own workflows**: the CLA assistant, the branch-flow guard, the release version and changelog checks and the GitHub Release job run only in `Pipelex/pipelex-starter-python`, so a repository created with "Use this template" no longer fails every pull request for want of the CLA app's secrets or asks its contributors to sign Pipelex's CLA. `/bootstrap` now deletes those workflows and the template's `release` skill, and keeps `lint-check.yml`, `tests-check.yml` and `package-check.yml` as the project's CI; a project made earlier deletes the same files by hand.

## [v0.2.0] - 2026-09-27

### Changed

- **`pipelex-sdk` 0.14.0 and `mthds` 0.17.0 are the floors, and `httpx` is no longer a dependency (Breaking)**: from `pipelex-sdk` 0.14.0 every route, `execute` and `start` among them, raises the typed `ApiResponseError` on a non-2xx answer, so each mode's `_run()` catches `PipelineRequestError` with no second arm for a raw `httpx.HTTPStatusError`, and nothing in the project parses one any more. Code copied from the starter that caught `httpx.HTTPStatusError` catches `ApiResponseError` and reads `exc.status` where it read `exc.response.status_code`.

### Fixed

- **A refused run says why, where and what to do**: a method the API refuses to run, met by `widget blocking …`, `widget attended …` or `widget detached …`, now prints the refusal's reason, the pipe or concept each of its validation errors names, the next step the server advises and whether running it again can succeed, the same lines a failed run prints, instead of the reason alone; a reason that spans lines hangs under its label. Any other refused request reads out its reason the same way, an authentication failure included, beside the API-key hint.
- **`make codegen` and `make add-method` tell a missing route from a 404 the route answered**: a 404 carrying the runner's error class, such as a `method_ref` whose package does not exist, is reported with the server's reason instead of sending you to check `PIPELEX_BASE_URL`, and any other refused request prints the server's next step under its reason.

## [v0.1.1] - 2026-09-27

### Changed

- **The demos name their pipe by its qualified reference**: every demo command, in every mode, sends `pipe_code` as `domain.pipe_code` (`extract_entities.extract_entities`) rather than the bare code, the exact key the runtime resolves. A bare code is searched for across every domain of the bundle and fails as ambiguous once two domains declare it, so code copied from a demo keeps working as its bundle grows; rename a bundle's `domain` and its call sites together.
- **`pipelex-sdk` 0.13.0 and `mthds` 0.16.0 are the floors**: the failed-run presentation reads the SDK's typed error report, which first shipped in `pipelex-sdk` 0.13.0, and `mthds` follows the version that release pins exactly.

### Fixed

- **A failed run says why**: a durable run that ended without a result, whether met by `widget attended …`, `widget detached wait` or `widget detached result`, now prints the reason the runner stored for it (its title and message), the next step it advises and whether running it again can succeed, instead of repeating its status; `widget detached status` prints the same lines under the status. A run that ended with no stored report, such as a cancelled one, says that no reason was recorded, keeps the platform's own sentence and says what is left to do.
- **An error that stops a command prints the server's text as it came**: a bracketed span in the message, its explanation or its hint, and in a failed run's stored report read out by `widget detached status`, such as a provider's `[/x]`, is no longer read as Rich markup, so it neither disappears nor crashes the print.

## [v0.1.0] - 2026-09-22

### Highlights

**A Python starter for the hosted Pipelex API.** The starter runs MTHDS methods with `pipelex-sdk` and never installs the `pipelex` runtime: the `.mthds` bundle is read from disk and sent to the API, which runs the method and returns the output. Copy it with "Use this template", then run `/bootstrap` to make it yours.

### Added

- **Execution modes as command groups**: `widget blocking …` runs a method in one call and dies at the hosted cap, `widget attended …` starts a durable run and waits for it, and `widget detached …` starts one and collects it later with `status`, `result` or `wait`. Each mode is a self-contained file meant to be diffed against the others, and nothing about the run lifecycle is shared.
- **The demos, in every mode**: `extract-entities` takes text, `summarize-pdf` uploads a file to hosted storage and sends its URI, and `generate-image` is the slow case that overruns the blocking cap on purpose. Every demo runs with zero arguments by falling back to a built-in sample.
- **Generated typed clients**: `make codegen` projects each bundle's concepts into `widget/generated/<method>/models.py` through the hosted codegen route, and `make codegen-check` verifies the committed trees against their locks offline. The same check runs in the test suite, so a tree that drifted from its lock fails in CI.
- **`make add-method`, for a method that lives elsewhere**: a catalog id or a published address becomes a `method.json` manifest, a generated tree and one Typer command in the mode you name, with parameters derived from the method's own input form and nothing method-shaped written by hand.
- **Cost reports and produced files**: every result-producing command prints a per-call cost report to stderr and brings the files a run produced down to `downloads/`, with links minted fresh rather than read from the expiring result.
- **Structured errors with hints**: an SDK or HTTP failure is mapped to a message and a hint naming the mode group to use, read from the API's RFC 7807 problem body rather than from a stringified exception.
- **`/bootstrap`**: the Claude Code skill that turns a fresh copy of this template into a named project, renaming the `widget` placeholder everywhere it appears and refusing to hand back a half-renamed tree.
- **`AGENTS.md`**: the damage-causing rules for any coding agent, beside `CLAUDE.md`.
