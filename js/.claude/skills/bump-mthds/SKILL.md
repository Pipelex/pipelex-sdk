---
name: bump-mthds
description: >
  Move `@pipelex/sdk`'s `mthds` dependency, the npm package that provides the
  MTHDS protocol types and helpers through its `mthds/protocol` subpath, onto
  the latest published release or one you name. Reads mthds-js's changelog for
  the versions in between, compares what the SDK re-exports before and after,
  raises the caret range and the lock, adapts the source, runs the checks and
  writes the changelog entry. Use when the user says "bump mthds", "bump the
  mthds version", "bump min mthds version", "raise the mthds floor", "update
  required versions", "move the JS SDK to mthds X.Y", "two copies of mthds", or
  picks up a ledger item asking for that move. Not for the `mthds` PyPI package,
  which is `python/`'s own bump-mthds.
---

# Bump mthds

`@pipelex/sdk` imports the MTHDS protocol from `mthds/protocol`, re-exports all of it (`export * from "mthds/protocol"` in `src/index.ts`), and loads the `mthds` root entry's tree lister in the Node host. So an `mthds` release changes this package's own public surface, even when no line of `src/` moves.

**The range is a caret on the latest release, `^X.Y.Z`, and it must be raised by hand for every minor.** `mthds` is pre-1.0, so npm reads the minor as the major and `^0.40.0` never reaches 0.41. A host that takes the SDK beside `@pipelex/mthds-form`, `@pipelex/mthds-ui` or `mthds` itself gets one copy only while their ranges overlap. With two copies, types that look the same are unrelated and an `instanceof` check on a protocol error stops matching. Never loosen the range to `>=`: it would hand a consumer a breaking minor this package never ran against.

## Workflow

### 1. Read the state

```bash
node -p "require('./package.json').dependencies.mthds"
npm view mthds version
npm view @pipelex/mthds-form dependencies.mthds
npm view @pipelex/mthds-ui dependencies.mthds
```

The target is the latest published version unless the user named one. Never take it from the `mthds-js` checkout, which can be ahead of the registry. When the range already admits the target and the lock holds it, say so and stop. A sibling package whose range does not admit the target will leave a second copy in their shared hosts until it moves too: name it in the report.

Then ask the ledger what it already knows, since a session that met the split has often filed it, sometimes more than once and for an older version:

```bash
ledger similar "mthds range of the JS SDK" --repo pipelex-sdk
ledger list --owner pipelex-sdk --status open --json | jq -r '.[] | select(.title | test("mthds"; "i")) | "\(.id)  \(.owner)  \(.title)"'
```

The query also returns items that only mention `mthds`: the Python SDK's own bump, a template's move onto the form kernel, a protocol change. Read each candidate with `ledger show`, and leave those alone. **Only among the items that ask for this very move of `js/`'s range**, keep one, retitled to the target, and fold the others into it with `ledger duplicate <id> --of <kept> --summary "…"`, which redirects what they block. File one when there is none. Then open its worktree and claim it there, as the workspace guide's startup gate says, and run everything below from that worktree's `js/`.

### 2. Read what changed

Read every section of mthds-js's changelog after the version the lock holds, up to and including the target, from the release's own tag (`../../mthds-js` is the workspace's checkout, at the same path from a worktree):

```bash
git -C ../../mthds-js fetch --tags origin
git -C ../../mthds-js show v<TARGET>:CHANGELOG.md
```

Sort the entries by what they reach:

- **`mthds/protocol`** reaches this package and its consumers: types, vocabularies, the error registry, the problem readers.
- **The tree lister** (`directory`) reaches the Node host, `src/node-host/node.ts`.
- **`MthdsApiClient`, the `mthds` and `mthds-agent` CLIs, the installer and `mthds/readings`** do not reach this package, which has a client of its own. They matter only to a project that also imports `mthds`, so the changelog entry names one only when it would surprise such a project.

### 3. Move the range

Keep a copy of the installed `mthds` outside the repository first, for step 4, then install:

```bash
npm ci
cp -r node_modules/mthds <scratchpad>/mthds-before
npm install mthds@<TARGET>
git diff package.json package-lock.json
npm ls mthds
```

Name the target exactly, without a caret: npm still writes `^<TARGET>` in the manifest and locks the target itself, where `mthds@^<TARGET>` would lock a later patch whose changelog step 2 never read. The diff shows the one range in `package.json`, its mirror in the lock, the `mthds` entry and whatever `mthds` itself newly requires. Anything else moved is not part of the bump: restore the lock and find out why.

### 4. Compare the surface, then adapt

Run `make agent-check`, whose build and typecheck are the first readers of a break. A green run is not enough, since the barrel re-exports everything. Compare the two versions' `dist/protocol`:

- **The export names** (`Object.keys` of each `dist/protocol/index.js`): a removed or renamed one is breaking here too. A new one must not share a name with an export of `src/`, because the SDK's own silently hides it from the barrel.
- **The declaration files** that differ (`diff -r`): a union that gained a member breaks a consumer's exhaustive `switch`, and a field that became required breaks code that builds the type.
- **`MTHDS_ERROR_REGISTRY_VERSION` and `CORE_REGISTRY`**: which codes changed.

Adopt the new shape rather than rebuilding the old one locally, and delete anything in `src/` the release makes redundant.

### 5. Check

Run `make agent-check` again after any edit, then the test files that cover what the release touched, one file at a time (`npx vitest run <file>`), always with `tests/browser-bundle.test.ts` and `tests/node-host.test.ts`, which load the built package and the `mthds` root entry. The whole suite runs in the pull request's CI, never on the laptop, in this public repository.

### 6. Write it down

Add an entry under `## [Unreleased]` in `CHANGELOG.md`, marked `(Breaking)` when step 4 found something breaking, as a minor of `mthds` often has. Say what moved for a consumer of `@pipelex/sdk`, in names they import, and that a project importing `mthds` itself moves with it so that one copy is installed. When `[Unreleased]` already carries an `mthds` move that was never released, edit that entry instead of adding a second. Update `docs/architecture.md` when the standard's artifacts on the validate report gained something. Never touch `version` or the root `VERSION`, which only a release moves.

### 7. Hand over

Put `Closes <id>` in the pull request's body, so the landing closes the item with the merge as evidence. The bump reaches no consumer until the root's `/release` ships it. The templates of this repository then follow through the root's `/bump-sdk`, and the other repositories through their own bump skills. File nothing for a consumer's routine move.

**File a parity item only when the bump adopted a protocol model `python/` mirrors and the matching `mthds` release is missing on PyPI or not yet pinned there.** First look for an open item owned by `pipelex-sdk/python` that covers it, and note the symbol and the version on that one instead.
