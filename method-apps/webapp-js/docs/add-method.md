# `npm run add-method`: adding a method to the app

This app ships no method. `npm run add-method` is how one arrives, on every system, Windows included, and `make add-method` runs the same gesture with make's variables: it fetches the method's projection from the Pipelex API and writes everything the app needs around it — the method's directory, the generated tree, the typed narrower, the Server Action trio, a test, the form and the registry entry — so no app file is written by hand.

```bash
npm run add-method -- path/to/cv_screening/                        # a bundle
npm run add-method -- github.com/Pipelex/methods/text_stats@v0.2.0  # a published method
npm run add-method -- mt_ca0aa9d3-61ac-4db1-8b46-fb0cc75787df       # a method in your catalog
```

## The gesture

|            |                                                                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Make       | `make add-method METHOD=<method>\|SNAPSHOT=<link or file> [PIPE=…] [NAME=…] [LABEL=…] [DRY_RUN=1]`                                                                                                                                   |
| npm        | `npm run add-method -- <method>\|--snapshot <link or file> [--pipe …] [--name …] [--label …] [--dry-run]`                                                                                                                            |
| Needs      | `PIPELEX_API_KEY`, and a base URL that serves `/v1/codegen` and `/v1/pipe-io` and, for a selector, advertises its kind (see [The handshake](#the-handshake-and-the-base-url)). Neither, from [a method snapshot](#a-method-snapshot) |
| Exit codes | `0` written (or rehearsed), `1` refused or failed — never a thrown stack                                                                                                                                                             |

It is out of `make all` for the same reason `codegen` and `test-e2e` are: it needs a key and a network.

The method, `npm run add-method`'s first argument and `METHOD` to make, is the one required argument, unless `--snapshot` takes its place, and it is one of three forms:

- **A bundle** — a path to a `.mthds` file, or to a directory holding several (at any depth). The files are copied into `methods/<name>/`, keeping their paths relative to what you named, and the action sends them as the method's tree, `contents`, each under its path in `methods/<name>/`. A path inside `methods/<name>/` — the directory or any file in it — scaffolds that directory **in place**, all of its `.mthds` files, since that is what `npm run codegen` reads. A relative path is read from the directory the command was typed in (for `make`, the app's root), and `~/` is your home directory.
- **A catalog id** — `mt_…`, a method saved under your key's organization on [app.pipelex.com](https://app.pipelex.com). Sent as `method_id`. A bare id runs the method's latest published version, `mt_…@3` its version 3 for good and `mt_…@draft` its draft; the suffix stays in `method.json`, so the app keeps running the version it was scaffolded against, and the slug and the label come from the method's catalog name, read by the bare id. Any other suffix (`@0`, `@03`, `@Draft`, two of them) is refused before anything is sent.
- **An address** — `github.com/<owner>/<repo>[/<package>][@<tag>]`, a published MTHDS package, with or without an `https://` prefix. Sent as `method_ref`, normalized to the bare form.

An argument that names a file or a directory that exists is a path, whatever it looks like, so a directory called `bundles.v2` or `mt_drafts` is read as one. For a name that exists nowhere, the grammar decides: an address always starts with its host, and a host has a dot in it, so the argument is read as a path when it ends in `.mthds`, starts with `/`, `./`, `../` or `~/`, or has no dot in its first segment (`bundles/cv`); `mt_…` is a catalog id; everything else is parsed as an address, and refused naming all three forms when it is not one. A catalog id or an address the API cannot find is a refusal quoting the API's message.

A bundle is refused when the path does not exist, when a file is not a `.mthds` file, when a directory holds none, when the path names a symlink or a directory with one inside it, when it contains a file that is not UTF-8, when the directory contains this app, when it names `methods/` itself or a file sitting directly in it (no method is read from there), and when a method directory in place also holds a `method.json`. The directories above the path you name are not checked, so a bundle under a linked directory, such as macOS's `/tmp`, is read as usual. Whatever form `METHOD` takes, a symlinked `methods/` or `src/generated/` is refused before anything is fetched, as `npm run codegen` refuses it.

The optional arguments:

| Argument                  | What it does                                                                                     | Default                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `PIPE` / `--pipe`         | Which pipe of the method to wire, bare (`analyze_text`) or qualified (`text_stats.analyze_text`) | The pipe rule below                       |
| `NAME` / `--name`         | The kebab-case slug every derived name is built from                                             | Derived from the method                   |
| `LABEL` / `--label`       | The method's label: its tab when the app runs several, and its Run button                        | The catalog name, else the humanized slug |
| `DRY_RUN=1` / `--dry-run` | Fetch, derive and print the whole plan; write nothing                                            | off                                       |

A flag whose value is missing — or is itself another flag, which is what `--label --dry-run` looks like when the real label was dropped — is refused rather than swallowed. Through `make`, only a variable given on the command line counts (a `NAME` your shell exports is ignored), and each value is passed to the script exactly as typed.

### A method snapshot

`--snapshot <link or file>` (`SNAPSHOT=` to make) stands in for a catalog id **and for the API key**. A method snapshot is one JSON file holding what the API answers about a saved method at one version: its name, its typed artifacts, its contracts and its `.mthds` files. The gesture reads the answers from it and then does everything it does on the API's own, every refusal included. `method.json` gets the snapshot's selector, always with its version (`mt_…@3`) or `@draft`, so the app keeps running the version it was made from. Running the method still needs a key, one of the organization that holds it.

- **A link** is followed only to a hosted Pipelex API, to the `https:` API `PIPELEX_BASE_URL` names, or to the local machine, because a snapshot is code this project then runs. The project's API is the one its dev server runs on: your shell's, else an env file's, else the login's. No redirect is followed and no key is sent. npm prints the command it runs, link included, so treat the output as you would the link until it expires.
- **A link expires**, within the hour. Once it has, the refusal says to ask for a new snapshot where you got this one.
- **A link from another API than the project's** is a warning naming the `PIPELEX_BASE_URL` to set, since the method would not be found where the project runs its methods.
- **A snapshot of another format, or for another language**, is refused, and so is one that does not name a version.

The format is described at the top of `scripts/lib/snapshot.mts`.

## What it writes

For `METHOD=github.com/Pipelex/methods/text_stats@v0.2.0`, with no other arguments:

```
methods/text-stats/method.json          # { "method_ref": "github.com/Pipelex/methods/text_stats@v0.2.0" }
src/generated/text-stats/               # types.ts, binder.ts, contracts.ts, timeline.ts, codegen.lock, sources.json
src/types/textStatsPipeline.ts          # the narrower over the generated binder
src/actions/runTextStatsPipeline.ts     # the start + poll pair
src/actions/runTextStatsPipeline.test.ts
src/components/TextStatsForm.tsx        # useRunInputs + RunInputsForm + useRun + RunResult + RunProgressPanel
src/methods.ts                          # one import line (two for a catalog id), one registry entry
```

For a bundle, `methods/<name>/` holds the copied `.mthds` files instead of a manifest — or nothing new at all, for a bundle already there — and the rest is the same file set.

**Nothing is written until everything has been fetched, derived and formatted.** The gesture runs in two halves: a read-only half that parses the argument, reads the bundle or shakes hands with the API, fetches the projection and the contracts, chooses the pipe, binds the output, derives every name, checks every collision, locates the anchors in `src/methods.ts` and renders every file in memory; and a write half that runs only once all of that has passed. Every refusal happens in the first half, with nothing on disk changed. `--dry-run` stops at the boundary and prints the plan.

**A failure in the write half takes back what the write half created.** Every file it wrote, the generated tree it created and its edit to `src/methods.ts` are removed or restored, and the refusal says so — so a failed run leaves no partial slice for the next run to collide with. A directory counts as the run's only when the run made it, and is removed only once it is empty again, so files another run put there meanwhile survive. What was there before the gesture is left alone: a bundle scaffolded in place stays as it was, and its generated tree, which the run regenerates rather than creates, is kept and named in the refusal — it is what `npm run codegen` writes for those sources. Every file is also written create-only: one that appeared after the plan was made is refused, never replaced, and so is a generated tree that appeared for a method that is not scaffolded in place.

**One run writes at a time.** The write half, its rollback included, holds a lock file, `.add-method.lock` at the app's root, which git ignores. A second run that reaches its write half meanwhile is refused before it writes anything, because two runs writing at once could undo each other: a run that created a generated tree and then failed would remove it, even after the other run had rewritten it and finished. The lock is removed when its run ends, whether it succeeded or failed. A run killed outright leaves it behind, and the next run is refused with the pid the lock names and whether that process is still running; once no run is, remove the file and run again. The system may have given that pid to another process since, which then reads as running, so the refusal names the file in that case too.

**The emitted files are formatted through this repo's own Prettier config** before anything is written. They land under `src/`, which `make check` runs `prettier --check` over, so a slice whose names pushed one line past the print width would otherwise fail the very first `make all` after being scaffolded. A Prettier that cannot be loaded writes unformatted and says so; a Prettier that loads and then throws is a broken template and propagates, from the read-only half.

## The method directory is the source

`methods/<name>/` is where the method lives in the app, and both of its forms keep `methods/` the source of truth and `src/generated/` purely derived.

### A bundle

The `.mthds` files are the method. The run backend reads every one of them at request time with `loadMethodBundles("<name>")` — the directory's name, `METHOD.name`, is the only thing the action holds, never a copy of the bundle — and sends them as the method's tree, `contents`, each file's text keyed by its path inside the directory written with `/`, the tree path, in sorted order: the same map `npm run codegen` sends the crate routes, on every platform. **To change the method, edit the files and run `npm run codegen`**: `sources.json` hashes each file, so `make check` fails with the usual remedy until you do, and the run follows the edit on its own.

A bundle is sent to the API as the method's tree, each file under its path inside the bundle you named, which is the path it keeps in `methods/<name>/`, so a diagnostic names a file by that path under the line naming the bundle; the generated tree then records each file under its path from the app's root, `methods/<name>/…`, which is what the offline check compares. The path a file is sent under does not reach the artifacts, so the tree is exactly the one `npm run codegen` writes afterwards.

The run backend reads the bundle (`src/lib/runBackend.ts`), once per run: a method whose pipe takes a file hands `prepareInputs` the same tree the run sends.

### A manifest

`methods/<name>/method.json` holds exactly the selector and nothing else:

```json
{ "method_ref": "github.com/Pipelex/methods/text_stats@v0.2.0" }
```

It sits under `methods/` rather than beside the generated tree, and that placement is why the codegen scripts treat it like a bundle. `methods/` stays the source of truth and `src/generated/` stays purely derived, so every rule the [trust chain](codegen.md#the-trust-chain) rests on holds by construction: `sources.json` hashes the manifest the way it hashes a bundle, orphan detection still reads "a generated tree with no `methods/<name>/`", and `npm run codegen` regenerates selector-sourced trees beside file-sourced ones. A method directory holds either `.mthds` files or a `method.json`, never both — the two would disagree about where the tree came from, and the check refuses that naming both.

**To move to another version of a published method, edit the tag and run `npm run codegen`.** That is the whole upgrade: the manifest's hash changes, `make check` fails with the usual "run `npm run codegen`" remedy until you do, and the regenerated diff shows what the new tag changed. The run follows without an edit, because the scaffolded action does not carry a copy of the selector: it imports the manifest (`import MANIFEST from "@methods/<name>/method.json"`, the `@methods/*` alias being declared in `tsconfig.json` and `vitest.config.mts`) and sends `MANIFEST.method_ref` or `MANIFEST.method_id`. Switching a manifest from one selector kind to the other is the one edit that also needs the action changed, and `tsc` says so. See [Two source kinds](codegen.md#two-source-kinds) for the mechanics. Without a key, a catalog method is moved the same way: edit the version in `method.json`, then run `npm run codegen -- --snapshot <link or file>` with a snapshot of that version ([Regenerating from a snapshot](codegen.md#regenerating-from-a-method-snapshot)).

## One-shot, on purpose

The gesture never overwrites. Run it for a name that already exists and it refuses, naming the collision and the two ways forward: `npm run codegen` to refresh the tree, or [removing the method](#removing-a-method) to start over. A `--force` that rewrote the app files would delete work you had done in them to save you an `rm`, and the four files it writes are explicitly yours to edit from the moment they land — each carries a header saying so.

The refresh is therefore always `npm run codegen`, and it refreshes only the generated tree. A bundle scaffolded in place is the one exception to "never overwrites" on the generated side: if you had already run `npm run codegen` on it, its tree is regenerated rather than refused, because nothing in a generated tree is yours to lose. It does not re-derive the action, the narrower, the form or the registry entry: those are yours now, and a method change that alters what they need — a renamed output concept, say — surfaces as a type error against the regenerated tree, which is the loud failure you want.

Two escapes if you actually want a second slice of the same method: `--name` scaffolds beside the existing one, and `--pipe` is what makes that useful, since a package with several pipes is the usual reason.

## How each name is derived

Everything comes from one kebab-case slug.

- **The slug** is `--name` when given; otherwise the domain of the chosen pipe for a bundle, the catalog method's `name` for an id (a person chose it) and the address's last path segment for a ref — the package, falling back to the repository for an address naming no package. A bundle in place is named by its directory, which must itself be a usable slug, and a `--name` that disagrees with it is refused. It is kebab-cased (`text_stats` → `text-stats`, `CV screening` → `cv-screening`) and validated: a name that cannot be a directory, a registry id and the stem of four source files is a refusal here, not a broken import later. It must start with a letter, because it also becomes TypeScript identifiers — `3D model` is refused and needs `--name`.
- **`TextStats`** (Pascal) names the component, the three actions and the output type; **`textStats`** (camel) names the adapter module; **`Text stats`** (humanized) is the fallback label.
- **The registry id** is the slug.

## The pipe rule

A published package can carry several pipes, so the pipe is chosen by a rule that ends in a refusal rather than a guess. In order:

1. `PIPE`, if given — bare or qualified, refused if the method declares no such pipe (the message lists the ones it does), and refused as ambiguous if a bare code matches more than one domain.
2. The method's own entry pipe, `POST /v1/pipe-io`'s `default_pipe_ref`, when the method names one. It is the field a **package manifest's** entry pipe arrives in — `github.com/Pipelex/methods/documents` has no bundle-level main pipe and still has a default here. A package whose manifest declares no `main_pipe` has no default, whatever its bundles declare.
3. The only pipe, when the method declares exactly one.
4. Otherwise a refusal listing the pipes and asking for `PIPE`.

The chosen ref is split at its last dot: the domain and the code are what `requireContract` and `requireInputForm` take. The action sends the whole qualified ref as `pipe_code` beside the selector or the bundle. The runtime looks a qualified ref up exactly, while it searches every domain of the method for a bare code and refuses one that two domains declare, so the qualified form keeps a run working after the method gains a second domain. The rule reads `default_pipe_ref` for a bundle too — for a bundle, whose `.mthds` files are sent with no package manifest, it is the pipe named by the one `main_pipe` they declare. A bundle several of whose files declare a `main_pipe` has no default: the route will not choose between them, so the rule goes on to step 3 or asks for `PIPE`.

## The output: a typed narrower, a generic view

**The narrower is typed.** The ts-zod projection emits a schema and a binder for every concept the crate materializes, natives included, so `src/types/<camel>Pipeline.ts` re-exports the concept type under the slice's own name and hands `wireOutput(results)` to `parse<Code>` inside the `try/catch` that rethrows a `BadPipelineOutputError`. The concept code is the segment after the last dot of the pipe's `output.concept_ref`, and the scaffold **confirms those exports exist** in the artifacts it just fetched before writing anything — so an emitter naming change is a refusal with nothing written, not a type error in a file you did not write.

A **plural** output (a `multiplicity` other than `single`) is typed as a list of the concept — `export type <Pascal>Output = <Code>[]` — and parsed with `z.array(<Code>Schema)` over `wireListOutput(results)` rather than `wireOutput`. The runtime renders one `ListContent` two ways, and which one you get depends on the concept (measured live on 2026-09-05): a run's `main_stuff.json` carries a `{ items: [ … ] }` envelope when the worker can hydrate the concept's class (a native concept such as `native.Page`), and a run of a concept the method declares itself falls back to a bare array. `wireListOutput` (`src/lib/wireOutput.ts`) accepts both and hands back the array, so the generated element schema owns the verdict and no shape is declared in the adapter. It is confined to the one function a plural narrower calls.

**A list the method declares `X?[]` may have gaps**, which its contract says as `optional_items`: it holds one entry per item, a value or a gap, the absence document that says why the item is missing, as when a batch goes on after one item failed. The adapter types it as `ListWithGaps<Code>` and parses `z.array(itemOrGap(<Code>Schema))` over `wireListWithGaps(results)`, so the generated schema owns the verdict on every value and never sees a gap. The page shows the list with a notice above it that names each missing item by its position, with its reason. In your own code, an entry's index is its item's position:

```ts
import { absenceReason, isAbsenceDocument, pairWithInputs, withoutGaps } from "@pipelex/sdk";

const claims = withoutGaps(output); // the values alone

// For a batch that gives one item per input, over exactly these inputs, in this order.
for (const [file, entry] of pairWithInputs(files, output)) {
  if (isAbsenceDocument(entry)) console.warn(file.name, absenceReason(entry));
  else save(file, entry);
}
```

**The pinned form kernel does not type these contracts yet.** `@pipelex/mthds-form` 0.60 does not know the member `optional_items`, so `npm run typecheck` refuses the generated `contracts.ts` (TS2353) of a method one of whose pipes takes or gives an `X?[]`, once the API writes that member. Version 0.61 knows it.

An adapter written before its method moved to `X?[]` reads the list through `wireListOutput`, which refuses a gap and names the item and its reason. Write the two calls above in its place.

**The result view is projected too.** `codegen` commits `OUTPUT_FORM` beside `INPUT_FORM`, the scaffold writes a module-level `RESULT_FIELD = requireResultField(OUTPUT_FORM, CONTRACT, …)` and one `<RunResult field={RESULT_FIELD} value={state.output} name="<slug_in_snake_case>" />`, and the result renders from what the method declares — a structured concept as a labelled record, a plural one as a table, a `native.Text` as its typeset markdown, an image as the picture, streamed through the app's own `/api/assets/…` route ([`docs/input-form.md`](input-form.md) says how). A bespoke view is a choice you make for a specific output, not a hole the scaffold leaves behind.

## The form, and file inputs

The scaffolded form is the kernel composition every method gets: `useRunInputs(CONTRACT, DESCRIPTOR)` for values, readiness and the wire shape, `<RunInputsForm>` for the controls, `useRun({ start, poll })` for the run, started and then polled, `<ErrorDisplay>`, `<RunDetails>` under the result for a finished run's id and cost, and `<RunProgressPanel>` last in the column, which shows the run as it goes: its live timeline, or a status card where the base URL serves no progress ([`docs/run-timeline.md`](run-timeline.md)). **No field, label or control is written** — they come from the method's own descriptor. The full reference is [`docs/input-form.md`](input-form.md).

When the method's descriptor declares a `document`, `image` or `audio` input **at any depth** — top-level, inside a list (`cvs: Document[]`), or nested in a structured concept — the scaffolded action gains a third export, `request<Pascal>Upload`, the upload grant a dropped file is stored with before any run: it refuses a media type outside a set chosen from every file position: the formats the method states there (`file_formats`), or else its kind's own list (for a document, every format the form kernel lists for one: PDF, Word, Excel and PowerPoint files in their current and 97-2003 forms, CSV, JPG and PNG; PNG/JPEG/WebP for an image; WAV, MP3, M4A, Ogg, FLAC, AAC, AIFF, CAF, Matroska, WMA, 3GP, 3G2 and AMR for a recording, each under the one type the runtime names its format by — emitted as `ALLOWED_MIMES`, a named constant with a comment saying it is yours to change), judged by the kernel's own rule (`refuseUploadRequest` in `src/lib/fileInputs.ts`), so a file the browser reported with no type, as `application/octet-stream` or as another type the kernel lists for its format, such as `application/zip` for a `.docx`, is taken by its extension, as the dropzone takes it, a size past `MAX_FILE_BYTES` and a malformed SHA-256, then asks the run backend for the grant, passing on the digest the browser computed so a file the organization already holds is not sent again. `ALLOWED_MIMES` is written to its own module, `src/types/<camel>Uploads.ts`, because the form reads it too: the scaffolded form passes it to `useRunInputs`, which narrows each file input to those formats, so the dropzone offers exactly what the grant action grants. The start action of every method, one that takes no file included, gates before the run: the shape gate, then `checkFileInputs` over the gated inputs, which accepts only a stored or `https://` reference at a file position. Then the run backend prepares the inputs of a method that takes a file with the SDK's `prepareInputs`, given the selector or the bundle and the qualified `pipe_ref`, and allowed to upload nothing itself. The form gets the drop seam through `src/hooks/useFileInputs.ts`; the kernel's list and object controls hand a nested file to the same `onDropFile` seam at its dotted id, so the form needs nothing more for a plural file input than for a single one.

**A form with a file input holds the run while a file is uploading.** The form passes the grant action to `useFileInputs`, which unsets the field's value until storage has the file, and the form's `ready` speaks only for the inputs the gate refuses empty — so a form whose file input is optional, or a list the gate accepts empty, would otherwise run without the file just dropped. The Run button is disabled while `uploadingIds` is not empty, and the submit handler returns early on the same condition.

Depth is not a special case because the file gate does not read the value's shape to find the files: it walks the pipe's wire descriptor — the same `INPUT_FORM` entry the form is rendered from, looked up with `requireInputForm` beside the contract — exactly as the SDK's `prepareInputs` does to decide what to read. The two walks agree by construction on where the files are, so every position the SDK would resolve is one the gate has verified first. The plan the scaffold prints names those positions on a `files:` line (`cvs[]`, `packet.scan`).

### When a method's file inputs change

`npm run codegen` regenerates the contract and the input form, never the files the scaffold wrote. The start action's gates read the regenerated ones, so they stay right on their own. What the scaffold wrote for uploads does not follow:

- **A method that gains its first file input** shows a field that takes a pasted `https://` link and no dropped file: the action has no `request<Pascal>Upload`, and the form does not use `useFileInputs`. Scaffold the method again: keep `methods/<name>/`, delete the files of steps 2 and 3 of [Removing a method](#removing-a-method), then run `npm run add-method -- methods/<name>` for a bundle. For a method named by a `method.json`, remove it whole and run `npm run add-method` with its address or id. Carry over what you had edited in the action and the form.
- **A method whose file inputs take new formats**, or that gains a second kind of file, keeps the `ALLOWED_MIMES` it was scaffolded with. Edit `src/types/<camel>Uploads.ts`, which the grant action and the form both read.

## The emitted test

The scaffold writes one test file, `src/actions/run<Name>Pipeline.test.ts`, and it is deliberately fixture-free. A test that guessed input fixtures from a descriptor would be a liability the day it guessed wrong. What can be asserted without inventing data is the trust boundary: when the pipe has a gating input, `start<Name>Run({})` returns a `bad_request` **without calling the SDK**; when it has none, `{}` reaches `start` carrying the method — the selector read from the manifest, or the bundle read with `loadMethodBundles` — and the qualified `pipe_code`. A method with a file input gets one more, over its grant action: `request<Name>Upload` refuses a media type the method does not take **without calling the SDK**.

What the scaffold emits is itself proven inside `make test`: `scripts/lib/scaffold-tree.test.mts` scaffolds one slice of each source kind into a temporary copy of the app from recorded API responses, and runs `tsc`, ESLint, the offline codegen check and the emitted tests over the result. [`ci.md`](ci.md) describes it.

Everything else the slice does is covered by the shared code's own tests (`useRun`, `RunInputsForm`, `runInputs`, `durableRun`, `MethodPage`).

## The registry, and the two anchors

`src/methods.ts` holds the one array the page is rendered from: `METHODS`, one `{ id, label, Component }` per method, and for a method named by a catalog id a `catalogId` too, read from its manifest (`catalogId: textStatsManifest.method_id`, beside an `import textStatsManifest from "@methods/text-stats/method.json"`), never a copy of the id, so editing `method.json` moves it with the run. `npm run design` reads, by the first method's id, the design its app was published with ([branding.md](branding.md)); a bundle and a published address carry none. `<AppPage>` puts the methods in the page's shell, with the tabs in its header. `<MethodPage>` reads it and renders an empty state when it is empty, the one method as the whole page when it holds one, and a tab per method from the second. Nothing else in the app names a method, which is what makes a scaffolded method **one** insertion point.

The file carries two marker comments, and they are the scaffold's whole contract with it:

```
// add-method:imports
// add-method:tabs
```

The scaffold inserts its import lines directly above the first and one array entry directly above the second, refusing if either marker is missing or if the id, the component or the manifest's import name is already registered. The match is on the **token alone**, not the full comment line, so the prose after the marker can be reworded freely — but **the tokens themselves must not move, be reworded, or be deleted.** A test in `scripts/lib/add-method.test.mts` reads the real file, so a template edit that loses an anchor fails the suite rather than the next person's scaffold run.

## The handshake, and the base URL

A bundle needs no handshake: it travels inline, and the base URL only has to serve `/v1/codegen` and `/v1/pipe-io`. A selector is resolved **server-side**, so the API has to forward it. `GET /v1/version`'s `extensions` array is the SDK's documented handshake for that, and the three keyed scripts — `add-method`, `codegen` and `codegen:verify` — ask it once per run whenever a selector is involved, before anything is fetched or written. A missing extension is a refusal naming the base URL, the missing kind and what does advertise it, rather than the bare `403` an env-scoped key otherwise produces.

Two cases deliberately **proceed** rather than refuse, because in both the handshake has no verdict to give and the real call's own error is the better message: the handshake itself failing, and a response that advertises no capabilities at all.

**The default base URL, `https://api.pipelex.com`, serves all of it**: `/v1/codegen` and `/v1/pipe-io`, which `npm run codegen` and this gesture call for **every** method, and both selector kinds. A `pipelex-api` runner serves `/v1/pipe-io` from v0.33.1. The handshake matters when `PIPELEX_BASE_URL` points elsewhere, at a local stack or another deployment that may lack a selector kind, and a route the base URL does not serve is a refusal naming it. A gateway that does not route a path answers a bare `403`, as it answers a key it refuses, so a `403` that carries no problem document names both causes, `PIPELEX_API_KEY` and `PIPELEX_BASE_URL`, rather than blaming the key alone.

`/v1/pipe-io` loads the method without dry-running it. The gesture refuses a method that cannot run, one whose pipes are still declared as signatures, naming those pipes, before anything is written. It does not dry-run the method, so a method whose dry run would fail is scaffolded, and fails at its first run; the `/mthds-check` skill is the place to ask for that verdict first. Nothing in `make all` depends on any of this: `codegen:check` is pure hashing, so `git clone && make all` stays green with no key and no network.

A selector that the API cannot resolve — an unknown package, a foreign-org id — comes back as a 404, and the server's own message is printed **verbatim** under a line naming the selector. For a bad address that message lists the packages the repository does contain, which is far more useful than a guess about `PIPELEX_BASE_URL` would be.

## Removing a method

In one commit, delete:

1. `methods/<name>/` **and** `src/generated/<name>/` — `make check` fails on either half without the other. For a bundle, `methods/<name>/` is the method itself: keep a copy of the files if you want the method back.
2. `src/types/<camel>Pipeline.ts`, `src/types/<camel>Uploads.ts` when the method takes a file, `src/actions/run<Name>Pipeline.ts` and its `.test.ts`, `src/components/<Name>Form.tsx` and any test or e2e spec you wrote for it.
3. The method's import lines and its `METHODS` entry in `src/methods.ts` — the form's import and, for a method in the catalog, its `method.json` import — leaving both anchors in place.

Then `npm run all`, or `make all`. `tsc` names any dangling reference itself. Removing the last method brings the page back to its empty state.

## What this deliberately does not do

- **No result component per output shape.** `<RunResult>` renders the method's own output contract, so there is nothing per-shape left to write.
- **No prose edits.** The page heading and description come from `src/site.ts`, and the scaffold leaves them to you.
- **No `--force`, no refresh mode.** `npm run codegen` is the refresh.
- **No bundle authoring.** A bundle is copied as it is; writing or editing one is `/mthds-build` and `/mthds-edit`.
- **A warning, not a refusal, for a catalog id.** A `method_id` is scoped to one organization, so regenerating an id-sourced slice needs a key of that same organization; the gesture says so when it writes one. A published address is the portable form.

## What it leaves room for

A generative arm — a `design.ts` projection written beside `contracts.ts`, and a `make design` gesture run on a slice that already exists — is planned for the gallery first and may follow here. Nothing in the scaffold precludes it: the generated tree already holds app-derived artifacts beside the codegen ones (`DERIVED_ARTIFACTS`), a scaffolded form is yours to extend with a second import, and a registry entry is an object that can grow a field without disturbing the anchors.

## References

- [`docs/codegen.md`](codegen.md) — the trust chain this extends, and the two source kinds in full.
- [`docs/input-form.md`](input-form.md) — the kernel composition every scaffolded form is an instance of.
- `scripts/lib/add-method.mts` — the behavior, with the pure helpers each unit-tested over a table in `add-method.test.mts`.
- `@pipelex/sdk` `dist/client.d.ts` — `pipeIo` / `codegen` / `prepareInputs` selectors, and `version().extensions`.
