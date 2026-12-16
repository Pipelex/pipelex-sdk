# Agent instructions — pipelex-method-webapp-js

The full project guide for AI coding agents is [`CLAUDE.md`](CLAUDE.md) — read it; everything there applies regardless of which agent you are. The rules below are the ones that cause real damage when missed:

<!-- template-only:begin -->

- **In a fresh copy of the template, `npm run create -- <bundle path | mt_… | address>` is the whole setup**, or `make create METHOD=…` where make is installed: it scaffolds the method, names the project after it, writes `.env.local` and runs `npm run all`. It asks nothing; pass `--name`, `--title` and `--description` (`NAME=`, `TITLE=` and `DESCRIPTION=` to make) only for values the method should not decide. [`docs/create.md`](docs/create.md) is the reference.

<!-- template-only:end -->

- **Add a method with `npm run add-method -- <method>`** (`make add-method METHOD=<method>` with make), never by hand — a `.mthds` file or a directory of them, a catalog id, or a published address, or, with no key, `--snapshot <link or file>`, a method snapshot. It refuses rather than overwriting; [`docs/add-method.md`](docs/add-method.md) is the reference.
- **Never edit anything under `src/generated/`** — not even a reformat. Every file carries a stamp, and any edit makes `make check` fail with `hand-edited`. Customize by wrapping from `src/types/` instead. Relatedly, `src/generated/` is excluded from Prettier and ESLint on purpose — do not "fix" that exclusion.
- **After editing anything under `methods/`, run `npm run codegen`** and commit the regenerated `src/generated/` tree in the same commit. `make check` fails until you do. Regeneration needs `PIPELEX_API_KEY`, or a method snapshot: `npm run codegen -- --snapshot <link or file>` regenerates the one method it holds.
- **Never move or reword the `add-method:` marker tokens in `src/methods.ts`.** The scaffold inserts at them and refuses when either is missing.
- **After any code change, run `npm run all`**, or `make all` (lint + format-check + typecheck + offline codegen check + unit tests + build). Do not declare a task done until it passes. If formatting fails, run `npm run format` — don't hand-edit to satisfy Prettier.
- **Prefer `make agent-test` over `make test`** — silent on success, full output on failure. Without make, on Windows for one, run `npm run test`.
- **Start the dev server with `npm run serve`** (or `make serve`), never `npm run dev` in the background: it proves the page answers and ends with one verdict line; `npm run serve -- stop` (or `make stop`) stops it.
- **No hand-written output shapes, no `as` casts on SDK output** — go through the `parseXxx()` narrowers in `src/types/`, which wrap the generated binders.
- **Server Actions return classified errors** (`{ ok: false, error }`), never throw across the server→client boundary.

Reference docs live in [`docs/`](docs/) — [`docs/add-method.md`](docs/add-method.md) for adding and removing a method, [`docs/codegen.md`](docs/codegen.md) for the generated-types design, [`docs/input-form.md`](docs/input-form.md) for how forms and result views are rendered, and [`docs/branding.md`](docs/branding.md) for how the page wears the organization's logo and colours.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
