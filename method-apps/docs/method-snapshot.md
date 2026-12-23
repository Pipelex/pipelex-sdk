# The method snapshot

A method snapshot is one JSON file holding the API's answers that the web app template is generated from, for one saved method at one revision. Whoever holds it creates or updates an app for that method **without an API key**: `--snapshot <link or file>` takes the place of the method in `npm create @pipelex/method-app`, `npm run create`, `npm run add-method` and `npm run codegen`.

It exists for a coding agent in a cloud environment, which is connected to Pipelex through an MCP server and has no key to give a command. The key is still needed where the app runs, to run the method.

This document is the format's reference, for whoever builds a snapshot and for whoever reads one. The reader is `webapp-js/scripts/lib/snapshot.mts`.

## The format

```json
{
  "format_version": 1,
  "method_id": "mt_00000000-0000-0000-0000-000000000000@3",
  "tree_digest": "sha256:…",
  "name": "Receipt review",
  "codegen": { "is_valid": true, "kind": "types", "target": "ts-zod", "…": "…" },
  "pipe_io": { "is_valid": true, "files": { "…": "…" }, "…": "…" }
}
```

| Field            | What it holds                                                                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format_version` | `1`. A reader refuses any other value before it reads anything else.                                                                                                                                          |
| `method_id`      | The method's catalog id, always with the revision it was resolved to: `mt_…@<version>`, or `mt_…@draft`. Never a bare id, which names whatever is published last. It is written into the app's `method.json`. |
| `tree_digest`    | The digest of the resolved method tree, `sha256:` and 64 lowercase hexadecimal characters, as a version's: drafts of different content differ in it. A snapshot prepared before the field existed has none.   |
| `name`           | The method's name in the catalog, and nothing else of its catalog entry.                                                                                                                                      |
| `codegen`        | The whole answer of `POST /v1/codegen` for that revision, with `kind: "types"` and the `target` of the language wanted: `ts-zod` for the web app template.                                                    |
| `pipe_io`        | The whole answer of `POST /v1/pipe-io` for that revision, with `all_pipes: true` and `include_files: true`, so `files` holds the method's `.mthds` files.                                                     |

Field names are the wire's snake_case, and the two answers are carried as the API gave them, never trimmed: the generated files are checked against the hashes in the answer's own lock, and a field a later template reads is already there.

**`codegen.target` is what varies by language.** The rest of the format is the same for every template.

**A field a reader does not know is ignored**, so adding one keeps `format_version`. A change a reader must understand to be right, such as a field removed or given another meaning, moves it.

## What its builder guarantees

- **One revision for both answers.** The builder resolves the method once, then asks both routes about that revision. A generator reading the live API checks this itself, by asking `/v1/codegen` before and after `/v1/pipe-io`; on a snapshot that check compares an answer with itself, so it proves nothing.
- **Both answers are valid ones**, `is_valid: true`. A method that does not load has no snapshot. One whose pipes are still signatures (`is_runnable: false`) is refused by the generator, as it is live.
- **A name git ignores.** A snapshot offered as a file is named `<slug>.snapshot.json`, which the web app template's `.gitignore` and `.prettierignore` leave out at the project's root.
- **No secret.** A snapshot holds the method's files, so it is as confidential as the method, and it holds no key.

## The link

A snapshot is served at `GET <API>/v1/public/method-snapshots?token=…`, which takes no key: the token is the whole authorization. The link lasts an hour and can be read more than once within it.

A reader accepts the link only when its API is one of these, because a snapshot is code the project then runs, and the API it came from is where the app sends its key:

- a hosted Pipelex API, `https://api.pipelex.com` or an environment's own such as `https://api-dev.pipelex.com`;
- the API `PIPELEX_BASE_URL` names, over `https:`;
- the local machine, over `http:` too.

The route follows the host directly: an API under a path is refused, since the app's client cannot call one. The reader follows no redirect, sends no key, and words its errors without the token. A `404` or a `410` is reported as a link that has expired or was not copied whole, with the advice to ask for a new snapshot.

**The command line itself still shows the link.** npm prints the script it runs and writes it to its own debug log, make prints its recipe, and the initializer's line for running a stopped gesture again repeats the link so that it can be pasted. Whoever reads that output, such as a CI log or an agent's transcript, can read the snapshot until the link expires, so a snapshot for a shared log is better handed over as a file.

A file is read as it is, whoever wrote it: giving the command a path is the decision to trust it.

## What reading one guarantees

The reader answers the generator's requests from the snapshot, through the interface the API client is used through, so **everything after the answers is the same code**: the refusal of a path that leaves the generated tree, the check of every file against the lock, the pipe rule, the names, the files rendered. The app made from a snapshot is byte for byte the one the same answers would have made live, which `webapp-js/scripts/lib/create.test.mts` proves.

## The fixture

`webapp-js/scripts/lib/fixtures/recorded/receipt-review.snapshot.json` is the format's example and its test fixture. Its two answers were returned by `api-dev.pipelex.com` on 2026-12-15 for the fictional bundle in `webapp-js/scripts/lib/fixtures/bundles/receipt-review/`, and its `method_id` is made up, since that bundle is no one's saved method. To record it again, send the two requests above with that bundle as `files`, keep both answers whole, and format the file with Prettier.

## References

- `webapp-js/docs/create.md`, `add-method.md` and `codegen.md`: what each gesture does with a snapshot.
- [`family.md`](family.md), "The create contract": `SNAPSHOT` among the variables of `make create`.
- `initializers/js/README.md`: the initializer's `--snapshot`.
