# Reading a run's results

A completed run hands back one object, `RunResults` (`pipelex_sdk/runs.py`), and every field of it is described here. The same object comes back from `start_and_wait`, from `wait_for_result(run_id)`, and from the `completed` arm of `get_run_result(run_id)` — one accessor set whichever path ran, which is the point of the type. It is the Python twin of the page of the same name in `@pipelex/sdk`, and the fields are the same; what differs is idiomatic and is called out where it matters, above all how an absent key is read.

Two paths produce it. Against the hosted API the SDK starts a durable run and polls `GET /v1/runs/{id}/results`, where the platform relays the run's S3 artifacts verbatim. Against a bare `pipelex-api` runner, which has no run store, the SDK falls back to the blocking `POST /v1/execute` and maps the runner's native `pipe_output` onto the same shape, lifting the artifacts that ride it onto their own fields. `start_and_wait` picks between the two from the `GET /v1/version` handshake, so a consumer does not choose.

**Calling the blocking route yourself.** `execute()` runs against an open-source runner: against a target whose handshake names the hosted API it raises `ExecuteUnsupportedError` before sending anything, since the hosted API runs a method only through `POST /v1/start` ([`errors.md`](errors.md#a-run-that-may-have-started--outcome_unknown)). It returns a `PipelexExecuteResult` rather than a `RunResults`, because that model is the runner's whole typed envelope and nothing of it is thrown away. To read such a result through this page's fields, lift it: `results_from_execute(result)` (`pipelex_sdk/execute_result.py`) is the same mapping `start_and_wait` applies on its fallback, exposed for the caller who drives `execute()` directly. It is pure — no client, no network — and what it buys is everything written against `RunResults`: `summarize_usage`, `download_artifacts`, the graph pair and the three I/O artifacts, instead of re-reading `pipe_output.model_extra` by hand.

```python
from pathlib import Path

from pipelex_sdk.execute_result import results_from_execute
from pipelex_sdk.usage import summarize_usage

execute_result = await client.execute(pipe_code="my_domain.my_pipe", tree=Path("./my_method"))
results = results_from_execute(execute_result)
print(results.main_stuff, summarize_usage(results).total_cost_usd)
```

| field | type | hosted (durable) path | bare-runner (blocking) path |
|---|---|---|---|
| `pipeline_run_id` | `str` | the run store's id | the runner's own id for the call |
| `main_stuff` | `Any` | the `main_stuff.json` artifact (absent when a selection leaves it out) | resolved out of the returned working memory |
| `graph_spec` | `Any` | the `graphspec.json` artifact | lifted off `pipe_output` |
| `graph_assembly_error` | `str \| None` | absent until the platform relays it | lifted off `pipe_output` |
| `pipe_io_contracts` | `PipeIOContracts \| None` | the `pipe_io_contracts.json` artifact | lifted off `pipe_output` |
| `input_form` | `InputForm \| None` | the `input_form.json` artifact | lifted off `pipe_output` |
| `output_form` | `OutputForm \| None` | the `output_form.json` artifact | lifted off `pipe_output` |
| `pipe_io_artifacts_error` | `str \| None` | absent until the platform relays it | lifted off `pipe_output` |
| `tokens_usages` | `list[TokensUsageRecord] \| None` | the `tokens_usages.json` artifact | lifted off `pipe_output` |
| `usage_assembly_error` | `str \| None` | relayed | lifted off `pipe_output` |
| `working_memory` | `DictWorkingMemoryAbstract \| None` | the `working_memory.json` artifact | lifted off `pipe_output.working_memory` |
| `pipe_output` | `DictPipeOutputAbstract \| None` | absent | the runner's whole native output |
| `artifact_links` | `dict[str, RunArtifactLink] \| None` | the artifacts handed back by reference, when some were and the read did not follow them | `None` |

## `None` versus absent — the reading this page relies on

Every field but `pipeline_run_id` is optional, and two readings of an optional field are distinct on purpose. The JS SDK reads a key the hosted body did not carry as `undefined` and a key relayed as `null` as `null`. Python has one `None`, so the SDK keeps the distinction where pydantic keeps it: in `model_fields_set`. A key the hosted body did not carry is not in the set and reads `None`; a key relayed as `null` is in the set and reads `None` too.

```python
results = await client.wait_for_result(run_id)

if "graph_assembly_error" not in results.model_fields_set:
    ...  # the platform relayed no such key: no information, not "assembly succeeded"
elif results.graph_assembly_error is None:
    ...  # relayed as null: assembly did not fail
```

That distinction matters on the hosted path only. On the blocking path the SDK lifts every field off the runner's output and passes each one explicitly, so every field is set there whether or not the runner carried the key — the blocking path always answers, exactly as the JS twin writes `null` for each. The three artifacts that describe the run's data have a third reading, written but not readable by this version of the SDK: the field is then `None` and `unread_artifacts` names it with the reason ([below](#pipe_io_contracts-input_form-and-output_form--what-the-graphs-data-is)). Most consumers never need the set: a check of `is None` is the right branch for "is there a value", and `model_fields_set` is for the one question it answers, whether the wire said anything at all.

## Reading only some artifacts

A hosted results read fetches every artifact from the run store and re-signs every link inside them, which is wasted work for a caller that wants one of them, such as a run history showing each run's output. `get_run_result`, `wait_for_result` and `start_and_wait` take `artifacts=`, a sequence of `RunArtifact` (`pipelex_sdk/runs.py`): `GRAPH_SPEC`, `PIPE_IO_CONTRACTS`, `INPUT_FORM`, `OUTPUT_FORM`, `MAIN_STUFF`, `WORKING_MEMORY` and `TOKENS_USAGES`, each named after the field it fills. The client sends the selection as one comma-separated `?artifacts=` parameter, deduplicated and in that declaration order, and the platform then reads, re-signs and returns only those. `TOKENS_USAGES` names the usage envelope, so it fills `usage_assembly_error` too. `None`, the default, reads everything, exactly as a read without the parameter always has; an empty selection names nothing, and a name that is no `RunArtifact`, such as a misspelt plain string, names nothing the platform knows: both are refused before any request with `RequestArgumentError`, `client.argument_invalid`, where the platform would answer a `400`, as `@pipelex/sdk` refuses them. A bare `str` is no selection, a single `RunArtifact` included, since a `StrEnum` member is a `str`: it raises `TypeError` before any request, a bug in the calling code that carries no verdict, as `@pipelex/sdk` throws one for a value that is not an array, rather than reading the string's characters as names. Wrap a single artifact in a list.

```python
from pipelex_sdk.runs import RunArtifact, RunResultCompleted

state = await client.get_run_result(run_id, artifacts=[RunArtifact.MAIN_STUFF])
if isinstance(state, RunResultCompleted):
    print(state.result.main_stuff)  # graph_spec, the forms, the memory and the usage were never read
```

**Not requested against requested but not written.** The platform leaves an unselected artifact out of the body and relays a selected one that was never written as `null`, which is the distinction the next section describes, read per artifact: `results.carries(RunArtifact.GRAPH_SPEC)` is `False` when the read did not ask for the graph, and `True` with `results.graph_spec is None` when it asked and the run store has none. `carries` checks every field the artifact fills, so `TOKENS_USAGES` is carried only when both `tokens_usages` and `usage_assembly_error` came back.

**The main-stuff check follows the selection.** A completed run read with no selection, or with one naming `MAIN_STUFF`, must deliver a main stuff, and `MissingMainStuffError` is raised when it does not. A selection that leaves `MAIN_STUFF` out asked for none, so `results.main_stuff` reads `None`, `carries(RunArtifact.MAIN_STUFF)` is `False`, and nothing is raised.

**The blocking path ignores the selection.** `start_and_wait` against a bare runner gets every artifact in the one execute response, so narrowing would save nothing; it returns the full result, every field set, whatever was asked for. `download_artifacts` by `run_id` asks for the one artifact its scope walks, `main_stuff` or `working_memory`, and nothing else.

## Artifacts handed back by reference — `artifact_links`

The API Gateway in front of the hosted platform refuses to deliver a body past its 10 MB limit, which a wide batch's graph spec reaches on its own. So the platform measures the artifacts a completed run wrote before it answers, and when inline they would take the body past its budget it hands the largest back by reference until the rest fits: each such artifact's field reads `None`, both `tokens_usages` and `usage_assembly_error` for the usage envelope, and `artifact_links` maps its name, as `RunArtifact` names it, to a `RunArtifactLink` (`pipelex_sdk/runs.py`), `url` and `expires_at`, a GET of its stored file signed for about fifteen minutes. `results.artifact_link(RunArtifact.GRAPH_SPEC)` reads one entry. `main_stuff` is the last to leave, so a read of the output alone gets it inline whenever it fits. `artifact_links` is absent from every answer that fits, and a `None` field with no entry in it still means the artifact was not written. The map is keyed by `str`, so a name a newer platform adds never fails the parse.

**The result readers follow the links by default.** `get_run_result`, `wait_for_result` and `start_and_wait` take `follow_artifact_links=True` and fetch each linked file into its field before the main-stuff check and the stored-text load, so a referenced artifact reads as its content and the result looks like one answered inline: the followed entries are dropped and `artifact_links` reads `None`. A referenced `working_memory` is therefore there to tell the stored-text load which values are texts, and a referenced `main_stuff` is no `MissingMainStuffError`. `wait_for_result` follows the links after the status read, under its `timeout_seconds` like the stored-text load, so a deadline that passes while they download says the run completed. Each file is fetched under `fetch_artifact`'s bounds (`max_bytes` 1 GiB, `timeout_seconds` 120 s, redirects refused, no credential sent), read by the rules an inline answer is read by, and validated as the `RunResults` fields it fills. The file is the one the runner wrote, so the links inside it are as stored and never re-signed: a produced file's `public_url` in a followed artifact may have expired, and its `pipelex-storage://` reference is what to resolve ([Produced files](#produced-files)). A link the store refuses, an expired one included, raises `ArtifactFetchError` naming it as `artifact_links.<name>`, never the signed link itself; reading the results again hands back a fresh one.

**Pass the link instead of the content when the file must not cross your server.** A server whose responses are capped cannot relay an artifact that was referenced precisely because it passes 10 MB. It reads with `follow_artifact_links=False`, which fetches nothing and hands the links back on `artifact_links`, each referenced field `None`; the main-stuff check then raises `MissingMainStuffError` only for a `None` main stuff with no link, so "handed back by reference" (`results.artifact_link(RunArtifact.MAIN_STUFF)` is set) is told apart from "not written". The server hands the link to its client, which fetches the file from storage directly within its fifteen minutes; `parse_run_artifact(artifact, content)` (`pipelex_sdk/artifacts.py`) is the pure parse the SDK applies, which needs no client or key and unpacks the usage envelope. A stored-text load on such a read still needs the run's concepts: when `main_stuff` holds a value shaped like a stored text's reference and the working memory or a form came back by reference, the load fetches that artifact for its own use and the result keeps the link; pass `load_stored_texts=False` as well to fetch nothing at all. `load_stored_texts(client, results)` called later on such a result does the same, and follows a `main_stuff` handed back by reference into the result first, since its texts are what it loads.

```python
from pipelex_sdk.runs import RunArtifact, RunResultCompleted

# No file crosses the server, a stored text included.
state = await client.get_run_result(run_id, follow_artifact_links=False, load_stored_texts=False)
if isinstance(state, RunResultCompleted):
    links = state.result.artifact_links or {}
    # Hand every link on, `main_stuff`'s included; or, where the content is wanted after all:
    followed = await client.follow_artifact_links(state.result, artifacts=[RunArtifact.GRAPH_SPEC])
```

`client.follow_artifact_links(results, artifacts=..., options=...)` follows the links of a result read without following, every one or only the named ones, and returns a new result; `client.fetch_run_artifact(artifact, link)` fetches one link and returns the fields it fills as a dict, `tokens_usages` and `usage_assembly_error` for the usage envelope. A link under a name this version does not know is left in place. `download_artifacts` follows its scope's link itself, and the link of a concept artifact its walk needs, whether it was given a `run_id` or a result read without following, under its own `max_bytes`, `timeout_seconds` and `allow_http`; such a fetch that fails raises its `ArtifactFetchError` rather than becoming an item's error, since no file can be walked without it. An empty `artifacts` names nothing to follow and raises `RequestArgumentError`, as the result readers refuse an empty selection.

**What following costs in memory.** Each linked file is buffered whole before it is parsed, and the links of one result are fetched at once, so a default read of a large run holds every referenced artifact in memory, as raw bytes and then parsed, before it returns: the parsed result is what the caller asked for, but a small worker reading a wide batch may not have the room. Such a caller reads with `follow_artifact_links=False` and follows only what it needs, `client.follow_artifact_links(results, artifacts=[RunArtifact.MAIN_STUFF])`, or passes the links on.

## `pipeline_run_id` — the durable handle

The run id is what makes a run readable after the process that started it has gone. `start` returns it in its acknowledgement before the run finishes, and every lifecycle read takes it: `get_run_status(run_id)` for the status row, `get_run_progress(run_id)` for how far the run has got ([below](#following-a-run-while-it-runs--on_progress-and-get_run_progress)), `get_run_result(run_id)` for a single result lookup, `wait_for_result(run_id)` to resume polling a run an earlier session started. It is also what a `RunTimeoutError` leaves you with — the run keeps executing server-side, so the timeout is a reason to re-poll by id, not a reason to run the method again.

```python
ack = await client.start(pipe_code="my_domain.summarize", inputs={"text": "..."})
print(ack.pipeline_run_id)  # persist this — it outlives the process

# …later, in another process
results = await client.wait_for_result(ack.pipeline_run_id)
```

Against a bare runner the id identifies the call the runner just answered, but there is no run store behind it: the lifecycle routes are absent, so re-reading it raises `RunLifecycleUnavailableError`. Durable resumption is a hosted capability.

**Holding the id while `start_and_wait` waits.** `start_and_wait` returns only the result, so a caller that waits through it would otherwise learn the run's id only once the run is over. Its `on_started` keyword takes a callable that is called once with the start acknowledgement, a `PipelexRunResultStart`, as soon as the durable run exists and before the first poll: the moment to show the id, log it, or keep it for an interrupt, since a caller that stops waiting (its task cancelled, a `RunTimeoutError`) leaves the run going on the server and resumes it with `wait_for_result(run_id)`.

```python
def show_run(ack: PipelexRunResultStart) -> None:
    print(f"Run started: {ack.pipeline_run_id}", file=sys.stderr)


results = await client.start_and_wait(
    method_ref="github.com/acme/methods/receipt-review@v1.0.0",
    inputs=inputs,
    on_started=show_run,
)
```

It is never called on the blocking path, a bare runner's `POST /v1/execute` or the fallback to it, which has no run id to give before it answers. The acknowledgement is handed over whole, a `method_ref` run's `method_provenance` included. The callable runs synchronously and its return value is ignored; an exception it raises propagates out of `start_and_wait` before anything is polled, and the run it was told about keeps going. It is the Python twin of `@pipelex/sdk`'s `onStarted`, and the `pipelex-sdk` command prints its `Run started:` line through it ([`cli.md`](cli.md)).

**A cancellation before the run exists creates none.** A task cancelled while the `GET /v1/version` handshake is in flight, or while its answer is read, raises `asyncio.CancelledError` before `POST /v1/start` or the blocking `POST /v1/execute` is sent; nor is the execute sent when the cancellation lands while a runner that looked hosted refuses the start. Once the start or the execute is sent, the cancellation stops only the wait, and a started run goes on, by its id.

**Knowing whether a run may exist.** `on_starting` takes a callable with no argument, called right before each request that may create a run is sent: `POST /v1/start`, and the blocking `POST /v1/execute` of a bare runner or of the fallback to it, so it is called twice when a runner that looked hosted refuses the start. Until it is called no run exists, and once the task is cancelled it is not called and no such request is sent, so a caller that stops waiting before then can say that no run was started; from then until `on_started`, a run may exist that the API has not yet named. It runs synchronously and its return value is ignored; an exception it raises propagates before the request is sent. It is the twin of `@pipelex/sdk`'s `onStarting`, and the `pipelex-sdk` command words its interrupt message by it ([`cli.md`](cli.md)).

**A failed start says whether a run may exist.** An error from the start, or from the blocking execute, whose request may have created a run although the call failed is `client.outcome_unknown`, its `problem.effective_retry` being `outcome_unknown`, so a person looks the run up in the run history before starting it again ([`errors.md`](errors.md#a-run-that-may-have-started--outcome_unknown)). Once `on_started` has been called the run exists and the caller holds its id, so an error while the composite waits started nothing: its `retry` is about waiting again on that id with `wait_for_result`, never about calling `start_and_wait` again, which would start a second run.

## A degraded status — `degraded` and `degradation`

`get_run_status(run_id)` reads a run's status row, which is how a caller shows a run while it runs. It returns a `RunRead` (`pipelex_sdk.runs`): the run record plus `degraded`, `degradation`, `request_id` and `retry_after_seconds`, the last lifted from the `Retry-After` header.

**`degraded` means the read is not a plain fresh reading, and `degradation.reason` says why.** So `degraded` alone no longer means the run is fine; branch on the reason, a `DegradationReason`.

| `reason` | What holds | `status` | What to tell the person |
|---|---|---|---|
| `STATUS_UNAVAILABLE` | The platform could not reach the workflow engine. | The last one recorded. | Nothing about the run, which may be fine: the status is not fresh, and the next read comes after `retry_after_seconds`. |
| `WORKFLOW_TASK_FAILING` | The workflow task that drives the run has failed `failed_attempts` times in a row since `failing_since`, so the run is not making progress. | Live. | The run is stuck. The workflow engine keeps retrying, and if the task is still failing at `ends_at` the platform ends the run `FAILED`, with a problem of its own ([`errors.md`](errors.md#a-failed-run--runfailederror)). |

```python
from pipelex_sdk.runs import DegradationReason

run = await client.get_run_status(run_id)
if run.degraded:
    # A platform older than the degradation sends none; `degraded` then meant only this.
    reason = run.degradation.reason if run.degradation is not None else DegradationReason.STATUS_UNAVAILABLE
    match reason:
        case DegradationReason.WORKFLOW_TASK_FAILING:
            assert run.degradation is not None
            ends = run.degradation.ends_at or "its time limit"
            print(f"The run is stuck ({run.degradation.failed_attempts} failures in a row); it ends at {ends}.")
        case DegradationReason.STATUS_UNAVAILABLE:
            print(f"The status is not fresh; reading again in {run.retry_after_seconds or 5}s.")
        case _:
            print(f"The status read is degraded ({reason}).")  # a reason this SDK does not know yet
```

- **`failing_since` and `ends_at` are `None` when the platform could not find the recorded failure** in the workflow's history. It then does not end the run itself, and the run's own time limit ends it `TIMED_OUT`, with a `RunTimedOutError` report. Both are always `None` for `STATUS_UNAVAILABLE`, and so is `failed_attempts`.
- **`message` is the platform's sentence.** For `WORKFLOW_TASK_FAILING` it says how many attempts have failed in a row, that the run is not making progress and when the platform will end it. It does not quote the worker's own failure text, which only a platform run locally with `ERROR_DISCLOSURE=verbose` adds, so a product surface may show it; `failed_attempts` and `ends_at` carry the same facts as fields. Never branch on its wording.
- **`reason` is read open**: a reason this SDK knows reads as its `DegradationReason` member, and one a later platform adds keeps its raw string rather than failing the read. A consumer that does not know it should not tell the person the run is fine.
- **The degradation is read leniently, so it never fails the poll** (`LenientRunDegradation`). A `degradation` that is not an object, or whose `reason` is not a string, reads as `None`, since it cannot be branched on; `message`, `failing_since` and `ends_at` that are not strings read as `None`, and so does a `failed_attempts` that is not strictly an integer, a numeric string or a boolean included, as `@pipelex/sdk` reads it; members this SDK does not name ride `model_extra`. `degradation` is `None` whenever `degraded` is false, and on a platform that predates it.
- **`request_id` is the id of the request that started the run**, the one to quote to support beside the run id. `get_run_detail` carries it too; it is `None` for a run saved before the platform recorded it.

**The results read carries no degradation, and the wait needs none.** `wait_for_result` and `start_and_wait` poll the results route, whose in-flight answer is a `202` with no body. That route settles the run the same way the status read does, so a waiter receives a stuck run's end as a `RunFailedError` carrying the `WorkflowTaskKeptFailingError` report within one poll of `ends_at`. A caller that wants to show the degradation while it waits passes `on_progress`, whose snapshot carries the status read's `degradation` and places it on the invocation it concerns (see the next section), or reads `get_run_status` beside the wait.

Both SDKs read a status body the same way, held to it by a case file they share, `tests/fixtures/run-status-reads.json`, whose source is `@pipelex/sdk`'s.

## Following a run while it runs — `on_progress` and `get_run_progress`

A run's **progress snapshot** says how far the run has got while it goes on: which invocations of which pipes have started, ended or been skipped, how many items of each batch are done, which outcome each condition took, and where the run is retrying or stuck, with a one-line `summary` to show as it is. The hosted API serves it on `GET /v1/runs/{id}/progress`, projecting it at each read from the run's live progress events, its status and what its workflow engine reports of its health. Progress belongs to the hosted plane, part of neither the MTHDS Protocol nor the runner's API, so a bare runner serves none. The type is `RunProgress` (`pipelex_sdk.runs`), the twin of `@pipelex/sdk`'s, with the same members.

**While waiting: `on_progress`.** `WaitForResultOptions` takes `on_progress` beside `on_poll`, a callable called with each snapshot the wait reads that is fresher than the last one it delivered. `wait_for_result` honours it, and so does `start_and_wait` through its `wait_options`:

```python
from pipelex_sdk.runs import RunProgress, WaitForResultOptions


def show(progress: RunProgress) -> None:
    print(progress.summary, file=sys.stderr)
    # e.g. "Running summarize_filing_batch (step 3 of 4): 1 of 3 items done, 2 running"


results = await client.wait_for_result(run_id, WaitForResultOptions(on_progress=show))
```

- **It reads on each poll that finds the run still running**, after the results read and before `on_poll`, at the wait's own cadence. Without `on_progress` the wait makes no progress request at all.
- **It delivers only a fresher snapshot.** Two reads can answer out of order, so the wait keeps the last snapshot it delivered and calls `on_progress` only with one that is fresher by `is_fresher_run_progress` (below): a snapshot that repeats the last one, or that a lagging read projected from fewer events, is not delivered, and a snapshot of the run ended is never followed by one showing it still going.
- **A progress read never fails the wait.** The results read is the truth about the run, so a progress read that fails, whatever the reason — no answer (`ApiUnreachableError`), a `503` from the platform while it cannot read the run's events, an answer the SDK cannot read — skips that poll's snapshot, and the next poll reads again. A server answering that it has no progress route at all, a hosted API older than it, is not asked again during that wait.
- **It never holds the wait past its timeout.** The wait checks its deadline again before each progress read and bounds the read by the time it has left, as it bounds each results read, and it measures the time it has used after the read, so the sleep that follows is shortened by whatever the read took. A progress read still unanswered when the time runs out ends the wait with the same `RunTimeoutError` a results read would, and the run keeps going on the server. Cancelling the awaiting task during a progress read raises `asyncio.CancelledError` out of the wait, as it does anywhere else in the loop.
- **It stops when the run ends.** Once the results read finds the run ended, the wait returns the results or raises `RunFailedError` without reading the progress again, so the last snapshot delivered may still show the run going. A caller that wants the final snapshot, to draw the finished timeline or to show where a failed run stopped, calls `get_run_progress(run_id)` once more.
- **`start_and_wait` honours it on the durable path only.** Its blocking path, a bare runner's `POST /v1/execute` or the fallback to it, has no run to read, so `on_progress` is never called there.
- **The callable runs synchronously** and its return value is ignored. An exception it raises propagates out of the wait, as one raised by `on_poll` does, and the run keeps going on the server.

**Reading it yourself: `get_run_progress(run_id)`.** It returns the snapshot as the platform answered it, a `RunProgress`. A pending run, and a run that has written no progress event yet, answer with no invocation; a pending run's summary is `Waiting to start`. When the workflow engine cannot be reached the read still answers `200`: its `degradation` reads `STATUS_UNAVAILABLE`, its `status` is the last one recorded and no invocation carries a health annotation. A run that does not exist, or belongs to another organization, is the platform's `404`, an `ApiResponseError`, and a server without the route, a bare runner or a hosted API older than it, raises `RunLifecycleUnavailableError`. A run id that is not a non-empty string, or that the URL would resolve, such as `..`, raises `RequestArgumentError` before any request, as on every run read.

**What the read checks.** The members the freshness rule and a timeline lean on are read strictly: an answer whose `version` is not a non-negative integer (a string, a boolean or a fraction included), whose `pipeline_run_id`, `mode`, `status`, `assembled_at` or `summary` is not a string, whose `invocations` is not a list, or one of whose invocations misses its path, its pipe identity, its status or its two times, raises the `ApiResponseError` of an answer the SDK cannot read, `client.response_unreadable`, with pydantic's `ValidationError` as its `__cause__` naming the member. Everything else is read leniently, so it never fails the read: the snapshot's `degradation` and each invocation's are read as the status read's are (`LenientRunDegradation`), and any other optional member whose value does not fit its type, such as a `batch` whose counts are strings or a `last_failure` whose `problem` is not a problem document, reads `None`. A `last_failure` whose `at` is not a string keeps its problem, its `at` reading `None`. Members the SDK does not name ride `model_extra`. `status`, on the snapshot and on each invocation, is read open: a status this SDK knows reads as its `RunProgressStatus` or `ProgressInvocationStatus` member, and one a later platform adds keeps its raw string.

### The snapshot

Every timestamp is RFC 3339 in UTC written with `Z`, with fractional seconds when the source recorded them. A required member is always present, `None` where its row says so. An optional member is one the platform leaves out when it does not apply, never sending `null`, and it reads `None` here.

| member | type | what it says |
|---|---|---|
| `pipeline_run_id` | `str` | The run. |
| `mode` | `str` | The mode of the events it was projected from, `live` or `dry`; always `live` on the hosted route. |
| `status` | `RunProgressStatus \| str` | `PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED` or `CANCELED`, on the wire `pending`, `running`, `succeeded`, `failed` and `canceled`. The platform maps `PENDING` to `pending`, `RUNNING` and `STARTED` to `running`, `COMPLETED` to `succeeded`, `FAILED` and `TIMED_OUT` to `failed`, and `CANCELLED` and `TERMINATED` to `canceled`. `status.is_ended` says whether the run has ended. |
| `version` | `int` | The number of distinct progress events it was projected from, superseded attempts' included, so it never decreases while the run's events are kept; what two snapshots are compared by. |
| `assembled_at` | `str` | When it was projected, which a running invocation's elapsed time is measured against when the reader cannot trust its own clock. |
| `summary` | `str` | One line saying how far the run has got, such as `Running summarize_filing_batch (step 3 of 4): 1 of 3 items done, 2 running; not progressing at summarize_filing (step 3 of 4, item 3 of 3) after 4 failed attempts`. Show it as it is; never parse it. |
| `degradation` | `RunDegradation \| None` | The run status's `degradation`, whole, present when the run reads degraded ([above](#a-degraded-status--degraded-and-degradation)). |
| `invocations` | `list[ProgressInvocation]` | Every invocation the snapshot knows, each before its descendants, the children of one invocation in the order of their numbers. |
| `root_path`, `chain` | optional | `None` on a snapshot of the whole run, which is every snapshot the hosted API serves. `chain` is a list of `ProgressAttempt`. |

An **invocation** is one run of one pipe inside the run, named by its `path`: the entry pipe's `pipe_ref`, then one segment per controller level — `step_<n>`, `branch_<n>`, `item_<n>`, `outcome_<key>` or `default` — joined by `/`, so `filings.review_filings/step_3/item_2/step_1` is the first step of the sequence that the batch at step 3 runs for its second item. The path names one invocation in every view of a run, a retried one included, and is what nests a timeline's rows. The type is `ProgressInvocation`.

| member | type | what it says |
|---|---|---|
| `path` | `str` | Its path. |
| `pipe_code`, `pipe_ref`, `pipe_type` | `str` | The pipe it runs: its bare code, which a timeline labels its row with, its `pipe_ref`, and its type as the method declares it, such as `PipeLLM`, an open string. |
| `status` | `ProgressInvocationStatus \| str` | `SCHEDULED` (an item of a batch that has fanned out and not started), `RUNNING`, `SUCCEEDED`, `FAILED`, `SKIPPED` (a successful end with no output of its own) or `CANCELED` (not ended when the run ended), each about its latest attempt. |
| `started_at`, `ended_at` | `str \| None` | Its latest attempt's start and end; `None` while it has not started or not ended, and `ended_at` `None` when it is canceled. |
| `step_count`, `branch_count` | `int \| None` | On a `PipeSequence`, the number of steps its author wrote; on a `PipeParallel`, the number of its branches. |
| `skip_reason` | `str \| None` | On a skipped invocation, why. |
| `batch` | `ProgressBatch \| None` | On a `PipeBatch` that has fanned out, `total`, `done`, `running` and `failed`: `done` counts the items succeeded or skipped, and an item scheduled or canceled is in none of the three. |
| `condition` | `ProgressCondition \| None` | On a `PipeCondition` that has resolved, `selected_outcome`, the key its value matched, or `None` for its default outcome. |
| `attempts` | `int \| None` | Health: how many times its work has been tried, present only when more than once. |
| `last_failure` | `ProgressFailure \| None` | Health: `problem` and `at` (`None` when not recorded), the latest failure of its work. `problem` is the standard's `Problem` (`mthds.protocol.problem.models`), in the caller's view as the run reads serve a failed run's problem: the problem that ended the invocation when it is failed, and otherwise the problem of the latest failure of an attempt its engine is trying again, `runtime.unexpected` for a failure only the engine observed. Branch on its `code`, never on the wording of its `detail`. |
| `degradation` | `RunDegradation \| None` | Health: the run is stuck here, in the run status's own words — the status read's `degradation`, `WORKFLOW_TASK_FAILING`, placed on the run's root or on the batch item whose execution keeps failing to advance. |

The health annotations are what the workflow engine reports, so `None` means that nothing was observed, never that the engine looked and found all well. They reuse the run status's `RunDegradation` rather than a shape of their own, so the code that shows a degraded status shows a stuck invocation too.

### Keeping the fresher of two — `is_fresher_run_progress`

`is_fresher_run_progress(read, held)` (`pipelex_sdk.runs`) says whether a snapshot just read should replace the one held, by the platform's rule, its first clause before the other two:

1. A snapshot of the run still going (`pending` or `running`) never replaces one of the run ended (`succeeded`, `failed` or `canceled`), whatever their versions, and one of the run ended always replaces one of it going: an ended run does not resume, and a read lagging behind the writes can project the ended run from fewer events than an earlier read projected it running from.
2. Otherwise the higher `version` is fresher.
3. At the same version the later `assembled_at` is, compared as instants rather than as text, since the platform writes microseconds only when it has them. A read projected before a timeout ended the run can arrive after one projected once it had, with no event between them.

Nothing held (`held` is `None`) means anything read is fresher, and two snapshots equally fresh keep the one held, as do two whose times cannot be compared. A status this SDK does not know takes no part in the first clause, so the versions decide. `on_progress` delivers by it; a caller holding snapshots from more than one source keeps the fresher by it too. The platform also nudges a browser over its WebSocket with a `run_progress_update` frame carrying only the version the route has reached: a client reads `get_run_progress` when a frame's version is higher than the one it holds, keeps the fresher of the two by this rule, reads the route again whenever its socket opens since a frame sent while it was closed is lost, and reads it on a `run_status_update` too, since a run's end can change the snapshot with no new event. An API-key caller, whom the WebSocket does not accept, polls the route, which is what `on_progress` does.

```python
from pipelex_sdk.runs import RunProgress, is_fresher_run_progress

held: RunProgress | None = None


async def refresh(run_id: str) -> None:
    global held
    read = await client.get_run_progress(run_id)
    if is_fresher_run_progress(read, held):
        held = read
        render(held)
```

## `main_stuff` — the output

`main_stuff` is the resolved content of the run's main output and is always present for a completed run read in full, or read with a selection that names it (a selection that leaves it out reads it as `None`, [above](#reading-only-some-artifacts), and so does a read with `follow_artifact_links=False` that found it handed back by reference, [above](#artifacts-handed-back-by-reference--artifact_links)). On the hosted path it is the `main_stuff.json` artifact; on the blocking path the SDK resolves it out of the returned working memory through the response's `main_stuff_name`, from its `root` or, when the run left its output absent, from the `absences` it records. Both deliver the same content shape, so there is no shape-guessing and no path-dependent branch to write. A completed run that cannot deliver one, neither inline nor by reference, raises `MissingMainStuffError` rather than handing back a half-filled result.

It is typed `Any` because the content is polymorphic: a structured output arrives as a dict of the concept's fields, and a multiple output as the envelope `{"items": [...]}` that the runtime's `ListContent` serialises to. Every content type serialises to an object, natives included — a text output is `{"text": "…"}` and a number `{"number": 0}` — so a guard written for a bare `""` or `0` never fires, and an empty multiple output is `{"items": []}` rather than `[]`. Narrow it where you read it, ideally through the types generated for the method rather than a hand-written cast.

For a multiple output that means reading `items` off the dict and validating each member with the generated per-concept model, because codegen emits a model per concept and no wrapper type for the envelope. **Do not rely on the model to catch the mistake for you.** The generated models are not strict, so a concept with a required field rejects the envelope loudly, while one whose fields are all optional validates it to an empty instance and discards the output in silence. An output declared `X?[]` may also hold gaps, which [`read_list_with_gaps`](#a-list-with-gaps--read_list_with_gaps) tells from the values.

```python
from pipelex_sdk.runs import RunResultCompleted, RunResultFailed, RunResultRunning

state = await client.get_run_result(run_id)

match state:
    case RunResultCompleted():
        # `state.result` is the RunResults; `main_stuff` is the output content.
        summary = state.result.main_stuff
        print(summary["title"], len(summary["bullets"]))
    case RunResultRunning():
        print(f"not finished — poll again in {state.retry_after_seconds or 2}s")
    case RunResultFailed():
        # `state.problem` is `run.failed`; `state.error` is the run's own problem, or None.
        print(f"run ended as {state.status}: {state.message}")
        if state.error is not None:
            print(f"{state.error.code}: {state.error.next_step.detail}")
```

`get_run_result` is the single-shot lookup and returns that discriminated state. `wait_for_result(run_id)` drives the same lookup in a loop, honouring the server's `Retry-After`, and returns the `RunResults` directly — raising `RunFailedError` on a terminal non-completed status and `RunTimeoutError` when the budget runs out. `timeout_seconds` is one deadline for the whole wait: it bounds each status read, each progress read and the load of the completed result's stored texts ([below](#stored-texts--loaded-by-default)).

The `failed` arm and `RunFailedError` carry the same facts: the run's `status`, the `message` naming the reason, `problem`, the platform's `run.failed` document, and the run's own problem, which `run.failed` nests as `run_error`: the arm's `error`, `None` when the run ended without one, and the error's `run_error`. A run the platform ends or settles itself, such as one whose workflow task kept failing or one past its time limit (`run.timed_out`), carries a problem the platform wrote. [`errors.md`](errors.md#a-failed-run--runfailederror) describes both.

### An output the run left absent — `read_absence`

A method may declare that its output can be missing, with `?`, or that a failure of the pipe is accepted, with `??`. Its run then completes without a value, and `main_stuff` holds the standard's absence document, which says why. `read_absence(value)` (`pipelex_sdk/absence.py`) answers that document, or `None` when the value is one the method produced:

```python
from pipelex_sdk.absence import absence_reason, read_absence

absence = read_absence(results.main_stuff)
if absence is None:
    render(results.main_stuff)
else:
    print(f"No result: {absence_reason(absence)}")
    if absence["kind"] == "failed":
        print(absence["problem"]["code"])  # e.g. "model.content_refused"
```

- **The marker `_absent: true` decides alone.** No concept can declare a field of that name, while one may well be called `absent`, `kind` or `reason`. The contract's `output.optional` says beforehand whether to expect an absence.
- **The kind `failed` is a failure the method accepted, and its run completed.** The document's `problem` is the one the run would have failed with, without a `status`.
- **`absence_reason` gives the reason to show a person.** An absence of the kind `skipped` says only that a step was skipped, so its reason is that of the absence it comes from, its `upstream`.
- **Use `read_absence` rather than `mthds`' `is_absence_document`.** `main_stuff` is relayed as the run wrote it, and a runtime older than the standard 13.0.0 marks an absence `absent: true`, with its members that hold nothing written as `null`. `read_absence` matches that document by its whole shape and answers it in the present form. `mthds.protocol.absence.AbsenceDocument.model_validate` types the answer.

### A list with gaps — `read_list_with_gaps`

A method that runs a pipe once per item of a list can keep going when an item fails: it declares the pipe's output `X??` and its own `X?[]`. As long as one item gives a value, the run completes, and the list keeps **one entry per slot**: the item's value, or a **gap**, the absence document of [the section above](#an-output-the-run-left-absent--read_absence), which says why the item is missing. A gap is never an error, and an entry's index is its item's position. A batch whose every item failed fails the run instead, with the problem of the first failed item, so handle a failed run as well.

`read_list_with_gaps(content, item_type)` (`pipelex_sdk/absence.py`) reads such an output with the generated model of the item's concept, and types it `ListWithGaps[X]`, a list whose entries are `X | AbsenceDocument`. A type checker refuses to read a field of an entry before `isinstance` has told which one it is:

```python
from mthds.protocol.absence import AbsenceDocument
from pipelex_sdk.absence import read_list_with_gaps

from my_app.generated.models import GroupReading

readings = read_list_with_gaps(results.main_stuff, GroupReading)
for entry in readings:
    if isinstance(entry, AbsenceDocument):
        print(f"Missing: {entry.origin.reason}")
    else:
        save(entry.readings)
```

**Pairing the results with the inputs.** When the output is the list of a batch, its entries are in the order of the items the batch ran over, so `zip` pairs them:

```python
results = await client.start_and_wait(method_id=method_id, inputs={"groups": groups})
readings = read_list_with_gaps(results.main_stuff, GroupReading)
pairs = list(zip(groups, readings, strict=True))

for group, reading in pairs:
    if isinstance(reading, AbsenceDocument):
        retry_later(group, reading.origin.reason)
    else:
        save(group, reading.readings)
```

**Pair only when the method gives exactly one entry per input**, which you know from the method and not from the list: its batch runs over the very list you sent, and the pipe it runs gives one item, not a list. A batch over a pipe that itself gives a list joins those lists into one, and its positions say nothing about the inputs. Keep `strict=True`, which raises a `ValueError` when the counts differ, and build the whole list before the loop, since `zip` raises only once it has given the pairs before the mismatch. But equal counts prove nothing: if the first of two inputs gave no item and the second gave two, each input would be paired with one of the second's, without an error.

**Keeping the values only.** `without_gaps(readings)` gives them as a `list[X]`. Their indexes are no longer the items' positions, so pair first when the position matters.

- **Read every entry through `read_list_with_gaps`, not through the model alone.** A generated model whose fields are all optional validates a gap to an empty instance, a value that does not exist. The marker alone tells the two apart, so the model never receives a gap.
- **`entry.origin.reason` is the reason to show a person.** A gap of the kind `skipped` says only that a step was skipped, and its `origin` is the absence it comes from.
- **The contract says beforehand whether to expect gaps**: `output.optional_items` is `True` on an output declared `X?[]`. A list without gaps reads the same way.
- **A gap of the kind `not_attempted`** is an item the batch never started, because the credit or a provider's quota ran out on an earlier one.
- **No older runtime writes a gap**, so there is no older form to convert, and `is_absence_document` is the right test on a raw entry.
- **Both renderings of a list are read**, the `{"items": [...]}` envelope and a bare list. `list_entries(content)` gives the raw entries of either, or `None` when the content is no list, and `read_list_with_gaps` raises a `TypeError` then.

## Stored texts — loaded by default

The runtime keeps a large text out of a run's results. A `native.Text`, `native.Markdown`, `native.Html` or `native.JSON` value past its inline threshold, or a value of a concept that refines one of them or is description-only, is stored under the run's scope and travels as its reference, in place of its value field:

```json
{"url": "pipelex-storage://org/…/generated/3f9c…/value.md", "size": 182344, "mime_type": "text/markdown", "preview": "# Quarterly review…"}
```

An inline value arrives as `{"text": "…"}`, `{"inner_html": "…"}` (its `css_class` beside it) or `{"json_obj": {…}}`. **The result readers load every stored text of `main_stuff` before they return**, so it reaches the generated parser in the shape the method's concepts describe, the value field required: `get_run_result`, `wait_for_result` and `start_and_wait` resolve the references through the server's bulk route, at most `BULK_RESOLVE_MAX_URIS` per request, fetch each signed link under the bounds `fetch_artifact` applies, and decode the bytes as UTF-8, a JSON value being the object they serialize. The loaded value replaces the `url`, `size`, `mime_type` and `preview` of its reference, and its own value field when the reference spells it out as `null`; any other member, such as `css_class`, is kept. A text that cannot be loaded raises `StoredTextLoadError`, naming its `uri`, its `path` in `main_stuff` and a `reason` (`not_found`, `pipelex.org.mismatch`, `resolve_failed`, `unsupported_url`, `too_large`, `total_limit_exceeded`, `concepts_missing`, `concepts_unreadable`, `not_utf8`, `not_json_object`, …). The first text that fails stops every other read in flight.

**A load holds a bounded amount of memory.** Each text is capped by `LoadStoredTextsOptions.max_bytes` (100 MiB by default) and the load as a whole by `max_total_bytes` (256 MiB by default, `DEFAULT_STORED_TEXT_MAX_TOTAL_BYTES`), since every loaded value is held until the load ends, as bytes and then as a string that can take several times as many. Both caps are checked first against the `size` each reference states, before anything is sent, then counted as the bytes arrive; a load whose texts together cross `max_total_bytes` raises `StoredTextLoadError` with the reason `total_limit_exceeded`, naming the text that crossed it. A `data:` URL's decoded size is bounded from its length before it is decoded. Pass larger caps to `pipelex_sdk.artifacts.load_stored_texts(client, results, LoadStoredTextsOptions(max_bytes=…, max_total_bytes=…))` on a result read with `load_stored_texts=False`.

**A link about to expire is resolved again before its read.** The server signs each link for a short time, about fifteen minutes on the hosted platform and `STORAGE_LINK_TTL_SECONDS` on a self-hosted runner, and a load reads only a few texts at once, so a text waiting behind long reads could reach its turn with a stale link. A link within ten seconds of its `expires_at` when its read is about to start is resolved again first, as `download_artifacts` does.

**Only the platform's references and `data:` URLs are loaded.** A `pipelex-storage://` reference is fetched through the link the platform signs for it, and a `data:` URL is decoded where it is. A signed link on plain `http:` is fetched when it is on the origin of the client's configured base URL, which is what a self-hosted runner listening on plain http hands out, and refused as `plain_http_refused` on any other origin unless `allow_http` is set ([`artifact-download.md`](artifact-download.md)). A stored text under any other URL, which a method's own code can put there, is refused as `unsupported_url` before anything is sent, so a method never has the SDK read a host the caller did not choose; `load_stored_texts=False` hands it back as written.

**`wait_for_result`'s `timeout_seconds` bounds the load.** The wait reads the run's status without loading, then loads the completed result under the time it has left. A deadline that passes during the load raises `RunTimeoutError` saying the run completed and its stored texts did not load in time; `get_run_result` reads it again, and with `load_stored_texts=False` it answers at once.

**The blocking fallback never loses a completed result.** `start_and_wait` on a bare runner, or falling back to one, holds the run's only copy in the `POST /v1/execute` answer, and a runner older than pipelex-api 0.118.0 serves no bulk resolve route; the hosted platform and, from that version, a self-hosted runner serve it. A load that fails there raises `StoredTextLoadError` with that result, every stored text still its reference, on its `wire_results`. A load that fails with `concepts_unreadable`, described below, carries it on every path, since reading the run again would only fail the same way. On any other failure `wire_results` is `None`, since the run can be read again.

**`load_stored_texts=False` hands the wire shape back**, the references untouched, on all three readers. The generated `<Name>Wire` types describe that shape, the value field optional beside the reference's fields. `pipelex_sdk.artifacts.load_stored_texts(client, results, options)` loads such a result later, and returns a new one, never changing the one it is given.

**Which values are stored texts is decided by concept, never by URL or MIME type**, as the standard rules: a `Document` may be `text/plain` too. The concept at each path comes from the run's own artifacts: the main stuff's concept from `working_memory`, and its structure from the `output_form` node naming that concept (`pipelex_sdk.stored_texts.main_stuff_node(results)` gives that node). A read whose `artifacts` selection left out `working_memory`, `output_form` or `input_form` reads those three again by the run's id only when `main_stuff` holds a value shaped like a stored text's reference, a `url` with no value field beside a `size` or a `preview`, which the runtime sets on every reference it stores; the result returned holds only what was asked for. An image or a document carries neither, so a narrowed read of an output made of them stays one request.

**A result that does not say which values are texts is never handed on with references in it.** When the results carry no working memory naming the main stuff, or the main stuff's concept is the method's own and no `output_form` or `input_form` node describes it, nothing tells a stored text from any other value. Such a result is returned as it is when nothing in `main_stuff` is shaped like a stored text's reference; when something is, the readers and `load_stored_texts` raise `StoredTextLoadError` with the reason `concepts_missing` (`STORED_TEXT_CONCEPTS_MISSING`), naming the first such value, rather than hand a reference on where the method's types promise a text. `pipelex_sdk.artifacts.lacks_stored_text_concepts(results)` tells that case. The runtime writes `output_form` after `main_stuff`, so a read can land in between: `wait_for_result` and `start_and_wait` then poll again a few times, at the wait's interval and at most `pipelex_sdk.runs.MAX_CONCEPTS_MISSING_POLLS` times, before they raise; `get_run_result` raises at once, and reading it again a moment later finds the form written.

**A form this version of the SDK cannot read raises at once.** When the form that would describe the main stuff's concept was written and could not be read ([`unread_artifacts`](#pipe_io_contracts-input_form-and-output_form--what-the-graphs-data-is)), the reason is `concepts_unreadable` (`STORED_TEXT_CONCEPTS_UNREADABLE`) rather than `concepts_missing`: no wait polls again, the message names the refused member, and the result is on the error's `wire_results`, every stored text still its reference. A form that only states members this version does not know is read, so its texts load.

## `working_memory` — every named stuff of the run

`working_memory` is everything the run held when it finished — the inputs it was given, the intermediates it produced and the main output, each under the name the method gave it. It is a declared field on both paths and reads the same on each: on the hosted path the platform relays the `working_memory.json` artifact as its own key, and on the blocking path the SDK lifts it off `pipe_output.working_memory`. The standard declares that member required on the runner's output, so on the blocking path the field always carries a value.

It is typed as the standard's `DictWorkingMemoryAbstract`, imported from `mthds.runners.api.models` rather than restated here — the same ruling that types `pipe_output`. Two members: `root`, a dict of stuff name to stuff, each stuff carrying a `concept`, the concept's namespaced ref string (a stuff carrying the concept object instead fails validation), and its `content`; and `aliases`, a dict mapping a role onto a root key, which is where `main_stuff` names the entry `results.main_stuff` already resolved for you. Every level is extension-open, so a runner's per-stuff extras — `stuff_code`, `stuff_name` — ride `model_extra` instead of being dropped.

Reading a stuff by name means going through `root`, and the alias table is what turns a role into that name:

```python
results = await client.wait_for_result(run_id)

memory = results.working_memory
if memory is not None:
    draft = memory.root["draft"]
    print(draft.concept_ref, draft.content)  # e.g. "my_domain.Draft" {...}
    main_name = memory.aliases.get("main_stuff", "main_stuff")
    print(memory.root[main_name].content)  # the same content as `results.main_stuff`
```

`content` is typed `Any` for the same reason `main_stuff` is: it is the serialized content of whatever concept the stuff holds, so narrow it where you read it, ideally through the types generated for the method.

**When it is `None`, and when it is absent.** The two readings the page states above apply here: on the hosted path a relayed `null` means the platform has no such artifact for this run (it was not written), and is in `model_fields_set`; a body that carried no `working_memory` key at all leaves the field `None` and out of the set, which is no information rather than "the run held nothing". On the blocking path the field is always set and never `None`. `download_artifacts` makes that distinction an error rather than a branch when its scope is `working_memory` — a never-relayed key raises `FieldNotIncludedError` and a relayed `null` raises `ScopeUnavailableError` ([`artifact-download.md`](./artifact-download.md)).

## `graph_spec` — the executed graph

`graph_spec` is the graph the run actually executed: `meta.mode` is `"live"`, and there is one node per pipe with its execution status, its start and end timestamps, its inputs and outputs, and the inference models and cost attributed to it. It is the same document a local `pipelex` run writes as `graphspec.json`, so anything that reads one of those files reads this value unchanged.

The field is typed `Any` by a standing ruling ([`architecture.md`](./architecture.md#typed-by-import-the-descriptors-and-the-pipe-io-contracts)): no published Python package declares the graph spec, so a type here could only be a copy that drifts from the runtime that emits it. The value is relayed verbatim either way — the typing says where the schema lives, not that the content is uncertain.

**Rendering it.** The viewer that consumes it is `@pipelex/mthds-ui`'s `GraphViewer`, a React component; a Python service hands the JSON to the front end that renders it. The viewer takes `graph_spec` with the pair `pipe_io_contracts` and `output_form` below to show each node's value rather than its concept's structure, so a service that serves the graph should serve the three artifacts beside it.

**Keeping it.** The value is plain JSON, so persisting it is a write; there is no SDK helper and none is needed. Keeping it is worth doing for anything you may have to explain later, because it is the only record of what the run did pipe by pipe:

```python
import json
from pathlib import Path

Path("graphspec.json").write_text(json.dumps(results.graph_spec, indent=2))
```

**When it is `None`.** On the hosted path, the artifact may not have been written when the results were delivered. On either path, the runner may have assembled no graph at all — which is what the next field is for.

## `graph_assembly_error` — why there is no graph

`graph_assembly_error` is the graph's twin of `usage_assembly_error`, and it exists for the same reason: a `None` `graph_spec` alone cannot say whether graph assembly was off, broke, or simply had not finished writing. When the runner's assembly failed, this field carries the runner's message.

On the blocking path the SDK lifts it off `pipe_output`, beside the graph itself. **On the hosted path the key is absent, so the field reads `None` and is not in `model_fields_set`**: the platform's results body relays no such key and the SDK parses that body as it arrives, so the failure the bare runner reports is not yet observable through the hosted API. The field is declared ahead of that relay so consumers have one accessor to write against and nothing breaks the day the wire gains the key — the value appears on its own, with no SDK change. Until then, treat an unset field on the hosted path as "no information", not as "assembly succeeded".

```python
if results.graph_assembly_error is not None:
    log.warning("graph assembly failed for this run: %s", results.graph_assembly_error)
elif results.graph_spec is None:
    ...  # no graph: assembly was off, the artifact was not written, or (hosted) the error is not relayed
```

## `pipe_io_contracts`, `input_form` and `output_form` — what the graph's data is

`graph_spec` carries the values a run produced; these three say what those values ARE. They are the validate report's own artifacts — the standard's `PipeIOContracts`, `InputForm` and `OutputForm`, imported from `mthds.protocol` rather than restated here, under the same ruling that governs them on the validate report ([`architecture.md`](./architecture.md#typed-by-import-the-descriptors-and-the-pipe-io-contracts)) — built over the library the run actually executed against and keyed by namespaced `pipe_ref` (`domain.code`) over one shared key set. They are the same documents a local `pipelex` run writes beside its `graphspec.json` as `pipe_io_contracts.json`, `input_form.json` and `output_form.json`, so a consumer reads one thing whether the artifacts came from `/v1/validate`, from a results directory, or from a hosted run.

The contract names each pipe's inputs and its output — the concept, the multiplicity, the JSON Schema of the payload — and the two form descriptors say what each of those slots IS as a typed field, which is what a renderer needs to lay a value out without inspecting it. The types are the standard's: a contract entry is a `PipeIOContract`, a form entry a `PipeInputFormDescriptor` or `PipeOutputFormDescriptor` whose nodes are the kind-discriminated field union — narrow a node with `match node: case ListField(): …`, importing the per-kind models from `mthds.protocol.input_form`.

**Read the contracts and the output form together.** `@pipelex/mthds-ui`'s `GraphViewer` gates a data node's value on holding both: given the pair it renders the payload, and given one or neither it falls back to the concept's structure table with no data tab. That is why they arrive as a set rather than one at a time. `input_form` is optional even then — it is what lets the method's own inputs show their values, since no pipe produced them and no output descriptor describes them.

```python
contracts = results.pipe_io_contracts
output_form = results.output_form
if contracts is not None and output_form is not None:
    summarize = contracts["my_domain.summarize"]
    print(summarize.output.concept_ref)  # e.g. "my_domain.Summary"
    print(output_form["my_domain.summarize"].field.kind)  # e.g. "object"
```

**They never cost the main output.** The standard declares the three as closed shapes, and the hosted API is promoted while its callers stay on the release they pinned, so a run's results may describe its data with a newer `mthds` than this package's. `pipelex_sdk/received_artifacts.py` reads them accordingly, on the hosted and the blocking path and through a followed link alike:

| What the artifact holds | What the SDK does |
|---|---|
| members the pinned `mthds` does not define, and nothing else wrong | reads the artifact without them, and logs a warning naming them |
| anything else it cannot read: a missing member, a wrong type, a `kind` or marker the pinned `mthds` does not list | sets that one field to `None`, says why in `unread_artifacts`, and logs a warning |

`main_stuff` and the other two artifacts are delivered in both cases. `results.unread_artifacts` is a `dict[RunArtifact, str]`, empty when everything was read, whose reason gives the path of each refused member and what is wrong with it, a few at most: `output_form.my_domain.summarize.field.kind: unknown value`. The kinds are `unknown member`, `missing`, `unknown value`, `wrong type` and `refused`; the file of a followed link that is not JSON at all reads `output_form: not JSON`. Neither a reason nor a warning quotes a value, which may be your data. The warnings go to the `pipelex_sdk` logger. The usual cause is a server newer than the installed `pipelex-sdk`, so upgrading it is the usual remedy, and on the hosted path the artifact stays in the run store meanwhile. `unread_artifacts` is the client's own statement, so it is no field: `model_dump()` leaves it out, and `model_copy()` keeps it.

An output contract written before the standard 13.0.0, which states `optional` and no `presence`, is given the `presence` its `optional` says first (`pipelex_sdk/older_runtime.py`). A fault anywhere else in the results, such as a usage record whose `cost` is no number, still fails the whole answer, as the `ApiResponseError` of an answer the SDK cannot read ([`errors.md`](errors.md)). The verdicts of `validate` and `pipe_io` ignore an unknown member with the same warning, and refuse any other fault, since there the artifact is what was asked for.

**When they are `None`.** First check `unread_artifacts`: an artifact it names was written and could not be read, and everything below is about one it does not name. On the blocking path the SDK unwraps the runner's `pipe_io_artifacts` envelope — the runner carries the three together, since they share a key set and are built in one pass — onto these three fields, so each has one accessor whichever path ran. On the hosted path the platform relays each as its own key, and the key is always in the body, so all three are set there: `None` when the artifact was not written. On either path such a `None` means the run described no data at all — graph tracing off, a runtime older than the artifacts, or a build that broke, which only `pipe_io_artifacts_error` tells apart, where it is relayed.

## `pipe_io_artifacts_error` — why there is no description

`pipe_io_artifacts_error` is the three artifacts' twin of `graph_assembly_error`, and it exists for the same reason: three `None` artifacts alone cannot say whether the run described no data or whether building the description broke. When the runner's build failed, this field carries its message. It is lifted off `pipe_output` on the blocking path and, like `graph_assembly_error`, the hosted results body relays no such key — so treat an unset field there as "no information", not as "the build succeeded".

## `tokens_usages` and `usage_assembly_error` — what the run consumed

The usage pair reports what each inference call consumed and cost — one `TokensUsageRecord` per call, in completion order — and reads identically on both paths. The `None`-versus-empty semantics, the cost rules (`None` is unrated, `0` is priced at zero), the non-additive token categories and the pre-contract artifacts that still parse all have their own page: [`run-usage.md`](./run-usage.md). For the run's totals, do not add the records up by hand — `pipelex_sdk.usage.summarize_usage(results)` folds the pair into one null-aware reading with a per-pipe rollup, under every rule that page states. It is the one place the `None`-versus-absent distinction above becomes an error rather than a branch: a results body that never carried `tokens_usages` raises `FieldNotIncludedError`, because a key the read did not carry is not a run that reported no usage.

## `pipe_output` — the runner's native output

`pipe_output` is the bare runner's whole native output, and it is present on the blocking path only — the hosted results body carries no such key, so on that path it reads `None`. It is supplementary: `main_stuff`, the graph pair, the three I/O artifacts, the working memory and the usage pair are all lifted out of it onto fields that read the same on both paths, so a consumer that reads those fields keeps working against the hosted API. What `pipe_output` adds is the runner's output exactly as it arrived, typed as the standard's `DictPipeOutputAbstract`, which is extension-open — the runner's Pipelex extension fields, the `pipe_io_artifacts` envelope among them, stay reachable in their raw form through `model_extra`. A caller holding an `execute()` result rather than a `RunResults` does that lift with `results_from_execute`, described at the top of this page, instead of reading the bag itself.

## Produced files

A run that produces an image, a PDF or a document does not embed the bytes. The content inside `main_stuff` carries the file's durable reference — a `pipelex-storage://` URI, in the content's `url` — beside a `public_url` the storage provider signed when the run wrote the file. **That signed link is short-lived and must not be stored**: it expires on the provider's own schedule, so a link persisted in a database or rendered into a cached page stops working without warning, while the `pipelex-storage://` reference beside it is permanent and is what belongs in your records.

**The whole download direction is [`artifact-download.md`](./artifact-download.md)**, and it is where a consumer should start: `locate_artifacts(results.main_stuff)` lists the references without touching the network, each with the paths of the fields it fills (`collect_artifacts` gives the references alone), `resolve_artifacts` mints a fresh link for each through the server's bulk route, `fetch_artifact` streams one within bounds, and `download_artifacts` saves a whole run's files under a directory, each named after the field it fills, and answers a produced verdict. None of them reads the embedded `public_url`.

For the single reference you already hold on the hosted platform, the raw primitive is still there:

```python
resolved = await client.resolve_storage_url("pipelex-storage://...")
# resolved.url, resolved.expires_at, resolved.content_type — fetch `url` now; re-resolve for the next reader.
```

`resolve_storage_url` calls `POST /v1/resolve-storage-url`, which only the hosted platform serves: a self-hosted runner, from pipelex-api 0.118.0, serves the bulk route alone, so a caller of one mints its link with `resolve_artifacts([uri])`, a one-item list.

The same rule holds in a browser: resolve on the server, hand the client a link it uses immediately, and never let a signed link outlive the request it was minted for. The upload direction — turning local files into `pipelex-storage://` references before a run — is the mirror of this and has its own page, [`input-preparation.md`](./input-preparation.md).
