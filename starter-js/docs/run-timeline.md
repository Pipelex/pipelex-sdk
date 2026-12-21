# The run timeline: a durable run's progress, live

Under every tab's form, a durable run draws its own progress while it runs. It opens in the **guided** style: the run's steps in the method's own words, laid out by the method's stages, with the arc of the stages above them, a batch as one line of counts and a condition with the outcomes it could take. Steps the run has not reached yet are listed too, so a person sees from the start what the method will do. A switch in the timeline's corner offers two other styles: **simple**, the same steps as one checklist, and **detailed**, one row per pipe invocation the run has reached, nested under the controller that ran it and labelled by its pipe code, each with a bar on a shared time axis. The drawing is `RunTimeline` from [`@pipelex/mthds-ui`](https://www.npmjs.com/package/@pipelex/mthds-ui), and the data is the hosted progress snapshot `@pipelex/sdk` reads with `getRunProgress`.

The timeline appears as soon as a form is submitted, stays under the result once the run is done, and shows where a failed run stopped. A new submit starts it afresh. The "Check claims" tab is the demo for it: its method splits a text into claims, checks each one in a batch, then a condition picks how to word the verdict, so its timeline has stages, counts and an outcome to draw, where every other tab's method is a single pipe and draws one step.

## The three styles, and the choice

`src/hooks/useTimelineStyle.ts` holds the style. It is `guided` (`DEFAULT_TIMELINE_STYLE`) until the person picks another from the switch, and the pick is kept in this browser's `localStorage` under `run-timeline-style`, so it holds for every run of every method and across visits. A browser that refuses storage keeps the pick until the page is closed, and a stored value naming no style counts as no pick. To open in another style, change `DEFAULT_TIMELINE_STYLE`; to offer fewer, change `STYLE_MENU` in `RunTimelineView.tsx`; to offer no switch, stop passing `onTimelineStyleChange` in `RunProgressPanel.tsx`.

**The guided style draws stages when the method has at least two.** A step's stage is one of the standard's: intake, research, analysis, judgment, drafting, delivery or review. It is read from the pipe's type and what it returns, so a method that says nothing may read as one stage throughout, and the guided style then lists its steps without chapters. The method's author says better with a hint on the pipe, as `methods/check-claims/main.mthds` does:

```toml
[pipe.check_claim]
type = "PipeLLM"
description = "Judge whether one claim holds up against well-established knowledge"
activity = "Checking each claim"
action = "Check a claim"
hints = { stage = "judgment" }
```

`activity` words the step while a run shows it, `action` when there is no `activity`, and `description` when there is neither. None of these keys changes what the pipe does. Run `npm run codegen` after editing them.

## What the timeline knows of the method

The snapshot names each step by its pipe code alone. The words, the steps still to come and the stages come from the method, in a file `npm run codegen` writes beside the contracts: `src/generated/<method>/timeline.ts`, whose `TIMELINE_METHOD` a form hands the panel. It holds two maps, both keyed by namespaced pipe ref:

- `pipeRegistry`, each pipe's words (`activity`, `action`, `description`), the `focus` and `stakes` it hints at, the concepts it takes and returns, and the steps under it;
- `readingsByPipe`, each step's stage, task, focus and stakes.

The generator (`scripts/lib/timeline.mts`) reads both off the method's `.mthds` files with `@pipelex/mthds-ui`'s static builder, the files being those of `methods/<method>/` or, for a method named by a selector, the ones `POST /v1/pipe-io` echoes. A run therefore makes no extra request for them. **No prompt, template or expression goes in the file**, because a client component imports it and everything in it reaches whoever opens the page: each pipe's members are picked, never spread, so a member a later version of the package adds stays out until somebody picks it. The names and the descriptions of the method's pipes, their order and the names of their concepts do go in it: a page whose method must keep those private too leaves `method` empty, `{ pipeRegistry: {}, readingsByPipe: {} }`, and its steps are titled by their pipe codes, which the snapshot already carries.

That choice costs a few details `RunTimeline` can draw only from the method's whole graph, its `graphSpec` prop: the subject named in the headline, the badge of a file a step produces, the mark of a step a model runs, and the line that sums up the result. A project whose methods are public can pass a graph of its own.

A pipe the maps do not know, as after a method was changed and not regenerated, is titled by its pipe code. Without `readingsByPipe`, the guided style lists the steps without stages.

## Two layers, one seam

The timeline is built so another app can lift it whole, keeping the view and replacing only where the snapshots come from. The line between the two is a reader function.

**The view** knows nothing of the hosted API, and it is made of these files:

| File                                 | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/progressReader.ts`          | Declares the seam, the `ProgressRead` and `ProgressReader` types, and nothing else.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/hooks/useRunProgress.ts`        | Follows one run (below): takes its id, whether it is still going, and a reader, and returns `{ snapshot, unavailable, stale }`: the fresher of every snapshot it has read, or `null` while none, whether the source said it serves no progress, and whether its last reads brought nothing.                                                                                                                                                                                                                                                                                                                       |
| `src/components/RunTimelineView.tsx` | Draws one snapshot: `RunTimeline`, its code fetched apart from the page's, inside a render boundary of its own, in the gallery's colours. It takes `snapshot` and `live`, and optionally the page's `theme`, the style with `timelineStyle` and `onTimelineStyleChange`, and what it knows of the method with `pipeRegistry`, `readingsByPipe` and `entryPipeRef`, the pipe the run starts from, which lets the simple and guided styles list the steps before the first one starts. It also takes a `fallback`, which stands wherever the timeline is not drawn, and a `footer`, which stands under a drawn one. |

```ts
export type ProgressRead =
  | { kind: "snapshot"; snapshot: ProgressSnapshot } // the run's progress at one moment
  | { kind: "none" } // no progress for this run yet: read again
  | { kind: "unavailable" } // this source will not serve this run's progress: stop asking for this run
  | { kind: "failed" }; // this read failed: keep what is held, and read again
export type ProgressReader = (runId: string, signal: AbortSignal) => Promise<ProgressRead>;
```

**These files import React, `@pipelex/mthds-ui/timeline`, `@pipelex/mthds-ui/timeline/react` and each other, and nothing else**, and ESLint holds them to it: an override in `eslint.config.mjs` refuses every other import with `no-restricted-imports`, so `make check` fails at the offending line. It is an allowlist rather than a list of what to refuse, because a module of this app such as `@/lib/errors` imports the SDK itself, and a denylist naming only `@pipelex/sdk`, the actions and `next/*` would let it in by the back door. The freshness rule the hook keeps by, `fresherSnapshot`, comes from the view's own dependency for the same reason; it is the same rule as the SDK's `isFresherRunProgress`.

**The source** is this app's own, and it is the part another app replaces:

| File                                         | What it does                                                                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/api/runs/[runId]/progress/route.ts` | `GET /api/runs/{runId}/progress`: reads the snapshot on the server with this app's client, so the API key never reaches the browser.         |
| `src/lib/runProgress.ts`                     | `toProgressSnapshot`: the mapping from the SDK's `RunProgress` to the timeline's `ProgressSnapshot`, and the redaction (below). Server-only. |
| `src/lib/fetchRunProgress.ts`                | The browser's reader: fetches the route and turns its answer into a `ProgressRead`, never throwing.                                          |

**The gallery's glue** is `src/components/RunProgressPanel.tsx`, which every form renders with one element, `<RunProgressPanel state={state} method={TIMELINE_METHOD} entryPipeRef="<domain>.<pipe_code>" />`, last in its column in every phase, so a finished run's timeline stays under its result. It follows the run its form saw running with an id, keeps that run's snapshot through the `done` and `error` phases, holds the style (`useTimelineStyle`), and renders `RunTimelineView`, whose own "Run progress" region is the one landmark it adds. `make add-method` emits the same element in every form it writes.

**A going run has one display, there from the submit on.** The panel is told the pipe the form runs, `entryPipeRef`, so the guided and simple styles list the method's steps as still to come before the run has an id, and the run's own snapshots take over as they arrive. A line under the timeline carries the run's id, to copy, and the note shown when polling is in trouble. `<RunStatus>`, the status card with the elapsed time, stands in the timeline's place wherever there is none: on a base URL that serves no progress, once `JUST_SUBMITTED_MS` has passed since the submit without a snapshot, once the reads stop coming while the snapshot held has no step yet, in the detailed style before the first step, when the timeline cannot draw a snapshot, and while its code loads. So a form with a panel renders no `<RunStatus>` of its own.

## How the route answers

The route calls `getRunProgress(runId, { signal: request.signal })`, handing the SDK the request's own signal, so a browser that stops reading, because the run it follows changed or its page went, cancels the upstream read too. It answers with a `200` whose JSON body is discriminated on `state`, except where reading again may help:

| What the SDK did                                                                                                                                                                                                                                                                                                                                                                                                                   | The route's answer                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Returned the snapshot.                                                                                                                                                                                                                                                                                                                                                                                                             | `200 { "state": "snapshot", "snapshot": … }`, as `toProgressSnapshot` made it. |
| Threw a problem whose code is `run.not_found`: a run the platform's index has not caught up with yet, a moment after its start.                                                                                                                                                                                                                                                                                                    | `200 { "state": "none" }`                                                      |
| Threw a refusal reading again cannot change: one whose problem says a retry fails the same way (`retry` is `no`) and lays the failure on someone other than the service (any `domain` but `runtime`). A bare runner without the route is `runtime.unsupported`, in the `operator` domain, and a hosted gateway answers a path it does not route with `403`, as it answers a key it refuses, so the two cannot be told apart there. | `200 { "state": "unavailable" }`                                               |
| Rethrew the browser's own abort, the request's signal having fired. The route checks that signal before it reads the failure, so whatever the abort threw is never classified, and never taken for a final refusal.                                                                                                                                                                                                                | `502` with an empty body, which nobody reads.                                  |
| Anything else: a failure whose problem says a retry can pass (a gateway `5xx`, a rate limit, an unreachable API), a `runtime` fault in one answer, such as a `200` the SDK could not read (`client.response_unreadable`), or an error that carries no problem.                                                                                                                                                                     | `502` with an empty body.                                                      |

Every answer carries `Cache-Control: no-store`, and the route sets `dynamic = "force-dynamic"`, since a working run's progress moves from one read to the next. It logs nothing, following this app's rule against diagnostic console writes: the status poll is where a failing API shows itself. A fault in the mapping itself is this app's bug, not a failed read, so it is left to Next.js, which answers `500` and reports it.

**A Route Handler, not a Server Action.** Next.js runs a client's Server Actions one at a time, so a progress action would queue behind the status poll and the form's own actions, such as an upload grant, and they behind it. A `GET` route runs beside them.

**It adds no exposure.** The route reads any run of the key's organization by its id, exactly as each method's `poll<Name>Run` action already does, which is one reason the servers listen on loopback by default ([`CLAUDE.md`](../CLAUDE.md), "The servers listen on loopback by default"). A deployment that decides who may read a run has to decide it here as well as in those actions. It spends nothing, and it sends no CORS headers, so another origin cannot read its answer.

## Where the timeline draws

**The timeline draws where the API behind `PIPELEX_BASE_URL` serves a run's progress**, `GET /v1/runs/{run_id}/progress`. Where it does not, its gateway answers the route with `403`, so the first read answers `unavailable`, the gallery stops reading that run, and every tab shows the status card while the run goes, then its result alone. The page remembers it, so its next run shows the card from the submit. To check an API, run the "Check claims" tab against it: `GET /api/runs/{runId}/progress` in the browser's network panel answers `"state": "unavailable"` when the API does not serve progress, and `"state": "snapshot"` when it does.

## How a run is followed

`useRunProgress({ runId, going, read })` follows one run by these rules:

- **While the run goes**, it reads at once, then again `PROGRESS_POLL_MS` after each answer, which is the status poll's base interval, or `FIRST_STEP_POLL_MS` while the run has reached no step yet, so its first one shows soon after it starts. Two reads of one run are never in flight together.
- **It keeps the fresher snapshot**, by `fresherSnapshot`: never one saying the run is pending or running over one saying it has ended, otherwise the higher `version`, and at the same version the later `assembled_at`. Reads that overlap can answer out of order, so it never simply takes the latest answer. An answer about another run is dropped, and a read still on its way when the followed run changes or the component unmounts is aborted through its signal.
- **A snapshot saying the run has ended stops the poll**, even while the host still says the run is going, since an ended run does not resume; the host's own end then starts the final reads.
- **Once the host says the run is no longer going**, it makes the final reads, at most `FINAL_PROGRESS_READS`, `FINAL_PROGRESS_READ_GAP_MS` apart, even when the snapshot it holds already says the run ended. A read can lag behind the end the status poll saw, and the platform contract lets a read project an ended run from fewer events than a later read will, so the snapshot held may not be the last one. The reads stop early once one answers an ended snapshot that leaves the held one unchanged, or `unavailable`. A read already on its way is awaited rather than doubled.
- **`none` reads again** at the same pace, **`unavailable` stops reading** for that run, final reads included, and **`failed` keeps the held snapshot** and reads again.
- **It says when to stop trusting what it holds.** `unavailable` is true once the source has said it serves no progress, and stays true from one run to the next until a snapshot arrives. `stale` is true once `STALE_AFTER_READS` reads of the run in a row brought no snapshot, until one does. The panel reads both to put the status card back in place of a timeline that has no step yet, and keeps a timeline that has some.
- **It is never a gate on the run.** It surfaces no error: the timeline is an addition to the run's status, the status poll alone decides how a run ends, and no failure to read progress ever reaches the person.
- **Its life is bounded by the run's.** It reads only while its host says the run is going, plus the final reads, so `useRun`'s own ceiling bounds it too. It does not pause while the page is hidden, because the status poll does not either; a project that wants both to pause changes both.

## What leaves the server

What a host shows of a run is the host's choice, so the mapping is this app's policy, applied on the server in `toProgressSnapshot`, and it asks nothing of the SDK or of the timeline:

- **Every member is picked, never spread**, at every level, so a member a later platform adds does not reach the browser unread.
- **An invocation's failure text never leaves the server.** Each `last_failure`'s problem is replaced with one fixed problem, the registry's `runtime.unexpected` whose detail is "An attempt at this step failed.", keeping only its time, so the timeline's tooltip shows that title and sentence and nothing of the original problem, its code included. A step that recovered gets the same, because a snapshot carries no flag saying whether what it recorded was written for the caller, and a platform run with verbose error disclosure would pass a provider's raw text. The run's own failure is still shown in full, from its problem, by `<ErrorDisplay>`.
- **A degradation is worded from its reason**, never from the platform's `message`, which under verbose disclosure appends the worker's own failure text. A reason this app does not know gets a sentence that never says the run is fine, and the members the SDK types as optional and the timeline as present arrive as `null` when absent.
- **An optional member sent as `null` is left out**, as an absent one is, so the browser never receives a value the timeline does not type.

This is the rule a run's failure already follows here, where only its problem's registered members are shown and never the provider's raw text ([`docs/errors.md`](errors.md)), applied to the snapshot. In the browser, `fetchRunProgress` reads the route's answer member by member in plain TypeScript rather than with a schema library, so zod stays out of the browser's bundle, and reads anything that does not check out as `failed`. The check stays in the browser although this app's own route built the answer, because the view is made to be lifted beside a route that is not this one.

## How it is drawn

- **Lazily.** `RunTimelineView` fetches `@pipelex/mthds-ui/timeline/react` once it is in the page, so the timeline weighs nothing on the page's first load and is there by the time a person submits. The timeline ships as its own chunk, its stylesheet included, and no graph library from the package reaches the page.
- **Inside its own boundary.** A small class component catches a snapshot the timeline cannot draw and shows the view's `fallback` in its place, nothing unless the host passes one, so it takes down only the timeline, never the form, the result or the error. A new snapshot is tried afresh.
- **In the gallery's colours.** Its `theme` is `light` unless a host passes `dark`, which the gallery never does, since it has no dark mode, and it passes a `paletteColors` map from the timeline's surface, border, text and font tokens onto the variables the form kernel's tokens already declare in `src/app/globals.css`. The status colours stay the timeline's own, because the kernel declares no success or warning colour. The timeline's entry imports its own stylesheet and uses no utility classes, so Tailwind needs no `@source` for it.
- **Live from its host.** It passes `live` as the host knows it, so running bars stop growing as soon as the status poll sees the run end, before the final snapshot arrives.
- **Quiet.** The view adds no live region of its own, since a timeline announced on every repaint would drown a screen reader. The timeline itself announces its one-line summary, politely, when it changes, and shows a degradation as a `role="status"` notice, with no prop to turn either off. The panel's line under it announces trouble polling the run, and `<RunStatus>` announces the run where it stands in the timeline's place.

## Testing it

- **Unit tests** cover each file of both layers, co-located as `*.test.ts(x)`: the mapping, the route (with `@/lib/pipelexClient` mocked and `getRunProgress` among its methods), the reader, the hook on fake timers, the kept style, the view, and the panel. `scripts/lib/timeline.test.mts` covers what the generator reads of a method, and that no prompt gets in. The forms' tests fake the reader, so no test fetches anything. The snapshots they read are the hand-written fixtures of a "Check claims" run in `src/test/fixtures/runProgress.ts`.
- **Vitest inlines `@pipelex/mthds-ui`** (`server: { deps: { inline: ["@pipelex/mthds-ui"] } }` in `vitest.config.mts`). Vitest hands a dependency to Node unchanged, and the timeline's entry imports its own stylesheet, which Node cannot load, so every test that draws the timeline would fail on the import. Inlined, Vite transforms the package as it does this app's own files, stylesheet included. Keep the setting while the timeline is in the tree.
- **The live proof** is `e2e/run-timeline.spec.ts`. It runs the "Check claims" demo and asserts that the timeline shows its stages while the run goes, keeps its steps once the result shows, and draws the batch's items once the detailed style is picked from the switch. It skips without a key, like the other live specs, and skips unless the base URL serves the progress route, which it finds out before spending anything: where the route is served, a run id no run has is the platform's `404`, and anything else, production's `403` or a bare runner's `RunLifecycleUnavailableError`, means it is not.

## Lifting the view into another app

The view is a handful of files and one dependency, and the one thing to write is a reader.

1. Add `@pipelex/mthds-ui` to the app's dependencies, and inline it in Vitest's `server.deps` if the app tests with Vitest.
2. Copy `src/lib/progressReader.ts`, `src/hooks/useRunProgress.ts` and `src/components/RunTimelineView.tsx`, and the ESLint override that holds them to their imports. Change `GALLERY_PALETTE` and `theme` in `RunTimelineView.tsx` to the app's own tokens.
3. Write a `ProgressReader`: given a run id and an abort signal, it reads that run's progress from wherever the app keeps it and answers a `ProgressRead`, never throwing. Its snapshot must be a `ProgressSnapshot`, the type `@pipelex/mthds-ui/timeline` exports; reading it on a server the app controls, as this app does, is where to keep a key and to decide what the browser may see.
4. Render it where the run is shown:

```tsx
const { snapshot } = useRunProgress({ runId, going, read: myReader });
return <RunTimelineView snapshot={snapshot} live={going} {...TIMELINE_METHOD} />;
```

Without the method's words and readings it still draws, each step titled by its pipe code. `scripts/lib/timeline.mts` builds them from a method's files. For the style switch, hold the style and pass `timelineStyle` with `onTimelineStyleChange`, as `RunProgressPanel.tsx` does with `useTimelineStyle.ts`.

`runId` is the run to follow, or `null` for none, and `going` is whether the app knows the run is still going; the hook reads while it is, makes the final reads once it is not, and stops for a run whose reader answered `unavailable`.

**A source that pushes snapshots needs no hook at all.** When snapshots arrive on their own, from a stream or a socket rather than a read the app makes, hand `RunTimelineView` each one as it arrives: `RunTimeline` keeps the fresher of the snapshot it holds and the one it is handed, by the same rule, so a push source needs no follow logic. The view serves both kinds of source without choosing between them.
