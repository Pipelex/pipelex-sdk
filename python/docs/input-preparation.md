# Input preparation (`upload_file` / `prepare_inputs`)

> **Status: implemented** (`pipelex_sdk/upload.py`, `pipelex_sdk/upload_grant.py`, `pipelex_sdk/prepare_inputs.py`). `upload_file` and `prepare_inputs` are the Python counterpart of `@pipelex/sdk`'s `uploadFile` / `prepareInputs`, built on the upload grant: `request_upload_grant` (`POST /v1/upload/grant`) and `upload_with_grant`, which sends the bytes straight to storage. The design of record for the current shape is shared with `@pipelex/sdk` and tracked as L-260829-300c50 in the workspace ledger; the two SDKs are kept semantically identical.
>
> **Current scope.** `prepare_inputs` names the method three ways — inline `files`, a `method_ref` address, or a stored `method_id` — and reads the target pipe's signature from the standard's input-form descriptor, which `POST /v1/pipe-io` returns for the pipe the server selects. One piece is deliberately deferred and additive (it does not change this contract): the opt-in ingest of `http(s)` URLs into storage — for now an `http(s)` URL at a file position always passes through unchanged.

## Why this exists

A hosted run cannot see the caller's filesystem. Turning caller-local assets into run-ready inputs is therefore the SDK's job, not the runner's — the SDK process is the only component that can read the local file or hold the bytes. Without it, every consumer re-implements that work (read the file, upload it, rewrite the input to the returned URI); `fenix-pipelex` is an early real-world example. `prepare_inputs` makes it one reusable, explicit operation.

Preparation is **explicit and separate from running.** `execute` / `start` never silently upload local files. The payoff: file-access errors happen *before* a run exists, prepared inputs are inspectable and reusable across a model sweep or retries without re-uploading, and `start` keeps a deterministic JSON-input contract.

## Parity note

This is the Python side of one cross-language contract. The behavior matrix, pass-through rules, `Dynamic` handling, dedup, and failure categories are identical to the JS SDK; only the accepted source types differ per language. The two SDKs must agree semantically. See the JS counterpart's `docs/input-preparation.md` for the mirror.

## The two operations

### `upload_file` — single-asset convenience

Uploads one asset and returns its upload record. It is the language-native convenience over the upload grant, assembling the record client-side: it describes the file by its name, size and SHA-256, asks `POST /v1/upload/grant` for a grant, and sends the raw bytes straight to storage unless the organization already holds them ([How a file reaches storage](#how-a-file-reaches-storage)).

- **Accepted sources:** `str` and `pathlib.Path` filesystem paths, and raw `bytes`. `upload_file` treats every string as a **filesystem path** — a URL handed directly to it is read as a local file and fails.
- The URL / storage-URI **pass-through** (leaving **HTTP(S) URLs** and existing **`pipelex-storage://` URIs** untouched) is a `prepare_inputs`-level behavior (see pass-through rules below), not a feature of `upload_file` itself: `prepare_inputs` classifies each string (URL vs local path) against the declared signature *before* it reaches `upload_file`.
- Open file objects and streams are **deferred** — they can be added later without removing anything.
- **What the upload is recorded as:** `kind` (an `UploadKind`, `uploaded` when omitted, or `attachment` for a file attached to a conversation that is not yet an input) and, for a `test` file, the bare catalog id of the method it is for, `method_id`, such as `client.upload_file("cases/invoice.pdf", kind=UploadKind.TEST, method_id="mt_abc123")` for an input made to try a method. The pair is checked before the asset is read and sent only when given ([files.md](files.md#uploading-a-test-file)).
- **The workspace it goes to:** `workspace_id` uploads the file to that workspace rather than the organization's Default one ([below](#uploading-to-a-workspace)).

The returned **upload record** guarantees, beyond the source identity:

| Field | Guarantee |
| --- | --- |
| `uri` | The `pipelex-storage://` reference for the uploaded asset. |
| content type (MIME) | Known client-side at upload time. |
| size (bytes) | Known client-side at upload time. |
| filename | Already in the wire model. |

The MIME type and size are known client-side, so the record is assembled from the grant's `uri` and what the client knows. The record has deliberately **no checksum field**: the bytes are hashed to ask for the grant, and storage deduplicates by that hash, but within-preparation dedup still keys on source identity.

**The content type of an audio file comes from the SDK's own table** (`_AUDIO_CONTENT_TYPES` in `pipelex_sdk/upload.py`), so a recording is described under the name the runtime and the form kernel give its format, whatever the standard library's `mimetypes` would guess on the machine (it names `.m4a` `audio/mp4a-latm`, `.wav` `audio/x-wav` and `.webm` `video/webm`, and has no name for `.caf` or `.wma`): `.m4a` is `audio/mp4`, `.mp3` `audio/mpeg`, `.wav` `audio/wav`, `.ogg`, `.oga` and `.opus` `audio/ogg`, `.flac` `audio/flac`, `.aac` `audio/aac`, `.aif` and `.aiff` `audio/aiff`, and the formats the runtime reads beyond the form kernel's, `.caf` as `audio/x-caf`, `.webm` and `.weba` as `audio/webm`, `.mka` as `audio/x-matroska`, `.wma` as `audio/x-ms-wma` and `.amr` as `audio/amr`. A `content_type` given to `upload_file` still wins over the name. `@pipelex/sdk` holds the same table.

### How a file reaches storage

`upload_file`, and so `prepare_inputs` for every file it uploads, takes the path `@pipelex/sdk`'s upload grant takes, its Python twin in `pipelex_sdk/upload_grant.py`:

1. **The grant.** `client.request_upload_grant(UploadGrantInput(...))` describes the file by its `filename`, `size`, `sha256` and `content_type`, with the upload's `kind`, `method_id` and `workspace_id` when given, and the platform answers an `UploadGrant`. The request is a small JSON call under the 30-second budget of every product route. Its failures are the upload failures below, each naming the Pipelex API.
2. **The bytes.** For a grant answering `stored: true`, the organization already holds those bytes and nothing is sent. Otherwise `upload_with_grant(grant, data, label=...)` sends the raw bytes as the body of a `PUT` to the grant's presigned URL, with exactly the headers the grant names and no others, on a client of its own that carries no credential and follows no redirect. Neither the API nor its gateway carries the bytes, so the gateway's request quota and its 30-second cut-off do not apply: the file may be as large as the service's own limit, which the grant reports as `max_bytes`.
3. **The record.** The grant's `uri` names the file once the `PUT` succeeds, and the record is built from it.

**The time limit grows with the file.** The whole exchange with storage runs under one limit: 60 s plus 1 s for every started 32 KiB sent (`upload_timeout_seconds`), which carries the file over a link as slow as 256 kbit/s and comes to 1660 s for 50 MiB. `upload_with_grant` takes a `timeout_seconds` in its place, positive and finite. When the limit runs out before storage answers, the call raises an `UploadTransportError` whose `reason` is `timeout` and whose message says the upload to storage did not finish within the seconds allowed, so whether storage stored the file is unknown. When it runs out while storage's error body is still arriving, or during the pause after a conflict, storage has already answered, so the call settles as that answer, read from whatever part of the body arrived, and a conflict's message counts every attempt made. Before this rule, the bytes travelled base64-encoded through `POST /v1/upload` under the 30-second poll budget, so over a link of 50 to 70 KB/s any file above about 2 MB timed out and was reported as an API that could not be reached.

**Storage's answers** are read as `@pipelex/sdk`'s `uploadWithGrant` reads them ([its table](../../js/docs/input-preparation.md#uploading-with-a-grant--requestuploadgrant--uploadwithgrant)): a `2xx` is stored; a `412` is stored when the grant signed `x-amz-checksum-sha256`, the object then holding exactly those bytes, and otherwise a used grant (`grant_used`); a `409 ConditionalRequestConflict` is sent again after pauses of 0.25, 0.5, 1 and 2 s within the limit; and storage's refusals are `RejectedAssetError` (`grant_expired`, `signature_mismatch`, `unsigned_header`, `store_refused`, `grant_used`; a file over the size limit is the grant request's `413`, `too_large`, before anything is sent) or `UploadTransportError` (`storage_timeout`, `server_error`, `conflict`, `redirected`, `invalid_grant_url`, `unreachable`, `unexpected`). Every one of these messages names storage, never the Pipelex API, and none carries the grant's URL, its signature or storage's body: the grant is a bearer capability, never logged.

The grant is the only way the SDK uploads a file: the client no longer offers the raw base64 `client.upload(UploadInput)` to `POST /v1/upload`, a route the platform retires.

### `prepare_inputs` — signature-driven input preparation

```
client.prepare_inputs(files=… | tree=… | contents=…, dependencies=…, pipe_ref=…, inputs=…) → PreparedInputs
client.prepare_inputs(method_ref=…, pipe_ref=…, inputs=…) → PreparedInputs
client.prepare_inputs(method_id=…,  pipe_ref=…, inputs=…) → PreparedInputs
```

Takes the **method** as exactly one of three selectors, the optional target **pipe**, and the caller's `inputs`; resolves the pipe's declared input signature; interprets the inputs top-down against it; uploads the file-bearing values; and returns `PreparedInputs`. Per input, the caller may submit **either** the compact value **or** the explicit `{concept, content}` envelope — see "[Compact or explicit-envelope inputs](#compact-or-explicit-envelope-inputs)" below:

- `inputs` — a **copy** of the caller's inputs with each asset reference replaced by the canonical content shape carrying `pipelex-storage://` in its `url` field (see "Rewritten-input shape" below). Copy-on-write: the caller's original object is never mutated.
- `uploads` — one `UploadRecord` per prepared asset, exposing `uri` so callers can log which source became which reference without reverse-engineering the rewritten object.

The prepared `inputs` are passed to the existing run lifecycle unchanged.

#### The three selectors

Exactly one per call. **Empty is absent** — `files={}`, `contents={}`, `method_ref=""`, `method_id="  "` — mirroring the run options' rule, so an empty selector may sit beside a real one without tripping the exclusivity check. None or several raises `InputPreparationError` naming the three forms, before any request leaves the process, and so does the tree given in two forms. A `files` that is not a map, such as the retired list of `content` and `source` items, raises `InputPreparationError` too rather than reading as absent. So, before any request, do a `contents` that is not a map of bytes or text, a `dependencies` that is not a map of file maps, a `tree` that is neither a `MethodTree` nor a path (a `str` is read as the `Path` it names) or holds no file, and any other selector the pipe I/O request model refuses, such as a `files` entry that is no file entry: never pydantic's `ValidationError`.

**Empty is absent; the wrong type is not.** A non-string `method_ref` / `method_id` / `pipe_ref` raises `InputPreparationError` naming the argument and the type it got, on that same pre-request boundary. Reading it as absent instead is what would make the exclusivity check unsound — `method_ref=123` beside a real `files` would pass the check and silently prepare against the wrong method — and would let a mistyped `pipe_ref` be absorbed by the defaulting below.

| Selector | What it is | Who resolves it |
| --- | --- | --- |
| the tree | the method's tree, in exactly one of the forms the crate routes take: `files`, the protocol's map from tree path to file entry; `tree`, a listed `MethodTree`; or `contents`, each file's bytes or text by tree path ([architecture.md](architecture.md#crate-routes-resolve--codegen--pipe_io-and-the-closure-selector)) | nobody — sent with the request, a `tree` or `contents` inline when small and by hash otherwise |
| `method_ref` | a published method's address, `github.com/<owner>/<repo>[/<selector>][@<tag>]` | the runner, server-side (pipelex-api >= 0.21.0 fetches the repository at the tag) |
| `method_id` | a stored method's catalog id: `mt_…` for its latest published version, `mt_…@<n>` for a fixed version, `mt_…@draft` for its draft | the hosted platform, which injects the stored tree before the runner sees the request |

The tree may bring `dependencies`, the method packages it calls by address, each a `files` map keyed by its address; the pipe I/O route loads them beside the method, so a call into one resolves. A published or stored method's packages are its own, so `dependencies` beside `method_ref` or `method_id` raises `InputPreparationError` before any request.

Nothing is expanded client-side: `method_id` here is a **pass-through**, its version suffix included, the same rule every other id-taking operation in this SDK follows.

#### Where the signature comes from

One `POST /v1/pipe-io` per call, whatever the selector, through the client's `pipe_io`:

```python
await client.pipe_io(PipeIORequest(<files | tree | contents [+ dependencies] | method_ref | method_id>, pipe_ref=<the caller's, or None>))
```

The route resolves the closure, selects the pipe (see below) and answers with that pipe's input-form descriptor, keyed by the qualified `pipe_ref` it resolved. It runs **no dry run**, so a call costs one load where `/v1/validate` dry-runs every pipe of the method. Preparation needs a pipe's *declared* inputs, which static validation settles: a pending signature elsewhere in the method does not refuse inputs to a pipe whose inputs are declared, and a method whose dry run would fail still prepares — whether the method runs is the run's verdict, not preparation's. An `is_valid: false` verdict still means the closure does not load, which is a preparation failure.

A `tree` or `contents` too large to send inline is uploaded first, by hash, and a blob that fails to upload raises `MethodFileTransferError` before the route is asked. A file of it that looks like a secret stays home, named in the result's `withheld_files`, and a bundle or root manifest that looks like one raises `SecretFileRefusedError` ([method-trees.md](./method-trees.md#secret-files-stay-home)). A `tree` given as a path is listed as the request is sent, after the version handshake that announces the limits the listing is held to and before the pipe I/O request, so a tree the standard refuses, one past a limit or one that cannot be read raises `InputPreparationError` refusing `tree` there, its reason `empty`, the standard's refusal code, `limit_passed` or `unreadable`, and `mthds`'s `MethodTreeError` as its cause. A `method_ref` makes the server clone a repository first, so the call gets the crate routes' 3-minute fetch budget; any other selector gets the 30-second management budget. On the hosted API the gateway caps a request at 30 seconds whatever the client allows, so a cold clone can answer a `502` that a retry clears once the runner has cached it.

**`prepare_inputs` needs an API that serves `POST /v1/pipe-io`.** Against one that does not, the call raises `ApiResponseError` rather than falling back to another signature source. A valid answer that carries no descriptor for the pipe it names is an `InputPreparationError`, never a silent "no uploads" that would let local paths travel to the runner verbatim. A descriptor that is malformed where the walk reads it — an entry that is not an object, a `fields` that is not a list, a field with no string `name`, a node with no string `kind` or one outside the vocabulary of the pinned `mthds`, an `object` node with no list of `fields`, a `list` node whose `item` is not a node, an `optional_items` that is anything but `true` or that stands on a list that is nested, has an `item_count` or has a presence other than `plain` — never reaches the walk: the client refuses the answer when it parses it into the standard's closed models, as the `ApiResponseError` it raises for a 2xx it cannot read, `client.response_unreadable`, before `prepare_inputs` walks anything or uploads. `@pipelex/sdk` refuses the same answers with an `InputPreparationError` of the same problem, and the case file both suites run, `tests/fixtures/malformed-input-forms.json`, holds the two to it. A member the node's shape does not define is ignored with a warning, since a newer API may state one; that includes an `optional_items` on a node that is no list, which `@pipelex/sdk` refuses.

**A call by address resolves only from what was shipped.** The route loads a package the method calls by address from the request's `dependencies`, or from the packages a fetched package ships under its `.mthds/methods/`, and from nowhere else. Preparing a closure that calls a package nothing shipped raises `InputPreparationError` on the route's invalid verdict.

#### Pipe selection

The route selects the pipe, and the ref it answers with is the one prepared — the helper derives no default of its own:

1. **`pipe_ref` when given.** Qualified-only: `domain.pipe_code`. A bare code or a non-string is refused with an `InputPreparationError` before any request — the runner would still resolve a bare code across domains today, and search is a run-route affordance this helper does not grow. An `alias->domain.pipe_code` ref is refused the same way, since the alias names a dependency package's pipe and preparation covers the method's own pipes, whose input form the pipe I/O route describes. The run routes take such a ref, so the asymmetry is deliberate, and `@pipelex/sdk` refuses it with the same wording. A qualified ref the method does not declare is refused by the route.
2. **Otherwise the method's own entry pipe**, the one a run naming no pipe starts at, chosen by the route: the `main_pipe` of the `METHODS.toml` at the tree's root, whether the tree was sent or fetched for a `method_ref`, in a domain exporting it, or, only in a method with no manifest, the one `main_pipe` its bundles declare. A method that names its entry pipe in `METHODS.toml` alone needs no `pipe_ref`, and one whose `METHODS.toml` declares no `main_pipe` needs one, whatever its bundles declare.

A method with no entry pipe needs an explicit `pipe_ref` — there is no fall-back to "the single pipe", and nothing reads the bundle blueprint. **A refused selection is an `InputPreparationError`** carrying the server's problem, whose `params` name the unknown ref as `pipe` and the refs the request could select as `candidates` where there are any, with the route's `ApiResponseError` as its `__cause__`; its message ends with the problem's `detail`, the registry's sentence for the code, which names no candidate for `request.pipe_unspecified`. The route marks a refused selection by its problem's code, since `pipelex-api` v0.90.0: `request.pipe_not_found` for an unknown ref, `request.pipe_unspecified` for no ref when the manifest declares no `main_pipe` or, with no manifest, the bundles declare none or several, and `request.pipe_ambiguous` for an ambiguous bare code; any other non-2xx — a manifest `main_pipe` that no domain exporting it defines, or that several of them define (`method.pipe_unresolved`, `method.ref_ambiguous`), a `method_ref` that does not parse or fetch, an unknown `method_id`, a registry-form address, auth, a server fault — is left as the `ApiResponseError` it is. A runner older than `pipelex-api` v0.90.0 codes a refused selection otherwise, so it is answered with `ApiResponseError` too: the SDK does not guess a selection from a message.

#### Preparing without uploads

```
client.prepare_inputs(method_id=…, inputs=…, allow_uploads=False) → PreparedInputs
```

`allow_uploads=False` prepares the inputs without uploading anything, for a server that prepares inputs on a caller's behalf and holds no files of its own, such as a hosted MCP connector. Such a server must never read a file from its own disk because a caller named a path, and in the default mode the read happens inside the walk, where no seam the server controls could refuse it first. Under this option:

- a value at a file position that would need an upload — a local path (`str` or `Path`), a `data:` URL, `bytes`, whether bare, inside canonical `{url}` content or inside an explicit envelope — raises `UploadNotAllowedError` **before** anything is read from disk, decoded or sent to the upload route. A `data:` URL is refused without being decoded, so a malformed one is refused the same way;
- `http(s)` URLs and `pipelex-storage://` references pass through and are rewritten exactly as in the default mode, and `uploads` is always empty;
- a value no file input takes (a number, a dict that is neither `{url}` content nor an explicit envelope) is still an `InvalidInputValueError`, as in the default mode, since it would need no upload, only a correction. It names the input the same way, and its message offers only the two forms this mode takes, an `http(s)` URL or a `pipelex-storage://` reference;
- everything that is not a file position is untouched, as always: the walk is the same descriptor walk.

The error names the input as `input_name` and where inside it the value sits as `input_path`: the input's name for a top-level file, then `.field` for each declared field and `[index]` for each list element (`dossier.attachments[1]`). An explicit envelope adds nothing to the path, since its `content` is the input's value. `value_kind` says what the value is, an `UploadNotAllowedKind` (`local_path`, `data_url` or `bytes`), so a consumer can tell its caller what to send instead; the value itself is never in the message or on the error, since it is the caller's data. The option is `True` by default, must be a `bool` when given — anything else is refused with an `InputPreparationError` before any request, since reading a stray `"false"` or `0` by its truthiness would decide unseen whether the caller's files are read — and is not sent to the server. The option covers `prepare_inputs` alone: `upload_file` is an upload by definition. `@pipelex/sdk` spells it `allowUploads`, with the same error and vocabulary.

#### Recording the uploads as test files

```
client.prepare_inputs(method_id=…, inputs=…, upload=UploadKindOptions(kind=UploadKind.TEST, method_id=…)) → PreparedInputs
```

`upload` says what every file the preparation uploads is recorded as, sent with each upload: its `kind` and, for a test file, the bare catalog id of the method it is for, such as the inputs a build assistant makes to try a method. Omitted, every upload is a person's file. It is an argument of its own, an `UploadKindOptions` (`pipelex_sdk.upload`), so that its `method_id` never reads as the request's own `method_id` selector, and it is checked once, before the pipe I/O request, as `upload_file` checks its pair: anything the upload route would refuse with a `422` is an `InputPreparationError` naming the member, such as `upload.kind` or `upload.method_id`, and an `upload` that is not an `UploadKindOptions` is refused the same way. A file the route refuses for what a test file claims is a `TestFileRefusedError` ([files.md](files.md#uploading-a-test-file)). It is not sent to the pipe I/O route, and under `allow_uploads=False` it records nothing, since nothing is uploaded. `@pipelex/sdk` takes the same pair as a plain object in the same `upload` member.

#### Uploading to a workspace

```
client.prepare_inputs(files=…, inputs=…, upload=UploadKindOptions(workspace_id=…)) → PreparedInputs
```

A file belongs to one workspace, and a run reads the files of its own workspace, so the files of a run started in another workspace than the organization's Default one are uploaded there: give the `workspace_id` the run is started with as `upload.workspace_id`, and every file the preparation uploads goes to that workspace. `upload_file` takes it as its `workspace_id` argument and `request_upload_grant` as `UploadGrantInput.workspace_id`. Left out, no `workspace_id` is sent and the file goes to the Default workspace. It needs a release of the hosted platform that takes it: an earlier one refuses the request as carrying an unknown field, a `422` `request.invalid`, so leave it out unless the platform you call takes it. An empty `workspace_id`, or one that is not a string, is an `InputPreparationError` before any file is read, never read as absent; `request_upload_grant`, which sends its description as given, leaves that refusal to the route. A workspace the platform refuses for an upload that named it, with the `404` `pipelex.org.not_found` of one the caller is not in or a `403` `auth.forbidden`, is an `UploadAuthenticationError` whose message names the workspace. A test file's `403` `auth.forbidden` stays the `TestFileRefusedError` of a role that may not change methods, its message naming the workspace too, since the code does not say which of the two was refused.

## Compact or explicit-envelope inputs

Each input may be submitted in **either** of two shapes, and preparation treats them equivalently:

- **Compact** — the bare value: a source string / `bytes` / `Path` / canonical `{"url": …}` content (e.g. `photo="…/p.png"`).
- **Explicit envelope** — the `{"concept", "content"}` shape (e.g. `photo={"concept": "native.Image", "content": {"url": "…"}}`). This is the template shape the hosted console and MCP hand agents to fill, so an agent that fills a template can hand it straight back.

When a value is an envelope (a dict whose keys are **exactly** `concept` and `content`, matching the runtime's `_is_explicit` in `input_shaper.py`), preparation unwraps `content`, interprets it exactly as the compact value would be, and **re-wraps** the result — so the concept annotation rides through to the run. The envelope's `content` may itself be a scalar, canonical file content, a list, or a structured object nesting file fields; the same top-down walk applies underneath.

## Signature-driven asset identification

The SDK **must not** guess that every string resembling a path is an asset — that would make ordinary text inputs environment-dependent and could upload unintended files. Interpretation comes from the method's **declared signature**, never from a value's shape alone. This mirrors the runtime's own top-down interpretation (`pipelex`'s `InputShaper`) combined with the file-reference resolution of `input_normalizer`, so local and hosted execution read the same compact inputs the same way.

The signature is the **input-form descriptor** (`InputForm` from `mthds.protocol.input_form`), and the walk is discriminated on each node's declared `kind`:

| Node kind | What the walk does |
| --- | --- |
| `document`, `image`, `audio` | a **file position**, whatever the value's shape — resolved per the pass-through rules below |
| `object` | walks the declared `fields` by name against a dict value; keys the descriptor does not name are copied through untouched |
| `list` | walks `item` against each element of a list value. In a list declared `X?[]`, whose node carries `optional_items`, a gap, an [absence document](run-results.md#a-list-with-gaps--read_list_with_gaps) in place of an element, is copied through untouched, whether it is the decoded document or the `AbsenceDocument` that `read_list_with_gaps` gave |
| `text`, `prose`, `date`, `number`, `boolean`, `enum`, `unknown` | passes through at any depth |

An **optional** field (`required: false`) is walked when the caller supplies it. A caller value whose shape disagrees with the node — a scalar at an `object`, a non-list at a `list` — passes through for the run to reject; preparation never second-guesses the signature.

A concept refining `native.Audio` arrives as `kind: "audio"` and is prepared as a recording, as one refining `native.Document` is prepared as a document. A `Transcript` is an `object` node, never an `audio` one, so nothing in it is uploaded.

`unknown` is the standard's escape hatch for a `Dynamic` or `Composite` input, and it is **not** entered: the signature declares no file there. A caller with such an input uploads with `upload_file` first and passes the resulting `pipelex-storage://` URI.

### Why the descriptor, and why not the inputs template

Earlier releases read the signature from the explicit inputs template (`POST /v1/build/inputs`), which marked a file position by rendering a `{"url": …}` dict. That is a side effect of a field being **named** `url`, not of its concept being an Image or a Document, and two positions were misread as a result:

- an **optional nested file field** was never rendered by the required-only template, so its position was invisible and the caller's local path travelled to the runner as a literal string;
- a **text field merely named `url`** was read from disk and uploaded.

The descriptor states the resolved kind at every depth and includes optional fields, so both are gone. It is also the standard's own artifact, derived from authored facts rather than from a rendered shape, and the route that serves it resolves all three method selectors server-side — which is what made the uniform selector surface possible at no server cost.

**If you actually wanted the template.** `prepare_inputs` no longer needs one, and this SDK's `build_inputs` wrapper went with it, but the template itself did not disappear — `mthds.protocol.inputs_template` projects one from the same descriptor, client-side: `render_inputs_template(descriptor=…, explicit=…, output_format=…)` for the JSON or TOML text, `project_inputs_template(descriptor=…, explicit=…)` for the dict. Ask `pipe_io` for the pipe, hand its descriptor to either, and the round-trip the removed route used to cost is gone too — which is what makes a template available for a method named only by `method_ref` or `method_id`.

**Known limit.** A class-backed concept (`structure = "SomeClass"`) whose reflection cannot map a field annotation collapses to `kind: "unknown"` in the descriptor, so a file field beneath one is invisible to this walk. That is a fidelity bug in the runtime's `build_input_form`, tracked separately; pass such a value as an already-uploaded storage URI until it is fixed.

### Pass-through rules

| Source at a file-bearing input | Action |
| --- | --- |
| Local path (`str`/`Path`) / data URL / `bytes` | Upload → rewrite to `pipelex-storage://` |
| Existing `pipelex-storage://` URI | Already prepared — pass through unchanged |
| HTTP(S) URL | Pass through unchanged, **unless** the caller explicitly asks to ingest it into Pipelex storage |

Under `allow_uploads=False`, the first row is refused with `UploadNotAllowedError` instead (see "[Preparing without uploads](#preparing-without-uploads)"), and the other two are unchanged.

## Rewritten-input shape: `url` carries the URI

The runtime's canonical image, document and audio content stores its reference in a **`url`** field. Preparation emits inputs the runtime interprets natively, so a rewritten input keeps the canonical content shape with `url` holding the `pipelex-storage://` value — exactly what the runtime's `input_normalizer` writes.

The "uploaded reference is named `uri`" decision applies to the **upload surface**: the upload grant and each upload record expose the storage reference as `uri`. Preparation must **not** invent a `uri` field inside rewritten inputs — that would produce inputs the runtime does not recognize.

## Error and capability behavior

Upload is a **hosted Pipelex-product capability**, even though the SDK can be pointed at other base URLs. A deployment that does not support upload must raise a specific, actionable exception — preparation must never silently leave a local path in place and let a later run fail obscurely.

The contract distinguishes these semantic outcomes, each a typed subclass of `InputPreparationError` (`pipelex_sdk.errors`; catch the base to handle any preparation failure, a subclass to branch on who must change what):

- **invalid local source** (`InvalidLocalSourceError`, carries `source`) — a missing or unreadable path, its message naming the system's error code (`ENOENT`, `EACCES`, …) as `@pipelex/sdk`'s does;
- **invalid input value** (`InvalidInputValueError`, carries `input_name` and `input_path`) — a value at a file input that cannot be turned into a file to upload: a `data:` URL that does not decode (no comma, bad base64), or a value of a type no file input takes, such as a number or a dict that is neither `{url}` content nor an explicit envelope. It is raised while the inputs are read, before anything is uploaded. It names the input and the path inside it as `UploadNotAllowedError` does (`Input "dossier.attachments[1]" holds a number, which no file input takes: …`), describes the value by its kind and never quotes it, and lists the forms a file input takes in the mode it ran in. With `InvalidLocalSourceError`, it is how a consumer tells the inputs' own mistakes from a method that does not load;
- **upload not allowed** (`UploadNotAllowedError`, carries `input_name`, `input_path` and `value_kind`) — under `allow_uploads=False`, a value at a file input that would need an upload: a local path, a `data:` URL or `bytes`. It is raised before anything is read, decoded or uploaded (see "[Preparing without uploads](#preparing-without-uploads)");
- **a method that does not load** (`MethodLoadError`) — the pipe I/O answer's `is_valid: false` arm. Its problem is `method.invalid`, whose `errors` are the answer's problem items, each read member by member and kept when it carries a string `code` and `detail`, and its message names the first item's `detail`, else the answer's own `message`; `server_message` is the answer's own `message`, so a consumer lists every item rather than reading the first from a sentence. The method must change, not the inputs;
- **rejected asset** (`RejectedAssetError`, carries `filename`, `status` and `reason`) — the server refused it (e.g. a `413` past the service-defined size cap, reason `too_large` — see "Storage policy" — surfaced as a clear rejection, not a raw transport error);
- **refused test file** (`TestFileRefusedError`, carries `reason`, `status`, `filename` and `method_id`) — the upload route refused a test file for what it claims, never for its bytes: `role_not_permitted`, the `403` `auth.forbidden` of a caller whose role may not change methods; `method_not_found`, the `404` `pipelex.catalog.not_found` of a method that is not the organization's; `method_being_deleted`, the `409` `pipelex.catalog.being_deleted` of a method being erased. Each is read off the platform's code, never the status alone, and the error carries the platform's problem;
- **unsupported server capability** (`UnsupportedUploadCapabilityError`, carries `filename`) — the configured deployment has no upload route, a `404` that is neither a test file's unknown method nor a refused workspace;
- **authentication / authorization failure** (`UploadAuthenticationError`, carries `filename` and `status`) — a `401`, a `403` other than a test file's `role_not_permitted`, or the platform's refusal of the workspace an upload named, a `403` `auth.forbidden` or a `404` `pipelex.org.not_found`, whose message names the workspace ([above](#uploading-to-a-workspace)), its `problem` the server's own when the route answered a problem document, and otherwise read by its status: `auth.missing_credential` for a bare `401` and `auth.invalid_credential` for a bare `403`;
- **transport failure** (`UploadTransportError`, carries `filename`, `reason`, and `status` when an answer came back) — network / server fault, or any other status the route answered. `reason` says which: `timeout` (the client's own time limit, on the grant request or on the bytes going to storage, each message saying which), `unreachable` (no answer came back), `server_error` (a `5xx`) or `unexpected` (any other status, a `402` plan limit included), and the storage reasons [above](#how-a-file-reaches-storage).

The reasons are closed vocabularies, `RejectedAssetReason` and `UploadTransportReason`, shared with `@pipelex/sdk`: each also names the refusals and failures of the bytes' `PUT` to storage, which `upload_with_grant` and `@pipelex/sdk`'s `uploadWithGrant` read alike. Each of these errors carries its problem, as every SDK error does ([`errors.md`](errors.md#each-classs-problem)): the family's own refusals are `client.argument_invalid`, `input.file_unreadable` and `input.invalid`, an unsupported deployment is `runtime.unsupported`, a refused credential `auth.invalid_credential` or `auth.missing_credential`, a refused test file carries the platform's problem, and a transport failure carries the problem of the error it wraps, its `__cause__`, so a `402` plan refusal keeps the platform's `pipelex.billing.*` code, or, wrapping none, the problem its `reason` gives (`timeout` and `unreachable` are `runtime.unavailable`, `server_error` reads storage's status, a `501` being `runtime.unsupported`).

Each upload failure's `filename` is the file `upload_file` was sending, so a consumer preparing several files says which one failed without parsing the message, as the `pipelex-sdk` command does; the fields are the twins of `@pipelex/sdk`'s. A task cancelled while `upload_file` reads and hashes a file raises `CancelledError` before the grant request, so nothing is uploaded once the caller has stopped.

The rest of the signature's failures are the base `InputPreparationError` itself: a selector or `pipe_ref` refused before any request (see `prepare_inputs` above), a pipe selection the route refused, with the route's `ApiResponseError` as its `__cause__`, and a valid answer that does not describe the pipe it selected. Their problem is `client.argument_invalid` for a refusal before any request, the server's own for a refused selection, and `client.response_unreadable` for the last, since the API broke its own contract. `InvalidInputValueError` and `MethodLoadError` are the twins of `@pipelex/sdk`'s classes of the same names, which the `pipelex-sdk` command keys on to tell a usage error (exit code `2`) from a method that does not load (exit code `1`) ([`cli.md`](cli.md)).

All preparation failures are raised **before any run is created**.

## Storage policy (inherited, Phase 1)

The SDK ships against **today's route behavior**: a service-defined size cap (hosted default 50 MiB via `MAX_UPLOAD_MIB`, rejected with `413`), auth required, per-user keys, deduplication of the same bytes by their SHA-256, and nothing else — no MIME validation, retention, quotas, or cleanup. The SDK documents limits as **service-defined** and surfaces server rejections as clear "rejected asset" errors; it does **not** hardcode a client-side cap. Real storage policy (retention, quotas, org scoping, cleanup) is a later hosted-owner deliverable.

## Stability across the future endpoint move

The public abstraction sits deliberately **above** the HTTP route. Callers depend on `upload_file` / `prepare_inputs`, the `uri` result field, and the `pipelex-storage://` scheme — never on which backend service owns the route. The transport moved from the base64 `POST /v1/upload` to the upload grant, `POST /v1/upload/grant` and a presigned `PUT` to storage, inside the SDK, and callers saw no change beyond larger files arriving on slow links; any later wire-protocol change is absorbed the same way. `upload_file`, `prepare_inputs`, and the prepared run-input shape stay stable across that move.
