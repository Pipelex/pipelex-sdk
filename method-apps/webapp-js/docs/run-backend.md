# The run backend: what runs the app's methods

An app's forms, routes and Server Actions never say where a method runs. They go through one object, `runBackend` in `src/lib/runBackend.ts`, and that object is the only place that does. In this template it is the Pipelex API: a run is started and read through `@pipelex/sdk`, files are kept in Pipelex storage, and the progress a form draws is the API's own.

**To run the methods somewhere else, replace `src/lib/runBackend.ts` and its test, `src/lib/runBackend.test.ts`.** No other file of the app changes, so a layer kept in another repository and copied over the template needs those two files and whatever new ones they bring. A form scaffolded before the replacement works after it, and so does one scaffolded later, because `npm run add-method` writes the same action whatever runs the method.

The contract is `src/lib/runBackendTypes.ts`, which holds types only, so either side of the server boundary imports it. `runBackend` is declared as a `RunBackend`, and the type check refuses a replacement that leaves a function out or answers another shape.

## What stays on this side

These belong to the app and hold whatever the backend is, so a replacement never repeats them and cannot lose them:

- **The gates.** The scaffolded start action checks the inputs against the method's contract (`gateRunInputs`), then refuses any file position that holds neither an `https://` link nor a `pipelex-storage://` reference the backend holds (`checkFileInputs`). Every start action does both, whatever its method takes, and reads the contract and the input form of the method as last generated, so a method that gains a file input needs no new gate. The upload action refuses a type the method does not take, a size past `MAX_FILE_BYTES` and a malformed digest (`refuseUploadRequest`). The backend is called only with what passed.
- **The narrowing of a result.** The action hands `pollRun` the method's own `parse…Output`, over the generated schema.
- **Who may read a file.** `mayRead` in the assets route, and the same question in the share and upload actions ([`docs/input-form.md`](input-form.md)).
- **The headers of a file response**, its size and time limits, and everything the browser does: the poll loop, the timeline, the upload itself.

## How a method is named

The actions pass a `BackendMethod`, which each scaffolded action builds once, as `METHOD`:

| Member       | What it is                                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`       | The method's directory under `methods/`, which is also its entry's `id` in `src/methods.ts`. A backend that keeps settings of its own by method keys on it. |
| `pipeRef`    | The pipe the form runs, as `<domain>.<pipe_code>`.                                                                                                          |
| `selector`   | The `method_ref` or `method_id` read from the method's `method.json`. Absent when the method is the bundle under `methods/<name>/`.                         |
| `contract`   | The pipe's generated contract: its inputs, and its output's concept and schema.                                                                             |
| `inputForm`  | The pipe's generated input descriptor, which says where its files are.                                                                                      |
| `outputForm` | The method's whole generated `OUTPUT_FORM`.                                                                                                                 |

A backend that needs one more fact about each method, such as the name its own service knows it by, keeps a map from `name` in a file of its own.

## The functions

Every one runs on the server only.

| Function                                         | Called by          | Answers                                                                                 |
| ------------------------------------------------ | ------------------ | --------------------------------------------------------------------------------------- |
| `startRun(method, inputs)`                       | the start action   | `StartOutcome`: the run's id, or an error                                               |
| `pollRun(method, runId, parse)`                  | the poll action    | `PollOutcome<T>`: still running, completed with the output and its usage, or an error   |
| `readRunProgress(runId, { signal })`             | the progress route | `RunProgressOutcome`: a snapshot, `none`, `unavailable` or `failed`                     |
| `grantUpload(method, request, { allowedMimes })` | the upload action  | `GrantOutcome`: an upload grant, or an error                                            |
| `holdsStoredFile(method, uri)`                   | the start action   | a boolean                                                                               |
| `readStoredFile(uri, limits)`                    | the assets route   | `StoredFileOutcome`: the store's `Response`, `not_found`, or `unavailable` with a cause |
| `shareStoredFile(uri)`                           | `resolveShareUrl`  | a link that works outside the app, or `null`                                            |

### Starting and reading a run

`inputs` are the wire inputs `gateRunInputs` built, `{ concept, content }` by input name. `startRun` answers `{ ok: true, runId }`, and the browser hands that id back to `pollRun` and to the progress route. The id therefore comes from outside: a backend checks its form before it puts it in an address, and since the progress route receives nothing else, the id alone must be enough to find the run.

`pollRun` makes one read and never waits for the run to end. A completed run's output goes through `parse`, which takes the SDK's `RunResults` and throws when the output is not what the method declares. An error is `transient` when the run may still be going and a second read can pass; the browser then keeps polling, waiting `retryAfterSeconds` when the error names it. A run that has ended without a result is an error that is not transient.

Neither function throws, because a production build of Next.js turns a thrown Server Action error into an opaque digest. Each failure is a `PipelineError` ([`docs/errors.md`](errors.md)). A backend other than the Pipelex API that quotes its service's own words sets `apiName`, so the card names who said them.

### The progress of a run

`readRunProgress` answers what the timeline draws ([`docs/run-timeline.md`](run-timeline.md)):

- `{ state: "snapshot", snapshot }`, a `ProgressSnapshot` of `@pipelex/mthds-ui/timeline`. It reaches the browser as it is, so the backend leaves out of it whatever a person must not read, a provider's raw failure text first.
- `{ state: "none" }`: nothing for this run yet, so the browser reads again.
- `{ state: "unavailable" }`: reading again cannot help. **A backend that keeps no progress always answers this**, and the form shows the status card in the timeline's place.
- `{ state: "failed" }`: this read failed and the next may pass. The route answers it with a `502` and no body.

It may throw, which is how a fault in the backend's own code shows in the server's log. The route then answers a `500`, which the browser reads as it reads `failed`: it keeps the snapshot it holds and reads again.

### Files

A stored file has one address everywhere in the app, `pipelex-storage://` followed by a path the backend chooses. The reference is what a run's inputs and results carry, whatever store holds the bytes.

- `grantUpload` answers the SDK's `UploadGrant`, which the browser spends with `uploadWithGrant`: a presigned `PUT` with its headers and expiry, or `stored: true` for a file the store already holds.
- `holdsStoredFile` says whether a run of this method may name that reference. The Pipelex API refuses by itself a file its key cannot read, so its implementation answers `true` to all; a backend whose store checks nothing must check here. It judges the address alone and must not throw. A backend that cannot tell because its settings are missing answers `true` and lets `startRun` return the configuration error, because a `false` tells the person that the file was not found and to drop it again. A backend never reads a file input as a path on its own server, whatever reaches it: the Pipelex API's implementation has the SDK refuse one (`allowUploads: false`).
- `readStoredFile` answers the store's `Response` with its body still to stream, within `limits`: the browser's abort signal, the most bytes and the longest time. `not_found` covers both a file that does not exist and one the app may not read, so nobody can probe for files. `unavailable` carries a `code` and a `message`, which the route answers with a `502` to whoever asked, so neither holds a secret.
- `shareStoredFile` answers a link for the copy control of a result. A `null`, or a throw, makes the control copy the app's own address instead.

## Testing

Only `src/lib/runBackend.test.ts` tests an implementation. The tests of the routes, of the share action and of every scaffolded action mock `@/lib/runBackend`, so they pass unchanged over any backend.

## Changing the contract

Projects and layers outside this repository implement `RunBackend`. A change to `src/lib/runBackendTypes.ts` that an existing implementation would not satisfy (a function added, renamed or removed, a parameter or an outcome changed), and a change to what one of its answers means, is a breaking change of the method-app family: it takes a `(Breaking)` entry in the family's changelog, saying what an implementation must do about it. Moving either file is one too.
