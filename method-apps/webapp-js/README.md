# pipelex-method-webapp-js

A Next.js 16 template for an app that runs [MTHDS](https://mthds.ai) methods through the [Pipelex](https://pipelex.com) API with [`@pipelex/sdk`](https://www.npmjs.com/package/@pipelex/sdk). Each method's input form and result view are rendered from the method's own contract, so adding a method writes no form fields and no result markup.

The template ships no method. It ships what every method needs: durable execution, a server-side input gate, file uploads, classified errors, a cost report, and the codegen kit that projects a method into typed code. One command turns a copy of it into the app for your method.

Looking for worked examples instead? [`pipelex-starter-js`](https://github.com/Pipelex/pipelex-starter-js) is the gallery this template was extracted from, with several demo methods presented as tabs.

## Use this template

This template is the `webapp-js/` directory of the [method-app family](https://github.com/Pipelex/pipelex-sdk/tree/main/method-apps), `method-apps/` in the `Pipelex/pipelex-sdk` repository, which holds one template per shape and language. A project starts as a copy of this directory alone. The family's initializer writes it into a new directory, commits it as it came, and runs `npm install` and `npm run create` there with the method you have, with no make, on every system:

```bash
export PIPELEX_API_KEY=…                               # from app.pipelex.com
npm create @pipelex/method-app@latest my-app -- --method path/to/my_method.mthds
cd my-app
npm run serve                                          # the URL, once the page answers
```

`npm run serve` starts the dev server in the background, prints its URL once the page answers, and `npm run serve -- stop` stops it; `npm run dev` runs the same server in this terminal instead, on http://127.0.0.1:4300. The npm scripts are the commands on every system, Windows included, and with `make` they are also `make serve`, `make stop` and `make dev`, as the [table below](#make-targets) lists. In Windows PowerShell 5.1, whose default execution policy refuses a typed `npm`, type `npm.cmd` in its place, as in `npm.cmd run serve`, which runs in every Windows shell; on Windows, the commands their verdicts and next steps name are spelled that way. The initializer's [README](https://github.com/Pipelex/pipelex-sdk/tree/main/method-apps/initializers/js#readme) lists its options, one per `make create` variable below.

`--method`, which the initializer hands to `npm run create` as its first argument (`METHOD` to `make create`), is a `.mthds` file or a directory of them, a method id from your organization's catalog (`mt_…`, from [app.pipelex.com](https://app.pipelex.com), or `mt_…@<version>` and `mt_…@draft` to pin a version or run the draft), or a published package address (`github.com/Pipelex/methods/text_stats@v0.2.0`). `--snapshot <link or file>` takes its place, and needs no key: a method snapshot holds what the API answers about one saved method, for a machine that has no key.

`npm run create` scaffolds the method, names the project after it (the package name, the title and the description all come from the method, and `--name`, `--title` and `--description` override them, which are `NAME=`, `TITLE=` and `DESCRIPTION=` to `make create` itself), writes `.env.local` with the base URL it ran against and, unless another env file holds a key, an empty key line for your own key, since it never copies the key your shell exports, and runs `npm run all`. It commits nothing, so `git diff` against the initializer's pristine commit shows everything it did. `--dry-run` (`DRY_RUN=1`) prints the plan first. [`docs/create.md`](docs/create.md) is the reference.

To choose every value yourself instead, open the repository in [Claude Code](https://claude.com/claude-code), run `/bootstrap`, then `npm run add-method -- <method>`.

## What a method looks like here

With no method, the page shows an empty state that names `npm run add-method`. With one method, its form is the page. With several, they are tabs. The registry is `src/methods.ts`.

`npm run add-method` (`make add-method`) writes one vertical slice per method, and `npm run create` runs it for the first one:

- `methods/<name>/` — the method's own `.mthds` files, or a `method.json` naming a method that lives elsewhere. Changing the method is editing the files, or the tag, and running `npm run codegen`.
- `src/generated/<name>/` — the method's zod schemas, binders, input and output contracts, and the codegen lock. Committed, and never edited by hand.
- `src/types/`, `src/actions/`, `src/components/` — a typed narrower, the Server Actions that start the run and poll it, with a test, and the form.
- `src/methods.ts` — one import and one registry entry, plus the import of the method's `method.json` for a method in the catalog, whose entry carries its catalog id.

The command refuses rather than overwriting a slice that already exists, and `--dry-run` (`DRY_RUN=1` to make) prints the plan without writing anything. [`docs/add-method.md`](docs/add-method.md) is the reference, including how to remove a method.

## How it works

1. A form renders the method's inputs from its committed input-form descriptor with `@pipelex/mthds-form`. A file the user drops is stored at once, straight from the browser to Pipelex storage with an upload grant the method's Server Action asks for, and the form keeps its reference. The browser hashes the file first, so a file the organization already holds is not sent again. The form then calls the `useRun` hook, which drives the run through the method's Server Actions.
2. The Server Action gates the inputs against the same committed contract — a Server Action is a public endpoint, so the browser's check is only UX — and checks that every file position holds a reference it accepts.
3. The SDK starts the run (`start`) and a poll loop reads it by its id until it ends, so a long run outlasts any single request and the page streams its live status.
4. A narrower validates the main output against the zod schema generated from the method's contract.
5. `<RunResult>` renders the validated output from the method's output-form descriptor, or `<ErrorDisplay>` shows a classified error. A file the run produced is streamed from the app's own origin through `/api/assets/…`, so the store's signed link is never what the browser fetches (the run's JSON receipt still carries it for a reader who opens that view), and `<RunDetails>` shows the run's id with a Copy button, and what the run consumed behind a closed "Usage and cost" disclosure.

The page wears the design its app was published with in Pipelex Studio: its colours, its fonts, its page layout, the organization's logo, and the form and result page designed for the method. `npm run design` reads it from the Pipelex API with your key, checks it, and writes it under `src/design/` as files of the project, which you may edit and the command never overwrites unless told to. A method with no published app, such as a bundle kept in the project, has no design, and the app shows the template's plain page. [`docs/branding.md`](docs/branding.md) is the reference.

[`docs/input-form.md`](docs/input-form.md) covers the forms and result views, and [`docs/codegen.md`](docs/codegen.md) covers the generated types and the checks that keep them current.

## Prerequisites

- Node.js 22.13+.
- Access to the **hosted Pipelex API**: sign up at [app.pipelex.com](https://app.pipelex.com) and get an API key there.

## Environment variables

| Variable           | Purpose                      | Default                   |
| ------------------ | ---------------------------- | ------------------------- |
| `PIPELEX_API_KEY`  | Bearer token used by the SDK | (required at runtime)     |
| `PIPELEX_BASE_URL` | Pipelex API base URL         | `https://api.pipelex.com` |

**`npm run create`, `npm run add-method`, `npm run codegen` and `npm run codegen:verify`, and their make targets, need `PIPELEX_API_KEY` and the network**, except that the first three take `--snapshot <link or file>`, a method snapshot, in place of both the method and the key ([`docs/add-method.md`](docs/add-method.md#a-method-snapshot)). Each one asks the API for the method's typed artifacts (`POST /v1/codegen`) and for its contracts and form descriptors (`POST /v1/pipe-io`) and, for a catalog id or a package address, checks that the base URL resolves that kind of method, naming the missing route or capability when one is not served. A method whose pipes are still declared as signatures is refused, naming them, since it cannot run yet. `make all` needs neither a key nor a network.

A variable already exported in your shell wins over `.env.local`.

An app whose method runs as a workflow on Mistral, made with `--mistral-workflow <name>`, reads `WORKFLOWS_API_KEY` and `WORKFLOWS_DEPLOYMENT` instead, with four more for the S3 bucket its files pass through, and calls the Pipelex API for nothing while it serves: [`docs/mistral-workflows.md`](docs/mistral-workflows.md).

### Where the running app finds its key

**In local development**, `npm run dev` and `npm run serve` (`make dev`, `make serve`) take `PIPELEX_API_KEY` from your shell first, then from the env files `next dev` loads (`.env.development.local`, `.env.local`, `.env.development`, `.env`), and last from the key the Pipelex login saved, `npx -y @pipelex/code-mcp@latest login` (`npx.cmd` on Windows), in `~/.pipelex/.env` or in the `.env` of the directory your shell's `PIPELEX_HOME` names. An empty `PIPELEX_API_KEY=` line counts as no key, and so does a blank value in your shell, which the dev server is started without. The login's key is handed to the dev server in its own environment when it starts and is never written into the project, so restart the dev server after putting a key of your own in `.env.local`; the `PIPELEX_BASE_URL` saved beside it comes with it only when neither your shell nor an env file sets a base URL. The login's key is for the API it was saved for, that base URL or else the default: when an env file names another API, the dev server starts without the key, says so, and needs a key of that API in `.env.local`. The dev server prints a line saying when it runs on the login's key. So one login serves the Pipelex plugin and this app on your machine, including in an app such as Claude's desktop app, where a variable set in a terminal window never reaches the agent.

**In production**, `npm run build`, `npm run start` and any deployment read the server's own environment and env files alone, never the login's file: a home directory's credentials have no business in a production server, so give it a `PIPELEX_API_KEY` of its own.

## Where the app listens

`npm run dev` and `npm run start`, or `make dev` and `make start`, listen on `127.0.0.1:4300`, which only this machine can reach. That is deliberate. The app's Server Actions run methods with the `PIPELEX_API_KEY` in the server's environment, and nothing authenticates the browser that calls them, so anyone who can reach the server runs methods billed to your key. Two variables change it, on the command line or from the shell:

| Variable   | Purpose                                                                                          | Default     |
| ---------- | ------------------------------------------------------------------------------------------------ | ----------- |
| `APP_HOST` | The interface the server binds. `0.0.0.0` opens it to your network.                              | `127.0.0.1` |
| `APP_PORT` | The port, to run a second checkout beside one that already holds 4300: `make dev APP_PORT=4301`. | `4300`      |

Widen the host only on a network you trust, for a container or to open the app on another device: `make dev APP_HOST=0.0.0.0`. The Makefile prints a warning each time a server starts beyond loopback. `npm run dev` and `npm run start` read the same two variables from the environment and fall back to the same defaults, on every system: they run `scripts/run-next.mts`, which hands them to `next` as `-H` and `-p`. In PowerShell, set one for the session with `$env:APP_PORT = "4301"` before `npm run dev`.

`npm run serve`, or `make serve`, runs the dev server in the background and never beyond loopback: it refuses an `APP_HOST` that is not, and it stops a server that turns out to listen anywhere else before a page can compile. It takes `APP_PORT` when you give one, and otherwise the first port from 4300 to 4309 that no other directory holds. It then checks that the listener is the server it started, requests the page, and ends with one line: `serving http://127.0.0.1:4300/ — "<title>"`, or a refusal or a failure naming its cause. The server's log is `.serve/server.log`. Running it again reports the same server as `already-serving`, and a server you started here with `npm run dev` is reported too and left alone. Two runs in one checkout take turns, the second waiting for the first. `npm run serve -- stop`, or `make stop`, stops only what serve started. Every line names the command you ran, npm's or make's. Serve does not go through npm to start the server: it runs what the template's `dev` script runs, `node --experimental-strip-types scripts/run-next.mts dev`, itself, passing on any plain options the script adds for `next`, so on Windows no npm and no `cmd.exe` stand between serve and the server, and no console window opens; a `dev` script that runs anything else, and a `predev` or `postdev` script, which npm would run around it, are refused as `refused: dev-script`, since serve would not start the server `npm run dev` starts. On macOS and Linux serve needs `lsof`, which macOS ships; on Linux, install it from your distribution's packages if serve says it is missing, BusyBox's included. Outside Linux it also needs to run `ps`, which a sandbox may refuse, as Codex's does on macOS: serve then says `refused: no-ps` before starting anything, and so does stop while the first process of the server it recorded still runs, leaving that server and its record as they were; both work once run outside the sandbox. On Windows it asks the same questions of `netstat` and PowerShell, which Windows ships, and stopping ends the server's whole process tree at once rather than after a grace period. Windows does not say which directory a process runs in, so there serve knows the server it started by its record in this checkout, and a server you started here by its command line, which names a file of this checkout.

## Deploy it

**On any container host**, the `Dockerfile` builds the app and serves it as a user that is not root, on port 3000 or the one `PORT` names. Give the running container a `PIPELEX_API_KEY`, and a `PIPELEX_BASE_URL` when the method is on another API than the default; the image holds neither, and `.dockerignore` keeps every `.env*` file but `.env.example` out of the build. A container has to listen on every interface, so the loopback default above does not protect it: put the host's own sign-in in front of the app, or anyone who can reach it runs methods billed to your key.

**On Mistral's app hosting**, `mistral.json` describes the app to the [Mistral CLI](https://docs.mistral.ai/studio/apps/deploy), and `npm run create` names the app after the project's folder. Every copy of the template carries it, and a project hosted elsewhere can delete it.

1. Commit the project and push it to GitHub, then run `mistral deploy`. `mistral deploy --from-disk`, which Mistral marks experimental, uploads the directory as it is instead, with no commit and no GitHub repository, which suits a coding agent's cloud environment.
2. In Mistral Studio, open the app's **Secrets** tab and add `PIPELEX_API_KEY` with the type **Secret**. The form's default type, "Config", leaves the value readable afterwards.
3. Commit and push `mistral.json`, into which the first deployment wrote a `deployment` block, then run `mistral deploy` again: a secret takes effect at the next deployment. `mistral deploy` refuses a project with uncommitted changes; with `--from-disk`, you can commit the file later.

Mistral puts its own sign-in in front of the app. Keep the `deployment` block: the next deployment updates the same app through it, and without it makes a new one.

## Make targets

Every target below that a person runs day to day is an npm script too, for a system without `make`, Windows among them: `npm run dev`, `npm run serve`, `npm run serve -- stop`, `npm run add-method -- <method>`, `npm run codegen`, `npm run check`, `npm run test` and `npm run all`. `make check` and `make all` run the same npm scripts.

| Target                    | Purpose                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `make dev`                | Start the Next.js dev server on `127.0.0.1:4300` — see [Where the app listens](#where-the-app-listens)                              |
| `make serve`              | Start the dev server in the background, prove the page answers, and print its URL                                                   |
| `make stop`               | Stop the dev server `make serve` started                                                                                            |
| `make build`              | Production build                                                                                                                    |
| `make create`             | Turn the template into the app for one method — `METHOD=<bundle \| mt_… \| address>` (needs an API key)                             |
| `make add-method`         | Scaffold a method into the app — `METHOD=<bundle \| mt_… \| address>` (needs an API key)                                            |
| `make design`             | Write the design the app was published with into `src/design/` (needs an API key); `OVERWRITE=1` replaces edited files too          |
| `make codegen`            | Regenerate `src/generated/` from `methods/` (needs an API key)                                                                      |
| `make codegen-check`      | Prove `src/generated/` is current — offline, no key                                                                                 |
| `make codegen-verify`     | Ask the API whether the committed types still match the methods (needs an API key)                                                  |
| `make test`               | Unit tests                                                                                                                          |
| `make test-e2e`           | **Optional** Playwright e2e — a live spec costs an LLM call (prompts first; auto-skips without a key)                               |
| `make check`              | lint + format-check + typecheck + codegen-check                                                                                     |
| `make all`                | check + test + build                                                                                                                |
| `make use-local`          | Install the sibling `../pipelex-sdk/js` and `../mthds-form` checkouts into `node_modules` (`SIBLINGS_DIR=` names another directory) |
| `make use-local-form`     | Install the sibling `../mthds-form` checkout alone                                                                                  |
| `make use-published`      | Restore the `@pipelex/sdk` and `@pipelex/mthds-form` versions the lockfile pins                                                     |
| `make use-published-form` | Restore the `@pipelex/mthds-form` version the lockfile pins                                                                         |
| `make local-status`       | Say whether each `@pipelex` package comes from a sibling checkout or from npm                                                       |

`make help` lists them all.

## Stack

Next.js 16 (App Router), React 19, TypeScript 5 (strict), Tailwind CSS 4 (configured in CSS), Vitest 4 with Testing Library, Playwright, ESLint 9, Prettier 3, Husky with lint-staged, [`@pipelex/sdk`](https://www.npmjs.com/package/@pipelex/sdk) and [`@pipelex/mthds-form`](https://www.npmjs.com/package/@pipelex/mthds-form).

## Documentation

- [`docs/create.md`](docs/create.md) — turning the template into the app for one method.
- [`docs/add-method.md`](docs/add-method.md) — adding a method, and removing one.
- [`docs/mistral-workflows.md`](docs/mistral-workflows.md) — a method that runs as a workflow on Mistral.
- [`docs/codegen.md`](docs/codegen.md) — the generated types and the checks that keep them current.
- [`docs/input-form.md`](docs/input-form.md) — how the input form and the result view are rendered from a method's contract.
- [`docs/run-timeline.md`](docs/run-timeline.md) — a run's live progress under its form: its styles, where its words and stages come from, and what leaves the server.
- [`docs/errors.md`](docs/errors.md) — what a person reads when something fails, and where a failed run's reason comes from.
- [`docs/branding.md`](docs/branding.md) — how the app wears the design it was published with, and how a project changes it.
- [`docs/ci.md`](docs/ci.md) — what the pull-request checks prove.
- [`docs/chrome-lineage.md`](docs/chrome-lineage.md) — what this template took from the gallery, and what it changed.
- [`CLAUDE.md`](CLAUDE.md) — the project guide for coding agents.

## License

This project is licensed under the [MIT license](LICENSE). Runtime dependencies are distributed under their own licenses via npm.
