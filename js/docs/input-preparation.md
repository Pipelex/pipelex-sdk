# Input preparation (`uploadFile` / `prepareInputs`)

> **Status: implemented** (`src/upload.ts`, `src/upload-grant.ts`, `src/prepare-inputs.ts`). This document records the contract, and is the public account of it. `uploadFile` and `prepareInputs` build on the upload grant below, `requestUploadGrant` and `uploadWithGrant`, the only way the SDK uploads a file: the client no longer offers the raw base64 `upload()` to `POST /v1/upload`, a route the platform retires.
>
> **Current scope.** `prepareInputs` names the method the same three ways every other method-taking operation does — the method's tree, a `method_ref` address, or a stored `method_id` — exactly one per call, all three resolved server-side by the one `POST /v1/pipe-io` call it composes. One piece remains deliberately deferred and additive (it does not change this contract): the opt-in ingest of `http(s)` URLs into storage — for now an `http(s)` URL at a file position always passes through unchanged.

## Why this exists

A hosted run cannot see the caller's filesystem or a browser's selected bytes. Turning caller-local assets into run-ready inputs is therefore the SDK's job, not the runner's — the SDK process is the only component that can read the local file or hold the browser bytes. Without it, every consumer re-implements that work (read the file, upload it, rewrite the input to the returned URI). `prepareInputs` makes it one reusable, explicit operation.

Preparation is **explicit and separate from running.** `execute` / `start` never silently upload local files. The payoff: file-access errors happen *before* a run exists, prepared inputs are inspectable and reusable across a model sweep or retries without re-uploading, and `start` keeps a deterministic JSON-input contract.

## The operations

### `uploadFile` — single-asset convenience

Uploads one asset and returns its upload record. It is the language-native convenience over the upload grant, assembling the record client-side: it describes the file by its name, size and SHA-256, asks `POST /v1/upload/grant` for a grant with `requestUploadGrant`, and sends the raw bytes straight to storage with `uploadWithGrant` unless the organization already holds them ([below](#uploading-with-a-grant--requestuploadgrant--uploadwithgrant)). Neither the API nor its gateway carries the bytes, so the gateway's request quota and its 30-second cut-off do not apply, and the bytes' `PUT` runs under a time limit that grows with the file. Where the runtime offers no Web Crypto digest, the grant is asked for without the hash, which still uploads, only without deduplication. The grant request's failures name the Pipelex API; storage's refusals and failures name storage.

- **Accepted sources (every runtime — browser, Node, edge):** `Blob`, `File`, `ArrayBuffer`, `Uint8Array`.
- **Path strings are Node-only.** A filesystem path string is read from disk, which only a process that owns a filesystem can do. In a non-Node runtime a path string fails instructively rather than being misread — the SDK does not silently treat it as text or as a URL.
- A string that is an **HTTP(S) URL** or an existing **`pipelex-storage://` URI** is not a local asset and passes through in any runtime (see pass-through rules below).
- Open file objects and streams are **deferred** — they can be added later without removing anything.
- **A test file.** `kind: "test"` with the `method_id` of the method it is for, among the options, records the upload as that method's test file rather than a person's file, sent with it to `POST /v1/upload/grant`; the pair is checked before the asset is read ([files.md](./files.md#uploading-a-test-file)).
- **A workspace.** `workspace_id`, among the options, uploads the file to that workspace rather than the organization's Default one ([below](#uploading-to-a-workspace)).

> **Runtime acceptance vs. bundling.** These source types are accepted at *runtime* in every environment, and the main `@pipelex/sdk` entry bundles for a browser or edge target with nothing marked external: such a bundle resolves the Node host to its empty variant, a module holding no Node built-in ([architecture.md](./architecture.md#the-node-host)), so path strings stay Node-only, and where the host is absent a path string is refused with `InvalidLocalSourceError`, never read. The client still belongs on a server, since it holds an API key (Next.js Server Actions, the MCP server, the plugins hook), so a page imports the main entry for its error classes and types, and a page that must store a file uses the upload grant below instead, whose sender ships from the `@pipelex/sdk/upload` entry.

The returned **upload record** guarantees, beyond the source identity:

| Field | Guarantee |
| --- | --- |
| `uri` | The `pipelex-storage://` reference for the uploaded asset. A grant answer without a non-empty string `uri` names no stored file, so it is a transport failure with code `unexpected`, never a record. |
| `contentType` (MIME) | Known client-side at upload time. |
| `size` (bytes) | Known client-side at upload time. |
| `filename` | The name the asset was described under. |
| checksum | **Not present.** The bytes are hashed to ask for the grant, and storage deduplicates by that hash, but within-preparation dedup still relies on source identity. |

The MIME type and size are known client-side, so the record is assembled from the grant's `uri` and what the client knows.

**The content type of an audio file comes from the SDK's own table**, so a recording is described under the name the runtime and the form kernel give its format whatever the system would guess: `.m4a` is `audio/mp4`, `.mp3` `audio/mpeg`, `.wav` `audio/wav`, `.ogg`, `.oga` and `.opus` `audio/ogg`, `.flac` `audio/flac`, `.aac` `audio/aac`, `.aif` and `.aiff` `audio/aiff`, and the formats the runtime reads beyond the form kernel's, `.caf` as `audio/x-caf`, `.webm` and `.weba` as `audio/webm`, `.mka` as `audio/x-matroska`, `.wma` as `audio/x-ms-wma` and `.amr` as `audio/amr`. A `contentType` given in the options, or the `type` a `Blob` or `File` carries, still wins over the name.

### Uploading with a grant — `requestUploadGrant` / `uploadWithGrant`

`uploadFile` runs both halves of a grant in one process. A browser page holds the bytes but must never hold the key, so there the work is split in two: the side holding the key requests a **grant** for one file, hands it to the page, and the page sends the file straight to storage with it. The bytes cross neither the credential-holding server nor the API gateway, so the gateway's request quota does not apply: the file may be as large as the service's own limit, which the grant reports as `max_bytes`.

**Describing the file** happens where the bytes are, with the standalone `describeUpload(file, { filename?, maxBytes? })`, which reads a `File`'s name, type and size and computes the SHA-256 of its bytes with Web Crypto:

```ts
import { describeUpload } from "@pipelex/sdk/upload";

const description = await describeUpload(file);
// { filename, content_type, size, sha256 }
```

A nameless `Blob` takes its name from `filename`, which also replaces a `File`'s own, and a file with no name at all is refused with an `InputPreparationError` before it is read. The whole file is read into memory once to hash it; a file that cannot be read, such as one changed on disk since it was picked, is an `InputPreparationError` whose `cause` is the runtime's error.

`sha256` is left out, rather than the call failing, in two cases, and the grant then works as it does for any request without a hash, below:

- **A file larger than `maxBytes`** is described without its hash and never read. The bound is 52428800 bytes (50 MiB) by default, the platform's own default limit on one upload, because reading a file of several gigabytes picked by mistake would freeze or crash a browser tab before the grant route could refuse its size. Without the hash, the grant request carries the size alone. Where the deployment's limit is no larger than `maxBytes`, as it is with the default on a deployment at the platform's default limit, the route's `413` refuses it with its own message. On a deployment whose grants report a larger `max_bytes`, a file between `maxBytes` and that limit is granted as any request without a hash is: it is uploaded under a fresh name, with no deduplication and no checksum for storage to hold its body to, and the description's missing `sha256` is how the caller sees it. A caller on such a deployment passes its limit, which every grant reports as `max_bytes`, as `maxBytes` to hash up to it, and a `maxBytes` that is not a positive number is refused with an `InputPreparationError` before anything is read.
- **Where the runtime offers no Web Crypto digest**: a browser withholds `crypto.subtle` from a page served over plain `http` from any host but the local one. The upload still succeeds, only without the deduplication.

**Requesting the grant** is a client method over `POST /v1/upload/grant`, which takes the description as it is:

```ts
const grant = await client.requestUploadGrant(description);
// { file_id, uri, stored, url, headers, expires_at, max_bytes }
```

The file is described, never sent. Beside the description, the request takes `kind`, `uploaded` by default, `attachment` for a file attached to a conversation that is not yet an input, or `test` for a test input made for one method, which then names that method's bare catalog id in `method_id`, and `workspace_id`, the workspace the file goes to ([above](#uploading-to-a-workspace)). The grant (`UploadGrant`) is one shape with nullable fields, and **a caller branches on `stored`, never on whether `url` is present**:

- **`stored: true`**: the organization already holds these bytes. Nothing is to be sent: `uri` is the file's `pipelex-storage://` reference now, `file_id` its record, and `url`, `headers` and `expires_at` are `null`. The same person asking again for the same bytes under the same name and kind gets their existing record back.
- **`stored: false`**: a presigned, create-only `PUT` for the object. `url` is where to send it, `headers` are the signed headers to send unchanged, `uri` is the reference the object will carry, `file_id` its record, `pending` until the bytes land, and `expires_at` is when storage stops accepting the `PUT`, a few minutes later.

With a `sha256`, the object is named after the bytes and the grant signs the hash as `x-amz-checksum-sha256`, so storage holds the body to exactly those bytes. Without one, the grant always names a new object under a fresh name and answers `stored: false`, as every grant did before hashes, so a client that cannot hash still uploads; a client that can hash always should. The platform types the object by the name's extension and never stores the declared `content_type`, which only serves a name with no extension. The wire is snake_case like every product route, so the description can travel to the server and the grant back to the page as JSON without a remap. A declared `size` over the limit is a `413` `ApiResponseError` whose `code` is `request.too_large`; a `sha256` that is not 64 lowercase hexadecimal digits is a `422` `request.invalid`, and so is a `size` other than the one the organization holds those bytes at, which means the hash was computed over other bytes than the ones described; a deployment without the route answers a `404`; and a `2xx` whose body is not a JSON object is an `ApiResponseError` the SDK cannot read, `client.response_unreadable`, rather than a grant.

**A grant with a target is a bearer capability.** Until it expires, whoever holds it can write that one object, so the SDK never logs it, and its caller should not either. The route never replays a grant for a repeated request: a caller that lost one asks for a new one, which, with a `sha256`, answers the same file record.

**Sending the file** is the standalone `uploadWithGrant(grant, file, { signal?, timeoutMs? })`, which takes a `Blob` or a `File` and returns `{ uri, file_id }`:

```ts
import { describeUpload, uploadWithGrant, RejectedAssetError } from "@pipelex/sdk/upload";

const { uri, file_id } = await uploadWithGrant(grant, file);
```

For a grant that answers `stored: true` it sends nothing, reads nothing and returns at once. Otherwise it sends the file as the raw body of a `PUT` to `grant.url`, with `grant.headers` exactly as received. The grant signed `Content-Length` too, and the body sets it, so the file must be exactly the declared size. Redirects are refused rather than followed, because a presigned URL is valid only at the address it was signed for. **For a grant that is not stored, the `uri` names nothing until the `PUT` has succeeded**, so fill a form field or a run input with it only after `uploadWithGrant` resolves.

Two of storage's answers are no failure. A `412` refuses the create-only `PUT` because the object already exists; when the grant names the file by its bytes, that object can only hold those bytes, stored there meanwhile by another upload of the same file, such as the same file dropped twice at once, or by the platform's own copy of a run's file holding them, made when another run took it. So the call resolves as stored, with the grant's `uri` and `file_id`, the answer a `stored: true` grant gives, and the platform settles the file's record once it sees the bytes, as for any upload. The SDK tells such a grant by its signed headers, never by the shape of its key: the platform signs `x-amz-checksum-sha256` on every grant asked for with a hash and on none asked for without one, whose `412` keeps its meaning of a used grant. A `409 ConditionalRequestConflict` says another write of the object was in flight, which storage documents as retryable, so the call sends the `PUT` again after pauses of 250 ms, 500 ms, 1 s and 2 s, within its time limit, and fails with `conflict` only when every attempt meets it.

A page and the server that holds the key split the work this way: the page calls `describeUpload` and sends the description to the server, the server passes it to `requestUploadGrant` unchanged and hands the grant back, and the page calls `uploadWithGrant`. The server never holds the bytes.

**The time limit.** The whole exchange with storage runs under a time limit — the request, the file going out, the answer coming back and the read of an error body — so a stalled upload settles even when the caller passes no signal. By default the limit is 60 s plus 1 s for every started 32 KiB of the file (`uploadTimeoutMs`), which carries the file over a link as slow as 256 kbit/s and comes to 1660 s for a 50 MiB file. Links measured at 50 to 70 KB/s are why: under the 30-second timeout the base64 `POST /v1/upload` once had, any file above about 2 MB failed there. In Node, the `PUT` runs on the process's global undici dispatcher with its headers and body timeouts set to that same limit for the one request: with undici's defaults a request gives up after 300 s while its body is still going out, so a file taking longer than that to send would fail whatever its limit. The timeouts ride on the request rather than on a dispatcher of the SDK's own, so a proxy, TLS options or a mock set with `setGlobalDispatcher` or `NODE_USE_ENV_PROXY` still apply. `uploadFile` and `prepareInputs` forward their `signal` to the grant request and to the `PUT`, so an abort cancels an upload in flight. `timeoutMs` replaces the default, for a slower link or a caller that wants a tighter bound; it must be a positive number no larger than 2147483647, the longest delay a timer honours, or the call throws an `InputPreparationError` before anything is sent. A `signal` ends the upload whenever it fires, so it can shorten the limit but never lengthen it, and a caller's abort still propagates as the signal's own reason even when the limit ran out too. When the limit runs out before storage answers, the call throws an `UploadTransportError` whose `code` is `timeout` and whose message names the seconds allowed. When it runs out while storage's error body is still arriving, or during the pause after a conflict, storage has already answered, so the call settles as that answer instead, classified from its status and whatever part of the body arrived. After a timeout, whether storage stored the file is unknown: retrying with the same grant before it expires either stores the file or finds it stored, which for a grant asked for without a hash is the `412` of a used grant, and then the grant's `uri` names the file. The grant's expiry does not bound the upload, because storage checks the signature when the request starts, not when it ends.

**The browser-safe entry.** `describeUpload`, `uploadWithGrant`, the grant types and the three error classes they raise (`InputPreparationError`, `RejectedAssetError`, `UploadTransportError`) are exported from `@pipelex/sdk/upload`, whose import graph reaches no Node builtin, no `undici` and not the client, so a page bundles it with nothing marked external. They are the same functions and the same classes the main entry exports, so an `instanceof` check agrees whichever entry the error came through. The unit suite bundles both entries for the browser with esbuild and fails if anything Node-only becomes reachable.

**Storage's refusals** map onto the input-preparation errors, so a caller that already handles `uploadFile` needs no new case:

| Storage answers | Error | `reason` | Meaning |
| --- | --- | --- | --- |
| nothing sent, the grant answered `stored: true` | none | | Stored already; `uri` names the file. |
| `2xx` | none | | Stored; `uri` names the object. |
| `412 PreconditionFailed`, for a grant that names its bytes | none | | Stored meanwhile, by another upload of the same bytes or by the platform's copy of a run's file: the object can only hold those bytes, so the call resolves with the grant's `uri` and `file_id`. |
| `412 PreconditionFailed`, for a grant asked for without a hash | `RejectedAssetError` | `grant_used` | The grant was already used. Such a grant writes one object, once — so after an earlier attempt that failed at storage, the grant's `uri` may already name the file. |
| `403 SignatureDoesNotMatch` | `RejectedAssetError` | `signature_mismatch` | The file's size, content type or metadata differ from what the grant signed. |
| `403 AccessDenied`, "Request has expired" | `RejectedAssetError` | `grant_expired` | The grant expired. |
| `403 AccessDenied`, headers "not signed" | `RejectedAssetError` | `unsigned_header` | The request carried a storage header the grant did not sign. |
| `400 BadDigest` | `RejectedAssetError` | `store_refused` | The body's bytes differ from the ones whose SHA-256 the grant was asked with. Send the file the grant was requested for, or describe the file again and ask for a new grant. |
| `400 RequestTimeout` | `UploadTransportError` | `storage_timeout` | Storage stopped waiting for the body and wrote nothing, so the same grant can be retried while it is valid. |
| `409 ConditionalRequestConflict` on every attempt | `UploadTransportError` | `conflict` | Another write of the same object was still in progress after every pause. Whether the object was written is unknown, so the same-grant retry applies. A single `409` followed by any other answer is read as that answer. |
| `408`, `429` | `UploadTransportError` | `unexpected` | Storage timed out or throttled the request rather than refusing the file, so its problem is `runtime.unavailable`, `retry` `yes`: a later attempt can succeed, and the same-grant retry applies. |
| any other `4xx` | `RejectedAssetError` | `store_refused` | Storage's own message is relayed. |
| `501` | `UploadTransportError` | `server_error` | Storage does not implement the request it was sent, so it wrote nothing, and a retry meets the same answer: its problem is `runtime.unsupported`, `retry` `no`. |
| any other `5xx` | `UploadTransportError` | `server_error` | Whether the object was written is unknown: retrying with the same grant either stores it or finds it stored, which for a grant asked for without a hash is the `412` of a used grant. |
| a redirect | `UploadTransportError` | `redirected` | Refused, not followed. |
| no answer within the time limit | `UploadTransportError` | `timeout` | The limit above ran out before storage answered. Whether the object was written is unknown, so the same-grant retry applies. |
| no response | `UploadTransportError` | `unreachable` | Storage unreachable. In a browser a refused cross-origin request looks exactly like this, so the message also points at the page's CSP `connect-src`. If the connection failed after the file went out, the object may have been written, so the message gives the same-grant retry too. |
| nothing sent | `UploadTransportError` | `invalid_grant_url` | The grant is not stored and its `url` is not an absolute `http(s)` URL free of user info, so it is refused before any request. A browser would resolve a relative URL against the page and send the credential there. |

`RejectedAssetError.reason` and `UploadTransportError.reason` say what the SDK saw, beside the problem's `code` — to request a new grant on `grant_used` or `grant_expired`, to retry with the same grant on `timeout`, or on `server_error` or `unexpected` when the problem's `retry` is `yes` (a `501` is not), or to tell a timeout from an unreachable host — rather than the message, the status or the error's `name`, since an expired grant and an unsigned header both answer `403 AccessDenied` and only S3's message tells them apart. The SDK sets `reason` on every error it raises. `RejectedAssetError.status` is storage's, and its `filename` is the `File`'s name, or the object name the grant's `uri` ends in for a nameless `Blob`. `UploadTransportError.status` is storage's status when storage answered, and undefined when it did not. Neither error wraps storage's response, and only S3's error code and message reach a message: its error body can echo the signed request, credential included, so it is never kept, and only its first 16 KiB are read, which is where S3 writes its code and message. **No error carries the grant's URL.** The runtime's network error can: Node and Chrome name the whole URL when they cannot build a request from it, and Bun puts it on the error's `path`. So an unreachable storage is described by its origin and by the error names and codes along the cause chain (`TypeError, caused by Error ENOTFOUND`), and the runtime's error is neither relayed nor kept as `cause`. A caller's abort propagates as the signal's own reason, unwrapped, including one that lands while storage's error body is still arriving.

### `prepareInputs` — signature-driven input preparation

```
client.prepareInputs({ directory | files | tree | contents, dependencies?, pipe_ref?, inputs }) → PreparedInputs
client.prepareInputs({ method_ref, pipe_ref?, inputs }) → PreparedInputs
client.prepareInputs({ method_id,  pipe_ref?, inputs }) → PreparedInputs
```

Takes the **method** as exactly one of three selectors, the optional target **pipe**, and the caller's `inputs`; resolves the pipe's declared input signature; interprets the inputs top-down against it; uploads the file-bearing values; and returns `PreparedInputs`. Per input, the caller may submit **either** the compact value **or** the explicit `{ concept, content }` envelope — see "[Compact or explicit-envelope inputs](#compact-or-explicit-envelope-inputs)" below:

- `inputs` — a **copy** of the caller's inputs with each asset reference replaced by the canonical content shape carrying `pipelex-storage://` in its `url` field (see "Rewritten-input shape" below). Copy-on-write: the caller's original object is never mutated.
- `uploads` — one upload record per prepared asset (the `uploadFile` record shape), exposing `uri` so callers can log which source became which reference without reverse-engineering the rewritten object.

The prepared `inputs` are passed to the existing run lifecycle unchanged.

**Stopping it.** An optional `signal` stops the preparation between its steps: once it has aborted, neither the pipe I/O request nor any upload starts, and `prepareInputs` throws the abort, as the run wait does. It is read again once each file's bytes are in hand, right before its upload request, so a file whose read outlasted the caller's patience is not sent; `uploadFile` takes the same `signal` in its options for that check. A request already sent runs to its end, so an upload under way finishes, but the file after it is not sent. A `directory`, `tree` or `contents` adds steps before the pipe I/O request — the version handshake, the directory's listing, and for a tree sent by hash the blob route and each read and upload of a missing blob — and the signal is read before each of them too and handed to each, through the route's `CrateRouteOptions`, so an abort stops the one under way, a blob's upload included: one during the handshake stops it and leaves the blob route, the uploads and the pipe I/O request unasked. The signal is not sent to the server.

#### The three selectors

Exactly one per call. The type pins the other two to `never`, so a second selector is a compile error; an untyped caller gets an `InputPreparationError` naming the three forms. **Empty is absent** — `files: {}`, `contents: {}`, `directory: ""`, `method_ref: ""`, `method_id: "  "` — mirroring the run options' rule, so an empty selector may sit beside a real one without tripping the XOR. A `files` that is not a map, such as the retired list of `{ content, source }` items, is an `InputPreparationError` rather than an absent selector, and so, before any request, is a `directory` that is not a string, a `contents` that is not a map of text or bytes, a `dependencies` that is not a map of file maps, and a `tree` that is not a listed tree (its `files`, its `digest`, a `readFile`) or holds no file.

| Selector | What it is | Who resolves it |
| --- | --- | --- |
| the tree | the method's tree, in exactly one of the forms the crate routes take: `files`, the protocol's map from tree path to file entry; `directory`, the method's directory on disk, listed by the `mthds` package's lister (Node only); `tree`, a listed `MethodTreeSource`; or `contents`, each file's bytes or text by tree path ([crate-routes.md](./crate-routes.md#the-shared-envelope)) | nobody — sent with the request, a `directory`, `tree` or `contents` inline when small and by hash otherwise |
| `method_ref` | a published method's address, `github.com/<owner>/<repo>[/<selector>][@<tag>]` | the runner, server-side (pipelex-api >= 0.21.0 fetches the repository at the tag) |
| `method_id` | a stored method's catalog id (`mt_…`, `mt_…@<n>` or `mt_…@draft`) | the hosted platform, which injects the tree of the version it names before the runner sees the request |

The tree carries every file the method's steps read, such as a `PipeDocGen` step's `template_file`, at the tree path the step names ([method-trees.md](./method-trees.md#the-files-a-step-reads)), and it may bring `dependencies`, the method packages it calls by address, each a `files` map keyed by its address. They ride the one pipe I/O request, which loads the closure and fails to load it, as a `MethodLoadError`, when a step's template file is not in the tree or a call reaches a package nothing shipped. A published or stored method's packages are its own, so `dependencies` beside `method_ref` or `method_id` is an `InputPreparationError` before any request, and so is the tree given in two forms.

Nothing is expanded client-side: `method_id` here is a **pass-through**, the same rule every other id-taking operation follows (see "[A method's files in hand](#a-methods-files-in-hand)").

#### Where the signature comes from

One `POST /v1/pipe-io` per call, whatever the selector, through the client's own `pipeIo` (see [crate-routes.md](./crate-routes.md#pipeio--a-methods-io-artifacts-without-a-validation)):

```
pipeIo({ <directory | files | tree | contents [+ dependencies] | method_ref | method_id>, pipe_ref? })
```

The route resolves the closure, **selects the pipe**, and answers with that pipe's **input-form descriptor** under the qualified ref it resolved. It runs no dry run, so preparing inputs costs one static load rather than a validation of the whole method. It also refuses nothing for a pending signature elsewhere in the method: preparation needs a pipe's *declared* inputs, and whether the method runs is the run's verdict, not preparation's. An `is_valid: false` verdict still means the closure does not load, which is a preparation failure.

A `directory`, `tree` or `contents` too large to send inline is uploaded first, by hash, and a blob that fails to upload throws `MethodFileTransferError` before the route is asked. A file of it that looks like a secret stays home, named in the result's `withheldFiles` ([method-trees.md](./method-trees.md#secret-files-stay-home)). A `method_ref` makes the server clone a repository first, so the call gets the crate routes' fetch-sized budget. On the hosted API the gateway caps a request at about 30 seconds whatever the client allows, so a cold clone can answer a `502` `ApiResponseError`; a retry clears it once the runner has cached the clone.

`prepareInputs` needs an API that serves `POST /v1/pipe-io`. Against one that does not, the route's `404` (a runner) or `403` (a hosted origin whose gateway does not list it yet) propagates as an `ApiResponseError`. It also needs the route's pipe-selection refusals coded, as step 3 of "Pipe selection" below describes, which `pipelex-api` does from v0.90.0: against an older runner a refused selection reaches the caller as that `ApiResponseError` rather than an `InputPreparationError`.

#### Pipe selection

The route selects the pipe, and the ref it answers with is the one prepared — the helper derives no default of its own:

1. **`pipe_ref` when given.** Qualified-only: `domain.pipe_code`, normalized (trimmed, and blank is absent) and checked **before any request**. A bare code is refused with an `InputPreparationError` asking for the qualified form, since a request names a pipe by its qualified ref and search is a run-route affordance this helper never grows. An `alias->domain.pipe_code` ref is refused for a different reason: the alias names a dependency package's pipe, and preparation covers the method's *own* pipes, whose input form the pipe I/O route describes. The run route takes such a ref; preparation cannot.
2. **Otherwise the method's own entry pipe**, the one a run naming no pipe starts at, chosen by the route: the `main_pipe` of the `METHODS.toml` at the tree's root, whether the tree was sent or fetched with a package, in a domain exporting it, or, only in a method with no manifest, the one `main_pipe` its bundles declare. A method that names its entry pipe in `METHODS.toml` alone — the published `github.com/Pipelex/methods/documents` does — therefore prepares with no `pipe_ref`, and one whose `METHODS.toml` declares no `main_pipe` needs a `pipe_ref`, whatever its bundles declare.
3. **A selection the route refuses** — a `pipe_ref` that names no pipe of the method, or no `pipe_ref` for a method whose manifest declares no `main_pipe` or, with no manifest, whose bundles declare none or several — comes back as a `422` whose code is `request.pipe_not_found` or `request.pipe_unspecified`. The route's third selection code, `request.pipe_ambiguous`, for a bare code several domains define, does not arise from here, since a bare `pipe_ref` is refused before any request, but the helper reads it as a refused selection too. The helper turns exactly those three codes into an `InputPreparationError` carrying the server's problem, whose `params` name the unknown ref as `pipe` and the refs the request could select as `candidates`, with the `ApiResponseError` as its `cause`; its message ends with the problem's `detail`, the registry's sentence for the code, which names no candidate for `request.pipe_unspecified`. A manifest `main_pipe` that no domain exporting it defines, or that several of them define, is the method's own fault, a `422` `method.pipe_unresolved` or `method.ref_ambiguous`, which stays an `ApiResponseError`. The run route refuses a selector-less run in the same cases, so preparation never succeeds for a pipe the run would not take.

There is no single-pipe fallback: a method that has one pipe and declares no `main_pipe` is refused a selector-less run, and a selector-less preparation with it.

#### Preparing without uploads

```
client.prepareInputs({ method_id, inputs, allowUploads: false }) → PreparedInputs
```

`allowUploads: false` prepares the inputs without uploading anything, for a server that prepares inputs on a caller's behalf and holds no files of its own, such as a hosted MCP connector. Such a server must never read a file from its own disk because a caller named a path, and in the default mode the read happens inside the walk, where no seam the server controls could refuse it first. Under this option:

- a value at a file position that would need an upload — a local path, a `data:` URL, bytes (`Blob`, `File`, `ArrayBuffer`, `Uint8Array`), whether bare, inside canonical `{ url }` content or inside an explicit envelope — throws `UploadNotAllowedError` **before** anything is read from disk, decoded or sent to the upload route. A `data:` URL is refused without being decoded, so a malformed one is refused the same way;
- `http(s)` URLs and `pipelex-storage://` references pass through and are rewritten exactly as in the default mode, and `uploads` is always empty;
- a value no file input takes (a number, an object that is neither bytes nor `{ url }` content) is still an `InvalidInputValueError`, as in the default mode, since it would need no upload, only a correction. It names the input the same way, and its message offers only the two forms this mode takes, an `http(s)` URL or a `pipelex-storage://` reference;
- everything that is not a file position is untouched, as always: the walk is the same descriptor walk.

The error names the input as `inputName` and where inside it the value sits as `inputPath`: the input's name for a top-level file, then `.field` for each declared field and `[index]` for each list element (`dossier.attachments[1]`). An explicit envelope adds nothing to the path, since its `content` is the input's value. `valueKind` says what the value is, `local_path`, `data_url` or `bytes`, so a consumer can tell its caller what to send instead; the value itself is never in the message or on the error, since it is the caller's data. The option is `true` when omitted, must be a boolean when given — anything else is refused with an `InputPreparationError` before any request, since reading a stray `"false"` as permission would upload exactly what the caller meant to keep — and is not sent to the server. The option covers `prepareInputs` alone: `uploadFile` is an upload by definition.

#### Recording the uploads as test files

```
client.prepareInputs({ method_id, inputs, upload: { kind: "test", method_id } }) → PreparedInputs
```

`upload` says what every file the preparation uploads is recorded as, sent with each upload: its `kind` and, for a test file, the bare catalog id of the method it is for, such as the inputs a build assistant makes to try a method. Omitted, every upload is a person's file. It is a member of its own so that its `method_id` never reads as the request's own `method_id` selector, and it is checked once, before the pipe I/O request, as `uploadFile` checks its options: anything the upload route would refuse with a `422` is an `InputPreparationError` naming the member, such as `upload.kind` or `upload.method_id`, and an `upload` that is not an object is refused the same way. A file the route refuses for what a test file claims is a `TestFileRefusedError` ([files.md](./files.md#uploading-a-test-file)). It is not sent to the pipe I/O route, and under `allowUploads: false` it records nothing, since nothing is uploaded.

#### Uploading to a workspace

```
client.prepareInputs({ files, inputs, upload: { workspace_id } }) → PreparedInputs
```

A file belongs to one workspace, and a run reads the files of its own workspace, so the files of a run started in another workspace than the organization's Default one are uploaded there: give the `workspace_id` the run is started with as `upload.workspace_id`, and every file the preparation uploads goes to that workspace. `uploadFile` takes it among its options and `requestUploadGrant` in its description. Left out, no `workspace_id` is sent and the file goes to the Default workspace. It needs a release of the hosted platform that takes it: an earlier one refuses the request as carrying an unknown field, a `422` `request.invalid`, so leave it out unless the platform you call takes it. An empty `workspace_id`, or one that is not a string, is an `InputPreparationError` before any file is read, never read as absent; `requestUploadGrant`, which sends its description as given, leaves that refusal to the route. A workspace the platform refuses for an upload that named it, with the `404` `pipelex.org.not_found` of one the caller is not in or a `403` `auth.forbidden`, is an `UploadAuthenticationError` whose message names the workspace. A test file's `403` `auth.forbidden` stays the `TestFileRefusedError` of a role that may not change methods, its message naming the workspace too, since the code does not say which of the two was refused.

## A method's files in hand

Every method-taking operation — `execute` / `start`, `validate` / `resolve` / `codegen` / `pipeIo`, and `prepareInputs` — takes a `method_id` **natively** on the hosted API, as a server pass-through, its version suffix included (`mt_…`, `mt_…@<n>`, `mt_…@draft`): the platform resolves it and injects the tree of the version it names before the runner sees the request (see [architecture.md → hosted run extensions](./architecture.md#hosted-run-extensions-method_id)). That is the uniform rule — *an id option is always a server pass-through, and any client-side expansion is the caller's own explicit call*.

A caller that wants a method's files in hand, to edit, to diff, or to send to a bare runner, which has no catalog to resolve an id against, reads them explicitly. `getMethod(id)` lists the draft's tree and `getMethodVersion(id, n)` a published version's, each file with a short-lived link to its bytes, and `writeMethodTree(files, { destination })` writes that listing to disk, checked against the listing ([`method-trees.md`](./method-trees.md)). The draft is not what a bare id runs: a run or a tooling call by a bare `method_id` resolves to the latest published version, which the draft may be ahead of.

## Compact or explicit-envelope inputs

Each input may be submitted in **either** of two shapes, and preparation treats them equivalently:

- **Compact** — the bare value: a source string / bytes / canonical `{ url }` content (e.g. `photo: "https://…/p.png"`).
- **Explicit envelope** — the `{ concept, content }` shape an explicit inputs template carries per input (`renderInputsTemplate(descriptor, { explicit: true, format })`, from `mthds/protocol` and re-exported here) (e.g. `photo: { concept: "native.Image", content: { url: "https://…/p.png" } }`). This is the default template the hosted console and MCP hand agents to fill, so an agent that fills the template can hand it straight back.

When a value is an envelope (a plain object whose keys are **exactly** `concept` and `content` — matching the runtime's `_is_explicit` in `input_shaper.py`), preparation unwraps `content`, interprets it exactly as the compact value would be, and **re-wraps** the result — so the concept annotation rides through to the run. The runtime accepts the envelope as a run input (`input_shaper.py` `_is_explicit` / `_shape_explicit`), and file-reference resolution (`input_normalizer.py`) runs over the already-shaped content, so a re-wrapped `{ concept, content: { url: "pipelex-storage://…" } }` resolves identically to the compact `{ url }`. The envelope's `content` may itself be a scalar, a canonical file content, a list, or a structured object nesting file fields — the same top-down walk applies underneath.

## Signature-driven asset identification

The SDK **must not** guess that every string resembling a path is an asset — that would make ordinary text inputs environment-dependent and could upload unintended files. Interpretation comes from the method's **declared signature**, never from a value's shape alone. This mirrors the runtime's own top-down interpretation (`InputShaper`) combined with the file-reference resolution of `input_normalizer` in `pipelex`, so local and hosted execution read the same inputs the same way. (A caller value may be compact or the explicit `{ concept, content }` envelope — see "[Compact or explicit-envelope inputs](#compact-or-explicit-envelope-inputs)"; the walk below is over the compact value, i.e. the envelope's `content`.)

The declared signature is the **input-form descriptor** — the MTHDS standard's `input_form` artifact, which `POST /v1/pipe-io` answers with for the pipe it selected. It states the kind of every input at every depth, so a file position is a *fact of the method*, never an inference from the value in front of it.

The walk is discriminated on the node's `kind`:

| Node kind | What the walk does |
| --- | --- |
| `document`, `image`, `audio` | A **file position.** The caller's value there is resolved: a local path, `data:` URL, or bytes is uploaded and rewritten to canonical content carrying `pipelex-storage://` in `url`; an `http(s)` URL or an existing storage URI passes through; a canonical `{ url }` content dict has its `url` resolved and its other keys preserved. |
| `object` | Walks the declared `fields` by name against a plain-object value. Keys the descriptor does not name are copied through untouched. **Optional fields (`required: false`) are walked when present.** |
| `list` | Walks `item` against each element of an array value, one element after another, so the files of a list upload one at a time and each has the whole link its time limit assumes. In a list declared `X?[]`, whose node carries `optional_items`, a gap, an [absence document](./run-results.md#a-list-with-gaps--readlistwithgaps) in place of an element, is copied through untouched. |
| everything else (`text`, `prose`, `date`, `number`, `boolean`, `enum`, `unknown`) | Passes through at any depth. |

The table covers the standard's whole `kind` vocabulary at the `mthds` the SDK pins, and is the walk's own: a newer `mthds` installed beside the SDK, defining a kind this table lacks, does not widen it, and moving the pin onto one fails the SDK's build until the walk says what the new kind is. **A descriptor the walk cannot read is refused, never walked around**: an entry that is not an object, a `fields` that is not a list, a field with no string `name`, a node with no string `kind`, an `object` node with no list of `fields`, a `list` node whose `item` is not a node, an `optional_items` that is anything but `true` or that stands anywhere but on a top-level list with no `item_count` and the presence `plain`, or a `kind` outside the vocabulary is an `InputPreparationError` with a `runtime` verdict (see "[Error and capability behavior](#error-and-capability-behavior)"). Passing such a node through would be safe only if nothing uploaded: under the default mode a node the SDK cannot read may be a file position, and a newer standard's kind may be a file kind, so the caller's local path would travel to the runner verbatim. Members the walk does not read, such as `concept_ref` or `hints`, are not checked, and `presence` and `item_count` only beside `optional_items`. `pipelex-sdk` refuses these answers too, but for an `optional_items` on a node that is no list, which it ignores as it does any member a node's shape does not define, and it refuses more, since its client parses the whole answer into the standard's models, which also refuse a malformed member the walk never reads; the case file both suites run, `tests/fixtures/malformed-input-forms.json`, holds the two to the answers both refuse. The check is exported as `inputFormFault(entry)`, which returns the first fault of one pipe's entry (`input_form[pipe_ref]`) as `{ path, problem, message }`, or `undefined` when the walk can read it, for a caller that reads an entry itself, to render a form or a template, as the `pipelex-sdk` command's `--inputs-template` does before it checks the members its template reads beyond the walk.

Two consequences worth stating outright, because they are what the descriptor buys:

- **Whether a concept is native or refines `Document` / `Image` / `Audio` is the descriptor's statement** (`refines`), never a shape test. A concept refining `native.Document` arrives as `kind: "document"` and is prepared as one, and one refining `native.Audio` arrives as `kind: "audio"`. A `Transcript` is an `object` node, never an `audio` one, so nothing in it is uploaded.
- **`unknown` is not interpreted.** It is the standard's escape hatch for a `Dynamic` / `Composite` input, and the walk does not enter it — including a canonical file dict nested inside one. The signature genuinely declares no file there, and uploading on the strength of a `url` key is precisely the guess this helper stopped making. A caller with such an input uploads with `uploadFile` first and passes the storage URI.

A repeated reference to the **same source** within one preparation is uploaded once and rewritten consistently (within-preparation dedup by source identity). A caller value whose shape disagrees with the node — a scalar at an `object`, a non-array at a `list` — passes through for the run to reject; preparation never second-guesses the signature.

> **Why the descriptor, and why not the template.** Preparation used to read the *explicit inputs template*, served then by `POST /v1/build/inputs`, whose file signal was a rendered `{"url": …}` dict. That signal is a side effect of a field being **named** `url` or `*_url`, not of the field being an Image or a Document — so a text field named `url` was read off the caller's disk and uploaded, and an **optional** nested file field, which the required-only template never rendered, was invisible and travelled to the runner as a literal path. Both were live misclassifications. The descriptor states the kind instead of implying it, and states it at every depth, so both edges fall out correctly rather than needing special cases. It costs the same one round trip, it is the standard's own artifact rather than a presentation of it, and it is what `@pipelex/mthds-form`, the Pipelex Studio, `mthds-ui` and `pipelex-code-mcp` already derive from. The template remains what it always was — a fill-in scaffold for a person or an agent — and is projected from this same descriptor, client-side, by `renderInputsTemplate`.

### Pass-through rules

| Source at a file-bearing input | Action |
| --- | --- |
| Local path (Node) / data URL / bytes | Upload → rewrite to `pipelex-storage://` |
| Existing `pipelex-storage://` URI | Already prepared — pass through unchanged |
| HTTP(S) URL | Pass through unchanged, **unless** the caller explicitly asks to ingest it into Pipelex storage |

Under `allowUploads: false`, the first row is refused with `UploadNotAllowedError` instead (see "[Preparing without uploads](#preparing-without-uploads)"), and the other two are unchanged.

## Rewritten-input shape: `url` carries the URI

The runtime's canonical image, document and audio content stores its reference in a **`url`** field. Preparation emits inputs the runtime interprets natively, so a rewritten input keeps the canonical content shape with `url` holding the `pipelex-storage://` value — exactly what the runtime's `input_normalizer` writes.

The "uploaded reference is named `uri`" decision applies to the **upload surface**: the upload grant and each upload record expose the storage reference as `uri`. Preparation must **not** invent a `uri` field inside rewritten inputs — that would produce inputs the runtime does not recognize.

## Error and capability behavior

Upload is a **hosted Pipelex-product capability**, even though the SDK can be pointed at other base URLs. A deployment that does not support upload must produce a specific, actionable error — preparation must never silently leave a local path in place and let a later run fail obscurely.

The contract distinguishes these semantic outcomes, each a typed subclass of `InputPreparationError` (catch the base to handle any preparation failure, a subclass to branch on category):

- **an unresolvable signature** (`InputPreparationError`) — a bare or alias-qualified `pipe_ref`, refused before any request; a closure that does not load (`MethodLoadError`, below); or a pipe selection the route refused (its `422` `request.pipe_not_found`, `request.pipe_unspecified` or `request.pipe_ambiguous`, carrying the server's problem). Any other failure from `/v1/pipe-io` — a malformed selector, an over-limit file, an unknown or foreign-org `method_id`, no package at the address or one with no `.mthds` file, auth, a server fault, a deployment that does not serve the route — stays an `ApiResponseError` and propagates unchanged;
- **a method that does not load** (`MethodLoadError`) — the pipe I/O answer's `is_valid: false` arm. Its problem is `method.invalid`, whose `errors` are the answer's problem items, each read member by member and kept when it carries a string `code` and `detail`, and its message names the first item's `detail`, else the answer's own `message`; `serverMessage` is the answer's own `message` when it is a string, so a consumer lists every item rather than reading the first from a sentence. The method must change, not the inputs;
- **invalid local source** (`InvalidLocalSourceError`) — missing, unreadable, or a path string outside Node;
- **invalid input value** (`InvalidInputValueError`, carries `inputName` and `inputPath`) — a value at a file input that cannot be turned into a file to upload: a `data:` URL that does not decode (no comma, bad base64, bad percent-encoding), or a value of a type no file input takes, such as a number or an object that is neither bytes nor `{url}` content. It is raised while the inputs are read, before anything is uploaded. It names the input and the path inside it as `UploadNotAllowedError` does (`Input "dossier.attachments[1]" holds a number, which no file input takes: …`), describes the value by its kind and never quotes it, and lists the forms a file input takes in the mode it ran in. With `InvalidLocalSourceError`, it is how a consumer tells the inputs' own mistakes from a method that does not load, though all three are `InputPreparationError`s with the same verdict;
- **upload not allowed** (`UploadNotAllowedError`, carries `inputName`, `inputPath` and `valueKind`) — under `allowUploads: false`, a value at a file input that would need an upload: a local path, a `data:` URL or bytes. It is raised before anything is read, decoded or uploaded (see "[Preparing without uploads](#preparing-without-uploads)");
- **rejected asset** (`RejectedAssetError`) — the server refused it (e.g. a `413` past the service-defined size cap — see "Storage policy" — surfaced as a clear rejection with `reason` `too_large`, not a raw transport error), or storage refused an upload with a grant (a used or expired grant, or a file that differs from what the grant signed — see the table above for each `reason`);
- **refused test file** (`TestFileRefusedError`, carries `reason`, `status`, `filename` and `methodId`) — the upload route refused a test file for what it claims, never for its bytes: `role_not_permitted`, the `403` `auth.forbidden` of a caller whose role may not change methods; `method_not_found`, the `404` `pipelex.catalog.not_found` of a method that is not the organization's; `method_being_deleted`, the `409` `pipelex.catalog.being_deleted` of a method being erased. Each is read off the platform's code, never the status alone, and the error carries the platform's problem;
- **unsupported server capability** (`UnsupportedUploadCapabilityError`) — the configured deployment has no upload route: any other `404`, the platform's own for a route it does not serve or a bare runner's, which is no problem document;
- **authentication / authorization failure** (`UploadAuthenticationError`) — a `401`, or a `403` other than a test file's `role_not_permitted`, or the platform's refusal of the workspace an upload named, a `403` `auth.forbidden` or a `404` `pipelex.org.not_found`, whose message names the workspace ([above](#uploading-to-a-workspace));
- **transport failure** (`UploadTransportError`) — a network or server fault, or any other unexpected upload failure; its `status` is the HTTP status when a response produced it, and its `reason` says which failure it was. From `uploadFile` the reason is `server_error` for a `5xx`, `timeout` when the client's own request timeout ran out, `unreachable` when no response came back, and `unexpected` for any other status or failure, a `2xx` answer the SDK cannot read included, such as one with no string `uri`; `uploadWithGrant`'s reasons are in the table above.

**Which file.** Every upload failure `uploadFile` raises names the file it was sending, as it sent it: `RejectedAssetError`, `TestFileRefusedError`, `UploadAuthenticationError`, `UnsupportedUploadCapabilityError` and `UploadTransportError` each carry `filename`, so a consumer that prepared several files says which one failed without parsing a message. `uploadWithGrant` sets `filename` on every `UploadTransportError` it raises to the file's label: the `File`'s own name, else the last segment of the grant's `uri`.

Each of these carries its problem, as every SDK error does ([errors.md](./errors.md#each-classs-problem)): the family's own refusals are `client.argument_invalid`, `input.file_unreadable` and `input.invalid`, an unsupported deployment is `runtime.unsupported`, a refused credential `auth.invalid_credential` or `auth.missing_credential`, a refused test file carries the platform's problem, and a transport failure carries the problem of the error it wraps, so a `402` plan refusal wrapped by `uploadFile` keeps the platform's `pipelex.billing.*` code, or, wrapping none, the problem its `reason` gives (`timeout`, `storage_timeout` and `conflict` are `runtime.unavailable`, `server_error` reads storage's status, a `501` being `runtime.unsupported`). A pipe I/O answer whose `is_valid` is not a boolean, whose `input_form` does not describe the pipe it selected, or whose descriptor for that pipe is malformed where the walk reads it or names a kind this SDK does not know, is a plain `InputPreparationError` whose problem is `client.response_unreadable`, since the route broke its own contract. The descriptor is checked whole, once, before any caller value is read or anything uploaded, so the refusal does not depend on which inputs the caller supplied, and its message names the pipe, where in the descriptor the fault sits (`fields[3].item`) and what was found there.

All preparation failures are raised **before any run is created**.

## Storage policy (inherited, Phase 1)

The SDK ships against **today's route behavior**: a service-defined size cap (hosted default 50 MiB via `MAX_UPLOAD_MIB`, rejected with `413`), auth required, per-user keys, and nothing else — no MIME validation, retention, quotas, dedup, or cleanup. The SDK documents limits as **service-defined** and surfaces server rejections as clear "rejected asset" errors; it does **not** hardcode a client-side cap. Real storage policy (retention, quotas, org scoping, cleanup) is a later hosted-owner deliverable.

## Stability across the future endpoint move

The public abstraction sits deliberately **above** the HTTP route. Callers depend on `uploadFile` / `prepareInputs`, the `uri` result field, and the `pipelex-storage://` scheme — never on which backend service owns the route. The current transport is the upload grant, `POST /v1/upload/grant` and a `PUT` straight to storage, which replaced the base64 `POST /v1/upload`; that change was absorbed inside the SDK's upload transport, and any later wire-protocol change is absorbed the same way. `uploadFile`, `prepareInputs`, and the prepared run-input shape stay stable across such a move.
