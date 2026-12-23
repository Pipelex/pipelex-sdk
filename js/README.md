# @pipelex/sdk

TypeScript SDK for the **Pipelex hosted API** — execute MTHDS methods, manage runs, and call the product surface (methods catalog, organizations, billing, API keys, storage) from Node.

> Pipelex is the runtime/product. [MTHDS](https://mthds.ai) is the open standard it implements. This SDK speaks to the hosted Pipelex API; the pure protocol wire types it builds on come from the [`mthds`](https://www.npmjs.com/package/mthds) package via its `mthds/protocol` subpath.

## Status

Early. `PipelexApiClient` implements the MTHDS protocol-execution routes (`execute` / `start` / `validate` / `models` / `version`), the crate routes (`resolve` / `codegen` / `pipeIo`), the model reference check (`checkModelReference`), the durable run lifecycle (`start` → poll → result), and the Pipelex product routes (user profile, methods catalog, organizations, billing, API keys, onboarding, storage, runs list/update).

`execute`, the blocking `POST /v1/execute`, runs against an open-source runner. The hosted API runs a method only through the durable lifecycle, so against a target whose `/v1/version` handshake names it (`pipelex-hosted`), `execute` throws `ExecuteUnsupportedError` before sending anything: run a method there with `startAndWaitForResult`, which starts it and waits for its result, and runs the blocking execute itself on a bare runner. See [`docs/errors.md`](./docs/errors.md#a-run-that-may-have-started--outcome_unknown).

Besides the client, the package exports `runCodegenCheck` — a **pure** offline check that verifies a committed `codegen()` tree still matches its `codegen.lock`. It needs no server, no key, and no client instance, so it fits a CI job. See [`docs/crate-routes.md`](./docs/crate-routes.md#the-offline-check--runcodegencheck).

It also exports `summarizeUsage`, which folds a completed run's usage records into one null-aware summary — total cost, input and output tokens, and a per-pipe rollup — without any I/O. See [`docs/run-usage.md`](./docs/run-usage.md#summarizing-a-run--summarizeusage).

## Install

```bash
npm install @pipelex/sdk
```

## Run a method from the command line

The package publishes one command, `pipelex-sdk`, so a method runs with nothing installed but Node 22.12 or later and a key in `PIPELEX_API_KEY`:

```bash
npx @pipelex/sdk run --method github.com/acme/methods/receipt-review@v1.0.0 --inputs-template > inputs.json
npx @pipelex/sdk run --method github.com/acme/methods/receipt-review@v1.0.0 --inputs inputs.json
```

`--method` takes a published address, a catalog id (`mt_…`, which runs the method's latest published version, `mt_…@<n>` for a fixed version or `mt_…@draft` for its draft) or a local `.mthds` file or bundle directory. The run's main output is printed on stdout as JSON, and the run id, each uploaded file and every error on stderr. `script` writes a method its own command, a shell script pinned to this SDK's version:

```bash
npx @pipelex/sdk script --method github.com/acme/methods/receipt-review@v1.0.0
./receipt-review --inputs inputs.json
```

See [`docs/cli.md`](./docs/cli.md) for every flag, the output, the exit codes and Ctrl-C.

## Usage

```ts
import { PipelexApiClient } from "@pipelex/sdk";

// Base URL + key from PIPELEX_BASE_URL / PIPELEX_API_KEY, or pass them explicitly.
// `requestTimeoutMs` sets the client's request ceiling, twenty minutes by default.
const client = new PipelexApiClient({
  baseUrl: "https://api.pipelex.com",
  apiKey: process.env.PIPELEX_API_KEY,
});

// Validate a method from its directory (a 200-diagnostic verdict, discriminated on `is_valid`).
const report = await client.validate({ directory: "methods/demo" });
if (report.is_valid) {
  // Run it and wait for the result (durable start + poll on the hosted API).
  const result = await client.startAndWaitForResult({
    directory: "methods/demo",
    pipe_code: "demo.greet",
  });
  // Every completed run delivers a resolved `main_stuff`, and every named stuff of
  // the run in `working_memory`.
  console.log(result.main_stuff);
}

// Or run a published method by address — resolved server-side (fetch at tag,
// commit SHA recorded as provenance on the start ack). Requires pipelex-api >= 0.21.0;
// on api.pipelex.com, availability follows the platform deploy that forwards it.
const ack = await client.start({
  method_ref: "github.com/Pipelex/methods/documents@v0.1.0",
  inputs: { document: { url: "https://example.com/report.pdf" } },
});
console.log(ack.method_provenance); // { address, tag, commit_sha }

// Or run a saved method by its catalog id. A bare id runs its latest published version,
// `mt_…@3` version 3 and `mt_…@draft` its draft; the ack says which version runs.
const saved = await client.start({ method_id: "mt_abc123@3", inputs: {} });
console.log(saved.method_version); // 3

// Or run a tree or an address in a workspace other than your organization's Default one, its
// files uploaded there first. Requires a release of the hosted platform that takes `workspace_id`.
const workspace_id = "ws_abc123";
const prepared = await client.prepareInputs({
  directory: "methods/demo",
  inputs: { document: "./report.pdf" },
  upload: { workspace_id },
});
await client.start({ directory: "methods/demo", inputs: prepared.inputs, workspace_id });
```

### A start you can retry: `idempotencyKey`

`start` and `startAndWaitForResult` take an optional `idempotencyKey`, sent as the `Idempotency-Key` header of `POST /v1/start`. The hosted API binds the key to the run the first request starts, so the same start sent again under the same key is answered with that run and starts nothing: a start whose answer was lost can be sent again without paying for a second run. Generate one key per run, and keep it with the options, unchanged, across that start's retries:

```ts
import { isProblemError } from "mthds/protocol";

const options = { method_id: "mt_abc123", inputs, idempotencyKey: crypto.randomUUID() };
const ack = await client.start(options).catch((err: unknown) => {
  // The run may exist: under the same key, the same start is answered with it.
  if (isProblemError(err) && err.retry === "outcome_unknown") return client.start(options);
  throw err;
});
```

A key is 1 to 255 visible ASCII characters; a key reused with other options is refused with a `409` `request.idempotency_conflict`, and one whose earlier start is still being handled with a `409` `request.idempotency_key_in_use` whose `retry` is `yes` ([`docs/errors.md`](./docs/errors.md#a-starts-idempotency-key--idempotencykey)). A bare runner ignores the header.

### Checking a model reference

`checkModelReference` asks the runner whether a reference a method's `model` field could name resolves, as what kind and to which model (`GET /v1/models/check`, served by `pipelex-api` from pipelex 0.78.0). A reference that resolves nowhere is a verdict, not an error, and narrowing on `kind` types its `matches`:

```ts
const verdict = await client.checkModelReference("$writing-factual", "llm");
if (verdict.resolution === "resolved") {
  for (const match of verdict.matches) {
    // `resolves_to` is null when the name exists but a run through it would reach no model.
    console.log(match.category, match.resolves_to ?? "warning: no model the runner can call");
  }
  if (verdict.kind === "preset") console.log(verdict.matches[0]?.description);
} else {
  console.log(verdict.other_kinds, verdict.suggestions); // what the caller may have meant
}
```

A reference the runner cannot read at all (blank, a sigil alone, too long) or an unknown category throws `ApiResponseError`, a `422` `request.invalid` whose `location.field` names `reference` or `type`.

### Product routes

The hosted management surface (catalog, account, billing) hangs off the same client. Every route maps a non-2xx `problem+json` to a typed `ApiResponseError` (see [Errors](#errors) for how to branch on it):

```ts
import { listMethodTree } from "mthds";
import { PipelexApiClient, ApiResponseError, parseMethodSelector } from "@pipelex/sdk";

const client = new PipelexApiClient({ apiKey: process.env.PIPELEX_API_KEY });

const me = await client.getMe(); // GET /v1/me
const page = await client.listMethods(); // GET /v1/methods — one page: { items, nextCursor }
// Only the methods never published. A filtered page can be empty and still carry a nextCursor.
const drafts = await client.listMethods({ published: false });
// Only the caller's own methods ("me"), or one member's by user id; each row names its author.
const mine = await client.listMethods({ createdBy: "me" });
for await (const method of client.iterateMethods()) {
  // follows the cursor for callers that genuinely want the whole catalog
}
// A saved method is a method tree: list one from a directory, under the deployment's limits,
// and the save sends it inline when small, or by hash after uploading the files it lacks.
const tree = await listMethodTree("methods/greeter", { limits: await client.methodTreeLimits() });
const created = await client.createMethod({ name: "Greeter", tree });

// A saved method has a draft, written freely and never validated, and immutable published
// versions. A draft write replaces the whole tree. `updated_at` is the draft's token: echo it so
// no write or publish takes a draft you have not seen.
const draft = await client.writeDraft(created.method_id, {
  contents: { "main.mthds": "domain = 'demo'\n" },
  expected_updated_at: created.updated_at,
});
const published = await client.publishMethod(created.method_id, {
  expected_draft_updated_at: draft.updated_at,
});
if (published.outcome === "refused") console.error(published.message, published.validation);
else console.log(`version ${published.version.version}`); // "published" or "unchanged"
const versions = await client.listMethodVersions(created.method_id); // newest first
const { method_id, version } = parseMethodSelector("mt_abc123@3"); // the method routes take a bare id
// A link to the method's types and contracts, read without a key for an hour: for a code generator
// running where there is none. It takes a selector, and the answer names the revision it holds.
const snapshot = await client.createMethodSnapshot(created.method_id);
console.log(snapshot.method_id, snapshot.expires_at); // "mt_…@1"; keep snapshot.url out of logs
// Build the method for Mistral: the worker that runs it on Mistral Workflows and its method app, in
// one archive. It takes a selector too, and each read waits up to 15 seconds for the build to end.
let build = await client.startMistralBuild(created.method_id, { target: "worker_and_app" });
while (build.state === "building") {
  build = await client.getMistralBuild(build.build_id, { waitSeconds: 15 });
}
if (build.state === "failed") {
  // A method that cannot be built for Mistral says why in the problem's `errors`.
  for (const { code, detail } of build.error.errors ?? [build.error]) console.error(code, detail);
} else console.log(build.worker_name, build.archive.sha256); // keep build.archive.url out of logs
// A read lists the tree's files with short-lived links; write them to disk, checked (Node only).
const detail = await client.getMethod(created.method_id);
await client.writeMethodTree(detail.files, { destination: "greeter-draft" });

// A saved example is a named set of inputs with the latest run of exactly those inputs. Record a
// run against the revision whose inputs it used: an edit since answers `stale`, never an error.
const example = await client.createMethodExample(created.method_id, {
  name: "March receipt",
  inputs: { total: 3 },
});
const run = await client.start({ method_id: created.method_id, inputs: example.inputs });
const verdict = await client.recordMethodExampleLatestRun(created.method_id, example.example_id, {
  run_id: run.pipeline_run_id,
  input_revision: example.input_revision,
});
for await (const saved of client.iterateMethodExamples(created.method_id)) {
  // every example, oldest first
}

// Copy a method into a team, or into your personal workspace, with its draft, its form inputs and
// its examples (web sessions only). A bundle naming storage the destination cannot read, or, in a
// duplicate, a file under the original's run files, which erasing the original would remove,
// answers `refused`, a verdict rather than an error; the key makes a retry copy once.
const copy = await client.copyMethod(
  created.method_id,
  { destination_org_id: "org_team", expected_draft_updated_at: draft.updated_at },
  { idempotencyKey: crypto.randomUUID() },
);
if (copy.outcome === "copied") console.log(copy.method.copied_from); // the original it names

// Store a layout a producer designed for one pipe of a published version, over that version's
// tree; a write of the same tree, pipe, catalog, shell and prompt hash replaces it. A validate by
// method_id naming `layouts` then carries the layouts beside the descriptor, newest first, and
// leaves `layouts` out when there are none: render the plain form then.
const v1 = await client.getMethodVersion(created.method_id, 1);
const layoutKey = crypto.randomUUID(); // one key per layout, sent again unchanged on each retry
await client.storeMethodLayout(created.method_id, 1, {
  tree_digest: v1.tree_digest!,
  pipe_ref: "greeting.greet",
  catalog: "composer",
  prompt_hash: "a1b2c3d4e5f6",
  jsonl: '{"op":"add","path":"/root","value":"page"}',
  provenance: { producer: "pipelex-method", model: "claude-4.8-opus", shell: "spotlight" },
}, { idempotencyKey: layoutKey });
const laidOut = await client.validate({ method_id: `${created.method_id}@1` }, false, {
  views: ["input_form", "layouts"],
});
if (laidOut.is_valid) console.log(laidOut.layouts?.map((layout) => layout.catalog) ?? "plain form");

// A host opening the page reads the same layouts with no dry run, and a builder can switch a
// page's design off, per catalog, without losing it; the list is written whole.
const { items: laidOutPages } = await client.listMethodLayouts(created.method_id, 1);
console.log(laidOutPages.length);
await client.setMethodLayoutsOff(created.method_id, ["composer"]);

// A completed run frozen as a showcase, which readers of a published version look at for free.
const verdict = await client.freezeMethodShowcase(created.method_id, {
  run_id: "run_123",
  name: "A first example",
});
if (verdict.outcome === "refused") console.log(verdict.reason, verdict.message);
const { items: showcases } = await client.listMethodVersionShowcases(created.method_id, 1);
console.log(showcases.length);

// The template catalog: the public methods every organization reads, in the platform's order, with
// the categories that have a template and each card's thumbnails behind short-lived links. A
// category's `labels` name it by language tag and may lack a language, in which case a client
// shows `label`, the English one.
const templates = await client.listMethodTemplates({ category: "human-resources", limit: 8 });
for (const tab of templates.categories) console.log(tab.slug, tab.labels.fr ?? tab.label);
// The catalog's whole list of categories, a category no template shows included.
const { categories } = await client.listMethodCategories();
console.log(categories.map((category) => category.slug));
// Another organization's public method reads in a narrower shape, its latest published version
// and no draft: `updated_at` is what tells it from one of your own.
const first = templates.items[0];
const template = first === undefined ? undefined : await client.getMethod(first.method_id);
if (template !== undefined && !("updated_at" in template)) {
  console.log(template.latest_published.categories);
}

// The organization's files, newest first: uploads, test files and the files runs made. Each row's
// `uri` goes into a run's inputs as any address does. A filtered page can be empty and still carry
// a nextCursor; iterateFiles follows it.
const files = await client.listFiles({ q: "invoice", kind: "uploaded", format: ["pdf"] });
await client.start({ method_id: created.method_id, inputs: { invoice: { url: files.items[0]!.uri } } });
// One file with its uses, a link that downloads it under its name, and a zip of a run's files.
const fileDetail = await client.getFile(files.items[0]!.file_id);
for (const link of (await client.linkFiles([{ file_id: fileDetail.file_id }])).items) {
  // A fifteen-minute link, or why this file got none. Hand link.url to a browser, never a log.
  if (link.error === null) console.log(`${link.name} downloadable until ${link.expires_at}`);
  else console.error(link.error.code);
}
const archive = await client.requestFileArchive({ run_id: run.pipeline_run_id });
// then getFileArchive(archive.archive_id) until its state is ready or failed.
// An upload recorded as a test file of the method it was made to try.
await client.uploadFile("cases/receipt.pdf", { kind: "test", method_id: created.method_id });

try {
  const { portal_url } = await client.getBillingPortal();
  // open portal_url ...
} catch (err) {
  if (err instanceof ApiResponseError && err.type === "https://pipelex.com/errors/conflict") {
    // no subscription yet — start one via createCheckout(...)
  }
}
```

### Errors

Every error the SDK throws carries its failure as one problem document, the MTHDS standard's RFC 9457 document, under a registered code: the hosted API's own when it refused the request, the problem the platform stored when a run failed, and one the SDK builds under a `client.*` code for a failure it detects itself, such as a request that got no answer or an answer it cannot read. Every error is the standard's `ProblemError`, so `isProblemError` from `mthds/protocol` matches it, and its getters read the problem: `code` to branch on, `domain` for who must act (`input`, `method`, `account`, `operator` or `runtime`), `retry` for whether sending the same request again can succeed (`yes`, `no`, or `outcome_unknown` when a start may have created a run, which is looked up in the run history before anything is sent again, unless the start carried an `idempotencyKey`, in which case sending it again unchanged recovers the run, [above](#a-start-you-can-retry-idempotencykey)), `nextStep` for what to do, `retryAfter` and `requestId`, the id to hand to support. Branch on the problem, never on the HTTP status or the message.

```ts
import { isProblemError } from "mthds/protocol";

try {
  await client.startAndWaitForResult({ method_id: "mt_abc123", inputs });
} catch (err) {
  if (!isProblemError(err)) throw err; // not an SDK failure: a bug, or the caller's own abort
  if (err.retry === "outcome_unknown") return lookUpTheRunBeforeStartingAgain(err);
  if (err.retry === "yes") return scheduleRetry(err.retryAfter);
  if (err.domain === "input" || err.domain === "method") return askTheUserToFix(err.problem);
  return reportToOperator(err.problem);
}
```

A refused request throws an `ApiResponseError` whose `problem` is the hosted API's problem document as received, a `pipelex.*` code and every member the standard does not name included, such as the `limit` a refusal past a bound names; an answer whose body is no problem document, from the hosted edge, a gateway or a proxy, reads by its status. `status`, `statusText` and `responseBody` keep the answer itself. `MethodErrorCode` names the codes a method caller branches on, and `IdempotencyErrorCode` those of an `Idempotency-Key`.

On the hosted API, a run that ends without completing throws a `RunFailedError` from `waitForResult`, `startAndWaitForResult` and `downloadArtifacts`, and comes back as the `failed` arm of `getRunResult`. Its `problem` is `run.failed`, naming the run and its terminal status, and its `runError` is the run's own problem, which `run.failed` nests as `run_error`: why the run did not succeed, under its own code (`run.cancelled`, `model.unavailable`, `method.invalid`, …), with its own `retry` and `next_step`. It is `undefined` when the run ended with no problem stored.

```ts
import { RunFailedError } from "@pipelex/sdk";

try {
  await client.waitForResult(runId);
} catch (err) {
  if (err instanceof RunFailedError) {
    console.error(err.message); // names the run and its terminal status
    console.error(err.runError?.next_step.detail ?? "No next step was given.");
  }
}
```

[`docs/errors.md`](./docs/errors.md) gives each class's problem, the reading of an answer that is no problem document, and the case file both SDKs run.

### Client identification

Every request to the API carries a `User-Agent` such as `pipelex-sdk-js/0.21.0 node/22.4.0 (darwin; arm64)`, which the hosted platform reads to attribute traffic to a client surface in its analytics. A program built on the SDK can put its own name in front with `appInfo`, shaped like Stripe's option of that name; an invalid field is refused at construction with a `TypeError`. In a browser the SDK sets no `User-Agent`. A program that also calls the API with its own `fetch` gets the same value from the exported `buildUserAgent(appInfo)`. The convention is the spec `conformance/specs/client-identification.md`, in the `conformance` repository, where the cross-repo specs sit beside the tests that verify them, and [`docs/client-identification.md`](./docs/client-identification.md) describes this SDK's side of it.

```ts
const client = new PipelexApiClient({ appInfo: { name: "acme-invoicer", version: "1.4.0" } });
// User-Agent: acme-invoicer/1.4.0 pipelex-sdk-js/<version> node/<version> (<os>; <arch>)
```

### Uploading from a browser

A browser page that holds a file but not the API key can still store it: the page describes the file, its SHA-256 included, the server that holds the key asks for an upload grant with that description, and the page sends the file straight to storage with it, unless the grant says your organization already holds those bytes, in which case nothing is sent at all. The file never crosses your server or the API gateway, so it can be as large as the service's own limit. The page imports `@pipelex/sdk/upload`, which carries only the description, the grant's sender, their types and their errors. Both entries bundle for the browser with nothing marked external, so a page may also import the main entry's error classes and types, while the client itself stays on the server that holds the key.

```ts
// In the page, which holds the file:
import { describeUpload, uploadWithGrant } from "@pipelex/sdk/upload";
const description = await describeUpload(file); // { filename, content_type, size, sha256 }

// On the server, which holds the key, given the description:
const grant = await client.requestUploadGrant(description); // { stored, uri, file_id, url, … }

// Back in the page, with the grant:
const { uri, file_id } = await uploadWithGrant(grant, file); // sends nothing when grant.stored
```

The full client surface is documented in [`docs/architecture.md`](./docs/architecture.md).

## Documentation

These pages ship inside the published package, so a reader who has only installed it opens them under `node_modules/@pipelex/sdk/docs/` — at the version being called, rather than whatever the repository's default branch says today. They are also browsable at [`Pipelex/pipelex-sdk/tree/main/js/docs`](https://github.com/Pipelex/pipelex-sdk/tree/main/js/docs), which is the address to give someone who has not installed the package.

| Page | What it covers |
| --- | --- |
| [`docs/architecture.md`](./docs/architecture.md) | The whole client surface: the request pipeline, every route, the typed errors |
| [`docs/cli.md`](./docs/cli.md) | The `pipelex-sdk` command: `run` and `script`, the environment it reads, what it prints, its exit codes, how it reads a bundle, and the case table it shares with the Python SDK |
| [`docs/run-results.md`](./docs/run-results.md) | Every field of `RunResults` — the run id as a durable handle, `main_stuff`, `working_memory`, `graph_spec`, the usage pair, produced files — and following a run while it runs: the progress snapshot `getRunProgress` reads and `waitForResult`'s `onProgress` delivers |
| [`docs/run-usage.md`](./docs/run-usage.md) | What a run consumed, record by record, and `summarizeUsage` which folds them into one reading |
| [`docs/artifact-download.md`](./docs/artifact-download.md) | Turning the `pipelex-storage://` references a run produced back into bytes: `locateArtifacts`, `collectArtifacts`, `resolveArtifacts`, `fetchArtifact`, `downloadArtifacts`, and how a saved file is named after the field it fills |
| [`docs/input-preparation.md`](./docs/input-preparation.md) | The other direction — `uploadFile` and `prepareInputs`, which turn local files into references a run can take, and the upload grant a browser page sends a file with |
| [`docs/method-trees.md`](./docs/method-trees.md) | A method's tree: the four forms a run, a validation, a save and the crate routes take it in (a directory on disk among them), how it travels inline or by hash and what is uploaded, the files a step reads, the template check's warnings and which step reads which file of the tree, the deployment's limits, the read's listing with its links, `writeMethodTree`, and `MethodFileTransferError` |
| [`docs/files.md`](./docs/files.md) | An organization's files: `listFiles` and `iterateFiles`, the row, the whole record and its provenance, the query and its repeated filters, paging through filtered pages, one file and its uses, the records of an address, the rename rule, links that name the file, a zip of files and its caps, a run's files, the copy into a method's draft, and an upload recorded as a method's test file with the refusals that come with it |
| [`docs/method-examples.md`](./docs/method-examples.md) | A method's saved examples: the create, the paged list and its iterator, the edit that raises the input revision, the latest-run write and its `recorded` or `stale` verdict, the build assistant's save and its `kept` or `created` verdict, how an integer past `Number.MAX_SAFE_INTEGER` in the inputs stays exact, and what is refused before sending |
| [`docs/method-copy.md`](./docs/method-copy.md) | Copying a method into another organization or duplicating it: what a copy holds and the stored files it copies, the `copied` or `refused` verdict, every refusal, the copy's idempotency key, and `copied_from` |
| [`docs/method-layouts.md`](./docs/method-layouts.md) | A method's stored layouts: `storeMethodLayout`, which stores a layout designed for one pipe of a published version, its closed body and its refusals, the layout, its provenance and its written sample, `listMethodLayouts`, which reads a version's layouts with no dry run, `setMethodLayoutsOff`, which switches a page's design off, and the `layouts` a validate by `method_id` carries when `views` names `layouts`, absent when there are none |
| [`docs/method-showcases.md`](./docs/method-showcases.md) | A method's showcases, completed runs frozen with a private copy of their files: `freezeMethodShowcase` and its verdict, `withdrawMethodShowcase`, the holder's reads (`listMethodShowcases`, `getMethodShowcase`) and every reader's reads of a published version (`listMethodVersionShowcases`, `getMethodVersionShowcase`) |
| [`docs/method-fixed-inputs.md`](./docs/method-fixed-inputs.md) | An app's fixed inputs, the values a builder fixed once on a method's app: `getMethodFixedInputs`, which every member reads, `fixMethodInput` and `unfixMethodInput`, each answering the whole map, the map's shape, how a host merges the values into a run under the person's own inputs, and the refusals |
| [`docs/method-app-design-export.md`](./docs/method-app-design-export.md) | The design a method app was last published with, as data: `getMethodAppDesignExport` and its `available`, `no_app` or `not_exported` answer, the document (the shell, the stylesheet, the fonts, the logos and the designed pages), its `schema_version`, and how a logo's bytes are read |
| [`docs/public-methods.md`](./docs/public-methods.md) | Public methods and the template catalog: `listMethodTemplates` and its iterator, the ordering, the categories with their labels by language and `listMethodCategories`, the thumbnails' links, another organization's public method read in its narrower shape, the copy of a public method, `visibility` and `categories` on a method, and the refusals a public method's publish adds |
| [`docs/organization-branding.md`](./docs/organization-branding.md) | An organization's branding kits, each with its logos and their dark-mode variants, colours, preset, shell, typeface and design system, and its white-label entitlement: `getBranding`, which every member and API key reads, `updateOrganizationBranding`, a write by the `admin` or the `member` role into the default kit that sets, clears or keeps each key, the kits' own routes (`listBrandingKits`, `getBrandingKit`, `createBrandingKit`, `updateBrandingKit`, `setDefaultBrandingKit`, `deleteBrandingKit`), the kit a method's app wears (`getMethodBrandingKit`), a kit's document templates (`listBrandingTemplates`, `addBrandingTemplate`, `updateBrandingTemplate`, `deleteBrandingTemplate`), and how a refused logo, colour, id or design system names its field so a settings screen shows its refusal under it |
| [`docs/exact-integers.md`](./docs/exact-integers.md) | Which reads keep an integer past `Number.MAX_SAFE_INTEGER` exact, as a `bigint` (a run's inputs and outputs, an example's inputs), how a request body writes it back with its digits, and `parseExactJson` and `stringifyExactJson` for code showing such data as JSON text |
| [`docs/crate-routes.md`](./docs/crate-routes.md) | `resolve`, `codegen` and `pipeIo` — the method's tree as the protocol's `files` map, with its dependencies, the normalized crate, the stamped types, and a method's I/O artifacts without a validation — and the offline `runCodegenCheck` that guards a committed tree |
| [`docs/client-identification.md`](./docs/client-identification.md) | The `User-Agent` every API request carries, and `appInfo`, the option that puts your program's name in front of it |
| [`docs/errors.md`](./docs/errors.md) | The problem every error carries (`code`, `domain`, `retry`, `nextStep`), a start whose outcome is unknown, each class's problem, a refused request's `ApiResponseError`, a failed run's `run.failed` and its nested `run_error`, and a verdict's problem items |

## Develop

```bash
make install    # Install the dependencies from the lockfile (npm ci, which never rewrites it)
make check      # Lockfile check + lint + format check + typecheck + build + depcruise (alias: make c)
make test       # Run the test suite (alias: make t)
make all        # Clean, check, and test
```

Always run `make check` before committing.

## License

[MIT](./LICENSE)
