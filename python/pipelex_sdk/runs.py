"""Run-lifecycle models for the hosted polling surface (`/v1/runs/*`).

Long method runs outlive the hosted gateway's ~30s synchronous cap, so the SDK
submits a run (`POST /v1/start`), then polls a self-healing endpoint by bare
`pipeline_run_id` until the run reaches a terminal state. All state lives behind the id
(DynamoDB + Temporal on the platform), so a caller can drop the poll loop and
resume later with just the id.

Polling is NOT part of the MTHDS Protocol — it is a hosted-API extension. A
bare runner 404s these routes, which the client translates into
`RunLifecycleUnavailableError`.

The lifecycle types **defined here are owned by this SDK** (not imported from
`mthds`): the run lifecycle is a Pipelex-branded hosted surface, mirroring
`pipelex-sdk-js/src/runs.ts`. During the transition (HANDOFF Phase 2) the same
shapes still exist in `mthds-python`; that duplication is deliberate and is
removed from `mthds-python` in Phase 6, leaving these as the single home.

Three things in this module are deliberately NOT owned here, and all reuse rather
than redefine. `RunResults.pipe_output` and `RunResults.working_memory` are typed
with the protocol's own `DictPipeOutputAbstract` and `DictWorkingMemoryAbstract`
wire models from `mthds` — a shared wire contract the `pipelex` runtime also builds
on, not a lifecycle concept. The three I/O artifacts
on `RunResults` (`pipe_io_contracts`, `input_form`, `output_form`) are the standard's
own, typed by importing `mthds.protocol` exactly as the validate report does, one
declaration per language, and read as a server newer than this package may write them
(`pipelex_sdk.received_artifacts`). `TokensUsageRecord` mirrors the
runtime's own record: inference accounting is a Pipelex runtime extension the MTHDS
Protocol does not model, so the hosted API is what pins that wire contract; this SDK
follows the shape, it does not define it.

Wire contract mirrors `pipelex-platform`:
    POST /v1/start                            -> RunResultStart   (start, 202)
    GET  /v1/runs/{pipeline_run_id}/status    -> RunRead          (status, self-healing)
    GET  /v1/runs/{pipeline_run_id}/progress  -> RunProgress      (the progress snapshot, self-healing)
    GET  /v1/runs/{pipeline_run_id}/results   -> 202 / 200 / 409  (results; `?artifacts=` narrows the 200)
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import TYPE_CHECKING, Annotated, Any, Final, Literal, Self, TypeAlias, cast

from mthds.protocol.models import RunResultStart
from mthds.protocol.problem.models import Problem
from mthds.runners.api.models import DictPipeOutputAbstract, DictWorkingMemoryAbstract
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ModelWrapValidatorHandler,
    PrivateAttr,
    StrictInt,
    TypeAdapter,
    ValidationError,
    ValidatorFunctionWrapHandler,
    WrapValidator,
    field_validator,
    model_validator,
)

from pipelex_sdk._pydantic_utils import none_when_it_does_not_fit
from pipelex_sdk._refused_members import describe_refusal
from pipelex_sdk.answer_reading import LenientProblem
from pipelex_sdk.received_artifacts import AnsweredInputForm, AnsweredOutputForm, AnsweredPipeIOContracts, logger
from pipelex_sdk.withheld_files import NamesWithheldFiles

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping


# ── Status ──────────────────────────────────────────────────────────


class RunStatus(StrEnum):
    """Hosted run lifecycle status. Mirrors `pipelex_shared.schemas.run.RunStatus`.

    Run states are a hosted-implementation concept — the protocol defines none.
    `STARTED` is deprecated server-side but kept here for historical rows.
    """

    PENDING = "PENDING"
    STARTED = "STARTED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    TERMINATED = "TERMINATED"
    TIMED_OUT = "TIMED_OUT"

    @property
    def is_terminal(self) -> bool:
        """True if the run has reached a terminal state (no further transitions)."""
        match self:
            case RunStatus.COMPLETED | RunStatus.FAILED | RunStatus.CANCELLED | RunStatus.TERMINATED | RunStatus.TIMED_OUT:
                return True
            case RunStatus.PENDING | RunStatus.STARTED | RunStatus.RUNNING:
                return False

    @property
    def is_success(self) -> bool:
        """True only for `COMPLETED`; every other terminal status is a failure."""
        match self:
            case RunStatus.COMPLETED:
                return True
            case (
                RunStatus.PENDING
                | RunStatus.STARTED
                | RunStatus.RUNNING
                | RunStatus.FAILED
                | RunStatus.CANCELLED
                | RunStatus.TERMINATED
                | RunStatus.TIMED_OUT
            ):
                return False


# ── Result artifacts ────────────────────────────────────────────────


class RunArtifact(StrEnum):
    """One result artifact the results read can be asked for, named by the response field it fills.

    `get_run_result(run_id, artifacts=[...])` sends the selection as `?artifacts=a,b`, and the
    platform then reads, re-signs and returns only those artifacts: a field that was not asked for
    is ABSENT from the body, where a field that was asked for but never written is `null`.
    `TOKENS_USAGES` names the usage envelope, so asking for it fills `usage_assembly_error` too.
    Mirrors the platform's own `RunArtifact`.
    """

    GRAPH_SPEC = "graph_spec"
    PIPE_IO_CONTRACTS = "pipe_io_contracts"
    INPUT_FORM = "input_form"
    OUTPUT_FORM = "output_form"
    MAIN_STUFF = "main_stuff"
    WORKING_MEMORY = "working_memory"
    TOKENS_USAGES = "tokens_usages"

    @property
    def results_fields(self) -> tuple[str, ...]:
        """The `RunResults` fields this artifact fills on the hosted results read."""
        match self:
            case RunArtifact.TOKENS_USAGES:
                return ("tokens_usages", "usage_assembly_error")
            case (
                RunArtifact.GRAPH_SPEC
                | RunArtifact.PIPE_IO_CONTRACTS
                | RunArtifact.INPUT_FORM
                | RunArtifact.OUTPUT_FORM
                | RunArtifact.MAIN_STUFF
                | RunArtifact.WORKING_MEMORY
            ):
                return (self,)

    @property
    def is_description(self) -> bool:
        """Whether this artifact describes the run's data rather than holding any, so that no fault in it may cost the
        run's output (`RunResults.unread_artifacts`).
        """
        match self:
            case RunArtifact.PIPE_IO_CONTRACTS | RunArtifact.INPUT_FORM | RunArtifact.OUTPUT_FORM:
                return True
            case RunArtifact.GRAPH_SPEC | RunArtifact.MAIN_STUFF | RunArtifact.WORKING_MEMORY | RunArtifact.TOKENS_USAGES:
                return False


# ── Responses ───────────────────────────────────────────────────────


class MethodProvenance(BaseModel):
    """Provenance of a `method_ref` run — a Pipelex-API extension on the run acks.

    The package's resolved full address, the requested tag (`None` for a bare address,
    which resolves the default branch at HEAD), and the commit SHA that was actually
    fetched — the SHA is what keeps the run explainable when a tag moves. Attached to
    the `POST /v1/start` 202 ack (`PipelexRunResultStart.method_provenance`) and the
    blocking execute response (`PipelexExecuteResult.method_provenance`) for
    `method_ref` runs, absent (or `None`) otherwise. Extension-open (`extra="allow"`)
    like every wire model here, so a future server field is preserved.
    """

    model_config = ConfigDict(extra="allow")

    address: str
    tag: str | None = None
    commit_sha: str


class PipelexRunResultStart(RunResultStart, NamesWithheldFiles):
    """The `POST /v1/start` 202 ack as the Pipelex API returns it — the protocol's
    `RunResultStart` plus the server's `method_provenance` extension, populated for
    `method_ref` runs and absent (`None`) otherwise, and the hosted platform's
    `method_version`, populated for `method_id` runs. The base is extension-open, so
    any other implementation field still rides `model_extra`.
    """

    pipeline_run_id: str = Field(min_length=1)
    """The run the server accepted. An empty id names no run, so an acknowledgement carrying one is an
    answer the SDK cannot read, as one without the member is."""

    method_provenance: MethodProvenance | None = None

    method_version: StrictInt | Literal["draft"] | None = None
    """Which version of the stored method a `method_id` run runs: the latest published version's
    number for a bare id, the pinned number for `mt_…@<n>`, `"draft"` for `mt_…@draft`. `None`
    for any other run, and on a server that does not resolve version selectors. Read strictly: a
    boolean, a numeric string or a float is never coerced into a version."""

    callback_urls: list[str] | None = None
    """The webhook URLs the run registered in `callback_urls`, each redacted to its scheme, its host and a
    port other than the scheme's default, with `/***` in place of a path or query string, so a caller sees
    at once that its webhooks were taken. `None` for a run that registered none, whose acknowledgement leaves
    the member out (the status read and the run record answer `null` instead), and on a server that does not
    echo them."""


class RunPublic(BaseModel):
    """A run record — the BASE shape of the run-lifecycle read surface.

    Only the base fields are declared here. An implementation may return more
    (identity, workflow ids, storage URLs, anything else) — those are
    server-specific response fields, never named in this SDK. The model is
    extension-open (`extra="allow"`): unknown fields are preserved and remain
    accessible as attributes, mirroring the request-side `extra` passthrough.
    """

    model_config = ConfigDict(extra="allow")

    pipeline_run_id: str
    pipe_code: str | None = None
    status: RunStatus
    created_at: str
    finished_at: str | None = None
    #: Why the run failed: the run's own problem document, as the platform serves it to its caller,
    #: under its own code (`run.cancelled`, `run.timed_out`, a model's or a method's code) with its own
    #: `domain`, `retry` and `next_step`. `None` for a completed run and for one that ended with no
    #: problem stored. Read leniently (`LenientProblem`): anything but a problem document reads as
    #: `None`, so a read never fails on it. The results read of the same run nests the same problem as
    #: the `run_error` of its `409`.
    error: LenientProblem = None
    #: Which version of its stored method the run ran: the version number for a run addressed by a
    #: bare `method_id` (the latest published version) or by `mt_…@<n>`, `"draft"` for one
    #: addressed by `mt_…@draft`, and `None` for a run of an inline source. A hosted extension,
    #: `None` on a server that does not record it. Read strictly: a boolean, a numeric string or a
    #: float is never coerced into a version.
    method_version: StrictInt | Literal["draft"] | None = None
    #: The digest of the sources a run sent as text (`mthds_contents`, or a `files` map of text entries),
    #: 64 lowercase hexadecimal characters, which is not a tree digest (`RunDetail.tree_digest` names a
    #: run's tree); `None` when the platform never held the sources as text, as on a run of a saved method
    #: or a `method_ref` run, or does not record it.
    source_digest: str | None = None


class DegradationReason(StrEnum):
    """Why a status read is `degraded` — `RunDegradation.reason`.

    - `STATUS_UNAVAILABLE`: the platform could not reach the workflow engine, so `status` is the last
      one recorded. It says nothing about the run itself, which may be fine; read again after
      `retry_after_seconds`.
    - `WORKFLOW_TASK_FAILING`: `status` is live, and the run is not making progress. The workflow task
      that drives it has failed `failed_attempts` times in a row since `failing_since`; the workflow
      engine keeps retrying it, and if it is still failing at `ends_at` the platform ends the run
      `FAILED` with a `WorkflowTaskKeptFailingError` report.

    Read open, as `RunDegradation.reason` types it: a reason a later platform adds arrives as its raw
    string rather than failing the read, and a consumer that does not know it should not tell the
    person the run is fine.
    """

    STATUS_UNAVAILABLE = "status_unavailable"
    WORKFLOW_TASK_FAILING = "workflow_task_failing"


class RunDegradation(BaseModel):
    """What a `degraded` status read means for this run — `RunRead.degradation`. A progress snapshot
    carries the same object, whole, as `RunProgress.degradation`, and places a `workflow_task_failing`
    one on the invocation it concerns as `ProgressInvocation.degradation`.

    Branch on `reason` (see `DegradationReason`), never on the wording of `message`. Extension-open
    (`extra="allow"`), so a member a later platform adds rides `model_extra`. Read leniently, so it
    never fails the poll carrying it: `reason` must be a string, and a degradation without one reads as
    `None` as a whole (`LenientRunDegradation`), since it cannot be branched on; each other field that
    does not fit its type reads as `None` and the rest stands.
    """

    model_config = ConfigDict(extra="allow")

    #: Why the read is degraded: the `DegradationReason` member when this SDK knows the reason, its raw
    #: string otherwise.
    reason: Annotated[DegradationReason | str, Field(union_mode="left_to_right")]
    #: What the platform says about it, in a sentence. For `workflow_task_failing` it says how many
    #: attempts have failed in a row, that the run is not making progress and when the platform will
    #: end it. It does not quote the worker's own failure text, which only a platform run locally with
    #: `ERROR_DISCLOSURE=verbose` adds. `failed_attempts` and `ends_at` carry the same facts as fields.
    message: str | None = None
    #: How many times in a row the run's workflow task has failed; `None` for `status_unavailable`.
    #: Strictly an integer, as `@pipelex/sdk` reads it: a string or a boolean reads as `None`.
    failed_attempts: StrictInt | None = None
    #: ISO-8601 instant of the first failure in the current run of failures. `None` when the platform
    #: could not find the recorded failure in the workflow's history, and always for `status_unavailable`.
    failing_since: str | None = None
    #: ISO-8601 instant at which the platform ends the run `FAILED` if its workflow task is still
    #: failing. `None` when the platform could not find the recorded failure: it then does not end the
    #: run itself, and the run's own time limit ends it `TIMED_OUT`. Always `None` for
    #: `status_unavailable`.
    ends_at: str | None = None

    @field_validator("message", "failed_attempts", "failing_since", "ends_at", mode="wrap")
    @classmethod
    def _read_a_field_that_does_not_fit_as_none(cls, value: Any, handler: ValidatorFunctionWrapHandler) -> Any:
        return none_when_it_does_not_fit(value, handler)


#: The type of `RunRead.degradation`: a degradation read field by field as `RunDegradation` says, and a
#: value that is not one at all — not an object, or without a string `reason` — read as `None`, so the
#: status read carrying it always answers.
LenientRunDegradation: TypeAlias = Annotated[RunDegradation | None, WrapValidator(none_when_it_does_not_fit)]


class RunRead(RunPublic):
    """A run read through the self-healing status path (`RunPublic` + `degraded`, `degradation`,
    `request_id` and the `Retry-After` hint).

    `degraded` is true when the read is not a plain fresh reading of a healthy run, and
    `degradation.reason` says which of two things holds (see `DegradationReason`): the platform could
    not reach the workflow engine and `status` is the last one recorded (`status_unavailable`, paired
    with `retry_after_seconds`), or `status` is live and the run is stuck, its workflow task failing
    until the platform ends it (`workflow_task_failing`). So `degraded` alone no longer means the run is
    fine. A platform older than the degradation sends `degraded` with no `degradation`; read that as
    `status_unavailable`, the only meaning `degraded` had then.
    """

    degraded: bool = False
    #: What `degraded` means for this run; `None` whenever `degraded` is false, and on a platform that
    #: predates it. Read leniently (`LenientRunDegradation`).
    degradation: LenientRunDegradation = None
    #: The id of the request that started the run — the one to quote to support. `None` for a run saved
    #: before the platform recorded it, and on a server that does not serve it.
    request_id: str | None = None
    #: The webhook URLs the run registered in `callback_urls`, each redacted to its scheme, its host and a
    #: port other than the scheme's default, with `/***` in place of a path or query string. `None` for a
    #: run that registered none, and on a server that does not serve it. A run's `run.finished` event
    #: carries this read without it.
    callback_urls: list[str] | None = None
    #: The `Retry-After` header's delay, in seconds, lifted by the client when the platform sent one.
    retry_after_seconds: int | None = None


# ── Progress ────────────────────────────────────────────────────────


class RunProgressStatus(StrEnum):
    """Where a run stands in its progress snapshot — `RunProgress.status`.

    Accepted and not yet started (`PENDING`), going (`RUNNING`), ended with its result (`SUCCEEDED`),
    ended in failure (`FAILED`), or stopped before its end (`CANCELED`). The platform maps its `RunStatus`
    into these words: `PENDING` is `pending`; `RUNNING` and `STARTED` are `running`; `COMPLETED` is
    `succeeded`; `FAILED` and `TIMED_OUT` are `failed`; `CANCELLED` and `TERMINATED` are `canceled`.

    Read open, as `RunProgress.status` types it: a status a later platform adds arrives as its raw string
    rather than failing the read.
    """

    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELED = "canceled"

    @property
    def is_ended(self) -> bool:
        """True once the run has ended, whether with its result, in failure or stopped; an ended run does not resume."""
        match self:
            case RunProgressStatus.SUCCEEDED | RunProgressStatus.FAILED | RunProgressStatus.CANCELED:
                return True
            case RunProgressStatus.PENDING | RunProgressStatus.RUNNING:
                return False


class ProgressInvocationStatus(StrEnum):
    """Where one invocation stands — `ProgressInvocation.status`, the words a run graph uses for its nodes.

    An item of a batch that has fanned out and not started (`SCHEDULED`), started and not ended
    (`RUNNING`), ended with its output (`SUCCEEDED`), ended in failure (`FAILED`), skipped, which is a
    successful end with no output of its own (`SKIPPED`), or not ended when the run ended (`CANCELED`).
    Each is about the invocation's latest attempt. Read open, like `RunProgressStatus`.
    """

    SCHEDULED = "scheduled"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    SKIPPED = "skipped"
    CANCELED = "canceled"


class ProgressBatch(BaseModel):
    """A batch's items — `ProgressInvocation.batch`, on a `PipeBatch` that has fanned out.

    `total` is the number it fanned out over; `done` counts the items `succeeded` or `skipped`, `running`
    those running and `failed` those failed. An item `scheduled` or `canceled` is in none of the three.
    """

    model_config = ConfigDict(extra="allow")

    total: StrictInt
    done: StrictInt
    running: StrictInt
    failed: StrictInt


class ProgressCondition(BaseModel):
    """A resolved condition's outcome — `ProgressInvocation.condition`."""

    model_config = ConfigDict(extra="allow")

    #: The key of the outcome map its value matched, or `None` when it matched none and the condition took
    #: its default outcome, since `"default"` is itself a key an outcome map may hold.
    selected_outcome: str | None


class ProgressFailure(BaseModel):
    """The latest failure of an invocation's work — `ProgressInvocation.last_failure`, a health annotation.

    Its `problem` is a problem document in the caller's view, as the run reads serve a failed run's
    problem: the problem that ended the invocation when it is `failed`, and otherwise the problem of the
    latest failure of an attempt its engine is trying again. A failure only the engine observed, which is
    no problem document, is served as `runtime.unexpected`. A failure whose `problem` is not a problem
    document reads as `None` on its invocation, as any optional member that does not fit does, and an `at`
    that is not a string reads as `None`, the problem kept. Extension-open, so a member a later platform
    adds rides `model_extra`.
    """

    model_config = ConfigDict(extra="allow")

    #: The failure, the standard's `Problem`: branch on its `code`, never on the wording of its `detail`.
    problem: Problem
    #: When it failed, an RFC 3339 timestamp in UTC; `None` when not recorded.
    at: str | None = None

    @field_validator("at", mode="wrap")
    @classmethod
    def _read_a_time_that_does_not_fit_as_none(cls, value: Any, handler: ValidatorFunctionWrapHandler) -> Any:
        return none_when_it_does_not_fit(value, handler)


class ProgressAttempt(BaseModel):
    """One attempt of one execution of a run — an entry of `RunProgress.chain`.

    An execution is a part of a run its engine runs, and may run again, as a whole; `execution` is opaque.
    """

    model_config = ConfigDict(extra="allow")

    execution: str
    attempt: StrictInt


class ProgressInvocation(BaseModel):
    """One invocation in a progress snapshot: one run of one pipe inside the run, named by its `path`.

    Timestamps are RFC 3339 in UTC written with `Z`, with fractional seconds when recorded. The platform
    leaves an optional member out when it does not apply, never sending `null`, and such a member reads
    `None` here. The health annotations — `attempts`, `last_failure` and `degradation` — are what the
    workflow engine reports; `None` means nothing was observed, never that all is well.

    The members a timeline leans on are read strictly, so an invocation missing one, or holding one of
    another type, fails the read: `path`, `pipe_code`, `pipe_ref`, `pipe_type` and `status` are strings,
    `started_at` and `ended_at` strings or `None`, each always sent. The optional members are read
    leniently, so none of them ever fails the read: one whose value does not fit its type reads `None`,
    and the degradation is read as the status read's is (`LenientRunDegradation`). Extension-open, so a
    member a later platform adds rides `model_extra`.
    """

    model_config = ConfigDict(extra="allow")

    #: The invocation's path: the run's entry pipe's `pipe_ref`, then one segment per controller level
    #: (`step_<n>`, `branch_<n>`, `item_<n>`, `outcome_<key>`, `default`), joined by `/`, such as
    #: `filings.review_filings/step_3/item_2/step_1`. It names one invocation in every view of a run,
    #: every attempt of it included, and nests a timeline's rows.
    path: str
    #: The bare code of the pipe it runs, which a timeline labels its row with.
    pipe_code: str
    #: The same pipe's `pipe_ref`, `<domain>.<pipe_code>`.
    pipe_ref: str
    #: The pipe's type as the method declares it, such as `PipeSequence` or `PipeLLM`; an open string.
    pipe_type: str
    #: The `ProgressInvocationStatus` member when this SDK knows the status, its raw string otherwise.
    status: Annotated[ProgressInvocationStatus | str, Field(union_mode="left_to_right")]
    #: The start of its latest attempt; `None` while `scheduled`, and when no start was recorded.
    started_at: str | None
    #: The end of its latest attempt; `None` while `scheduled` or `running`, and when `canceled`.
    ended_at: str | None
    #: On a `PipeSequence`, the number of steps its author wrote.
    step_count: StrictInt | None = None
    #: On a `PipeParallel`, the number of its branches.
    branch_count: StrictInt | None = None
    #: On a `skipped` invocation, why it was skipped.
    skip_reason: str | None = None
    #: On a `PipeBatch` that has fanned out, its items' counts.
    batch: ProgressBatch | None = None
    #: On a `PipeCondition` that has resolved, the outcome it took.
    condition: ProgressCondition | None = None
    #: Health: how many times its work has been tried, present only when more than once.
    attempts: StrictInt | None = None
    #: Health: the latest failure of its work, its problem in the caller's view and when it happened.
    last_failure: ProgressFailure | None = None
    #: Health: the run is stuck at this invocation — the run status's own `degradation`, with the same
    #: members and meanings, placed on the invocation it concerns (the run's root, or the batch item whose
    #: execution keeps failing to advance). Its `reason` is `workflow_task_failing`.
    degradation: LenientRunDegradation = None

    @field_validator("step_count", "branch_count", "skip_reason", "batch", "condition", "attempts", "last_failure", mode="wrap")
    @classmethod
    def _read_an_optional_member_that_does_not_fit_as_none(cls, value: Any, handler: ValidatorFunctionWrapHandler) -> Any:
        return none_when_it_does_not_fit(value, handler)


class RunProgress(BaseModel):
    """A run's progress snapshot — `GET /v1/runs/{pipeline_run_id}/progress`, which `get_run_progress`
    reads and `WaitForResultOptions.on_progress` receives.

    The state of a run's progress at one moment, projected by the platform at each read from the run's
    live progress events, its status and what its workflow engine reports of its health. Progress is a
    hosted-plane extension, part of neither the MTHDS Protocol nor the runner's API, and its names are
    neutral. Timestamps are RFC 3339 in UTC written with `Z`. Two reads can answer out of order, so a
    reader keeps the fresher of the snapshot it holds and the one it reads, by `is_fresher_run_progress`.

    The members the freshness rule and a timeline lean on are read strictly, so a snapshot missing one, or
    holding one of another type, fails the read: `version` is a non-negative integer, `pipeline_run_id`,
    `mode`, `status`, `assembled_at` and `summary` are strings, and `invocations` is a list of
    `ProgressInvocation`. The optional members are read leniently, as an invocation's are. Extension-open,
    so a member a later platform adds rides `model_extra`. See `docs/run-results.md`.
    """

    model_config = ConfigDict(extra="allow")

    pipeline_run_id: str
    #: The mode of the events it was projected from, `live` or `dry`; always `live` on the hosted progress
    #: route. An open string.
    mode: str
    #: The `RunProgressStatus` member when this SDK knows the status, its raw string otherwise.
    status: Annotated[RunProgressStatus | str, Field(union_mode="left_to_right")]
    #: The number of distinct progress events the snapshot was projected from, superseded attempts'
    #: included, so it never decreases while the run's events are kept. What a reader compares two
    #: snapshots by — see `is_fresher_run_progress`. Strictly an integer: a string, a boolean or a
    #: fraction fails the read.
    version: Annotated[StrictInt, Field(ge=0)]
    #: When the snapshot was projected: what a running invocation's elapsed time is measured against when
    #: the reader cannot trust its own clock.
    assembled_at: str
    #: One line of English saying how far the run has got, such as `Running summarize_filing_batch (step 3
    #: of 4): 1 of 3 items done, 2 running`. Show it as it is; never parse it.
    summary: str
    #: `None` on a snapshot of the whole run, which is every snapshot the hosted plane serves.
    root_path: str | None = None
    #: `None` on a snapshot of the whole run, like `root_path`.
    chain: list[ProgressAttempt] | None = None
    #: The run status's `degradation`, whole, present when the run reads degraded: `status_unavailable` when
    #: the platform could not read the workflow engine, so `status` is the last one recorded and no
    #: invocation carries a health annotation, or `workflow_task_failing` when the run is not making
    #: progress. Read leniently (`LenientRunDegradation`).
    degradation: LenientRunDegradation = None
    #: Every invocation the snapshot knows, each before its descendants, children in their order.
    invocations: list[ProgressInvocation]

    @field_validator("root_path", "chain", mode="wrap")
    @classmethod
    def _read_an_optional_member_that_does_not_fit_as_none(cls, value: Any, handler: ValidatorFunctionWrapHandler) -> Any:
        return none_when_it_does_not_fit(value, handler)


def is_fresher_run_progress(read: RunProgress, held: RunProgress | None) -> bool:
    """Whether the snapshot just `read` is fresher than the one `held`, and should replace it.

    The contract's rule, its first clause before the other two:

    1. a snapshot of a run still going (`pending` or `running`) never replaces one of the run ended
       (`succeeded`, `failed` or `canceled`), whatever their versions and their `assembled_at`, and one of
       the run ended always replaces one of the run going, since an ended run does not resume and a read
       lagging behind the writes can project it from fewer events;
    2. otherwise, of two different versions, the higher is fresher;
    3. at the same version, the later `assembled_at` is, compared as instants rather than as text.

    Nothing held means anything read is fresher. Two snapshots equally fresh, or whose times cannot be
    compared, keep the one held. A status this SDK does not know takes no part in the first clause, so
    the versions decide. Pure: a reader holding snapshots from more than one source, the progress route
    and a `run_progress_update` frame's re-read, keeps the fresher by it.
    `WaitForResultOptions.on_progress` delivers by it.
    """
    if held is None:
        return True
    read_has_ended = _has_ended(read.status)
    held_has_ended = _has_ended(held.status)
    if read_has_ended is not None and held_has_ended is not None and read_has_ended != held_has_ended:
        return read_has_ended
    if read.version != held.version:
        return read.version > held.version
    read_instant = _instant_microseconds(read.assembled_at)
    held_instant = _instant_microseconds(held.assembled_at)
    if read_instant is None or held_instant is None:
        return False
    return read_instant > held_instant


def _has_ended(status: RunProgressStatus | str) -> bool | None:
    """Whether a snapshot's status says the run has ended, or `None` for a status this SDK does not know."""
    if isinstance(status, RunProgressStatus):
        return status.is_ended
    return None


# An RFC 3339 timestamp: its date and time to the second, its fraction of a second, and its zone.
_RFC_3339_INSTANT = re.compile(r"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]+))?(Z|[+-][0-9]{2}:[0-9]{2})", re.IGNORECASE)
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
_MICROSECONDS_DIGITS = 6


def _instant_microseconds(timestamp: str) -> int | None:
    """An RFC 3339 timestamp as microseconds since the epoch, so that two of them compare as instants.

    As text, `06.870Z` sorts after `06.870123Z`; as instants, the second is later. Digits past the
    microsecond are dropped, as `@pipelex/sdk` drops them. `None` for a value that is not such a timestamp.
    """
    matched = _RFC_3339_INSTANT.fullmatch(timestamp)
    if matched is None:
        return None
    seconds, fraction, zone = matched.group(1), matched.group(2) or "", matched.group(3).upper()
    offset = "+00:00" if zone == "Z" else zone
    try:
        whole_seconds = datetime.fromisoformat(f"{seconds.upper()}{offset}")
    except ValueError:
        return None
    microseconds = int(fraction.ljust(_MICROSECONDS_DIGITS, "0")[:_MICROSECONDS_DIGITS])
    return (whole_seconds - _EPOCH) // timedelta(microseconds=1) + microseconds


class TokensUsageRecord(BaseModel):
    """One inference call's token usage — the client-facing wire record.

    Mirrors the runtime's `TokensUsageRecord`. Inference accounting is a Pipelex runtime
    extension — the MTHDS Protocol does not model it — so the hosted API is what pins this
    wire contract. The same shape rides both surfaces: the durable `tokens_usages.json`
    artifact that the hosted results route relays, and the blocking execute response's
    `pipe_output.tokens_usages`.

    Every field is optional and the model is extension-open **on purpose**. A record the
    current runtime emits always carries the full key set (a field with no value is an
    explicit `null`, never an omitted key), so callers may read any field without an
    existence check. But durable artifacts written before the contract shipped are relayed
    verbatim and never migrated: such a record parses here with `cost` and `pipe_code` unset
    and keeps its legacy `job_metadata` / `unit_costs` in `model_extra`.

    The enum-ish fields are open sets on the wire and stay plain `str` here — never frozen
    enums — so runtime enum churn is non-breaking for consumers.
    """

    model_config = ConfigDict(extra="allow")

    #: Kind of inference. Known values: `llm`, `img_gen`, `extract`, `search`, `judgment`, `transcription`,
    #: `speech_gen`.
    model_type: str | None = None
    #: Human model name (e.g. `gpt-4o`).
    inference_model_name: str | None = None
    #: Provider/platform model id (e.g. `gpt-4o-2024-11-20`).
    inference_model_id: str | None = None
    #: The pipe that made the call — what makes per-pipe cost attribution possible.
    pipe_code: str | None = None
    #: Known values: `llm_job`, `img_gen_job`, `extract_job`, `search_job`, `judgment_job`, `transcription_job`,
    #: `speech_gen_job`, `jinja2_job`, `mock_job`.
    job_category: str | None = None
    #: Known values: `llm_gen_text`, `llm_gen_object`, `img_gen_text_to_image`, `extract_pages`,
    #: `search_sourced_answer`, `search_structured`, `judgment_answer`, `transcription_transcribe`, `speech_gen_speak`.
    unit_job_id: str | None = None
    #: Raw provider-reported token counts, keyed by token category (`input`, `input_cached`,
    #: `output`, `output_reasoning`, …). `input` is the joined total and `input_cached` a subset
    #: of it — the categories are NOT additive, so summing them double-counts.
    nb_tokens_by_category: dict[str, int] | None = None
    #: Computed USD cost of this call. `None` when the model has no rate table at all (own-GPU,
    #: mock, dry run); `0` means a rate table existed and priced the call at zero. The underlying
    #: rate table never crosses the wire and there is no run-level aggregate — sum the records.
    #: Strict and finite: a string, a bool or a NaN on the wire fails the whole results body's
    #: parse rather than reaching a sum as a number.
    cost: float | None = Field(default=None, strict=True, allow_inf_nan=False)
    #: ISO 8601 start of the call.
    started_at: str | None = None
    #: ISO 8601 end of the call. Duration is derivable from the pair and deliberately not shipped.
    completed_at: str | None = None


class RunArtifactLink(BaseModel):
    """Where a result artifact handed back by reference can be fetched — one entry of `RunResults.artifact_links`.

    The platform hands an artifact back this way when, inline, it would take the results body past the API
    Gateway's limit. `url` is a GET of the artifact's stored file, signed for about fifteen minutes; the file is the
    one the runner wrote — the usage envelope `{tokens_usages, usage_assembly_error}` for `tokens_usages`, every other
    artifact its own document, with the links inside it as stored, never re-signed. `expires_at` is the link's UTC
    expiry, ISO 8601. Extension-open, as every wire model here.
    """

    model_config = ConfigDict(extra="allow")

    url: str
    expires_at: str


#: The three artifacts that describe a run's data, each with what reads it from an answer.
_DESCRIPTION_ADAPTERS: Final[dict[RunArtifact, TypeAdapter[Any]]] = {
    RunArtifact.PIPE_IO_CONTRACTS: TypeAdapter(AnsweredPipeIOContracts),
    RunArtifact.INPUT_FORM: TypeAdapter(AnsweredInputForm),
    RunArtifact.OUTPUT_FORM: TypeAdapter(AnsweredOutputForm),
}


def warn_of_unread_artifact(artifact: RunArtifact, *, reason: str) -> None:
    """Log that one of a run's artifacts reads `None` although it was written, `reason` saying why without any value of it."""
    logger.warning("The run's %s could not be read by this version of pipelex-sdk and reads as None (%s).", artifact, reason)


class RunResults(NamesWithheldFiles):
    """Result artifacts for a completed run — `GET /v1/runs/{pipeline_run_id}/results`.

    `main_stuff` is the resolved main output content, and a completed run read in full ALWAYS
    carries one (the pipelex >= 0.37 main-stuff invariant): on the hosted path it is the
    `main_stuff.json` S3 artifact relayed verbatim; on the bare-runner blocking path the SDK resolves
    it from the returned working memory via the run's `main_stuff_name`, so both paths deliver the
    same content shape. A completed run that cannot deliver a main stuff it was asked for raises
    `MissingMainStuffError`. Extension-open (`extra="allow"`): any other server artifact the SDK
    does not name is preserved on `model_extra` rather than dropped.

    Every field but `pipeline_run_id` is optional, and two readings of an optional field are
    distinct on purpose. A key the hosted body did not carry is not in `model_fields_set` and reads
    `None`; a key relayed as `null` is in the set and reads `None` too. With an artifact selection
    (`get_run_result(run_id, artifacts=[...])`) that is exactly "not requested" against "requested
    but never written": the platform leaves an unselected artifact out of the body and relays a
    selected-but-unwritten one as `null`. `carries(artifact)` asks the question by artifact rather
    than by field name. The three artifacts that describe the run's data have a third reading, "written
    but not readable by this version", which `unread_artifacts` tells from the other two. The blocking path always
    answers for every field, so each is set there.
    Every field is walked on `docs/run-results.md`.
    """

    model_config = ConfigDict(extra="allow")

    pipeline_run_id: str
    #: The resolved main output content — never `None` on a completed run whose read asked for it (no
    #: selection, or one naming `RunArtifact.MAIN_STUFF`): the client raises `MissingMainStuffError`
    #: rather than hand back a result without it. Absent (not in `model_fields_set`, reading `None`)
    #: only when a selection left it out. Typed `Any` because the content is polymorphic (a
    #: structured output is an object of the concept's fields, a multiple output the
    #: `{"items": [...]}` envelope the runtime's `ListContent` serialises to, a native is wrapped
    #: too — `{"text": ...}`, `{"number": ...}`) and may be a valid empty value (an empty `items`,
    #: an empty `text`).
    main_stuff: Any = None
    #: The executed graph — the same document a local run writes as `graphspec.json`: `meta.mode`
    #: `"live"`, one node per pipe with its status, its timings and its own usage. It reaches the
    #: client on both paths: the hosted path relays the `graphspec.json` artifact verbatim, and on
    #: the blocking path the SDK lifts it off `pipe_output`. `None` when the runner assembled no
    #: graph (see `graph_assembly_error`) or, on the hosted path, when the artifact was not yet
    #: written. Typed `Any` on purpose — no published Python package declares the graph spec, so a
    #: type here could only be a copy that drifts.
    graph_spec: Any = None
    #: Non-`None` when the runner's graph assembly failed for the run — the graph's twin of
    #: `usage_assembly_error`, and the only thing that separates "the graph broke" from "this run
    #: produced no graph". Lifted off `pipe_output` on the blocking path; the hosted results body
    #: carries nothing of the kind yet, so on that path the key is absent (not in `model_fields_set`)
    #: until the platform writes and relays it.
    graph_assembly_error: str | None = None
    #: Per-pipe input/output contracts for the library the run executed against, keyed by namespaced
    #: `pipe_ref` (`domain.code`) — the standard's `PipeIOContracts`, the same artifact `POST
    #: /v1/validate` reports and the same one a local run writes beside its graph as
    #: `pipe_io_contracts.json`. Imported from `mthds.protocol` rather than restated, under the
    #: standing ruling that keeps the standard's artifacts declared once per language
    #: (`docs/architecture.md`). It is what says what a `graph_spec` node's data IS: the graph
    #: carries the values, this carries their concepts and their schemas. Read it together with
    #: `output_form` — a renderer takes the pair or neither. An output an older runtime wrote without
    #: its `presence` gets the one its `optional` says. A member the pinned `mthds` does not define
    #: is ignored with a warning, and an artifact with any other fault reads `None`, its reason in
    #: `unread_artifacts`, so that neither ever costs the main output. The hosted results body relays it as its own key, so it is set on that path:
    #: `None` for a run whose artifact was not written.
    pipe_io_contracts: AnsweredPipeIOContracts | None = None
    #: Per-pipe input-form descriptors for that same library — the standard's `InputForm`, keyed
    #: over the same `pipe_ref` set as `pipe_io_contracts`, describing each declared input as a
    #: typed field rather than a schema. It is what lets a rendered run show its own inputs as
    #: values; a renderer treats it as optional even when it has the other two. `None` on the same
    #: terms as `pipe_io_contracts`.
    input_form: AnsweredInputForm | None = None
    #: Per-pipe OUTPUT-form descriptors for that same library — the standard's `OutputForm`, the twin
    #: of `input_form` on the other side of the pipe, keyed over the same `pipe_ref` set. The
    #: descriptor says what the result IS and the contract's `output.json_schema` names the property
    #: its payload arrives under, which together are everything a renderer needs to lay a run's
    #: result out without inspecting the value. `None` on the same terms as `pipe_io_contracts`.
    output_form: AnsweredOutputForm | None = None
    #: Non-`None` when the runner's build of the three I/O artifacts failed for the run — their twin
    #: of `graph_assembly_error`, and the only thing that separates "describing the data broke" from
    #: "this run described none". Lifted off `pipe_output` on the blocking path; absent on the hosted
    #: path until the platform writes and relays it.
    pipe_io_artifacts_error: str | None = None
    #: The run's whole working memory — every named stuff it held when it finished, the inputs it was
    #: given and the intermediates it produced as well as the main output, as the standard's
    #: `DictWorkingMemoryAbstract` (`root` keyed by stuff name, `aliases` mapping a role such as
    #: `main_stuff` onto one of those names). It reaches the client on both paths: the hosted path
    #: relays the `working_memory.json` artifact as its own key, and on the blocking path the SDK
    #: lifts it off `pipe_output.working_memory`, which the standard declares as a required field —
    #: so it is always set there. `None` on the hosted path when the platform relayed `null` (the
    #: artifact was not written); absent from `model_fields_set`, and `None` too, when the body did
    #: not carry the key at all. Extension-open at every level, so a runner's per-stuff extras
    #: (`stuff_code`, `stuff_name`, …) ride `model_extra` rather than being dropped.
    working_memory: DictWorkingMemoryAbstract | None = None
    #: Bare runner's native pipe output — the full working memory, blocking-execute path only;
    #: `None` on the hosted path. Supplementary: `main_stuff`, the graph pair, the three I/O
    #: artifacts, the working memory and the usage pair are all lifted out of it onto fields that
    #: read the same on both paths; kept for consumers that want the runner's envelope exactly as it
    #: arrived, `pipeline_run_id` and all. Extension-open, so the Pipelex
    #: extension fields the runner rides on it stay reachable via `model_extra` in their **raw**
    #: form — the usage pair, the graph pair, the `pipe_io_artifacts` envelope. Read the lifted
    #: fields instead: same data, validated, and present on the hosted path too.
    pipe_output: DictPipeOutputAbstract | None = None
    #: Per-call usage records — token counts by category, computed `cost` in USD, model id — for
    #: LLM and img-gen/extract/search calls alike. On the hosted path this is the
    #: `tokens_usages.json` artifact's record list relayed verbatim; on the blocking path it is the
    #: execute response's `pipe_output.tokens_usages`. `None` whenever assembly produced no list —
    #: it was off, it broke (see `usage_assembly_error`), or (hosted) the run was delivered before
    #: the artifact existed; `[]` when assembly ran and no inference happened.
    tokens_usages: list[TokensUsageRecord] | None = None
    #: Non-`None` when the runner's usage assembly failed for the run. The ONLY field that
    #: separates "usage broke" from "usage was off" / "pre-artifact run" — all three leave
    #: `tokens_usages` as `None`, so a caller that cares must branch on this, not on the list.
    usage_assembly_error: str | None = None
    #: The artifacts the platform handed back by reference, keyed by their name as `RunArtifact` names them, each a
    #: signed link to its stored file. Present only when the read handed some back, because inline they would have
    #: taken the body past the API Gateway's limit; each such artifact's own fields are then `None`, both
    #: `tokens_usages` and `usage_assembly_error` for the usage envelope. A `None` field with no entry here still
    #: means the artifact was not written. The result readers follow these links by default (`follow_artifact_links`)
    #: and drop each entry they follow, leaving `None` once none is left; `artifact_link(artifact)` reads one entry.
    #: Keyed by `str` so that a name a newer platform adds never fails the parse.
    artifact_links: dict[str, RunArtifactLink] | None = None

    _unread_artifacts: dict[RunArtifact, str] = PrivateAttr(default_factory=dict[RunArtifact, str])

    @model_validator(mode="wrap")
    @classmethod
    def _read_descriptions_apart(cls, received: Any, handler: ModelWrapValidatorHandler[Self]) -> Self:
        """Read each artifact that describes the run's data on its own, so that one this version cannot read costs
        neither the main output nor the other two: it reads `None`, and its reason is kept.
        """
        if not isinstance(received, dict):
            return handler(received)
        members = dict(cast("dict[str, Any]", received))
        unread: dict[RunArtifact, str] = {}
        for artifact, adapter in _DESCRIPTION_ADAPTERS.items():
            description = members.get(artifact)
            if description is None:
                continue
            try:
                members[artifact] = adapter.validate_python(description)
            except ValidationError as refusal:
                members[artifact] = None
                unread[artifact] = describe_refusal(refusal, received=description, under=artifact)
        results = handler(members)
        for artifact, reason in unread.items():
            warn_of_unread_artifact(artifact, reason=reason)
        results._unread_artifacts = unread  # ruff: ignore[private-member-access]
        return results

    @property
    def unread_artifacts(self) -> dict[RunArtifact, str]:
        """The artifacts the answer carried and this version of the SDK could not read, each with why: where the refused
        members sit and what is wrong with them, never their values. Such an artifact's field is `None`.

        Only `pipe_io_contracts`, `input_form` and `output_form` can be here, and the usual cause is a server newer than
        this package. Empty when everything the answer carried was read. The client's own statement, never the API's, so
        it is no field: `model_dump` leaves it out.
        """
        return dict(self._unread_artifacts)

    def with_artifacts_read(self, fields: Mapping[str, Any], *, artifacts: Iterable[RunArtifact], unread: Mapping[RunArtifact, str]) -> RunResults:
        """A copy with the fields of `artifacts`, read apart from this answer, set beside its own, and `unread` saying
        which of them could not be read; the client's own, for the artifacts it fetches after the answer.
        """
        read_again = set(artifacts)
        kept = {artifact: reason for artifact, reason in self._unread_artifacts.items() if artifact not in read_again}
        results = self.model_copy(update=dict(fields))
        results._unread_artifacts = {**kept, **unread}  # ruff: ignore[private-member-access]
        return results

    def artifact_link(self, artifact: RunArtifact) -> RunArtifactLink | None:
        """The link `artifact` was handed back by, or `None` when the read carried it inline or did not write it."""
        if self.artifact_links is None:
            return None
        return self.artifact_links.get(artifact)

    def carries(self, artifact: RunArtifact) -> bool:
        """Whether the results body carried `artifact` at all, whatever its value.

        `False` means the read did not ask for it (a selection that left it out), so its field reads
        `None` without saying anything about the run. `True` with a `None` value means the artifact
        was asked for and the platform relayed `null`: it was never written, unless `artifact_link(artifact)`
        is set, which says it was handed back by reference on a read with `follow_artifact_links=False`.
        Always `True` on the blocking path, which answers for every field.
        """
        return all(field_name in self.model_fields_set for field_name in artifact.results_fields)


# ── Single-shot result lookup outcome (discriminated on `state`) ─────


class RunResultRunning(BaseModel):
    """HTTP 202 — the run is in-flight; poll again after `retry_after_seconds`."""

    state: Literal["running"] = "running"
    pipeline_run_id: str
    retry_after_seconds: int | None = None


class RunResultCompleted(BaseModel):
    """HTTP 200 — the run is `COMPLETED`; `result` carries the artifacts."""

    state: Literal["completed"] = "completed"
    pipeline_run_id: str
    result: RunResults


class RunResultFailed(BaseModel):
    """HTTP 409 — the run reached a terminal non-`COMPLETED` status.

    Built from the platform's `run.failed` problem document: `problem` is that problem as the platform
    answered it, `status` the terminal status its `run_status` parameter names (`FAILED` when it names none
    the SDK knows), `message` its `detail`, and `error` the run's own problem, which `run.failed` nests as
    `run_error` — the same object the status read serves as `RunRead.error`. `error` is `None` for a run
    that ended with no problem stored.
    """

    state: Literal["failed"] = "failed"
    pipeline_run_id: str
    status: RunStatus
    message: str
    problem: Problem
    error: LenientProblem = None


RunResultState: TypeAlias = Annotated[
    RunResultRunning | RunResultCompleted | RunResultFailed,
    Field(discriminator="state"),
]


# ── Polling options ─────────────────────────────────────────────────


@dataclass(frozen=True)
class PollInfo:
    """Progress info handed to a `WaitForResultOptions.on_poll` callback before each sleep."""

    attempt: int
    elapsed_seconds: float


#: How many polls `wait_for_result` makes for a completed result that does not yet say which of its values are stored
#: texts (`StoredTextLoadError` with the reason `concepts_missing`) before it raises that error: the runtime writes
#: `output_form` after `main_stuff`, so a read can land in between.
MAX_CONCEPTS_MISSING_POLLS = 5


@dataclass
class WaitForResultOptions:
    """Tuning for `wait_for_result`'s poll loop.

    The client is async-native: cancellation is via `asyncio.CancelledError`
    (the Python analog of mthds-js's `AbortSignal`), so there is no `signal`
    field — cancel the awaiting task instead.
    """

    interval_seconds: float = 2.0
    timeout_seconds: float = 1200.0
    #: Called before each sleep, so a caller can drive a spinner or a progress line.
    on_poll: Callable[[PollInfo], None] | None = None
    #: Called with the run's progress snapshot (`RunProgress`) each time the wait reads one fresher than the
    #: last it delivered, by `is_fresher_run_progress`, so a caller can show the run advancing. Given, the
    #: wait reads `GET /v1/runs/{id}/progress` on each poll that finds the run still running, after the
    #: results read and before `on_poll`, bounded by the time the wait has left; omitted, it never reads the
    #: progress. A progress read that fails skips that poll's snapshot and never fails the wait, whose truth
    #: is the results read; a server answering that it has no progress route is not asked again during the
    #: wait. It is not called once the results read finds the run ended, so a caller wanting the final
    #: snapshot calls `get_run_progress` once more, nor on `start_and_wait`'s blocking path, which has no
    #: run to read. The callback runs synchronously and its return value is ignored; an exception it raises
    #: propagates out of the wait, and the run keeps going on the server.
    on_progress: Callable[[RunProgress], None] | None = None
