"""`PipelexAPIClient` — the Python client for the Pipelex hosted API.

Built by inheritance on `mthds`'s protocol base (`MthdsAPIClient`): the protocol
routes (`models` / `version` reused as-is; `execute` / `start` / `validate` overridden),
the transport (`_send`, wrapped; `_url`), and the request-body builders are reused; this
client adds the Pipelex branding (env resolution, optional token, host-only base-URL
validation), the richer transport/error layer, the durable run lifecycle, the product
surface, and `health`.

This module holds construction, the `_send` override that every route sends through, which
maps a request that got no answer to `ApiUnreachableError`, the product-route helper
(`_request_product`), the `_parse_answer` override that reads every inherited route's answer as
this client reads its own, the `_raise_api_response_error` override that every `/v1` route raises
through, the `execute` override (a bare runner's blocking run, refused against the hosted API),
the `start` override (bare-runner 404 translation), the durable run lifecycle, the
`validate` override (markdown-render injection and the method selectors), the Pipelex product
surface (methods, organizations, billing, API keys, onboarding, storage, an organization's files, run records),
the model reference check, and the origin-level `health` probe.

Every call taking a method takes its tree the same way, in one of three forms: `files`, the MTHDS
standard's map of file entries, sent as given while its inline entries weigh 256 KiB or less and
otherwise with them by hash (`prepare_files_map`); `tree`, a tree listed from a directory or the
directory (or `.mthds` file) itself, which the client lists with `mthds`'s lister; and `contents`,
each file's bytes or text by tree path. The last two travel as `mthds`'s `prepare_files` decides:
inline when small or when the receiver keeps no blob store, otherwise by hash, after uploading the
blobs the receiver lacks (`_method_tree_files`).
"""

from __future__ import annotations

import asyncio
import functools
import json
import math
import os
import re
import secrets
import shutil
from collections.abc import Iterable, Mapping, Sequence
from contextlib import contextmanager, suppress
from contextvars import ContextVar
from enum import StrEnum
from pathlib import Path
from time import monotonic
from typing import TYPE_CHECKING, Any, Literal, NamedTuple, NoReturn, Protocol, TypeVar, cast
from urllib.parse import quote, urlencode, urlparse, urlsplit

import httpx
from mthds.method_tree.digest import sha256_hex, tree_files_from_contents
from mthds.method_tree.file_entry import BASE64_KEY, SHA256_KEY, Base64FileEntry, HashFileEntry, decode_canonical_base64
from mthds.method_tree.lister import list_method_tree
from mthds.method_tree.models import MethodTree, TreeFile, TreeLimits
from mthds.method_tree.tree_path import path_collisions, tree_path_violation
from mthds.protocol.exceptions import PipelineRequestError
from mthds.protocol.models import BlobRef, RunResultStart
from mthds.protocol.problem.answers import decode_json, read_problem_document
from mthds.protocol.problem.client_problems import make_client_problem
from mthds.protocol.problem.registry import CoreCode
from mthds.runners.api.client import DEFAULT_INLINE_TREE_MAX_BYTES, MthdsAPIClient
from mthds.runners.api.exceptions import BlobUploadError as _MthdsBlobUploadError
from mthds.runners.api.exceptions import ClientNotConfiguredError
from mthds.runners.api.exceptions import RunStillRunningError as _MthdsRunStillRunningError
from mthds.runners.api.problem import lower_case_headers
from pydantic import Field, TypeAdapter, ValidationError
from pydantic_core import InitErrorDetails, PydanticSerializationError, to_json, to_jsonable_python
from typing_extensions import override

from pipelex_sdk._answer_json import decode_json_as_written, dumps_as_javascript
from pipelex_sdk._refused_members import describe_refusal
from pipelex_sdk._url_origin import DEFAULT_PORTS
from pipelex_sdk.answer_reading import outcome_unknown_problem, read_hosted_answer, run_id_named_by
from pipelex_sdk.artifact_models import (
    STORED_TEXT_CONCEPTS_MISSING,
    BulkResolvedStorageUrls,
    DownloadArtifactsOptions,
    DownloadArtifactsResult,
    FetchArtifactOptions,
    ResolvedArtifact,
)
from pipelex_sdk.artifacts import (
    CONCEPT_ARTIFACTS,
    ArtifactStream,
    carries_concept_artifacts,
    holds_artifact_links,
    may_hold_stored_texts,
    with_concept_artifacts,
)
from pipelex_sdk.artifacts import download_artifacts as _download_artifacts_impl
from pipelex_sdk.artifacts import fetch_artifact as _fetch_artifact_impl
from pipelex_sdk.artifacts import fetch_run_artifact as _fetch_run_artifact_impl
from pipelex_sdk.artifacts import follow_artifact_links as _follow_artifact_links_impl
from pipelex_sdk.artifacts import load_stored_texts as _load_stored_texts_impl
from pipelex_sdk.artifacts import resolve_artifacts as _resolve_artifacts_impl
from pipelex_sdk.crate_models import (
    CodegenRequest,
    CodegenResponse,
    CodegenResponseAdapter,
    CrateToolingRequest,
    PipeIORequest,
    PipeIOResponse,
    PipeIOResponseAdapter,
    ResolveRequest,
    ResolveResponse,
    ResolveResponseAdapter,
)
from pipelex_sdk.errors import (
    ABORT_TIMEOUT_CODE,
    ApiResponseError,
    ApiUnreachableError,
    ExecuteUnsupportedError,
    MethodFileTransferError,
    MethodFileTransferOperation,
    MethodFileTransferReason,
    MissingMainStuffError,
    PagingNotTerminatingError,
    PipelexRequestError,
    RequestArgumentError,
    RunFailedError,
    RunLifecycleUnavailableError,
    RunStillRunningError,
    RunTimeoutError,
    StoredTextLoadError,
    argument_invalid_problem,
    method_file_transfer_reason_of_status,
    nested_run_error,
    response_unreadable_problem,
)
from pipelex_sdk.execute_result import PipelexExecuteResult, results_from_execute
from pipelex_sdk.method_fixed_input_models import FixedInputValue, MethodFixedInputs
from pipelex_sdk.method_layout_models import MethodLayout, MethodLayoutList
from pipelex_sdk.method_showcase_models import (
    MethodShowcaseDetail,
    MethodShowcaseFreezeResult,
    MethodShowcaseFreezeResultAdapter,
    MethodShowcaseList,
)
from pipelex_sdk.model_reference_models import ModelCheckCategory, ModelReferenceVerdict, ModelReferenceVerdictAdapter
from pipelex_sdk.prepare_inputs import PreparedInputs
from pipelex_sdk.prepare_inputs import prepare_inputs as _prepare_inputs_impl
from pipelex_sdk.product_models import (
    BillingPortalResponse,
    BrandingKit,
    BrandingKitDeletion,
    BrandingKitList,
    ChangePlanResponse,
    CheckoutResponse,
    DocumentTemplate,
    DocumentTemplateDeletion,
    DocumentTemplateList,
    DraftFileFromFileResult,
    FileArchive,
    FileDetail,
    FileLinksResult,
    FileLinkTarget,
    FilePage,
    FileRecord,
    FileRecordList,
    FileSummary,
    InvoiceView,
    Membership,
    MembershipsResponse,
    MethodAppDesignExport,
    MethodAppDesignExportAdapter,
    MethodBrandingKit,
    MethodCategoryList,
    MethodCopyResultAdapter,
    MethodData,
    MethodDeletionAccepted,
    MethodDetail,
    MethodExample,
    MethodExampleAssistantSaveResultAdapter,
    MethodExampleLatestRunResultAdapter,
    MethodExamplePage,
    MethodPage,
    MethodPublishResultAdapter,
    MethodSummary,
    MethodTemplate,
    MethodTemplatePage,
    MethodVersion,
    MethodVersionPage,
    OrganizationBranding,
    PipelexApiKeyCreated,
    PipelexApiKeyList,
    PlanView,
    PublicMethodDetail,
    ResolvedStorageUrl,
    RunCharges,
    RunChargesResponse,
    RunDetail,
    RunFilesPage,
    RunHistoryItem,
    RunListInclude,
    RunPage,
    SavedMethodFile,
    SubscriptionResponse,
    UploadGrant,
    UploadGrantInput,
    UserProfile,
    read_method,
)
from pipelex_sdk.runs import (
    MAX_CONCEPTS_MISSING_POLLS,
    PipelexRunResultStart,
    PollInfo,
    RunArtifact,
    RunArtifactLink,
    RunProgress,
    RunRead,
    RunResultCompleted,
    RunResultFailed,
    RunResultRunning,
    RunResults,
    RunStatus,
    WaitForResultOptions,
    is_fresher_run_progress,
)
from pipelex_sdk.tree_screen import PreparedFiles, naming_withheld, screen_contents, screen_tree
from pipelex_sdk.upload import UploadKindOptions, UploadRecord, UploadSource, workspace_id_fault
from pipelex_sdk.upload import upload_file as _upload_file_impl
from pipelex_sdk.user_agent import AppInfo, build_user_agent
from pipelex_sdk.validation_models import PipelexValidationResultAdapter
from pipelex_sdk.webhooks import WebhookDeliveryDetail, WebhookDeliveryList, WebhookReplayAccepted, WebhookSecret
from pipelex_sdk.withheld_files import name_withheld

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Awaitable, Callable, Generator
    from contextlib import AbstractAsyncContextManager

    from mthds.method_tree.file_entry import FileEntry, MethodFiles
    from mthds.protocol.models import ModelCategory, ModelDeck, VersionInfo
    from mthds.protocol.pipe_output import VariableMultiplicity
    from mthds.protocol.pipeline_inputs import PipelineInputs
    from mthds.protocol.problem.models import Problem
    from mthds.protocol.stuff import StuffType
    from mthds.protocol.working_memory import WorkingMemoryAbstract

    from pipelex_sdk.method_layout_models import MethodLayoutInput
    from pipelex_sdk.product_models import (
        BrandingKitCreate,
        BrandingKitUpdate,
        DocumentTemplateCreate,
        DocumentTemplateUpdate,
        FileKind,
        MethodCopyResult,
        MethodDraftInput,
        MethodExampleAssistantSaveResult,
        MethodExampleLatestRunResult,
        MethodPublishResult,
        MethodWriteInput,
        OnboardingSubmission,
        OrganizationBrandingUpdate,
        UpdateRunInput,
        UploadKind,
    )
    from pipelex_sdk.runs import RunResultState
    from pipelex_sdk.secret_guard import SecretFinding
    from pipelex_sdk.validation_models import PipelexValidationResult

# The client composes every endpoint from one origin (PIPELEX_BASE_URL): `{base}/v1/{endpoint}`.
# The same paths are served by the Pipelex Hosted API (api.pipelex.com) and by a bare
# OSS pipelex-api runner (localhost:8081) — the protocol surface is identical; only the
# hosted extensions (e.g. run polling) differ, detectable via GET /v1/version.
_API_PREFIX = "v1"
_RUNS = "runs"
_FILES = "files"

#: Hosted default — the client composes every endpoint as `{base}/v1/{endpoint}`.
DEFAULT_API_BASE_URL = "https://api.pipelex.com"

_POLL_REQUEST_TIMEOUT_SECONDS = 30.0  # single status/result/product GETs; the hosted gateway caps responses at ~30s.

# A runaway backstop for every paged-list iterator, set far beyond any real catalog — never a
# coverage cap. Reaching it means the server kept minting cursors, which is a fault to raise on,
# not a limit to truncate at. It is what bounds a cursor that CYCLES (`c1 -> c2 -> c1`) over
# non-empty pages: no iterator's adjacent-cursor check sees a non-adjacent repeat.
_MAX_LIST_PAGES: int = 10_000
_DEFAULT_DEGRADED_RETRY_SECONDS = 5  # matches the platform's `_DEGRADE_RETRY_AFTER_SECONDS`.

# How much of a body that is no problem document an error's message quotes; `response_body` keeps it
# whole. The same limit as the `mthds` base, so a refusal reads the same from either client.
_REASON_BODY_LIMIT = 500
#: What the stored-text load reads: the main stuff, and the artifacts telling its texts by concept.
_LOAD_ARTIFACTS: tuple[RunArtifact, ...] = (RunArtifact.MAIN_STUFF, *CONCEPT_ARTIFACTS)

# The time limit of the one request an inherited route sends, when this client's override of that route
# gives it another than the base's blocking-execute ceiling (`version`, `start`). The base builds and
# sends the request itself, through `_send`, which reads this; a context variable keeps the choice to
# the task that made it, so two calls in flight on one client never see each other's.
_REQUEST_TIMEOUT_OVERRIDE: ContextVar[float | None] = ContextVar("_REQUEST_TIMEOUT_OVERRIDE", default=None)

# Whether the request in flight may create a run: `start`, `execute` and the blocking path's lift of an
# execute set it (`_creating_run`), and `_send`, `_raise_v1_refusal`, `_api_response_error` and `_unreadable_answer` read it when
# they build an error, so that its problem says whether the run may have started (`client.outcome_unknown`,
# whose `retry` is `outcome_unknown`).
# The inherited routes build their requests and their errors deep inside the base, which is why the choice
# travels as a context variable, kept to the task that made it as the time limit above is.
_MAY_START_RUN: ContextVar[bool] = ContextVar("_MAY_START_RUN", default=False)

# The idempotency key of the `start`, the `copy_method`, the `store_method_layout`, the `set_method_layouts_off`, the
# `freeze_method_showcase`, the `withdraw_method_showcase`, the `rotate_webhook_secret`, the
# `replay_run_webhook_delivery`, the `create_branding_kit`, the `delete_branding_kit`, the `add_branding_template`, the
# `delete_branding_template`, the `fix_method_input` or the `unfix_method_input` in flight, which
# `_send` sends as the `Idempotency-Key` header. The base builds the
# start's request deep inside its own `start`, so the key travels as a context variable, kept to the task that set it
# as the time limit above is, and set only around the one request each of those methods sends.
_IDEMPOTENCY_KEY: ContextVar[str | None] = ContextVar("_IDEMPOTENCY_KEY", default=None)

# The named arguments of the `execute` or `start` in flight that are no run source, its `callback_urls` and its
# `workspace_id`, each only when given, which the `_request` override adds to the run's body. They do not ride
# `extra`, which the base counts towards its "something to run" precondition, neither naming a run: a run naming
# them and nothing to run is refused by that precondition as one naming nothing, as `@pipelex/sdk` refuses it. The
# base builds the run's body deep inside its own route, so they travel as a context variable, kept to the task that
# set it and set only around the one request the route sends, as the key above is.
_RUN_BODY_MEMBERS: ContextVar[dict[str, Any] | None] = ContextVar("_RUN_BODY_MEMBERS", default=None)

# The inherited routes whose body carries those members.
_RUN_ROUTES: frozenset[str] = frozenset({"execute", "start"})

# The request header the hosted API reads a request's idempotency key from.
_IDEMPOTENCY_KEY_HEADER = "Idempotency-Key"

# The longest idempotency key a request sends. It is room for any generated key, and keeps the hosted API's stored
# record of the key far inside its store's limit, which a longer key could exceed, so that the request would run
# without the protection the key was sent for. `@pipelex/sdk` holds keys to the same limit.
_MAX_IDEMPOTENCY_KEY_LENGTH = 255

# Visible ASCII, `!` to `~`: what a header value carries unchanged through every proxy and both SDKs'
# transports, where httpx refuses a character outside ASCII, fetch a line break, and a space at either end is
# trimmed on the way.
_VISIBLE_ASCII = re.compile(r"[\x21-\x7e]+")


@contextmanager
def _creating_run() -> Generator[None, None, None]:
    """Mark the requests sent in this block as ones that may create a run, for the errors they meet."""
    token = _MAY_START_RUN.set(True)
    try:
        yield
    finally:
        _MAY_START_RUN.reset(token)


@contextmanager
def _sending_members(body_members: dict[str, Any]) -> Generator[None, None, None]:
    """Have the run route sent in this block carry `body_members` in its body (`_RUN_BODY_MEMBERS`)."""
    token = _RUN_BODY_MEMBERS.set(body_members)
    try:
        yield
    finally:
        _RUN_BODY_MEMBERS.reset(token)


@contextmanager
def _files_map_prepared() -> Generator[None, None, None]:
    """Have the run route sent in this block send its `files` map as it stands (`_FILES_MAP_PREPARED`)."""
    token = _FILES_MAP_PREPARED.set(True)
    try:
        yield
    finally:
        _FILES_MAP_PREPARED.reset(token)


class _ExecuteAcceptance(RunResultStart):
    """What an `execute` `202` must carry to be a run the caller can follow: the protocol's acknowledgement
    with a run id that is not empty. Its extensions are not read, since the `RunStillRunningError` it becomes
    carries only the id, so a malformed one never turns a run that is going into an answer the SDK cannot
    read; `@pipelex/sdk`'s `throwIfExecuteDegraded` checks the same member and no other.
    """

    pipeline_run_id: str = Field(min_length=1)


class _AnswerSeen:
    """The answer `_send` last received while an inherited protocol route ran, which that route then parses."""

    __slots__ = ("response",)

    def __init__(self) -> None:
        self.response: httpx.Response | None = None


# Where `_send` records the answer an inherited route (`execute`, `start`, `models`, `version`) receives:
# the base parses that answer itself, so this client keeps it to report one the base cannot read
# (`_reading_inherited_answer`). A context variable keeps the record to the task that asked, as above.
_INHERITED_ANSWER: ContextVar[_AnswerSeen | None] = ContextVar("_INHERITED_ANSWER", default=None)

# The endpoint whose answer holds signed links, the upload target of every blob it names, which an error
# reports redacted (`_carries_links`).
_MISSING_BLOBS = "blobs/missing"

# The `read_scope` of the crate request whose tree the base is preparing, which the `_request` override
# asks `POST /v1/blobs/missing` under, so the blobs are uploaded into the store the request's hash entries
# are read from. A context variable, as above, because the base asks the route with no scope of its own.
_TREE_READ_SCOPE: ContextVar[str | None] = ContextVar("_TREE_READ_SCOPE", default=None)

# The version handshake `_method_tree_files` took for the tree it is preparing, which the `version` override
# answers the base's own handshake with while the base prepares that tree, so a tree past the inline threshold
# costs one handshake, not two. A context variable, as above, because the base asks `version()` itself.
_TREE_HANDSHAKE: ContextVar[VersionInfo | None] = ContextVar("_TREE_HANDSHAKE", default=None)

# Set while `start_and_wait` hands the `files` map it prepared to `start` or `execute`, so that map is sent as
# it stands rather than weighed and prepared again: no second handshake goes out once `on_starting` has fired.
_FILES_MAP_PREPARED: ContextVar[bool] = ContextVar("_FILES_MAP_PREPARED", default=False)

# What a failed upload of a tree's file prevented, as its error says it: a save's, a run's, and a crate
# request's or a validation's.
_METHOD_NOT_SAVED = "the method was not saved"
_RUN_NOT_STARTED = "the run was not started"
_REQUEST_NOT_SENT = "the request was not sent"
_NOTHING_SENT = "nothing was sent"

# What stands in for a signed link in an error: its query is a bearer credential, valid until it expires.
_REDACTED = "[redacted]"

# The query of a link in text that is not JSON, or in a member other than `url`: everything from `?` to the
# next space or quote, dropped with its signature, as `@pipelex/sdk`'s `redactSignedLinks` drops it.
_LINK_QUERY = re.compile(r"(\bhttps?://[^\s\"'<>?#]*)\?[^\s\"'<>]*", re.IGNORECASE)

# What reads a 2xx answer into the type a route returns: a model's `model_validate`, an adapter's
# `validate_python`, or a function of the route's own.
_AnswerT = TypeVar("_AnswerT")

# The answers this client reads that are not objects of a model of its own: the liveness probe's
# free-form object, and the plans and invoices the billing routes list.
_HEALTH_ANSWER_ADAPTER: TypeAdapter[dict[str, Any]] = TypeAdapter(dict[str, Any])
_PLAN_LIST_ADAPTER: TypeAdapter[list[PlanView]] = TypeAdapter(list[PlanView])
_INVOICE_LIST_ADAPTER: TypeAdapter[list[InvoiceView]] = TypeAdapter(list[InvoiceView])
#: The most runs `POST /v1/billing/run-charges` reads in one request; `read_run_charges` sends larger sets in batches.
RUN_CHARGES_BATCH_SIZE = 100

# The pydantic error types with which a reader refuses, at the root of the body, JSON that is not an object
# where its route answers one: a model's `model_type`, the liveness probe's free-form object's `dict_type`, and
# a discriminated union's `model_attributes_type` (`validate`, `pipe_io`, `publish_method` and the like). A
# list route's root refusal, `list_type`, is not among them, since an object is no more its answer than `null`.
_NOT_AN_OBJECT_ERROR_TYPES = frozenset({"model_type", "dict_type", "model_attributes_type"})


def _no_answer(_answer: object) -> None:
    """Take the JSON body of a route that answers no content, which nothing reads: decoding it is the check."""


def _refuses_a_non_object(failure: ValidationError) -> bool:
    """Whether a reader refused the body at its root for not being an object, where its route answers one.

    Such a refusal is an error located at the root, `loc == ()`, of one of `_NOT_AN_OBJECT_ERROR_TYPES`.
    An object of the wrong shape is refused below the root, or at it with another type (a discriminated
    union's `union_tag_not_found`), so it is not one.
    """
    return any(error["loc"] == () and error["type"] in _NOT_AN_OBJECT_ERROR_TYPES for error in failure.errors(include_url=False))


def _raise_with_cause_alone(error: BaseException, *, cause: BaseException | None) -> NoReturn:
    """Raise `error` with `cause` as its cause and no context, so nothing else it replaces travels with it.

    Raised while another exception is handled, an exception takes that one as its `__context__`, even
    `from None`, which only hides it from a traceback. An answer carrying signed links fails to parse
    with errors that hold it (a pydantic `ValidationError` holds and prints the values it refused, a
    `JSONDecodeError` the whole document), so the error raised in its stead reaches none of them: the
    context is cleared as it propagates, and the cause is only ever a redacted copy.
    """
    error.__cause__ = cause
    try:
        raise error
    finally:
        error.__context__ = None


def _validation_error_without_links(failure: json.JSONDecodeError | UnicodeDecodeError | ValidationError) -> ValidationError | None:
    """A copy of a pydantic refusal of an answer carrying signed links, every link in its values redacted, to chain in its stead.

    The copy keeps each error's type, location and context, so a caller reading which member was
    refused reads it as before, while each refused value has its `url` members and its links' queries
    redacted. A body that is not UTF-8 or not JSON has no such copy: its failure holds the raw body.
    Neither has a refusal that holds a validator's own exception, whose message may quote anything, or
    one of a validator's own error types, which pydantic cannot rebuild by name.
    """
    if not isinstance(failure, ValidationError):
        return None
    details: list[InitErrorDetails] = []
    for error in failure.errors(include_url=False):
        context = error.get("ctx")
        if context is not None and "error" in context:
            return None
        detail: InitErrorDetails = {"type": error["type"], "loc": error["loc"], "input": _with_links_redacted(error["input"])}
        if context is not None:
            detail["ctx"] = context
        details.append(detail)
    try:
        return ValidationError.from_exception_data(failure.title, details)
    except KeyError:
        # "Invalid error type": a validator's own `PydanticCustomError`, known by no name pydantic holds.
        return None


def _redact_signed_links(text: str) -> str:
    """`text` with every signed link redacted, `@pipelex/sdk`'s `redactSignedLinks`.

    A JSON body has every `url` member replaced, at any depth, and is written back compactly; then, in
    any text, the query of every `http(s)` link is replaced, which catches a link in another member or
    in a body that is not JSON. A link's query is a bearer credential, so no error carries one.
    """
    redacted = text
    with suppress(json.JSONDecodeError, RecursionError):
        # Not JSON, or nested too deep to walk: the link pattern below still finds every query.
        redacted = json.dumps(_with_links_redacted(json.loads(text)), separators=(",", ":"), ensure_ascii=False)
    return _LINK_QUERY.sub(rf"\1?{_REDACTED}", redacted)


def _with_links_redacted(value: object) -> object:
    """A decoded JSON value with every `url` member of every object in it replaced, and every link's query in every string."""
    if isinstance(value, dict):
        members = cast("dict[str, object]", value)
        return {key: _REDACTED if key == "url" else _with_links_redacted(member) for key, member in members.items()}
    if isinstance(value, list):
        return [_with_links_redacted(item) for item in cast("list[object]", value)]
    if isinstance(value, str):
        return _LINK_QUERY.sub(rf"\1?{_REDACTED}", value)
    return value


_PIPELEX_API_KEY_ENV = "PIPELEX_API_KEY"
_PIPELEX_BASE_URL_ENV = "PIPELEX_BASE_URL"

# `VersionInfo.implementation` of the bare open-source runner, which runs a method through the blocking `execute`:
# `start_and_wait` sends it there without trying the durable start.
_BARE_RUNNER_IMPLEMENTATION = "pipelex-api"

# `VersionInfo.implementation` of the Pipelex Hosted API, which runs a method only through the durable run lifecycle.
# Only a handshake naming it confirms a hosted target: `execute` refuses there, and `start_and_wait` never falls back to
# the blocking execute there.
_HOSTED_IMPLEMENTATION = "pipelex-hosted"

# The capability the hosted API names when it declines the blocking `POST /v1/execute` with a `501`.
_SYNCHRONOUS_EXECUTION_CAPABILITY = "synchronous execution"

# The capability an open-source runner names when it declines `POST /v1/start` with a `501`: its orchestration runs a
# method only while the caller waits, through the blocking execute.
_ASYNCHRONOUS_EXECUTION_CAPABILITY = "asynchronous execution"


class _RunTarget(StrEnum):
    """What a readable `/v1/version` handshake says the target is: the Pipelex Hosted API, a bare `pipelex-api`
    runner, or another runner, one naming another implementation or none, which `start_and_wait` tries the durable
    start on first.
    """

    HOSTED = "hosted"
    BARE_RUNNER = "bare_runner"
    OTHER = "other"


class _ExecuteCaller(StrEnum):
    """Who sends the blocking execute, which decides what its refusal tells the caller (`_execute_refusal_message`):
    `execute`, `start_and_wait` after the durable start was declined, or `start_and_wait` on a bare runner.
    """

    EXECUTE = "execute"
    FALLBACK = "fallback"
    BARE_RUNNER = "bare_runner"


# `validate` always asks the Pipelex API for the Markdown view so both a valid result and a
# produced validation-error verdict carry `rendered_markdown`; callers may add more tokens.
_VALIDATE_MARKDOWN_RENDER_FORMAT = "markdown"

# The PIPELEX API's own run args — the layer-2 extensions the RUNNER reads itself: `method_ref`,
# a run source in its own right, and `callback_urls`, the webhooks to call once the run has ended,
# which is no run source. Named parameters here. `method_ref` travels to the base client through its
# generic `extra` passthrough exactly like the hosted args below; `callback_urls` does not, since the
# base counts every key of `extra` as something to run, and is added to the run's body by the
# `_request` override instead (`_RUN_BODY_MEMBERS`). Both are reserved on `extra` for the same reason:
# a smuggled copy would arrive by a second path with different validation, bypassing the
# selector-exclusivity checks, or counting webhooks as a run source. `mthds_contents`, the inline bundles the protocol carried before it
# sent a method as its `files` tree, is no longer named: a caller that still needs it while the
# Pipelex API reads it sends it through `extra`, as any extension this client does not know.
_PIPELEX_API_RUN_ARGS: frozenset[str] = frozenset({"method_ref", "callback_urls"})

# The HOSTED API's own run args — the layer-3 extensions this client names itself, on top of
# the MTHDS Protocol's basic run args. They are named parameters here and travel to the base
# client through its generic `extra` passthrough, which is exactly the layering: the protocol
# client merges them into the body without knowing what they mean. `workspace_id`, which is no run
# source, is the exception, and is added to the run's body as `callback_urls` is.
#
# Reserved on `extra` for the same reason the protocol args are: one argument must not arrive
# by two paths with different validation. The guard is deliberately PER LAYER — it lives here
# and must never be pushed down into `mthds`, because a protocol client talking to another
# vendor's server has no business rejecting that vendor's arguments. This is the layered
# extension policy: a hosted client types its own platform's arguments and guards them per layer.
_HOSTED_RUN_ARGS: frozenset[str] = frozenset({"method_id", "workspace_id"})

# Every request arg this client names itself and therefore guards on `extra` — the union of
# the layer-2 and layer-3 sets above.
_RESERVED_RUN_ARGS: frozenset[str] = _PIPELEX_API_RUN_ARGS | _HOSTED_RUN_ARGS

# `method_ref` resolution can make the server CLONE a repository before it answers, and the
# server-side clone timeout runs well past the 30s management budget on a cold cache — an
# abort there would report a healthy, still-cloning server as unreachable. So a
# `method_ref`-carrying crate request gets this internal fetch-sized budget instead of
# `_POLL_REQUEST_TIMEOUT_SECONDS` (no new caller-facing parameter, and inert behind the
# hosted gateway's own cap). The run routes and `validate` need no such override: the
# blocking `execute`, `validate` and a `method_ref` start take the whole
# `request_timeout_seconds` (20 min by default), which clears any clone. Mirrors the JS SDK's `METHOD_REF_FETCH_TIMEOUT_MS`.
_METHOD_REF_FETCH_TIMEOUT_SECONDS = 180.0


class PipelexAPIClient(MthdsAPIClient):
    """Client for the Pipelex hosted API — and any MTHDS-compliant runner.

    One base URL (`PIPELEX_BASE_URL`); every endpoint is `<base>/v1/<endpoint>`:
    - **protocol** (`execute` / `start` / `validate` / `models` / `version`) — inherited
      from `MthdsAPIClient`; works against any MTHDS-compliant runner, hosted or bare.
    - **run lifecycle** (`get_run_status` / `get_run_progress` / `get_run_result` /
      `wait_for_result`) — the durable polling extension (added in Phase 2).
    - **product** (`/v1/me`, `/v1/methods`, `/v1/billing/*`, …) — the hosted product
      surface (added in Phase 3), reached through `_request_product` so callers branch
      on the problem's code (`ApiResponseError.problem.code`), not the HTTP status. The two list routes
      are paged: `list_methods` / `list_runs` answer one `{items, next_cursor}` page, and
      `iterate_methods` / `iterate_runs` follow the cursors for the whole catalog.

    Every `/v1` route — protocol, lifecycle and product — raises this SDK's `ApiResponseError`
    on a non-2xx answer, its `problem` being the problem document the server answered: its reason,
    its next step and, for a refused run, the faults naming the failing pipe as its `errors`.
    Every route, `health` included, raises `ApiUnreachableError` when no answer came back at all
    (a DNS failure, a refused connection, a TLS failure, a timeout), never httpx's own exception.

    Construction is Pipelex-only — it never reads the `mthds` resolver (`MTHDS_API_KEY` /
    `MTHDS_BASE_URL`, `~/.mthds/config`), whose values are a credential pair for whatever
    runner the vendor-neutral `mthds` tooling targets, not for this client. The API key
    resolves from the `api_key` argument, then `PIPELEX_API_KEY`, then anonymous; the token
    is optional — anonymous access works against the protocol routes, while product routes
    return `401`. The base URL resolves from the `base_url` argument, then
    `PIPELEX_BASE_URL`, then the hosted default (`https://api.pipelex.com`). Both chains
    match the JS SDK exactly. The base URL is validated host-only (no
    path/query/fragment/credentials; http/https only), and one httpx cannot make a URL of is refused
    too, as `@pipelex/sdk`'s URL parser refuses it. `request_timeout_seconds` (default 20 min)
    is the time limit of the routes that can take long: the blocking `execute`, `validate`,
    `models`, and a `start` carrying the method's tree, or a bundle riding `extra`
    (`mthds_contents` or `bundle_b64`), or a `method_ref`. `version` and any other `start`
    answer fast, so they take it capped at the 30-second poll budget, the hosted gateway's own
    cut-off.
    `app_info` (an `AppInfo`) puts the integrator's own name before this SDK's tokens in the
    `User-Agent` every request carries (see `pipelex_sdk.user_agent`).
    """

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        request_timeout_seconds: float | None = None,
        app_info: AppInfo | None = None,
    ) -> None:
        # Pipelex-only resolution — this SDK never reads the mthds resolver (`MTHDS_*`
        # env vars, `~/.mthds/config`). That config stores a (base_url, api_key) pair for
        # whatever runner the vendor-neutral mthds tooling targets; borrowing its key while
        # ignoring its URL would send a credential configured for another runner to
        # api.pipelex.com. So the api_key resolves arg > `PIPELEX_API_KEY` > anonymous,
        # matching the JS SDK's `options.apiKey ?? process.env.PIPELEX_API_KEY`.
        #
        # DO NOT collapse the argument layer into `api_key or os.environ.get(...)`:
        # `or` treats "" as falsy and would fall through, silently discarding an explicit
        # anonymous request (`api_key=""`) and reaching for a configured env key instead.
        # We test `is not None` (presence, not truthiness) precisely to honor the empty
        # string, matching the JS SDK's `??` chain. The env layer needs no such care —
        # its fallthrough target IS anonymous ("").
        self.api_key: str
        if api_key is not None:
            self.api_key = api_key
        else:
            self.api_key = os.environ.get(_PIPELEX_API_KEY_ENV, "")

        # The base_url chain is presence-semantics too (`is not None` at the argument AND
        # env layers), matching the JS SDK's `??` chain: an explicit empty string — an
        # `base_url=""` argument or a set-but-empty `PIPELEX_BASE_URL` (e.g. an unfilled CI
        # secret) — must reach the host-only validator below and fail fast, NOT silently
        # fall through to the hosted default and send the configured API key there.
        resolved_base_url: str
        if base_url is not None:
            resolved_base_url = base_url
        else:
            env_base_url = os.environ.get(_PIPELEX_BASE_URL_ENV)
            resolved_base_url = env_base_url if env_base_url is not None else DEFAULT_API_BASE_URL
        normalized_base_url = resolved_base_url.rstrip("/")
        # The base URL must be host-only: a path-prefixed value (e.g. `.../v1`) would
        # compose as `/v1/v1/...` and fail with a misleading endpoint error instead of a
        # clear base-URL one. Trailing slashes are stripped first; any remaining
        # path/query/fragment/credentials is rejected. The refusal never quotes the value whole:
        # what the rule refuses is where a secret travels (a password, a token in a query), so it
        # names those parts without their text, word for word as `@pipelex/sdk` does. Its problem is
        # `client.not_configured`: the value typically comes from PIPELEX_BASE_URL, the environment.
        if not _is_valid_base_url(normalized_base_url):
            msg = (
                f"Invalid API base URL {_describe_refused_base_url(normalized_base_url)}: it must be host-only "
                "(http/https, no path, query, fragment, or credentials). "
                "Endpoints compose as {base}/v1/{endpoint}."
            )
            raise RequestArgumentError(msg, problem=make_client_problem(CoreCode.CLIENT_NOT_CONFIGURED, params={"setting": "base_url"}))
        self.base_url: str = normalized_base_url
        #: Origin root derived from the base URL — `/health` lives here, not under `/v1`.
        self.origin_url: str = _origin_of(normalized_base_url)
        #: The time limit of the routes that can take long: the blocking `execute`, `validate`,
        #: `models`, and a `start` carrying a bundle or a `method_ref`. `version` and any other
        #: `start` take it capped at `_POLL_REQUEST_TIMEOUT_SECONDS`. The default is the base's
        #: `_DEFAULT_REQUEST_TIMEOUT_SECONDS` ClassVar (20 min, the runner's blocking-execute
        #: ceiling — part of the documented protected extension surface). The SDK's own poll and
        #: product GETs pass `_POLL_REQUEST_TIMEOUT_SECONDS` instead. The base's setter refuses a limit that
        #: is not a finite number of seconds, never negative, which this client raises again as its own
        #: refusal of the argument.
        try:
            self.request_timeout_seconds = request_timeout_seconds if request_timeout_seconds is not None else self._DEFAULT_REQUEST_TIMEOUT_SECONDS
        except ClientNotConfiguredError as exc:
            raise RequestArgumentError(_message_of(exc), problem=exc.problem) from exc
        #: The integrator's own name, placed before this SDK's tokens in the `User-Agent`.
        # Since `mthds` 0.16.0 the base declares `app_info` as its own `AppInfo`, which it only ever
        # writes (in `init_user_agent`, never called here). This SDK keeps its own model and builder
        # until it adopts the base's `user_agent_sdk_tokens` seam, so the narrow ignore covers that one divergence.
        self.app_info: AppInfo | None = app_info  # type: ignore[assignment]
        #: The `User-Agent` sent on every request (spec: `conformance/specs/client-identification.md`,
        #: in the `conformance` repository), built once here so an over-long header fails at
        #: construction, not on the first call.
        self.user_agent: str = build_user_agent(app_info)
        self.client: httpx.AsyncClient | None = None
        #: What the last readable `/v1/version` handshake said the target is, kept for the client's lifetime. A
        #: handshake that got no answer, or an answer that is no usable version, is not kept, so the next call asks
        #: again.
        self._run_target: _RunTarget | None = None
        #: Set once a target not confirmed hosted answered the durable start with a missing-route `404`: `start_and_wait`
        #: then goes straight to the blocking execute. A `501` naming `asynchronous execution` does not set it, since
        #: an open runner resolves its orchestration per request. It is kept apart from `_run_target`, so it never
        #: opens `execute`'s guard.
        self._durable_start_declined: bool = False

    @override
    def start_client(self) -> PipelexAPIClient:
        """Initialize the HTTP client. The Authorization header is sent only when a key
        is configured — anonymous access (empty key) omits it, matching the JS SDK. The
        `User-Agent` is a default header of this one client, so every API request carries it;
        the object-store client of `artifacts` is separate and keeps httpx's own.
        """
        headers = {"User-Agent": self.user_agent}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        self.client = httpx.AsyncClient(headers=headers)
        return self

    # ── Transport (the inherited `_send`, mapped) and its extensions ──────

    @override
    async def _send(self, method: str, url: str, *, content: bytes | None, request_timeout: float) -> httpx.Response:
        """Issue one request, mapping a request that got no answer to `ApiUnreachableError` and an answer whose body
        could not be decoded to `ApiResponseError`.

        Overrides the protected transport seam of the `mthds` base, which every route sends through: the
        inherited protocol routes (`execute`, `start`, `validate`, `models`, `version`) as well as this
        client's run reads, product routes and `health`. So a DNS failure, a refused connection, a TLS
        failure or a timeout raises the same `ApiUnreachableError` whichever route met it, never httpx's own
        exception. Non-2xx interpretation stays the caller's: an answer is returned raw, whatever its status.

        Raises:
            ApiUnreachableError: No answer came back. `network_code` is `ABORT_TIMEOUT` when the request reached
                the server and the time limit ran out while it was sent or answered (`ReadTimeout`,
                `WriteTimeout`), which is what the `execute` override reads to tell the hosted gateway's
                cut-off. Any other failure carries the httpx exception's class name (`ConnectError`, …),
                a `ConnectTimeout` or a `PoolTimeout` included: neither sent the request, so neither can be
                the gateway's cut-off however long it took. Its problem says whether a run the request may
                create may have started (`client.outcome_unknown`).
            ApiResponseError: An answer came back and its body could not be decoded, such as a broken gzip
                stream: an answer the SDK cannot read, never an unreachable API, read as an answer with an
                empty body (`_undecodable_answer`), as `@pipelex/sdk` reads it.

        Inside `_reading_inherited_answer` it also records the answer, which the inherited route then
        parses, so that an answer that route cannot read is reported as every other route reports it. Inside
        `_creating_run`, the error says whether the run the request may create may have started. While `start`,
        `copy_method`, `store_method_layout`, `set_method_layouts_off`, `freeze_method_showcase`,
        `withdraw_method_showcase`, `rotate_webhook_secret`, `replay_run_webhook_delivery`, `create_branding_kit`,
        `delete_branding_kit`, `add_branding_template`, `delete_branding_template`, `fix_method_input` or
        `unfix_method_input` holds an idempotency key
        (`_IDEMPOTENCY_KEY`), the request carries it as the `Idempotency-Key` header.
        """
        timeout = _REQUEST_TIMEOUT_OVERRIDE.get()
        effective_timeout = request_timeout if timeout is None else timeout
        try:
            response = await self._send_and_read(
                method, url, content=content, request_timeout=effective_timeout, idempotency_key=_IDEMPOTENCY_KEY.get()
            )
        except (httpx.ReadTimeout, httpx.WriteTimeout) as exc:
            msg = f"Could not reach Pipelex API at {self.base_url} (timeout)"
            raise ApiUnreachableError(
                msg,
                api_url=self.base_url,
                network_code=ABORT_TIMEOUT_CODE,
                may_start_run=_MAY_START_RUN.get(),
                failure=exc,
                request_url=url,
                timeout_seconds=effective_timeout,
            ) from exc
        except httpx.TransportError as exc:
            network_code = type(exc).__name__
            msg = f"Could not reach Pipelex API at {self.base_url} ({network_code})"
            raise ApiUnreachableError(
                msg,
                api_url=self.base_url,
                network_code=network_code,
                may_start_run=_MAY_START_RUN.get(),
                failure=exc,
                request_url=url,
                timeout_seconds=effective_timeout,
            ) from exc
        seen = _INHERITED_ANSWER.get()
        if seen is not None:
            seen.response = response
        return response

    async def _send_and_read(
        self, method: str, url: str, *, content: bytes | None, request_timeout: float, idempotency_key: str | None
    ) -> httpx.Response:
        """Send one request with the headers the base's `_send` sets, plus the `Idempotency-Key` header when a request
        holds a key, and read its body whole.

        The base's `_send` reads the body inside httpx, so a body that cannot be decoded loses the answer it came
        with; this method streams the answer and reads its body itself, so that such a body is reported as the
        answer it is (`_undecodable_answer`), with its status and its headers. The headers are the base's
        (`Accept`, `User-Agent`, and `Content-Type` beside a body), plus the key the requests that carry one send,
        `start`'s, `copy_method`'s, `store_method_layout`'s, `set_method_layouts_off`'s, `freeze_method_showcase`'s,
        `withdraw_method_showcase`'s, `rotate_webhook_secret`'s, `replay_run_webhook_delivery`'s,
        `create_branding_kit`'s, `delete_branding_kit`'s, `add_branding_template`'s, `delete_branding_template`'s,
        `fix_method_input`'s and `unfix_method_input`'s:
        a unit test holds
        them to the ones the base's `_send` sends, so a header the base adds later fails that test rather than going
        missing here.

        Raises:
            ApiResponseError: The body arrived and could not be decoded.
        """
        if self.client is None:
            self.start_client()
        # `start_client` opens the client, as the base's `_send` relies on.
        http_client = cast("httpx.AsyncClient", self.client)
        headers = {"Accept": "application/json", "User-Agent": self.user_agent}
        if content is not None:
            headers["Content-Type"] = "application/json"
        if idempotency_key is not None:
            headers[_IDEMPOTENCY_KEY_HEADER] = idempotency_key
        request = http_client.build_request(method, url, content=content, headers=headers, timeout=request_timeout)
        response = await http_client.send(request, stream=True)
        try:
            await response.aread()
        except httpx.DecodingError as exc:
            raise self._undecodable_answer(method=method, url=url, response=response, failure=exc) from exc
        finally:
            await response.aclose()
        return response

    def _undecodable_answer(self, *, method: str, url: str, response: httpx.Response, failure: httpx.DecodingError) -> ApiResponseError:
        """The `ApiResponseError` of an answer whose body arrived and could not be decoded.

        It is the answer's status and headers, read as an answer with an empty body (`read_hosted_answer`), so a
        `2xx` is `client.response_unreadable` naming its status, or `client.outcome_unknown` on a request that may
        create a run, which the server accepted. The message names httpx's exception, `DecodingError`.
        """
        path = httpx.URL(url).path
        msg = f"API {method} {path} answered {response.status_code} with a body that could not be decoded ({type(failure).__name__})"
        return ApiResponseError(
            msg,
            api_url=self.base_url,
            status=response.status_code,
            status_text=response.reason_phrase,
            response_body="",
            headers=lower_case_headers(response.headers),
            request_url=url,
            may_start_run=_MAY_START_RUN.get(),
        )

    async def _request_product(
        self,
        method: str,
        endpoint: str,
        *,
        read: Callable[[Any], _AnswerT],
        body: object | None = None,
        request_timeout: float | None = None,
        carries_links: bool = False,
    ) -> _AnswerT:
        """Issue a Pipelex-product request (`/v1/me`, `/v1/methods`, `/v1/billing/*`, …)
        and read its JSON body with `read`, mapping a non-2xx response to the typed `ApiResponseError`
        so callers branch on the structured `code` discriminant, not the HTTP status.

        A 2xx answer `read` cannot take — a body that is not JSON, an empty one included, or not the
        object the route returns — raises the `ApiResponseError` `_unreadable_answer` builds (see
        `_read_answer`). Uses the management-call timeout, not the blocking ceiling;
        `request_timeout` overrides it for the crate calls whose `method_ref` closure
        the server may have to fetch first (see `_METHOD_REF_FETCH_TIMEOUT_SECONDS`).
        `carries_links` marks an answer holding signed links, which an error reports redacted.
        """
        response = await self._product_answer(method, endpoint, body=body, request_timeout=request_timeout)
        return self._read_v1_answer(read, method=method, endpoint=endpoint, response=response, carries_links=carries_links)

    async def _request_product_without_answer(self, method: str, endpoint: str, *, body: object | None = None) -> None:
        """Issue a Pipelex-product request whose route answers no content (`DELETE` of a key,
        onboarding, a run update), mapping a non-2xx response to the typed `ApiResponseError`.

        A 2xx with no body is the answer. A body the route does send must still be JSON, as
        `@pipelex/sdk` reads it: one that is not raises the `ApiResponseError` of an answer the SDK
        cannot read.
        """
        response = await self._product_answer(method, endpoint, body=body, request_timeout=None)
        if response.content:
            self._read_v1_answer(_no_answer, method=method, endpoint=endpoint, response=response)

    async def _product_answer(self, method: str, endpoint: str, *, body: object | None, request_timeout: float | None) -> httpx.Response:
        """Send a Pipelex-product request and return its 2xx answer, a non-2xx one raised as `ApiResponseError`."""
        content = _json_body(body) if body is not None else None
        effective_timeout = request_timeout if request_timeout is not None else _POLL_REQUEST_TIMEOUT_SECONDS
        response = await self._send(method, self._url(endpoint), content=content, request_timeout=effective_timeout)
        if not 200 <= response.status_code < 300:
            self._raise_v1_refusal(method=method, endpoint=endpoint, response=response)
        return response

    def _read_v1_answer(
        self, read: Callable[[Any], _AnswerT], *, method: str, endpoint: str, response: httpx.Response, carries_links: bool = False
    ) -> _AnswerT:
        """Read a `/v1` route's 2xx answer, `endpoint` being the endpoint below `/v1`, query included; see `_read_answer`."""
        return self._read_answer(
            read, method=method, path=f"/{_API_PREFIX}/{endpoint}", request_url=self._url(endpoint), response=response, carries_links=carries_links
        )

    def _read_answer(
        self,
        read: Callable[[Any], _AnswerT],
        *,
        method: str,
        path: str,
        request_url: str,
        response: httpx.Response,
        carries_links: bool = False,
    ) -> _AnswerT:
        """Read a 2xx answer's JSON body into the type its route returns — the one place a success body is
        parsed, but for the inherited protocol routes, which parse their own (`_reading_inherited_answer`).

        `read` is what takes the decoded body: a model's `model_validate`, an adapter's
        `validate_python`, or a function of the route's own, which may raise an error of its own that
        passes through. The body is decoded by the protocol's rules (`_decoded_answer`). A body that is
        not UTF-8 or not JSON, an empty one included, JSON the protocol refuses (nested deeper than its
        limit, or holding `NaN`, `Infinity` or a number past the range of a double), and JSON that `read`
        refuses with a pydantic `ValidationError`, are an answer the SDK cannot read, raised as the
        `ApiResponseError` `_unreadable_answer` builds, the parse failure as its `__cause__`.

        An answer that `carries_links` (a method's listing, whose every file holds a signed link) is
        reported with its links redacted, and the parse failure itself is chained neither as the cause
        nor as the context, since a pydantic `ValidationError` holds and prints the values it refused, a
        link among them, a `JSONDecodeError` holds the whole document, and a traceback prints the chain:
        the cause is a copy of a `ValidationError` with every link in its values redacted, and nothing
        for the other failures.

        Args:
            read: What turns the decoded body into the route's answer.
            method: The HTTP method of the request, for the message (`GET`).
            path: The path the message names (`/v1/me`, or `/health` at the origin).
            request_url: The URL the request was sent to.
            response: The API's 2xx answer.
            carries_links: Whether the answer holds signed links, which no error may carry.

        Raises:
            ApiResponseError: The answer cannot be read: `client.response_unreadable`, or `client.outcome_unknown`
                inside `_creating_run`.
        """
        decoded: Any = None
        try:
            decoded = _decoded_answer(response)
            return read(decoded)
        except (json.JSONDecodeError, UnicodeDecodeError, ValidationError) as exc:
            error = self._unreadable_answer(
                method=method,
                path=path,
                request_url=request_url,
                response=response,
                what=_what_could_not_be_read(exc, response=response, decoded=decoded),
                carries_links=carries_links,
            )
            if carries_links:
                _raise_with_cause_alone(error, cause=_validation_error_without_links(exc))
            raise error from exc

    @contextmanager
    def _reading_inherited_answer(self, *, method: str, endpoint: str) -> Generator[None, None, None]:
        """Run an inherited protocol route so that a 2xx answer it cannot read raises this SDK's
        `ApiResponseError`, as every other route's does.

        Parts of an inherited route parse the answer `_send` handed them outside `_parse_answer`, such as
        the `202` acknowledgement `_raise_if_execute_degraded` reads, with `_decoded_answer` and a
        pydantic model, so a body that is not UTF-8, not JSON or not the route's object raises a bare
        `UnicodeDecodeError`, `json.JSONDecodeError` or `ValidationError` there. Inside this block `_send`
        records the answer it receives, and such a
        failure met after a 2xx answer is raised again as the error `_unreadable_answer` builds, the
        parse failure as its `__cause__`. One met before any answer, while the base built the request
        from the caller's arguments, is the caller's and passes through untouched, as does one met after
        a non-2xx answer. A block nested in another shares its record, so a block around a route and
        the parse of its result that follows, as `_execute_blocking` lifts `execute`'s, reports a
        failure of either. A test that replaces `_send` with a mock records nothing, so it meets the
        bare failure: drive such a test through an `httpx.MockTransport` instead.

        Args:
            method: The HTTP method of the route's request, for the message (`POST`).
            endpoint: The endpoint below `/v1`, query included, exactly as the base sends it.
        """
        seen = _INHERITED_ANSWER.get() or _AnswerSeen()
        token = _INHERITED_ANSWER.set(seen)
        try:
            yield
        except (json.JSONDecodeError, UnicodeDecodeError, ValidationError) as exc:
            response = seen.response
            if response is None or not response.is_success:
                raise
            what = _what_could_not_be_read(exc, response=response)
            raise self._unreadable_answer(
                method=method, path=f"/{_API_PREFIX}/{endpoint}", request_url=self._url(endpoint), response=response, what=what
            ) from exc
        finally:
            _INHERITED_ANSWER.reset(token)

    def _unreadable_answer(
        self,
        *,
        method: str,
        path: str,
        request_url: str,
        response: httpx.Response,
        what: str,
        problem: Problem | None = None,
        carries_links: bool = False,
    ) -> ApiResponseError:
        """The `ApiResponseError` of a 2xx answer the SDK cannot read, `@pipelex/sdk`'s `unreadableAnswer`.

        Its message is `API <method> <path> answered <status> with <what>`, `what` naming the failure
        (`_what_could_not_be_read`, `_what_the_body_is`): a body that is not UTF-8, a body that is not
        JSON, an empty body where JSON was expected, a body that is not an object where the route answers
        one (`null`, a number, a string, a list), worded as `@pipelex/sdk` words it, or a body that is not
        the answer the route returns: an object of the wrong shape, or anything but a list where the route
        answers a list, such as a `blobs/missing` answer asking for a blob the request did not list. When the
        parse named the members it refused, `what` ends on a few of them in parentheses, each its path and what
        is wrong with it, never its value. It carries the answer's status, its raw text as `response_body`, its links redacted when it
        `carries_links`, its headers, and the `X-Request-ID` header as `request_id`. Its `problem` is
        `client.response_unreadable` naming the status, or `client.outcome_unknown` inside `_creating_run`,
        naming the run when the body names one, where the run may have started: the server accepted the
        request. A caller that has the standard's reading already passes it as `problem`. A caller that met
        a parse failure raises it `from` the failure, which becomes its `__cause__`, or, for an answer that
        carries links, with a redacted copy of it or none.
        """
        body = _redact_signed_links(response.text) if carries_links else response.text
        may_start_run = _MAY_START_RUN.get()
        return ApiResponseError(
            f"API {method} {path} answered {response.status_code} with {what}",
            api_url=self.base_url,
            status=response.status_code,
            status_text=response.reason_phrase,
            response_body=body,
            headers=lower_case_headers(response.headers),
            request_url=request_url,
            problem=problem
            or (
                outcome_unknown_problem(pipeline_run_id=run_id_named_by(body))
                if may_start_run
                else response_unreadable_problem(status=response.status_code)
            ),
        )

    @override
    def _raise_if_execute_degraded(self, response: httpx.Response) -> None:
        """Map the protocol's optional `202` execute degrade to `RunStillRunningError`, once the answer names its run.

        The base raises `RunStillRunningError` for any `202`, with an empty run id when the body names
        none. Such an answer leaves the caller a run it cannot follow, as a start acknowledgement without
        its id does, so it is read here against `_ExecuteAcceptance`: a body that is not JSON, or that names
        no run or an empty one, fails the read, and the `_reading_inherited_answer` block around `execute`
        raises it as an answer the SDK cannot read, which inside `_creating_run` may have started a run.
        `@pipelex/sdk`'s `throwIfExecuteDegraded` reads the same answers the same way.
        """
        if response.status_code == 202:
            _ExecuteAcceptance.model_validate(_decoded_answer(response))
        super()._raise_if_execute_degraded(response)

    @override
    def _parse_answer(
        self,
        *,
        method: str,
        endpoint: str,
        response: httpx.Response,
        creates_run: bool,
        parse: Callable[[Any], _AnswerT],
    ) -> _AnswerT:
        """Read an inherited route's answer as this client reads its own routes' answers.

        Overrides the protected seam the `mthds` base parses every protocol route's answer through
        (`execute`, `start`, `validate`, `models`, `version`). A non-2xx raises through
        `_raise_api_response_error` with the answer read as this SDK reads every answer
        (`read_hosted_answer`), a request that may create a run reading as one. A
        2xx is read by `_read_v1_answer`, the one reader of this client's own routes, so a body it cannot
        read raises the `ApiResponseError` `_unreadable_answer` builds, naming what could not be read, with
        the parse failure as its `__cause__`, as on every other route.

        Args:
            method: The HTTP method of the request, for the message.
            endpoint: The endpoint below `/v1`, query included.
            response: The API's answer.
            creates_run: Whether the request may have created a run, which the reading of a non-2xx
                takes.
            parse: What turns the decoded body into the route's answer.

        Returns:
            The route's answer.

        Raises:
            ApiResponseError: If the answer is a non-2xx, or a 2xx the client cannot read.
        """
        if not response.is_success:
            reading = read_hosted_answer(
                status=response.status_code, headers=lower_case_headers(response.headers), body=response.text, creates_run=creates_run
            )
            self._raise_api_response_error(
                method=method, endpoint=endpoint, response=response, problem=reading.problem, problem_from_body=reading.from_body
            )
        return self._read_v1_answer(parse, method=method, endpoint=endpoint, response=response, carries_links=_carries_links(endpoint))

    @override
    def _raise_api_response_error(
        self, *, method: str, endpoint: str, response: httpx.Response, problem: Problem, problem_from_body: bool
    ) -> NoReturn:
        """Raise this SDK's `ApiResponseError` for an answer to a `/v1` route that is a failure.

        Overrides the protected seam of the `mthds` base, so every inherited protocol route
        (`execute`, `start`, `validate`, `models`, `version`) raises this SDK's subclass, as do the
        run status and results reads and the product routes, which reach it through
        `_raise_v1_refusal`. A non-2xx is built by `_api_response_error`, which `health` shares. A 2xx
        the base cannot use, such as a `start` acknowledgement naming no run, is built by
        `_unreadable_answer`, naming what the body is.

        Args:
            method: The HTTP method of the request, for the message (`POST`).
            endpoint: The endpoint below `/v1`, query included, exactly as the route sent it: it
                names the request in the message and gives `request_url`.
            response: The API's answer.
            problem: The answer read as its problem, which the error carries as `problem`. The base reads
                it by the standard's rules; this client reads a non-2xx again by its own
                (`_api_response_error`), which agree with the standard's on every problem document.
            problem_from_body: Whether `problem` is the body's own problem document, which
                `_api_response_error` reads again, so it is not read here.

        Raises:
            ApiResponseError: Always.
        """
        path = f"/{_API_PREFIX}/{endpoint}"
        if response.is_success:
            raise self._unreadable_answer(
                method=method,
                path=path,
                request_url=self._url(endpoint),
                response=response,
                what=_what_the_body_is(response),
                problem=problem,
                carries_links=_carries_links(endpoint),
            )
        raise self._api_response_error(method=method, path=path, request_url=self._url(endpoint), response=response)

    def _raise_v1_refusal(self, *, method: str, endpoint: str, response: httpx.Response) -> NoReturn:
        """Raise this SDK's `ApiResponseError` for a non-2xx answer to one of this client's own `/v1` routes.

        A request inside `_creating_run` reads as one that may create a run.

        Raises:
            ApiResponseError: Always.
        """
        raise self._api_response_error(method=method, path=f"/{_API_PREFIX}/{endpoint}", request_url=self._url(endpoint), response=response)

    def _api_response_error(self, *, method: str, path: str, request_url: str, response: httpx.Response) -> ApiResponseError:
        """Build this SDK's `ApiResponseError` for a non-2xx answer — the one place a refusal becomes an error.

        The answer is read as its problem (`read_hosted_answer`): the body as received when it is a problem
        document, whose `detail` the message quotes, its `pipelex.*` code and every member the standard does
        not name kept; and otherwise the problem the edge's bare answer reads as, the message quoting the body
        as it came (`_bare_answer_reason`). Inside `_creating_run`, an answer that is no problem document is
        read for whether the run may exist. `@pipelex/sdk`'s `throwApiResponseErrorAt` builds the same error.

        Args:
            method: The HTTP method of the request, for the message (`POST`).
            path: The path the message names (`/v1/start`, or `/health` at the origin).
            request_url: The URL the request was sent to.
            response: The API's non-2xx answer.

        Returns:
            The error, for the caller to raise.
        """
        headers = lower_case_headers(response.headers)
        reading = read_hosted_answer(status=response.status_code, headers=headers, body=response.text, creates_run=_MAY_START_RUN.get())
        said = reading.problem.detail if reading.from_body else _bare_answer_reason(response)
        return ApiResponseError(
            f"API {method} {path} failed ({response.status_code}): {said}",
            api_url=self.base_url,
            status=response.status_code,
            status_text=response.reason_phrase,
            response_body=response.text,
            headers=headers,
            request_url=request_url,
            problem=reading.problem,
        )

    def _raise_if_lifecycle_unavailable(
        self, *, status: int, body: str, url: str, explanation: str = "PIPELEX_BASE_URL points at a bare runner that does not serve it."
    ) -> None:
        """Translate a "route absent" 404 (a bare pipelex-api with no platform block) into a clear
        `RunLifecycleUnavailableError`. A 404 the platform or the runner answered on purpose — a run not
        found, a method that does not exist — names its own `code` and is left for normal handling as
        `ApiResponseError` (`_is_missing_route_404`). `explanation` replaces the sentence saying why the
        route is missing, for a route a hosted API may also lack.
        """
        if status != 404:
            return
        if _is_missing_route_404(body):
            msg = (
                f"The durable run lifecycle is not available: {url} returned 404. Run polling is a "
                f"hosted-API extension (/{_API_PREFIX}/{_RUNS}/*), not part of the MTHDS Protocol; "
                f"{explanation}"
            )
            raise RunLifecycleUnavailableError(msg, api_url=self.base_url)

    async def _raise_if_lifecycle_unavailable_off_hosted(self, *, status: int, body: str, url: str) -> None:
        """`_raise_if_lifecycle_unavailable`, except on a target whose handshake names the Pipelex Hosted API, where a
        missing-route 404 is not a bare runner's and is left for normal handling as the `ApiResponseError` it is.

        When no handshake has been read yet, it is read now, so the answer does not depend on which call came first;
        a handshake that got no answer confirms nothing, and the 404 is then read as a bare runner's.
        """
        if status != 404 or not _is_missing_route_404(body):
            return
        if await self._is_confirmed_hosted():
            return
        self._raise_if_lifecycle_unavailable(status=status, body=body, url=url)

    async def _is_confirmed_hosted(self) -> bool:
        """Whether the handshake names the Pipelex Hosted API, read now when it was never read."""
        if self._run_target is not None:
            return self._run_target is _RunTarget.HOSTED
        try:
            return await self._read_run_target() is _RunTarget.HOSTED
        except ApiUnreachableError:
            # No answer to the handshake confirms nothing.
            return False

    # ── Protocol surface: `execute` override (a bare runner's blocking run, refused elsewhere) ──

    @override
    async def execute(
        self,
        pipe_code: str | None = None,
        files: MethodFiles | None = None,
        inputs: PipelineInputs | WorkingMemoryAbstract[StuffType] | None = None,
        output_name: str | None = None,
        output_multiplicity: VariableMultiplicity | None = None,
        dynamic_output_concept_ref: str | None = None,
        extra: dict[str, Any] | None = None,
        *,
        tree: MethodTree | Path | None = None,
        contents: Mapping[str, bytes | str] | None = None,
        method_ref: str | None = None,
        method_id: str | None = None,
        callback_urls: Sequence[str] | None = None,
        workspace_id: str | None = None,
    ) -> PipelexExecuteResult:
        """Execute a method synchronously and wait for its completion — `POST /v1/execute`, on a bare
        `pipelex-api` runner.

        Returns a `PipelexExecuteResult` — the protocol's raw execute response enriched with a
        resolved `.main_stuff` accessor, so a blocking result reads its output the same way as a
        durable one (`result.main_stuff`) instead of digging through `pipe_output`. A
        `method_ref` run's result additionally carries `method_provenance` — the address, the
        tag, and the commit SHA that was actually fetched.

        **The Pipelex Hosted API does not serve it.** Its gateway cuts off every request it waits on at
        about 30 seconds, so a hosted run goes through the durable lifecycle: use `start_and_wait`, which
        starts the run with `POST /v1/start` and waits for its result on a hosted deployment, and runs this
        same blocking execute on a bare runner. Before sending the run, this method asks the `/v1/version`
        handshake, as `start_and_wait` does, and raises `ExecuteUnsupportedError` only when the handshake names
        the Pipelex Hosted API (`implementation` `pipelex-hosted`): nothing is uploaded and no run is started.
        Any other runner gets the request, one naming another implementation or none and one whose handshake
        answered no usable version alike, and a deployment that answers `/v1/execute` with a `501`
        `runtime.unsupported` naming `synchronous execution` raises the same error, the answer's `ApiResponseError`
        as its `__cause__`. Only a readable handshake is kept, so one that failed is asked again on the next call.
        A run naming nothing to run, a tree given in two forms, a `method_ref` paired with another source, a
        suffixed `method_id` beside a tree and a malformed `callback_urls` or `workspace_id` are refused with a `RequestArgumentError`
        before the handshake, whatever the target, sending nothing, and a handshake that got no answer raises its
        `ApiUnreachableError`.

        Identical to the inherited protocol `execute` on a bare runner, except for three things. First, the
        method's tree may be given as `tree` or `contents` beside the protocol's `files`, and is
        then sent inline or by hash (see below). Second, `method_ref` — the Pipelex API's own run
        source, resolved by the RUNNER. Third, `method_id` — the hosted platform's own run arg.
        The protocol's optional 202 async-degrade raises this SDK's
        `RunStillRunningError`, a subclass of the one the inherited `execute` raises, and every other
        non-2xx raises `ApiResponseError`, whose message and members carry the server's reason, the
        next step it advises and, for a method it refuses to run, the diagnostics naming the failing
        pipe.

        The method's tree is given in at most one of `files`, `tree` and `contents`. A `tree` or
        `contents` is sent as `mthds`'s `prepare_files` decides, before the run's request: inline
        when its inline map weighs 256 KiB or less, and for a `tree`, after one version handshake, no
        more than the API announces it takes inline (`limits.method_tree.max_inline_bytes`), or when
        the API keeps no blob store, and otherwise every file by hash, after `POST /v1/blobs/missing`
        names the blobs the API lacks and the client uploads those, so a file uploaded once is never
        uploaded again. An upload that fails raises `MethodFileTransferError`, and no run is started.

        Args:
            pipe_code: The code identifying the pipe to execute. Beside a `method_ref` it
                overrides the fetched manifest's `main_pipe`.
            files: The method to load as its whole tree, the protocol's own run source: a map
                from tree path to file entry, holding at least one file, sent as given, its inline
                entries by hash once they pass 256 KiB (`prepare_files_map`).
            inputs: Inputs passed to the method.
            output_name: Name of the output slot to write to.
            output_multiplicity: Output multiplicity setting.
            dynamic_output_concept_ref: Override for the dynamic output concept ref.
            extra: Server-specific extension args this client does not know about, merged into
                the request body as top-level properties. Protocol args and this client's own
                named args, such as `method_ref` and `method_id`, must be passed as named parameters, not
                through `extra` (raises `RequestArgumentError`).
            tree: The method's tree: a `MethodTree` listed by `list_method_tree`, or the path
                of a directory or of a `.mthds` file, a `Path` or a `str`, which the client lists the same way, with
                `mthds`'s lister under the limits the deployment announces, so the standard's
                membership rule decides what is sent and a run's `inputs.json` or `inputs.toml`
                never is. A file that looks like a secret is not sent, and the answer names it in
                `withheld_files` (`docs/method-trees.md`, "Secret files stay home").
            contents: The method's files, each one's bytes or text by tree path, screened as a `tree` is.
            method_ref: A published method's address —
                `github.com/<owner>/<repo>[/<selector>][@<tag>]` (e.g.
                `github.com/Pipelex/methods/documents@v0.1.0`) — a layer-2 Pipelex-API
                extension the RUNNER resolves (git fetch at the tag, package located by
                manifest identity; pipelex-api >= 0.21.0). A complete run source of its own,
                so it pairs with NOTHING: exclusive with the method's tree and with `method_id`
                (an address run has its own provenance and needs no linkage id) —
                the illegal pairings are rejected client-side, mirroring the server's 422s.
                `pipe_code` beside it is fine. An empty string is treated as absent.
            method_id: A stored method's hosted catalog id (`mt_…`) — a pure PASS-THROUGH the
                platform resolves against the org's catalog; nothing is expanded client-side,
                and it is meaningless off-platform (an open-source runner answers a `422`
                naming the key). Alone, the platform resolves and runs the stored method's
                source: a bare `mt_…` runs its latest published version (a `409`
                `pipelex.catalog.not_published` for a method never published), `mt_…@<n>` the fixed
                version `n` (a `404` `pipelex.catalog.not_found` for one never published) and
                `mt_…@draft` its draft, the suffix riding the string untouched; the answer's
                `method_version` says which ran. Alongside the method's tree, the tree is what
                RUNS (precedence) and the id is recorded as run-history linkage on the Run
                row — the index key `GET /v1/runs?method_id=` queries, so a run started without it
                is absent from its method's history permanently. The id must be bare there: the
                tree is what runs, so a suffix would claim a version that did not, and a
                suffixed id is refused client-side, mirroring the platform's `422`. An empty
                string is treated as absent.
            callback_urls: Webhook URLs to call once the run has ended, each with a signed `run.finished`
                event whose `data` is the run's status read, so the caller learns of the end without polling;
                read the call with `pipelex_sdk.webhooks.verify_webhook`, then fetch the results by the event's
                `pipeline_run_id` (`docs/webhooks.md`). A layer-2 extension the hosted API and a self-hosted
                runner both take, each holding the URLs to its own rules, which this client does not restate:
                the hosted API takes at most 5 HTTPS URLs of at most 2,048 characters, none repeated, and
                refuses a URL whose host resolves to a private, loopback, link-local or metadata address with a
                `422` `request.invalid` naming it as `callback_urls.<index>`; a deployment that does not
                deliver caller webhooks refuses the list with a `422` `request.unsupported`, and a self-hosted
                runner whose operator configured no signing secret with a `422`
                `pipelex.webhook.secret_not_configured`. No run source: the run still needs something to run.
                A value that is no sequence of strings, or is text or bytes, is refused before anything is
                sent, and an empty one is treated as absent.
            workspace_id: The id of the workspace a run that names no saved method lives in (`ws_…`): a run of
                the method's tree, or of a published address (`method_ref`). The organization's Default
                workspace when `None`. The run reads that workspace's files and no other's, so upload its
                inputs there too (`UploadKindOptions.workspace_id`). The platform refuses a workspace the
                caller may not build in, and one other than its method's for a run naming a saved method
                (`method_id`), which already lives in that method's workspace. It needs a release of the
                hosted platform that takes it: an earlier one refuses the run as carrying an unknown field (a
                `422` `request.invalid`), so leave it out unless the platform you call takes it. No run
                source: the run still needs something to run. A value that is not a string, and an empty
                one, are refused before anything is sent.

        Raises:
            ExecuteUnsupportedError: The `/v1/version` handshake names the Pipelex Hosted API
                (`implementation` `pipelex-hosted`), or the deployment answered `/v1/execute` with a `501`
                `runtime.unsupported` naming `synchronous execution`; nothing ran — use `start_and_wait` (or
                `start` + `wait_for_result`). Any other runner gets the request, one naming another
                implementation or none and one whose handshake answered no usable version alike, and any other
                `501` is the `ApiResponseError` it is. Only a readable handshake is kept, so one that failed is
                asked again on the next call.
            RequestArgumentError: Nothing to run was named, the tree is given in two forms,
                `files` is not a map, `tree` neither a `MethodTree` nor a path, `contents` not a map
                of bytes or text, a `MethodTree` or `contents` holds no file, `contents` holds a lone
                surrogate, `extra` carries a protocol arg or a reserved named arg, a selector is
                present and is not a string, `method_ref` is combined with the tree or with
                `method_id`, a suffixed `method_id` is combined with the tree, `callback_urls` is no
                sequence of strings, or `workspace_id` is present and is not a non-empty string.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file of a `tree` or `contents` the API lacks could not be
                uploaded, so the run was not started.
            TreeSourceError: A file of `tree` cannot be read, or changed since it was listed
                (`mthds.method_tree.exceptions`); with a `Path`, the listing's own refusals too,
                `TreeLimitError`, `MethodTreeRefusedError` and `EmptyMethodTreeError`.
            RunStillRunningError: The server answered 202 (the protocol's optional async
                degrade) — the run continues server-side; resume by `pipeline_run_id`.
            ApiResponseError: Any other non-2xx answer — a refusal to run an invalid method (a
                `422`, its faults as the problem's `errors`), a failed run, auth, a server fault.
            ApiUnreachableError: No answer came back (DNS / connect / TLS / timeout), from the run's
                request or from the handshake before it.
        """
        # The sources and webhooks first, a run naming nothing to run among them: a refusal of them is the caller's to
        # fix, whatever the target, so it sends nothing, the handshake included.
        run_arguments = _checked_run_extensions(
            call="execute",
            files_given=files is not None,
            tree=tree,
            contents=contents,
            extra=extra,
            method_ref=method_ref,
            method_id=method_id,
            callback_urls=callback_urls,
            workspace_id=workspace_id,
        )
        _refuse_nothing_to_run(
            route="execute",
            pipe_code=pipe_code,
            carries_tree=files is not None or tree is not None or contents is not None,
            extra=run_arguments.extra,
        )
        if await self._read_run_target() is _RunTarget.HOSTED:
            msg = (
                f"execute() runs a method with the blocking POST /v1/execute, which {self.base_url} does not serve: it is "
                "the Pipelex Hosted API, which runs a method only through the durable run lifecycle. Nothing was sent. "
                "Use start_and_wait(), which starts the run with POST /v1/start and waits for its result."
            )
            raise ExecuteUnsupportedError(msg, api_url=self.base_url)
        return await self._execute_run(
            pipe_code=pipe_code,
            files=files,
            inputs=inputs,
            output_name=output_name,
            output_multiplicity=output_multiplicity,
            dynamic_output_concept_ref=dynamic_output_concept_ref,
            extra=extra,
            tree=tree,
            contents=contents,
            method_ref=method_ref,
            method_id=method_id,
            callback_urls=callback_urls,
            workspace_id=workspace_id,
        )

    async def _execute_run(
        self,
        *,
        pipe_code: str | None,
        files: MethodFiles | None,
        inputs: PipelineInputs | WorkingMemoryAbstract[StuffType] | None,
        output_name: str | None,
        output_multiplicity: VariableMultiplicity | None,
        dynamic_output_concept_ref: str | None,
        extra: dict[str, Any] | None,
        tree: MethodTree | Path | None = None,
        contents: Mapping[str, bytes | str] | None = None,
        method_ref: str | None = None,
        method_id: str | None = None,
        callback_urls: Sequence[str] | None = None,
        workspace_id: str | None = None,
        caller: _ExecuteCaller = _ExecuteCaller.EXECUTE,
    ) -> PipelexExecuteResult:
        """`execute`'s blocking `POST /v1/execute`, sent with no handshake: `execute` and `start_and_wait` have each
        decided the target may serve it before calling it.

        A `501` `runtime.unsupported` answer naming `synchronous execution`, a deployment declining the route, raises
        `ExecuteUnsupportedError` carrying the server's problem, the answer's `ApiResponseError` as its `__cause__`;
        any other `501`, such as a runner missing the orchestration a run needs, stays the `ApiResponseError` it is.
        `@pipelex/sdk`'s `executeRun` reads the same answers the same way. `caller` says who sends it, so the refusal
        never points the caller to the method it is in. Every other failure raises as `execute` documents.
        """
        run_arguments = _checked_run_extensions(
            call="execute",
            files_given=files is not None,
            tree=tree,
            contents=contents,
            extra=extra,
            method_ref=method_ref,
            method_id=method_id,
            callback_urls=callback_urls,
            workspace_id=workspace_id,
        )
        method_files, withheld = await self._method_tree_files(
            call="execute", files=files, files_given=files is not None, tree=tree, contents=contents, unsent=_RUN_NOT_STARTED
        )
        with (
            naming_withheld(withheld),
            _creating_run(),
            _sending_members(run_arguments.body_members),
            self._reading_inherited_answer(method="POST", endpoint="execute"),
        ):
            try:
                result = await super().execute(
                    pipe_code=pipe_code,
                    files=method_files,
                    inputs=inputs,
                    output_name=output_name,
                    output_multiplicity=output_multiplicity,
                    dynamic_output_concept_ref=dynamic_output_concept_ref,
                    extra=run_arguments.extra,
                )
            except ApiResponseError as exc:
                if _declines_capability(exc, _SYNCHRONOUS_EXECUTION_CAPABILITY):
                    msg = _execute_refusal_message(self.base_url, caller)
                    raise ExecuteUnsupportedError(msg, api_url=self.base_url, problem=exc.problem) from exc
                raise
            except PipelineRequestError as exc:
                refined = _as_sdk_error(exc)
                if refined is exc:
                    raise
                raise refined from exc
            # Re-validate the base result into the enriched subclass (adds the `.main_stuff` accessor;
            # the `main_stuff_name` extension + working memory ride `model_extra`/`pipe_output`). Inside
            # the block, so an answer the subclass cannot read is reported as one the base cannot.
            return name_withheld(PipelexExecuteResult.model_validate(result.model_dump()), withheld)

    # ── Protocol surface: `start` override (bare-runner 404 → typed error) ──

    @override
    async def start(
        self,
        pipe_code: str | None = None,
        files: MethodFiles | None = None,
        inputs: PipelineInputs | WorkingMemoryAbstract[StuffType] | None = None,
        output_name: str | None = None,
        output_multiplicity: VariableMultiplicity | None = None,
        dynamic_output_concept_ref: str | None = None,
        extra: dict[str, Any] | None = None,
        *,
        tree: MethodTree | Path | None = None,
        contents: Mapping[str, bytes | str] | None = None,
        method_ref: str | None = None,
        method_id: str | None = None,
        callback_urls: Sequence[str] | None = None,
        workspace_id: str | None = None,
        idempotency_key: str | None = None,
    ) -> PipelexRunResultStart:
        """Start a method asynchronously — `POST /v1/start` (202: `pipeline_run_id` only).

        Identical to the inherited protocol `start`, except for the method's tree, which may be
        given as `tree` or `contents` beside `files` and is then sent inline or by hash, the two
        method selectors — `method_ref` (the Pipelex API's own run source, resolved by the runner)
        and `method_id` (the hosted platform's own run arg) — all documented on `execute` and
        carrying the same semantics and exclusivity here, the `idempotency_key` the request
        carries as a header, and that a bare-runner
        missing-route 404 (no run store) is translated into a clear
        `RunLifecycleUnavailableError`, matching the JS SDK and letting `start_and_wait`
        self-heal to the blocking-execute fallback. Every other non-2xx — the platform's
        structured 404s included — raises `ApiResponseError`.

        Args:
            pipe_code: The code identifying the pipe to run, as on `execute`.
            files: The method to load as its whole tree, as on `execute`.
            inputs: Inputs passed to the method.
            output_name: Name of the output slot to write to.
            output_multiplicity: Output multiplicity setting.
            dynamic_output_concept_ref: Override for the dynamic output concept ref.
            extra: Server-specific extension args this client does not know about, as on `execute`.
            tree: The method's tree, a `MethodTree` or the `Path` of a directory or a `.mthds` file, as on `execute`.
            contents: The method's files, each one's bytes or text by tree path, as on `execute`.
            method_ref: A published method's address, as on `execute`.
            method_id: A stored method's hosted catalog id, as on `execute`.
            callback_urls: Webhook URLs to call once the run has ended, as on `execute`. The 202 lists them
                redacted, as its `callback_urls`, so the caller sees at once that they were taken.
            workspace_id: The workspace a run that names no saved method lives in, as on `execute`.
            idempotency_key: The start's idempotency key, sent as the `Idempotency-Key` header, and not
                sent at all when `None`. Generate one per run the caller means to start (a
                `str(uuid.uuid4())` is a good key), and keep it, with every other argument unchanged,
                across that start's retries. The hosted API binds the key to the run the first request
                starts, before it dispatches it, so the same start sent again under the same key is
                answered with that run's acknowledgement and starts nothing, whatever became of the first
                attempt, for 24 hours: a failed start whose problem's `retry` is `outcome_unknown` can be
                sent again unchanged, and recovers the run instead of paying for a second one. The same key
                with a different body is refused (`409` `request.idempotency_conflict`), as is a key whose
                earlier request is still being handled (`409` `request.idempotency_key_in_use`, whose
                `retry` is `yes`: send it again under the same key after its `retry_after`); see
                `docs/errors.md`. A bare runner ignores the header. A key is 1 to
                255 visible ASCII characters (`!` to `~`, so no space); anything else, an empty string
                included, is refused before any request is sent, since a start sent without the key the
                caller asked for would lose the protection silently.

        Returns:
            The 202 ack as `PipelexRunResultStart` — the authoritative `pipeline_run_id`,
            plus `method_provenance` (`{address, tag, commit_sha}`) for a `method_ref` run
            (the server fetches the package before the ack, so provenance rides the 202);
            `None` otherwise.

        Raises:
            RequestArgumentError: Nothing to run was named, the tree is given in two forms or in
                one of the wrong type, as on `execute`, a `MethodTree` or `contents` holds no file,
                `extra` carries a protocol arg or a reserved named arg, a selector is present and is
                not a string, `method_ref` is combined with the tree or with `method_id`, a suffixed
                `method_id` is combined with the tree, `callback_urls` is no sequence of strings,
                `workspace_id` is present and is not a non-empty string, or `idempotency_key` is not 1 to 255 visible
                ASCII characters.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file of a `tree` or `contents` the API lacks could not be
                uploaded, so the run was not started.
            TreeSourceError: A file of `tree` cannot be read, with the listing's own refusals, as on `execute`.
            RunLifecycleUnavailableError: The configured server has no run store.
            ApiResponseError: Any other non-2xx answer — a refusal to run an invalid method (a
                `422`, its faults as the problem's `errors`), auth, a server fault, a key an earlier start
                still holds (`request.idempotency_key_in_use`) or one used with another body
                (`request.idempotency_conflict`).
            ApiUnreachableError: No answer came back (DNS / connect / TLS / timeout).
        """
        checked_idempotency_key = _idempotency_key_of(idempotency_key)
        run_arguments = _checked_run_extensions(
            call="start",
            files_given=files is not None,
            tree=tree,
            contents=contents,
            extra=extra,
            method_ref=method_ref,
            method_id=method_id,
            callback_urls=callback_urls,
            workspace_id=workspace_id,
        )
        # Prepared before the start's own time limit and idempotency key are set: the blob routes and
        # the uploads are requests of their own, which create no run.
        method_files, withheld = await self._method_tree_files(
            call="start", files=files, files_given=files is not None, tree=tree, contents=contents, unsent=_RUN_NOT_STARTED
        )
        token = _REQUEST_TIMEOUT_OVERRIDE.set(
            _start_request_timeout_seconds(self.request_timeout_seconds, run_arguments.extra, carries_tree=method_files is not None)
        )
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        # A missing-route 404, held until the start's own context is left: whether it is a bare runner's depends on the
        # handshake, which may have to be read, and that request creates no run.
        missing_route: ApiResponseError | None = None
        try:
            with (
                naming_withheld(withheld),
                _creating_run(),
                _sending_members(run_arguments.body_members),
                self._reading_inherited_answer(method="POST", endpoint="start"),
            ):
                try:
                    result = await super().start(
                        pipe_code=pipe_code,
                        files=method_files,
                        inputs=inputs,
                        output_name=output_name,
                        output_multiplicity=output_multiplicity,
                        dynamic_output_concept_ref=dynamic_output_concept_ref,
                        extra=run_arguments.extra,
                    )
                except ApiResponseError as exc:
                    # The inherited route raised through `_raise_api_response_error`; the error keeps the
                    # status, the body and the URL, which is all the missing-route test reads.
                    if exc.status != 404 or not _is_missing_route_404(exc.response_body):
                        raise
                    missing_route = exc
                except PipelineRequestError as exc:
                    refined = _as_sdk_error(exc)
                    if refined is exc:
                        raise
                    raise refined from exc
                else:
                    # Re-validate the base ack into the Pipelex-branded subtype (types `method_provenance`;
                    # any other implementation extra keeps riding `model_extra`). Inside the block, so an
                    # answer the subtype cannot read is reported as one the base cannot.
                    return name_withheld(PipelexRunResultStart.model_validate(result.model_dump()), withheld)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)
            _REQUEST_TIMEOUT_OVERRIDE.reset(token)
        # On a target whose handshake names the Pipelex Hosted API, the 404 is not a bare runner's: it is the error it is.
        # Raised and caught again so a `RunLifecycleUnavailableError` keeps the typed error as its `__context__`.
        with naming_withheld(withheld):
            try:
                raise missing_route
            except ApiResponseError:
                await self._raise_if_lifecycle_unavailable_off_hosted(
                    status=missing_route.status, body=missing_route.response_body, url=missing_route.request_url or self._url("start")
                )
                raise

    @override
    async def validate(  # type: ignore[override]
        self,
        files: MethodFiles | None = None,
        allow_signatures: bool = False,
        *,
        tree: MethodTree | Path | None = None,
        contents: Mapping[str, bytes | str] | None = None,
        method_ref: str | None = None,
        method_id: str | None = None,
        render: list[str] | None = None,
        views: list[str] | None = None,
    ) -> PipelexValidationResult:
        """Parse, validate, and dry-run a method — `POST /v1/validate`.

        `/validate` is 200-diagnostic: a produced verdict — valid or invalid — rides a 200
        body discriminated on `is_valid`, returned verbatim as the `PipelexValidationResult`
        union (an invalid method is NOT raised; the caller match/cases `is_valid`). A non-2xx
        means no verdict could be produced (request shape, auth, server fault) and surfaces as
        `ApiResponseError`, like every other route. A selector-resolution
        failure — a fetch failure, no package at the address, an unknown or foreign-org id —
        is a non-2xx too, never an `is_valid: false` verdict, which is reserved for actual
        MTHDS content.

        WHAT is validated arrives in exactly one of three forms — the tooling routes' strict
        three-way XOR (the routes are stateless, so there is no linkage exception; a second
        selector is rejected client-side, mirroring the server's request-shape `422`):

        - **the method's tree** — the protocol's own `files` map, given as `files`, or as `tree`
          or `contents`, which the client sends inline or by hash as `execute` does: the runner
          judges the whole tree, each diagnostic naming its file by tree path;
        - **`method_ref`** — a published method's address, resolved by the server
          (pipelex-api >= 0.21.0) through the same fetch path as a `method_ref` run, the
          package's real file names feeding the diagnostics' source labels;
        - **`method_id`** — a stored method's catalog id, hosted-only: the platform resolves
          the version it names and injects that version's files before the runner sees
          the request (a bare runner rejects the request as carrying no source it understands).
          A bare id validates the latest published version, `mt_…@<n>` a fixed one and
          `mt_…@draft` the draft.

        This override differs from the inherited protocol `validate` in these Pipelex-API ways:
        it always injects `render: ["markdown"]` (so both valid and invalid verdicts carry
        `rendered_markdown`), it carries the `views` opt-in for the server's structured views,
        it takes the tree as `tree` or `contents` too, and it takes the two method selectors.
        The hosted platform validates a tree only for a caller acting in an organization.

        Args:
            files: The method's tree as the protocol's `files` map, from tree path to file
                entry, holding at least one file, sent as given, its inline entries by hash once
                they pass 256 KiB (`prepare_files_map`).
            allow_signatures: Tolerate unimplemented pipe signatures (strict by default).
            tree: The method's tree, a `MethodTree` or the `Path` of a directory or a `.mthds`
                file, as on `execute`.
            contents: The method's files, each one's bytes or text by tree path, as on `execute`.
            method_ref: A published method's address —
                `github.com/<owner>/<repo>[/<selector>][@<tag>]` — runner-resolved. An empty
                string is treated as absent.
            method_id: A stored method's hosted catalog id (`mt_…`, `mt_…@<n>` or `mt_…@draft`),
                platform-resolved. An unknown or foreign-org id is a `404` (indistinguishable by
                design); a bare id of a method never published is a `409` `pipelex.catalog.not_published`;
                a version never published is a `404` `pipelex.catalog.not_found`; a malformed suffix
                or a stored method with no MTHDS source is a `422`. An empty string is treated as
                absent.
            render: Optional Pipelex-API presentation hints; `"markdown"` is always added.
                Unknown tokens are server-side lenient-ignored (never a 422).
            views: Optional opt-in for the server's structured views, named by constants of
                `pipelex_sdk.validation_models`: the runner's `input_form`
                (`VALIDATION_VIEW_INPUT_FORM`) and `output_form` (`VALIDATION_VIEW_OUTPUT_FORM`), and
                the hosted `layouts` (`VALIDATION_VIEW_LAYOUTS`), the layouts stored for the tree a
                `method_id` resolves; unknown tokens are server-side lenient-ignored (never a 422).
                Unlike `render`, the list is sent **verbatim**: nothing is injected and nothing is
                de-duplicated, and an explicit `[]` is sent as `[]`. Left at `None` the key is not
                sent at all, which is what keeps the default response byte-identical for consumers
                that discard views.

        Returns:
            The 200-diagnostic union: `PipelexValidationReport` (`is_valid: true`) or
            `PipelexInvalidReport` (`is_valid: false`, with its faults as problem items in `errors`), each
            carrying `rendered_markdown`. A valid report also carries `warnings` and
            `liftable_pipes`, plus `input_form`, `output_form` and `layouts` when `views` asked for
            them; `layouts` is `None` when no layout is stored, each entry read as `store_method_layout`'s
            answer is and one that does not read as a layout left out. `input_form` and
            `pipe_io_contracts` are typed by the standard's own models (`mthds.protocol`),
            so a field descriptor narrows on its `kind` and a slot's presence and multiplicity
            read as enums; import the per-kind types from `mthds.protocol.input_form`.

        Raises:
            RequestArgumentError: Zero or several selectors were supplied, the tree is given in
                two forms or in one of the wrong type, as on `execute`, a `MethodTree` or `contents`
                holds no file, `contents` holds a lone surrogate, or a selector is not a string.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file of a `tree` or `contents` the API lacks could not be
                uploaded, so the request was not sent.
            TreeSourceError: A file of `tree` cannot be read, with the listing's own refusals, as on `execute`.
            ApiResponseError: No verdict could be produced — a request-shape `422`, a selector
                that did not resolve, auth, a server fault.
            ApiUnreachableError: No answer came back (DNS / connect / TLS / timeout).
        """
        selected_method_ref = _normalized_selector(name="method_ref", value=method_ref)
        selected_method_id = _normalized_selector(name="method_id", value=method_id)
        carries_tree = _tree_given(call="validate", files_given=files is not None, tree=tree, contents=contents)
        selector_count = sum(1 for present in (carries_tree, selected_method_ref is not None, selected_method_id is not None) if present)
        if selector_count != 1:
            msg = "validate() takes exactly one method selector: the method's tree (files, tree or contents), method_ref, or method_id."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="not_exactly_one_selector"))
        render_tokens = _with_validate_markdown_render(render)
        response: httpx.Response
        withheld: tuple[SecretFinding, ...] = ()
        if carries_tree:
            method_files, withheld = await self._method_tree_files(
                call="validate", files=files, files_given=files is not None, tree=tree, contents=contents, unsent=_REQUEST_NOT_SENT
            )
            extensions: dict[str, Any] = {"render": render_tokens}
            if views is not None:
                extensions["views"] = views
            try:
                # The base's own seam sends the tree, refusing an empty one, and raises a refusal through
                # this client's `_raise_api_response_error`.
                with naming_withheld(withheld):
                    response = await self._post_validate(method_files or {}, allow_signatures, extensions)
            except PipelineRequestError as exc:
                refined = _as_sdk_error(exc)
                if refined is exc:
                    raise
                raise refined from exc
        else:
            # A selector validation is built here, on the inherited `_send` transport seam, since the
            # base's `_post_validate` sends a tree, and a selector validation must NOT carry the
            # `files` key at all (the server XORs on presence, and an empty map is a request-shape 422).
            body: dict[str, Any] = {"allow_signatures": allow_signatures, "render": render_tokens}
            if views is not None:
                body["views"] = views
            if selected_method_ref is not None:
                body["method_ref"] = selected_method_ref
            if selected_method_id is not None:
                body["method_id"] = selected_method_id
            response = await self._send("POST", self._url("validate"), content=_json_body(body), request_timeout=self.request_timeout_seconds)
            if not response.is_success:
                self._raise_v1_refusal(method="POST", endpoint="validate", response=response)
        with naming_withheld(withheld):
            verdict = self._read_v1_answer(PipelexValidationResultAdapter.validate_python, method="POST", endpoint="validate", response=response)
        return name_withheld(verdict, withheld)

    # ── Hosted extension: durable run lifecycle (NOT part of the protocol) ──
    #
    # These methods are OWNED by this SDK and return this package's own `runs`
    # types (a Pipelex-branded surface). The protocol base `MthdsAPIClient` is
    # protocol-only — it declares no run lifecycle — so these are plain methods, not
    # overrides (no `@override`, no override suppressions).

    async def get_run_status(self, run_id: str) -> RunRead:
        """Fetch a run's status by bare id — `GET /v1/runs/{run_id}/status`.

        Self-healing: a finished-but-unrecorded run resolves to its true terminal status on read.
        `degraded=True` means the read is not a plain fresh reading, and `degradation.reason` says why
        (see `DegradationReason`): `status_unavailable` when the platform could not reach the workflow
        engine and `status` is the last one recorded, `workflow_task_failing` when `status` is live and
        the run is stuck, its workflow task failing until the platform ends it at
        `degradation.ends_at`. `retry_after_seconds` carries the server's `Retry-After` hint when
        present, and `request_id` the id to quote to support. A failed run's own problem, `error`,
        and the `degradation` are each read leniently, so neither ever fails the read.

        Raises:
            RunLifecycleUnavailableError: If the lifecycle routes are absent (a bare runner).
            ApiUnreachableError: If the host cannot be reached (DNS / connect / TLS / timeout).
            ApiResponseError: For a genuine run-not-found 404 or any other non-2xx response, or a 2xx
                that is not a run.
        """
        endpoint = f"{_RUNS}/{_id_path_segment(run_id, call='get_run_status', what=_RUN_ID_ARGUMENT)}/status"
        url = self._url(endpoint)
        response = await self._send("GET", url, content=None, request_timeout=_POLL_REQUEST_TIMEOUT_SECONDS)
        await self._raise_if_lifecycle_unavailable_off_hosted(status=response.status_code, body=response.text, url=url)
        if not response.is_success:
            self._raise_v1_refusal(method="GET", endpoint=endpoint, response=response)
        run = self._read_v1_answer(RunRead.model_validate, method="GET", endpoint=endpoint, response=response)
        retry_after = _parse_retry_after(response.headers)
        if retry_after is not None:
            run = run.model_copy(update={"retry_after_seconds": retry_after})
        return run

    async def get_run_progress(self, run_id: str) -> RunProgress:
        """Read a run's progress snapshot by bare id — `GET /v1/runs/{run_id}/progress`.

        The platform projects the snapshot at each read from the run's live progress events, through the
        status read's self-healing path: which invocations of which pipes have started, ended or been
        skipped, how far each batch has got, which outcome each condition took, where the run is retrying
        or stuck, and a one-line `summary`. A pending run, and a run that has written no progress event,
        answer with no invocation. When the workflow engine cannot be reached the read still answers, its
        `degradation` reading `status_unavailable` and its `status` the last one recorded. Two reads can
        answer out of order: keep the fresher by `is_fresher_run_progress`, as
        `WaitForResultOptions.on_progress` does.

        The members the freshness rule and a timeline lean on are read strictly (see `RunProgress`), and
        the snapshot's `degradation` and each invocation's are read leniently, as the status read's, so
        neither fails the read.

        Raises:
            RequestArgumentError: If `run_id` is not a non-empty string, or is one the URL would resolve.
            RunLifecycleUnavailableError: If the route is absent: a bare runner, or a hosted API older
                than the progress route.
            ApiUnreachableError: If the host cannot be reached (DNS / connect / TLS / timeout).
            ApiResponseError: For the platform's `404` of a run that does not exist or is another
                organization's, any other non-2xx response, or a 2xx that is not a snapshot.
        """
        endpoint = f"{_RUNS}/{_id_path_segment(run_id, call='get_run_progress', what=_RUN_ID_ARGUMENT)}/progress"
        url = self._url(endpoint)
        response = await self._send("GET", url, content=None, request_timeout=_POLL_REQUEST_TIMEOUT_SECONDS)
        self._raise_if_lifecycle_unavailable(
            status=response.status_code,
            body=response.text,
            url=url,
            explanation="the server is a bare runner, or a hosted API older than the progress route.",
        )
        if not response.is_success:
            self._raise_v1_refusal(method="GET", endpoint=endpoint, response=response)
        return self._read_v1_answer(RunProgress.model_validate, method="GET", endpoint=endpoint, response=response)

    async def get_run_result(
        self,
        run_id: str,
        *,
        artifacts: Sequence[RunArtifact] | None = None,
        load_stored_texts: bool = True,
        follow_artifact_links: bool = True,
    ) -> RunResultState:
        """Single-shot result lookup — `GET /v1/runs/{run_id}/results`.

        Maps the platform's poll semantics to a discriminated union:
        - HTTP 202 → `running` (in-flight, with the `Retry-After` hint)
        - HTTP 503 → `running` (DynamoDB/Temporal degraded — retry, never fail a poller)
        - HTTP 200 → `completed` (with the result artifacts)
        - HTTP 409 `run.failed` → `failed` (terminal non-`COMPLETED`), carrying the problem as `problem`, its
          `detail` as `message`, the terminal status its `run_status` parameter names as `status`, and the run's
          own problem, which it nests as `run_error`, as `error`; a `409` `run.not_finished` → `running`

        Args:
            run_id: The run to read.
            artifacts: Which result artifacts to read, sent as one comma-separated `?artifacts=`
                parameter. `None` (the default) reads them all. With a selection the platform
                reads, re-signs and returns only those: an artifact left out is absent from the
                result (`RunResults.carries` answers `False`), one asked for but never written is
                `None`. A history row that shows a run's output asks for `[RunArtifact.MAIN_STUFF]`
                alone instead of paying for the graph and the forms. The main-stuff check below
                applies only when `main_stuff` was asked for.
            load_stored_texts: Whether a completed run's stored texts are loaded, `True` by default. A
                `Text`, `Markdown`, `Html` or `JSON` value past the runtime's inline threshold travels as its
                reference, `{url, size, mime_type, preview}`; loaded, `main_stuff` holds its inline form
                (`{text}`, `{inner_html}`, `{json_obj}`), the shape the generated types parse. Which values are
                stored texts is read off the run's concepts, so a selection that left out `working_memory`,
                `output_form` or `input_form` reads those three again when `main_stuff` holds a value shaped like
                a stored text's reference (a `url` beside a `size` or a `preview`; an image or a document never
                makes it read again). Only a `pipelex-storage://` reference, through a link the platform signs,
                and a `data:` URL are loaded; a stored text under any other URL raises `StoredTextLoadError`
                (`unsupported_url`) without being fetched. `False` returns the wire shape, which
                `pipelex_sdk.artifacts.load_stored_texts` loads later (`docs/run-results.md`, "Stored texts").
            follow_artifact_links: Whether the artifacts the platform handed back by reference are fetched into
                their fields, `True` by default. When inline they would take the body past the API Gateway's limit,
                the platform answers the largest artifacts as `None` beside a signed link in `artifact_links`; followed,
                they read as their content, before the main-stuff check and the stored-text load. `False` hands the
                links back untouched, for a caller that passes the link on rather than pull the file through itself,
                and the main-stuff check then raises only for a `None` main stuff with no link
                (`docs/run-results.md`, "Artifacts handed back by reference").

        Raises:
            RequestArgumentError: If `artifacts` is an empty selection, which names nothing to read,
                or names an artifact that is no `RunArtifact`.
            MissingMainStuffError: If a completed run asked for its main stuff delivers none, neither inline nor by
                reference.
            ArtifactFetchError: If an artifact handed back by reference could not be fetched or read.
            StoredTextLoadError: If a stored text of the run could not be loaded.
            RunLifecycleUnavailableError: If the lifecycle routes are absent (a bare runner).
            ApiUnreachableError: If the host cannot be reached (DNS / connect / TLS / timeout).
            ApiResponseError: For a genuine run-not-found 404 or any other non-2xx response, or a
                `200` that is not the run's results.
        """
        selection = _artifact_selection(artifacts)
        endpoint = f"{_RUNS}/{_id_path_segment(run_id, call='get_run_result', what=_RUN_ID_ARGUMENT)}/results"
        if selection is not None:
            endpoint = f"{endpoint}?{urlencode({'artifacts': ','.join(selection)}, safe=',')}"
        url = self._url(endpoint)
        response = await self._send("GET", url, content=None, request_timeout=_POLL_REQUEST_TIMEOUT_SECONDS)
        status_code = response.status_code

        if status_code in {202, 503}:
            retry_after = _parse_retry_after(response.headers)
            return RunResultRunning(
                pipeline_run_id=run_id,
                retry_after_seconds=retry_after if retry_after is not None else _DEFAULT_DEGRADED_RETRY_SECONDS,
            )
        if status_code == 409:
            conflict = _run_result_conflict(run_id, response)
            if conflict is not None:
                return conflict
            self._raise_v1_refusal(method="GET", endpoint=endpoint, response=response)

        await self._raise_if_lifecycle_unavailable_off_hosted(status=response.status_code, body=response.text, url=url)
        if not response.is_success:
            self._raise_v1_refusal(method="GET", endpoint=endpoint, response=response)
        wants_main_stuff = selection is None or RunArtifact.MAIN_STUFF in selection

        result = self._read_v1_answer(RunResults.model_validate, method="GET", endpoint=endpoint, response=response)
        if follow_artifact_links:
            result = await _follow_artifact_links_impl(self, result)
        # A completed run asked for its main stuff must deliver one, inline or by reference: a main stuff handed back
        # by reference is there, at the end of its link. `is None` covers both the missing-key and explicit-null cases
        # (a present-but-falsy main stuff — `[]`, `0` — stays). A selection that left `main_stuff` out asked for
        # none, so its absence there is the answer, not a fault.
        if wants_main_stuff and result.main_stuff is None and result.artifact_link(RunArtifact.MAIN_STUFF) is None:
            msg = f"Completed run '{run_id}' returned no main stuff — a completed run always delivers a main stuff."
            raise MissingMainStuffError(msg, run_id=run_id)
        if load_stored_texts and wants_main_stuff:
            result = await self._with_stored_texts_loaded(result, selection=selection)
        return RunResultCompleted(pipeline_run_id=run_id, result=result)

    async def _with_stored_texts_loaded(self, result: RunResults, *, selection: Sequence[RunArtifact] | None) -> RunResults:
        """`result` with the stored texts of its `main_stuff` loaded, the concepts read beside it when its read left
        them out; only `main_stuff` changes.

        A read that carried the concepts is walked by them at once, which costs no request when nothing is stored. A
        read that left them out reads them again only when `main_stuff` holds a value shaped like a stored text's
        reference (`may_hold_stored_texts`), so a narrowed read of images and documents stays one request.
        """
        if result.main_stuff is None:
            return result
        # A concept artifact handed back by reference, from a read that did not follow its links, says nothing until
        # fetched: it is read like one the selection left out, only when worth it.
        linked_concepts = holds_artifact_links(result, CONCEPT_ARTIFACTS)
        if (not carries_concept_artifacts(selection) or linked_concepts) and not may_hold_stored_texts(result.main_stuff):
            return result
        # The loader fetches a linked concept artifact for the load alone: the result handed back keeps its links.
        source = await with_concept_artifacts(self, result, selection=selection)
        try:
            loaded = await _load_stored_texts_impl(self, source)
        except StoredTextLoadError as exc:
            if exc.wire_results is not None:
                # The answer the caller asked for, without the concepts read again beside it for the load alone.
                exc.wire_results = result
            raise
        if loaded.main_stuff is source.main_stuff:
            return result
        return result.model_copy(update={"main_stuff": loaded.main_stuff})

    async def wait_for_result(
        self,
        run_id: str,
        options: WaitForResultOptions | None = None,
        *,
        artifacts: Sequence[RunArtifact] | None = None,
        load_stored_texts: bool = True,
        follow_artifact_links: bool = True,
    ) -> RunResults:
        """Poll a run to a terminal state and return its result.

        Resolves on `COMPLETED`, raises `RunFailedError` on any other terminal status — carrying the
        run's status, the `run.failed` problem as `problem`, and the run's own problem as `run_error` — and raises
        `RunTimeoutError` if `timeout_seconds` elapses first (the run keeps executing server-side —
        resume later by `run_id`). Honors the server's `Retry-After`. A poll that gets no answer
        raises `ApiUnreachableError` at once, the loop not retrying it. Async-native: cancelling the
        awaiting task raises `asyncio.CancelledError` out of this loop, leaving the run resumable,
        on every supported Python version, even when the cancellation lands in the step a poll answers.
        `artifacts` narrows every results read of the loop, and `load_stored_texts` (on by default) loads the
        result's stored texts, exactly as on `get_run_result`. `timeout_seconds` bounds the whole wait, the load of the
        stored texts included: a run that completed but whose texts did not load in the time left raises
        `RunTimeoutError` saying so, and `get_run_result` reads it again, `load_stored_texts=False` returning the wire
        shape at once. A completed result that does not yet say which of its values are stored texts (its
        `output_form`, which the runtime writes after `main_stuff`, not yet there) is polled again, at most
        `MAX_CONCEPTS_MISSING_POLLS` times, before the wait raises `StoredTextLoadError` (`concepts_missing`). A form that is
        there and that this version cannot read raises at once (`concepts_unreadable`).
        `follow_artifact_links` (on by default) fetches the artifacts the completed result handed back by reference
        into their fields, as on `get_run_result`, after the status read and before the stored-text load, under the same
        deadline, so a referenced `working_memory` tells the load which values are texts; `False` returns the links.

        With `options.on_progress`, each poll that finds the run still running also reads
        `get_run_progress` and hands the callback every snapshot fresher than the last it delivered
        (`is_fresher_run_progress`). That read is bounded by the time the wait has left, so it never holds
        the wait past `timeout_seconds`; a progress read that fails otherwise only skips that poll's
        snapshot, and a server answering that it has no progress route is not asked again during the wait
        (see `WaitForResultOptions.on_progress`).
        """
        # Refused before the first poll, so an empty selection never waits out a timeout to fail.
        _artifact_selection(artifacts)
        opts = options or WaitForResultOptions()
        started_at = monotonic()
        attempt = 0
        # No progress request at all unless the caller asked for progress; `None` again once the server has
        # answered that it serves no progress route.
        on_progress = opts.on_progress
        delivered: RunProgress | None = None
        concepts_missing_polls = 0

        def timeout_message() -> str:
            # A wait that saw the run complete, its result still lacking the concepts that tell its texts apart,
            # ends on its texts, never on a run still going.
            if concepts_missing_polls:
                return _loading_timeout_message(run_id, opts.timeout_seconds)
            return _timeout_message(run_id, opts.timeout_seconds)

        while True:
            elapsed = monotonic() - started_at
            remaining = opts.timeout_seconds - elapsed
            if remaining <= 0:
                raise RunTimeoutError(timeout_message(), run_id=run_id, timeout_seconds=opts.timeout_seconds)

            # `asyncio.timeout`, never `asyncio.wait_for`: on Python 3.11, `wait_for` returns a poll that
            # finished in the same loop step as a cancellation of the awaiting task, swallowing it.
            # The status read never loads: the load runs below under what the wait has left, so a timeout says
            # truthfully whether the run had completed.
            try:
                async with asyncio.timeout(remaining):
                    state = await self.get_run_result(run_id, artifacts=artifacts, load_stored_texts=False, follow_artifact_links=False)
            except TimeoutError as exc:
                raise RunTimeoutError(timeout_message(), run_id=run_id, timeout_seconds=opts.timeout_seconds) from exc

            if isinstance(state, RunResultCompleted):
                if not load_stored_texts and not follow_artifact_links:
                    return state.result
                try:
                    return await self._load_within_wait(
                        state.result,
                        artifacts=artifacts,
                        opts=opts,
                        started_at=started_at,
                        follow_artifact_links=follow_artifact_links,
                        load_stored_texts=load_stored_texts,
                    )
                except StoredTextLoadError as exc:
                    # A result read between the runtime's writes of `main_stuff` and `output_form`: poll again, a few
                    # times, before saying the result does not tell its texts apart.
                    if exc.reason != STORED_TEXT_CONCEPTS_MISSING or concepts_missing_polls >= MAX_CONCEPTS_MISSING_POLLS:
                        raise
                    concepts_missing_polls += 1
            if isinstance(state, RunResultFailed):
                msg = state.message
                raise RunFailedError(msg, run_id=run_id, status=state.status, problem=state.problem)

            # The run is still running, or its completed result does not yet say which values are texts — report the
            # progress of a running run when asked, then decide whether to keep waiting.
            if on_progress is not None and isinstance(state, RunResultRunning):
                # The deadline is checked again before the progress read and bounds it, and the elapsed time
                # below is taken after it, so a slow progress read never holds the wait past its timeout.
                remaining = opts.timeout_seconds - (monotonic() - started_at)
                if remaining <= 0:
                    raise RunTimeoutError(timeout_message(), run_id=run_id, timeout_seconds=opts.timeout_seconds)
                try:
                    progress = await self._read_progress_while_waiting(run_id, time_left_seconds=remaining)
                except TimeoutError as exc:
                    raise RunTimeoutError(timeout_message(), run_id=run_id, timeout_seconds=opts.timeout_seconds) from exc
                except RunLifecycleUnavailableError:
                    # A server without the route answers every read with the same 404: stop asking.
                    on_progress = None
                else:
                    if progress is not None and is_fresher_run_progress(progress, delivered):
                        delivered = progress
                        on_progress(progress)

            attempt += 1
            elapsed = monotonic() - started_at
            if elapsed >= opts.timeout_seconds:
                raise RunTimeoutError(timeout_message(), run_id=run_id, timeout_seconds=opts.timeout_seconds)
            if opts.on_poll is not None:
                opts.on_poll(PollInfo(attempt=attempt, elapsed_seconds=elapsed))

            retry_seconds = state.retry_after_seconds if isinstance(state, RunResultRunning) and state.retry_after_seconds is not None else 0
            wait_seconds = min(max(opts.interval_seconds, retry_seconds), opts.timeout_seconds - elapsed)
            await asyncio.sleep(wait_seconds)

    async def _load_within_wait(
        self,
        result: RunResults,
        *,
        artifacts: Sequence[RunArtifact] | None,
        opts: WaitForResultOptions,
        started_at: float,
        follow_artifact_links: bool,
        load_stored_texts: bool,
    ) -> RunResults:
        """A completed result of `wait_for_result` with its links followed and its stored texts loaded within the time
        the wait has left.

        The links the load reads come first, `main_stuff` and the concept artifacts, so a referenced `working_memory`
        tells the load which values are texts, and only those: a load that finds the concepts missing polls again, so
        nothing else is fetched before it has passed. The other links are followed last. A result with nothing to fetch
        or load returns without waiting on anything, so even a wait whose time is spent hands it back; one whose load
        outlasts the wait raises `RunTimeoutError` saying the run completed.
        """
        remaining = max(opts.timeout_seconds - (monotonic() - started_at), 0)
        try:
            async with asyncio.timeout(remaining):
                current = result
                if follow_artifact_links and load_stored_texts:
                    current = await _follow_artifact_links_impl(self, current, artifacts=_LOAD_ARTIFACTS)
                if load_stored_texts:
                    current = await self._with_stored_texts_loaded(current, selection=artifacts)
                if follow_artifact_links:
                    current = await _follow_artifact_links_impl(self, current)
                return current
        except TimeoutError as exc:
            msg = _loading_timeout_message(result.pipeline_run_id, opts.timeout_seconds)
            raise RunTimeoutError(msg, run_id=result.pipeline_run_id, timeout_seconds=opts.timeout_seconds) from exc

    async def _read_progress_while_waiting(self, run_id: str, *, time_left_seconds: float) -> RunProgress | None:
        """One progress read of `wait_for_result`'s loop, best effort: the snapshot, or `None` when the read failed.

        The results read, not the progress, is the truth about the run, so a read that got no answer
        (`ApiUnreachableError`) or an answer that is no snapshot (`ApiResponseError`: a `503` while the
        platform cannot read the run's events, a body the SDK cannot read) skips that poll's snapshot.
        `asyncio.timeout`, as around the results read, bounds the read by the time the wait has left.

        Raises:
            TimeoutError: The wait's time ran out during the read, which the loop raises as its `RunTimeoutError`.
            RunLifecycleUnavailableError: The server serves no progress route, which the loop stops asking.
        """
        try:
            async with asyncio.timeout(time_left_seconds):
                return await self.get_run_progress(run_id)
        except (ApiUnreachableError, ApiResponseError):
            return None

    @override
    async def version(self) -> VersionInfo:
        """Protocol + runner versions — `GET /v1/version` (public), the handshake for feature detection.

        Identical to the inherited route, except for its time limit: the answer is small and the
        hosted gateway caps responses at ~30s, so it gets `request_timeout_seconds` capped at the poll
        budget rather than the whole blocking-execute ceiling, as `@pipelex/sdk`'s `version` gets the
        poll budget. `start_and_wait` asks it
        first, and a host that accepts the connection and never answers must not hold the run for
        twenty minutes before the start is even sent.

        While `_method_tree_files` prepares a tree, the handshake it took for it is the answer
        (`_TREE_HANDSHAKE`), so the base's preparation, which asks the handshake for a tree past the
        inline threshold, sends no second one.

        Raises:
            ApiResponseError: If the server answers non-2xx, or a 2xx that is not a version.
            ApiUnreachableError: No answer came back.
        """
        held = _TREE_HANDSHAKE.get()
        if held is not None:
            return held
        token = _REQUEST_TIMEOUT_OVERRIDE.set(_quick_request_timeout_seconds(self.request_timeout_seconds))
        try:
            with self._reading_inherited_answer(method="GET", endpoint="version"):
                return await super().version()
        finally:
            _REQUEST_TIMEOUT_OVERRIDE.reset(token)

    @override
    async def models(self, category: ModelCategory | None = None) -> ModelDeck:
        """The model deck the runner can route to — `GET /v1/models[?type=]`, the inherited route.

        Overridden only so that a 2xx answer that is not a deck raises this SDK's `ApiResponseError`, as
        every route's does (`_reading_inherited_answer`).

        Args:
            category: Optional filter (`llm`, `extract`, `img_gen`, `search`, `judgment`, `transcription`, `speech_gen`).

        Raises:
            ApiResponseError: If the server answers non-2xx, or a 2xx that is not a model deck.
            ApiUnreachableError: No answer came back.
        """
        endpoint = f"models?type={quote(category, safe='')}" if category is not None else "models"
        with self._reading_inherited_answer(method="GET", endpoint=endpoint):
            return await super().models(category)

    async def _read_run_target(self) -> _RunTarget:
        """What the configured server is, read from the `GET /v1/version` handshake: the Pipelex Hosted API
        (`implementation` `pipelex-hosted`), a bare `pipelex-api` runner, or another runner.

        The rule, the one `@pipelex/sdk` follows: only a readable handshake is kept, for the client's lifetime. An
        answer that is no usable version — a non-2xx status, a body that is not JSON, not UTF-8 or no version, or one
        that arrived and could not be decoded, such as a broken gzip stream, which `_send_and_read` reports as an
        `ApiResponseError` (`_undecodable_answer`) — reads as `OTHER` for this call alone, not confirmed hosted, and
        the next call asks again.

        Raises:
            ApiUnreachableError: The handshake got no answer. Nothing is kept, so the next call asks again, and no run
                is sent to a host that did not answer: sending it would wait a second time for the same silence.
        """
        if self._run_target is not None:
            return self._run_target
        try:
            info = await self.version()
        # The server answered with something that is no version, each an `ApiResponseError`: not confirmed hosted,
        # and not kept. An `ApiUnreachableError` got no answer at all: it propagates, and nothing is kept.
        except ApiResponseError:
            return _RunTarget.OTHER
        implementation = (info.model_extra or {}).get("implementation")
        if implementation == _HOSTED_IMPLEMENTATION:
            self._run_target = _RunTarget.HOSTED
        elif implementation == _BARE_RUNNER_IMPLEMENTATION:
            self._run_target = _RunTarget.BARE_RUNNER
        else:
            self._run_target = _RunTarget.OTHER
        return self._run_target

    async def start_and_wait(
        self,
        pipe_code: str | None = None,
        *,
        files: MethodFiles | None = None,
        tree: MethodTree | Path | None = None,
        contents: Mapping[str, bytes | str] | None = None,
        inputs: PipelineInputs | WorkingMemoryAbstract[StuffType] | None = None,
        output_name: str | None = None,
        output_multiplicity: VariableMultiplicity | None = None,
        dynamic_output_concept_ref: str | None = None,
        extra: dict[str, Any] | None = None,
        wait_options: WaitForResultOptions | None = None,
        method_ref: str | None = None,
        method_id: str | None = None,
        callback_urls: Sequence[str] | None = None,
        workspace_id: str | None = None,
        artifacts: Sequence[RunArtifact] | None = None,
        load_stored_texts: bool = True,
        follow_artifact_links: bool = True,
        on_started: Callable[[PipelexRunResultStart], None] | None = None,
        on_starting: Callable[[], None] | None = None,
        idempotency_key: str | None = None,
    ) -> RunResults:
        """Start a run and wait for its result — the whole lifecycle in one call, self-healing
        across hosted and bare runners.

        - **Hosted** (the `/v1/version` handshake names `pipelex-hosted`): durable `start` + poll, the
          path that survives the gateway's ~30s synchronous ceiling and client disconnects, and never
          the blocking execute: a start the hosted API refuses, a `404` included, raises as it is.
        - **Bare runner** (`pipelex-api`): the blocking `POST /v1/execute`, which has no gateway
          cap off-platform and returns the native `pipe_output`.
        - **Any other target**, a runner naming another implementation or none, or a handshake that
          answered no usable version: the durable start first, and the blocking execute when the start
          is declined BEFORE any run is created, with a missing-route `404` (`RunLifecycleUnavailableError`)
          or a `501` `runtime.unsupported` naming `asynchronous execution`, so the fallback cannot
          double-run. A missing route is remembered, so later calls skip the durable attempt; the `501`
          is not, since an open runner resolves its orchestration per request, so each later call tries
          the start again.

        Every argument but `pipe_code` is keyword-only, the run sources (`files`, `tree`,
        `contents`, `method_ref`, `method_id`) among them, so no positional call reads one source as
        another.

        The method's tree, given as `files`, `tree` or `contents` as on `execute`, is prepared once,
        before the version handshake, its missing blobs uploaded then, and the `files` map it makes
        is what both paths send. That map, the method selectors — `method_ref` and `method_id`,
        documented on `execute` — and the run's `callback_urls` and `workspace_id` are forwarded on BOTH paths: a `method_ref` run must run
        the same fetched package on the blocking fallback, dropping `method_id` there would turn a server-side 422 that
        names the key into a silently different run, and a runner calls the webhooks once its blocking run has ended
        as the platform does.

        `artifacts` narrows the hosted results read, as on `get_run_result`. The blocking path
        ignores it: the execute response already holds every artifact, so there is nothing to save
        by narrowing it, and the result it returns answers for every field. `wait_options` tunes the
        hosted wait, its `on_progress` included, which the blocking path, having no run to read,
        never calls. `load_stored_texts` (on by default) loads the result's stored texts on both paths, as on
        `get_run_result`; `False` returns the wire shape. On the blocking path a text that cannot be loaded raises
        `StoredTextLoadError` carrying the completed result as its `wire_results`, since there is no run to read again.
        `follow_artifact_links` (on by default) fetches the artifacts the hosted read handed back by reference into their
        fields, as on `get_run_result`; the blocking path's answer carries every artifact inline, so it has none.

        `on_started` is called once with the start acknowledgement as soon as the durable run
        exists and before the first poll, so a caller that waits through this method holds the
        run's id while it waits: to show it, to log it, or to resume the run by it with
        `wait_for_result` after cancelling the wait, which leaves the run going on the server. It
        is never called on the blocking path, a bare runner's `POST /v1/execute` or the fallback to
        it, which has no run id to give before it answers. The callback runs synchronously and its
        return value is ignored; an exception it raises propagates out of this method before
        anything is polled, and the run it was told about keeps going.

        `on_starting` is called right before each request that may create a run is sent: the
        `POST /v1/start`, and the blocking `POST /v1/execute` of a bare runner or of the fallback to
        it. Until it is called no run exists, and none will once the task is cancelled, since a
        cancellation that landed during the version handshake stops this method before the start;
        so a caller that stops waiting before then can say no run was started. From then on, a run
        may exist before the API says so. It runs synchronously and its return value is ignored; an
        exception it raises propagates before the request is sent.

        An error from the start, or from the blocking execute, says whether that request may still have
        started a run whose id never reached the caller: its problem's `retry` is then `outcome_unknown`,
        since calling this method again could pay for the run twice, unless it is made with the same
        `idempotency_key`: look the run up in the run history first. An error from the wait, once
        `on_started` has named the run, started nothing, and its problem is about that run:
        `client.follow_failed` for a wait that ran out of time, whose step is to read the run again with
        `wait_for_result`, or `run.failed` for a run that ended without success, never a reason to call
        this method again.

        `idempotency_key` rides the durable start, as on `start`, so a call that failed while its start may
        have created a run can be made again with the same arguments and the same key: the hosted API
        answers the start with the run the first call started, and the wait follows it. The blocking execute
        carries no key, on a bare runner and on the fallback after a declined start alike: a runner serving it
        has no idempotency to honour it, so a call that failed there may have run the method, and calling again
        runs it again. A malformed key is refused before the version handshake.

        Raises:
            RequestArgumentError: The arguments are refused, as on `start` and `execute`, before
                anything is sent.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file of a `tree` or `contents` the API lacks could not be
                uploaded, so no run was started.
            RunFailedError: If the run reaches a terminal status other than COMPLETED.
            RunTimeoutError: If the poll budget elapses (the run keeps executing — resume by id).
            ApiUnreachableError: If no answer came back from the start, the blocking execute or
                a poll (DNS / connect / TLS / timeout).
        """
        # Refused before anything starts, so an empty selection never costs a run.
        _artifact_selection(artifacts)
        # Before the handshake too: a key the start would refuse is the caller's to fix, whatever runs.
        _idempotency_key_of(idempotency_key)
        # The sources are checked before the tree is prepared, so a refused pairing uploads nothing; `start`
        # and `execute` check them again, unchanged, against the `files` map the tree made.
        _checked_run_extensions(
            call="start_and_wait",
            files_given=files is not None,
            tree=tree,
            contents=contents,
            extra=extra,
            method_ref=method_ref,
            method_id=method_id,
            callback_urls=callback_urls,
            workspace_id=workspace_id,
        )
        method_files, withheld = await self._method_tree_files(
            call="start_and_wait", files=files, files_given=files is not None, tree=tree, contents=contents, unsent=_RUN_NOT_STARTED
        )
        # The map is prepared: the start, or the execute it falls back to, sends it as it stands.
        with naming_withheld(withheld), _files_map_prepared():
            target = await self._read_run_target()
            durable = target is _RunTarget.HOSTED or (target is _RunTarget.OTHER and not self._durable_start_declined)
            blocking = functools.partial(
                self._execute_blocking,
                pipe_code=pipe_code,
                files=method_files,
                inputs=inputs,
                output_name=output_name,
                output_multiplicity=output_multiplicity,
                dynamic_output_concept_ref=dynamic_output_concept_ref,
                extra=extra,
                method_ref=method_ref,
                method_id=method_id,
                callback_urls=callback_urls,
                workspace_id=workspace_id,
                load_stored_texts=load_stored_texts,
            )
            if durable:
                # A cancellation that landed while the handshake's answer was read stops here, before
                # the start is sent, rather than at the start's own first wait.
                await asyncio.sleep(0)
                try:
                    if on_starting is not None:
                        on_starting()
                    started = await self.start(
                        pipe_code=pipe_code,
                        files=method_files,
                        inputs=inputs,
                        output_name=output_name,
                        output_multiplicity=output_multiplicity,
                        dynamic_output_concept_ref=dynamic_output_concept_ref,
                        extra=extra,
                        method_ref=method_ref,
                        method_id=method_id,
                        callback_urls=callback_urls,
                        workspace_id=workspace_id,
                        idempotency_key=idempotency_key,
                    )
                except (RunLifecycleUnavailableError, ApiResponseError) as exc:
                    # A confirmed hosted target never falls back: its refusal raises as it is. Elsewhere, a start
                    # declined before any run exists falls back to the blocking execute. Only a missing route is kept:
                    # an open runner resolves its orchestration per request, so a 501 declining asynchronous
                    # execution can refuse this start and take the next.
                    if target is _RunTarget.HOSTED or not _declines_durable_start(exc):
                        raise
                    if isinstance(exc, RunLifecycleUnavailableError):
                        self._durable_start_declined = True
                    await asyncio.sleep(0)
                    if on_starting is not None:
                        on_starting()
                    return name_withheld(await blocking(caller=_ExecuteCaller.FALLBACK), withheld)
                if on_started is not None:
                    on_started(name_withheld(started, withheld))
                results = await self.wait_for_result(
                    started.pipeline_run_id,
                    options=wait_options,
                    artifacts=artifacts,
                    load_stored_texts=load_stored_texts,
                    follow_artifact_links=follow_artifact_links,
                )
                return name_withheld(results, withheld)

            await asyncio.sleep(0)
            if on_starting is not None:
                on_starting()
            caller = _ExecuteCaller.FALLBACK if self._durable_start_declined else _ExecuteCaller.BARE_RUNNER
            return name_withheld(await blocking(caller=caller), withheld)

    async def _execute_blocking(
        self,
        *,
        pipe_code: str | None,
        files: MethodFiles | None,
        inputs: PipelineInputs | WorkingMemoryAbstract[StuffType] | None,
        output_name: str | None,
        output_multiplicity: VariableMultiplicity | None,
        dynamic_output_concept_ref: str | None,
        extra: dict[str, Any] | None,
        method_ref: str | None = None,
        method_id: str | None = None,
        callback_urls: Sequence[str] | None = None,
        workspace_id: str | None = None,
        load_stored_texts: bool = True,
        caller: _ExecuteCaller = _ExecuteCaller.BARE_RUNNER,
    ) -> RunResults:
        """Blocking `POST /v1/execute` adapted onto `RunResults` — the bare-runner path, `caller` saying which of
        `start_and_wait`'s paths sends it.

        Forwards every protocol field PLUS every extension surface: the runner-resolved
        `method_ref`, the hosted `method_id` and `workspace_id`, and the generic `extra` passthrough. An
        extension-only call (`{extra}` with no pipe_code) or a vendor selector riding `extra`
        must survive this path, not just the durable one — a `method_ref` run must run the
        same fetched package here, and a hosted `method_id` must reach the server too, so a
        runner that cannot resolve it says so instead of the client silently dropping it.

        The lift onto `RunResults` parses the run's artifacts, so an answer `execute` took can still be
        one this path cannot read, such as one whose usage records are malformed; it raises the same `ApiResponseError` as an answer
        `execute` itself cannot read (`_reading_inherited_answer`). Its stored texts are loaded unless
        `load_stored_texts` is `False`, the answer carrying every artifact the concepts are read from. A load that
        fails raises `StoredTextLoadError` with the completed result on `wire_results`: a bare runner keeps no run to
        read again, and a runner older than pipelex-api 0.118.0 serves no bulk resolve route, so any stored reference
        fails to load there.
        """
        with _creating_run(), self._reading_inherited_answer(method="POST", endpoint="execute"):
            result = await self._execute_run(
                pipe_code=pipe_code,
                files=files,
                inputs=inputs,
                output_name=output_name,
                output_multiplicity=output_multiplicity,
                dynamic_output_concept_ref=dynamic_output_concept_ref,
                extra=extra,
                method_ref=method_ref,
                method_id=method_id,
                callback_urls=callback_urls,
                workspace_id=workspace_id,
                caller=caller,
            )
            lifted = results_from_execute(result)
        if not load_stored_texts:
            return lifted
        try:
            return await self._with_stored_texts_loaded(lifted, selection=None)
        except StoredTextLoadError as exc:
            # The answer is the only copy of a completed run: the error carries it.
            exc.wire_results = lifted
            raise

    # ── Pipelex product surface (hosted management routes) ─────────────────
    #
    # The hosted catalog/account routes the Pipelex Studio drives. Every one rides the same
    # `{base}/v1/*` surface, `Authorization: Bearer`, org-from-JWT contract as the protocol
    # routes, and goes through `_request_product`, which maps a non-2xx `problem+json` to a
    # typed `ApiResponseError` — branch on `.code`, never the HTTP status.

    async def get_me(self) -> UserProfile:
        """The authenticated user's profile — `GET /v1/me`."""
        return await self._request_product("GET", "me", read=UserProfile.model_validate)

    async def list_methods(
        self,
        *,
        q: str | None = None,
        published: bool | None = None,
        created_by: str | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> MethodPage:
        """List one page of the caller's saved methods — `GET /v1/methods`.

        Args:
            q: Server-side case-insensitive substring match over name and description,
                applied across the whole catalog rather than within the returned page.
            published: `True` lists only the methods with a published version, `False` only those
                never published, sent as `published=true` or `published=false`; `None` lists both.
                It combines with `q`.
            created_by: Only the methods one member created: `"me"` for the caller's own, resolved by
                the platform from the authenticated identity, or that member's user id, sent as
                `created_by`; `None` lists every member's. It combines with `q` and `published`, and a
                user id naming nobody lists nothing.
            limit: Page size. The API supplies the default and caps the maximum.
            cursor: The `next_cursor` of the previous page, passed back opaquely.

        Returns:
            A `MethodPage` of `MethodSummary` rows, ordered by creation, newest first, each carrying
            the method's publish state (`latest_version`, `latest_published`, `draft_digest`) and who
            created it (`created_by_user_id`). `next_cursor` is `None` on the last page. `q`,
            `published` and `created_by` filter after the index read, so a page can come back empty
            and still carry a `next_cursor`: keep following it. For the whole catalog, prefer
            `iterate_methods`, which follows the cursors and cannot truncate.
        """
        query = _product_query({"q": q, "published": _query_flag(published), "created_by": created_by, "limit": limit, "cursor": cursor})
        return await self._request_product("GET", f"methods{query}", read=MethodPage.model_validate)

    async def iterate_methods(
        self,
        *,
        q: str | None = None,
        published: bool | None = None,
        created_by: str | None = None,
        limit: int | None = None,
    ) -> AsyncIterator[MethodSummary]:
        """Yield every saved method, following the cursors — `GET /v1/methods`.

        There is deliberately no `list_all_methods()`: an all-at-once helper needs a cap, and
        a cap is the silent truncation paging was introduced to remove.

        It takes the filters `list_methods` takes and sends them with every page. The loop keeps
        going **through an empty page that carries a live cursor**, because `q`, `published` and
        `created_by` are post-read filters over a bounded index slice per request, so
        `{items: [], next_cursor: "…"}` means "keep going", not "done". It stops when `next_cursor`
        is `None`, and also when the server hands back the cursor it was just sent — checked
        *before* yielding, so a stuck cursor never double-counts a page.

        Raises:
            PagingNotTerminatingError: If the server never stops handing out cursors.
        """
        async for method_summary in _follow_cursor(
            "Method",
            lambda cursor: self.list_methods(q=q, published=published, created_by=created_by, limit=limit, cursor=cursor),
        ):
            yield method_summary

    async def list_method_templates(
        self,
        *,
        ordering: str | None = None,
        category: str | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> MethodTemplatePage:
        """One page of the template catalog — `GET /v1/method-templates`.

        The catalog is the public methods of the organization the deployment names as its templates
        organization, the same for every caller. The templates the ordering lists lead, in its order, and
        every other template follows by name. Each `MethodTemplate` carries the method's id and name, its
        latest published version's number, description and categories, its organization's display name and
        each thumbnail with its size and a link to its bytes valid for about fifteen minutes. A template
        reads, runs and copies by its `method_id`, as another organization's public method does
        (`get_method`, `copy_method`).

        Args:
            ordering: The ordering to serve, such as `default` or an arm of a test; `None`, or a name that is
                unknown or malformed, serves `default`. The page's `ordering` names the one served.
            category: Keep the templates of this category, by its slug, in the same order; a slug no template
                shows keeps none.
            limit: Page size, from 1 to 200; the API defaults to 50 and refuses one outside that range with a
                `422`.
            cursor: The `next_cursor` of the previous page, passed back opaquely with the same `ordering` and
                `category`, which the cursor does not hold.

        Returns:
            A `MethodTemplatePage`: the page's templates, `next_cursor` (`None` on the last page), the name of
            the ordering served (`None` when there is none, the templates then listed by name), and, whatever
            the filter, every category at least one template shows, with its labels, in the catalog's order,
            so no tab drawn from it is ever empty; `list_method_categories` reads the whole list.
            `iterate_method_templates` follows the cursor.

        Raises:
            ApiResponseError: `403` `pipelex.org.required` without an active organization; `422`
                `request.invalid` for a `limit` outside 1 to 200 or a cursor of another listing; `422`
                `request.malformed` for a cursor that does not decode; `500`
                `runtime.misconfigured` when the templates organization the deployment names has no record or a
                link cannot be signed; `503` `runtime.unavailable`, safe to retry; a `200` the SDK cannot read,
                reported with every link redacted.
        """
        query = _product_query({"ordering": ordering, "category": category, "limit": limit, "cursor": cursor})
        return await self._request_product("GET", f"method-templates{query}", read=MethodTemplatePage.model_validate, carries_links=True)

    async def iterate_method_templates(
        self,
        *,
        ordering: str | None = None,
        category: str | None = None,
        limit: int | None = None,
    ) -> AsyncIterator[MethodTemplate]:
        """Yield every template of the catalog, in the order served, following the cursors — `GET /v1/method-templates`.

        Every page is asked for with the same `ordering` and `category`. It stops when `next_cursor` is
        `None`, and when the server hands back the cursor it was just sent. The ordering served and the
        categories are on each page, so read one page with `list_method_templates` when you need them.

        Raises:
            PagingNotTerminatingError: If the server never stops handing out cursors.
        """
        async for template in _follow_cursor(
            "Method template",
            lambda cursor: self.list_method_templates(ordering=ordering, category=category, limit=limit, cursor=cursor),
        ):
            yield template

    async def list_method_categories(self) -> MethodCategoryList:
        """The catalog's whole list of categories — `GET /v1/method-categories`.

        Every category an admin of the platform put on the list, in the catalog's order, whether or not a
        template shows it, the same for every caller. Each `MethodCategory` carries its `slug`, the one a
        manifest declares, its English `label`, and its `labels` by language tag, which may lack a language the
        platform added after the category was stored, so show `labels.get(locale, label)`. A template shows
        under the categories its manifest declares that are on this list, so this is the list a method's
        categories are picked from; `list_method_templates` names, on every page, only the categories some
        template shows, for the tabs a client draws.

        Returns:
            A `MethodCategoryList`: its `categories`, in the catalog's order.

        Raises:
            ApiResponseError: `403` `pipelex.org.required` without an active organization; `503`
                `runtime.unavailable`, safe to retry; a `200` the SDK cannot read, such as a category without a
                string `slug`, `label` and `labels` of strings.
        """
        return await self._request_product("GET", "method-categories", read=MethodCategoryList.model_validate)

    async def get_method(self, method_id: str) -> MethodDetail | PublicMethodDetail:
        """Read one method with its files — `GET /v1/methods/{id}`.

        One of the caller's organization's methods answers a `MethodDetail`: its identity, its draft
        (`files`, `input_data`) with the draft's token (`updated_at`) and digest (`draft_digest`), and its
        latest published version's summary (`latest_version`, `latest_published`), whatever the publish
        state: a method never published reads with both `None`, never as an error. `files` lists the
        draft's tree in tree path order, each file with its SHA-256, its size and a link to its bytes valid
        for about fifteen minutes, and is empty for an empty draft; `write_method_tree` brings the tree to
        disk.

        **Another organization's public method reads too, in a narrower shape**, a `PublicMethodDetail`: its
        latest published version, that version's description, categories and files, and nothing of its
        draft or of the owner's people, so no `updated_at` to write or publish with. Branch on the class
        (`isinstance(method, MethodDetail)`) before reading the draft.

        Takes a bare catalog id: the method routes address the method itself, never a version of
        it. A caller holding `mt_…@3` strips the suffix with
        `pipelex_sdk.method_selector.parse_method_selector` and reads that version with
        `get_method_version`. Every method route raises `RequestArgumentError` for a suffixed id,
        before any request, rather than read back the `404` the platform would answer, and for an
        id that is empty, `.` or `..`, which the URL would resolve into another route's path, or
        that holds a lone surrogate, which a URL cannot carry.

        Raises:
            ApiResponseError: `404` `pipelex.catalog.not_found` for an unknown method, for another
                organization's internal one, and for a public one made internal again or being erased;
                `409` `pipelex.catalog.being_deleted` while the erasure of the caller's own method runs; a
                `500` `runtime.unexpected` for a method whose tree the platform holds no record of; a `200`
                the SDK cannot read, a listing whose `sha256` is not 64 lowercase hex digits among them and an
                answer without `updated_at` that carries a member only the owner's read has,
                reported with every link redacted.
        """
        return await self._request_product("GET", _method_path(method_id, call="get_method"), read=read_method, carries_links=True)

    async def create_method(self, write_input: MethodWriteInput) -> MethodData:
        """Create a method — `POST /v1/methods`.

        The new method holds its tree as its draft and has no published version, so its bare id
        answers `409 pipelex.catalog.not_published` on the run and tooling routes until its first
        `publish_method`; its draft runs as `mt_…@draft` at once.

        The tree is `write_input.files`, sent as `prepare_files_map` prepares it, or `tree` or `contents`, which the client
        sends inline when its inline map weighs 256 KiB or less, and for a `tree` no more than the
        platform's version handshake announces it takes inline, or when the platform keeps no blob
        store, and otherwise every file by hash, after asking `POST /v1/blobs/missing` which files the
        organization lacks and uploading those (`mthds`'s `prepare_files`): a file uploaded once is
        never uploaded again. With none of the three, the draft is empty.

        Raises:
            RequestArgumentError: Two forms of the tree were given, `contents` holds no file, or
                `contents` holds a value that is neither bytes nor text.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file the organization lacks could not be uploaded.
            TreeLimitError: A `tree` given as a path passes a limit the deployment announces
                (`mthds.method_tree.exceptions`).
            MethodTreeRefusedError: A `tree` given as a path breaks the standard's rules, or holds
                no file (`EmptyMethodTreeError`).
            TreeSourceError: A `tree` given as a path is missing, or a file of `tree` cannot be read
                or changed since it was listed.
            ApiResponseError: `422` `method.package_invalid` for a map the standard refuses, naming the
                path in its `params`, and for a tree past one of the deployment's limits, its `params`
                carrying `reason` `too_large` and the integer `limit`; `422` `request.invalid` for a hash
                stated at another size than the one held; `422` `request.blobs_missing` for a hash entry
                whose bytes the organization does not hold; `413` `request.too_large` for a method that
                would leave no room for a publish.
        """
        files, withheld = await self._method_tree_files(
            call="create_method",
            files=write_input.files,
            files_given="files" in write_input.model_fields_set,
            tree=write_input.tree,
            contents=write_input.contents,
            unsent=_METHOD_NOT_SAVED,
        )
        body: dict[str, Any] = {"name": write_input.name}
        if files is not None:
            body["files"] = files
        if write_input.input_data is not None:
            body["input_data"] = write_input.input_data
        with naming_withheld(withheld):
            return name_withheld(await self._request_product("POST", "methods", body=body, read=MethodData.model_validate), withheld)

    async def write_draft(self, method_id: str, draft: MethodDraftInput) -> MethodData:
        """Replace a method's draft — `PUT /v1/methods/{id}/draft`.

        The draft is never validated on write, and writing it changes nothing for the callers of the
        method's bare id, who run the latest published version until the next `publish_method`.
        The write replaces the draft's whole tree, given in exactly one form: `files`, sent as `prepare_files_map` prepares it,
        an explicit `files=None` emptying the draft, or `tree` or `contents`, sent inline or by hash as
        `create_method` sends them. `input_data` left unset keeps the stored form inputs, and an
        explicit `input_data=None` clears them (see `MethodDraftInput`). With `expected_updated_at`,
        the write is a compare-and-swap on the draft token: a draft that moved since is refused, and
        nothing is written. Without it, last writer wins.

        A file of a `tree` or `contents` that looks like a secret is left out of what is sent, so the draft written
        no longer holds it, even if the draft before did; the answer's `withheld_files` names it.

        Args:
            method_id: The method's bare catalog id.
            draft: The draft to write.

        Returns:
            The method, with the draft's new token (`updated_at`) and digest (`draft_digest`).

        Raises:
            RequestArgumentError: The draft gives its tree in no form or in two, `contents` holds
                no file, or `contents` holds a value that is neither bytes nor text.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file the organization lacks could not be uploaded.
            TreeLimitError: A `tree` given as a path passes a limit the deployment announces.
            MethodTreeRefusedError: A `tree` given as a path breaks the standard's rules, or holds
                no file.
            TreeSourceError: A `tree` given as a path is missing, or a file of `tree` cannot be read
                or changed since it was listed.
            ApiResponseError: `409` `pipelex.catalog.update_conflict` for a draft that moved since the token;
                `404` `pipelex.catalog.not_found` for an unknown or foreign-org method; `409`
                `pipelex.catalog.being_deleted` while its erasure runs; the `422` refusals of a tree
                `create_method` lists; `413` `request.too_large` for a draft that would grow the method past
                the room a publish needs; `403` for a read-only key; a `503` that wrote nothing, safe to retry, when the
                method kept changing under the write.
        """
        endpoint = f"{_method_path(method_id, call='write_draft')}/draft"
        files_given = "files" in draft.model_fields_set
        if not files_given and draft.tree is None and draft.contents is None:
            msg = "write_draft() replaces the draft's whole tree: give it as files (files=None empties the draft), tree or contents."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="missing"))
        files, withheld = await self._method_tree_files(
            call="write_draft", files=draft.files, files_given=files_given, tree=draft.tree, contents=draft.contents, unsent=_METHOD_NOT_SAVED
        )
        body: dict[str, Any] = {"files": files}
        if "input_data" in draft.model_fields_set:
            body["input_data"] = draft.input_data
        if "expected_updated_at" in draft.model_fields_set:
            body["expected_updated_at"] = draft.expected_updated_at
        with naming_withheld(withheld):
            return name_withheld(await self._request_product("PUT", endpoint, body=body, read=MethodData.model_validate), withheld)

    async def _method_tree_files(
        self,
        *,
        call: str,
        files: Mapping[str, FileEntry] | None,
        files_given: bool,
        tree: MethodTree | Path | None,
        contents: Mapping[str, bytes | str] | None,
        unsent: str,
        read_scope: str | None = None,
    ) -> tuple[dict[str, FileEntry] | None, tuple[SecretFinding, ...]]:
        """The `files` a call sends, and the files of the tree left out of them: `files` as given, or `tree` or
        `contents` screened (`tree_screen.py`), then prepared, uploading what the API lacks.

        Every call taking a method's tree goes through here: the runs (`execute`, `start`,
        `start_and_wait`), `validate`, the crate requests and the saves. Each form is checked first, so
        a wrong one is refused before any request: `files` must be a map, `tree` a `MethodTree` or a
        path, a `str` read as the `Path` it names, and `contents` a map of bytes or text. `files` is
        then sent as `prepare_files_map` prepares it: as given while its inline entries weigh 256 KiB or
        less, with no request, and otherwise with its inline entries by hash.

        A `tree` costs one version handshake (`GET /v1/version`), which announces both the limits a
        path's tree is listed under (`list_method_tree`'s, so the listing runs here, off the event
        loop) and the largest inline map the API takes (`limits.method_tree.max_inline_bytes`). The
        preparation is `mthds`'s own (`prepare_files`): the tree is sent inline when its inline map
        weighs no more than the smaller of `DEFAULT_INLINE_TREE_MAX_BYTES` and that announced limit,
        or when the API keeps no blob store, and otherwise every file by hash, once the blobs
        `POST /v1/blobs/missing` names are uploaded; the base's own handshake, which it asks for a
        tree past the threshold, is answered with the one taken here (`_TREE_HANDSHAKE`), so no
        second one is sent. `contents` is prepared the same way
        (`prepare_files_from_contents`) with no handshake of its own, held to
        `DEFAULT_INLINE_TREE_MAX_BYTES` alone, so a small one costs no round trip, as `@pipelex/sdk`
        sends one and as the command-line cases both SDKs run record it: `mthds` asks the handshake
        only for a tree whose inline map passes that threshold.

        The files of a `tree` or `contents` that look like secrets are left out before anything of the tree
        is sent, and answered beside the map for the call to name; a `files` map is sent as given, its
        entries being ones the caller wrote.

        `unsent` says, in an upload's failure, what did not happen because of it: `the method was not
        saved` for a save, `the run was not started` for a run, `the request was not sent` for
        `validate` or a crate request. `read_scope`, a crate request's, is the scope
        `POST /v1/blobs/missing` is asked under (see `missing_blobs`).

        Raises:
            RequestArgumentError: Two forms were given, a form is of the wrong type, a `MethodTree`
                holds no file, or `contents` holds no file, a value that is neither bytes nor text,
                or a text no UTF-8 encoder takes.
            SecretFileRefusedError: A file every validation reads looks like a secret, or every file does.
            MethodFileTransferError: A file the API lacks could not be uploaded.
            TreeLimitError: A path's tree passes a limit the deployment announces.
            MethodTreeRefusedError: A path's tree breaks the standard's rules, or holds no file.
            TreeSourceError: A path is missing, or a file of the tree cannot be read or changed since it was listed.
            ApiResponseError: The version handshake answered non-2xx.
            ApiUnreachableError: The version handshake got no answer.
        """
        _tree_given(call=call, files_given=files_given, tree=tree, contents=contents)
        empty_draft = "; give files=None for an empty draft" if unsent == _METHOD_NOT_SAVED else ""
        given_tree = _given_tree(tree, call=call, remedy=empty_draft)
        given_files = _given_files(files, call=call)
        data = _contents_as_bytes(contents, call=call, remedy=empty_draft) if contents is not None else None
        if given_tree is None and data is None:
            if given_files is None or _FILES_MAP_PREPARED.get():
                return given_files, ()
            return await self._files_map_to_send(given_files, unsent=unsent, read_scope=read_scope), ()
        withheld: tuple[SecretFinding, ...] = ()
        if data is not None:
            data, withheld = await asyncio.to_thread(screen_contents, data, call=call, unsent=unsent)
        listed_tree: MethodTree | None = None
        version_info: VersionInfo | None = None
        inline_max_bytes = DEFAULT_INLINE_TREE_MAX_BYTES
        if given_tree is not None:
            version_info = await self.version()
            inline_max_bytes = _inline_tree_max_bytes(version_info)
            if isinstance(given_tree, Path):
                listed_tree = await asyncio.to_thread(list_method_tree, given_tree, limits=_announced_tree_limits(version_info))
            else:
                listed_tree = given_tree
            listed_tree, withheld = await asyncio.to_thread(screen_tree, listed_tree, call=call, unsent=unsent)
        # The base's own preparation, since this class's, a caller's entry point, screens what it is given.
        prepare_tree = super().prepare_files
        prepare_contents = super().prepare_files_from_contents
        read_scope_token = _TREE_READ_SCOPE.set(read_scope or None)
        handshake_token = _TREE_HANDSHAKE.set(version_info)
        try:
            with naming_withheld(withheld):
                prepare: Callable[[], Awaitable[dict[str, FileEntry]]]
                if listed_tree is not None:
                    prepare = functools.partial(prepare_tree, listed_tree, inline_max_bytes=inline_max_bytes)
                else:
                    prepare = functools.partial(prepare_contents, cast("dict[str, bytes]", data), inline_max_bytes=inline_max_bytes)
                return await self._prepared_tree_files(prepare, unsent=unsent), withheld
        finally:
            _TREE_HANDSHAKE.reset(handshake_token)
            _TREE_READ_SCOPE.reset(read_scope_token)

    @override
    async def prepare_files(self, tree: MethodTree, *, inline_max_bytes: int = DEFAULT_INLINE_TREE_MAX_BYTES) -> PreparedFiles:
        """The `files` map that sends a tree listed from a directory, for a caller sending one tree to several calls.

        `mthds`'s own preparation, inline when small and by hash otherwise, uploading the blobs the platform
        lacks, over the files the secret guard lets through: a file that looks like a secret is neither
        uploaded nor in the map, and the map's `withheld_files` names it. The calls the map is given to send it
        as it is and name nothing, so read the names here (`docs/method-trees.md`, "Secret files stay home").

        Raises:
            SecretFileRefusedError: A file every validation reads looks like a secret, or every file does.
            PipelineRequestError: The tree was not listed from a directory or holds no file.
            TreeSourceError: A file cannot be read, or changed since the tree was listed.
            ApiResponseError: The handshake or the blob route answered non-2xx.
            ApiUnreachableError: The handshake or the blob route got no answer.
            BlobUploadError: An upload failed, as the standard's own client raises it (`mthds.runners.api.exceptions`);
                not this SDK's error, so it does not name the files left out.
        """
        kept_tree, withheld = await asyncio.to_thread(screen_tree, tree, call="prepare_files", unsent=_NOTHING_SENT)
        with naming_withheld(withheld):
            return PreparedFiles(await super().prepare_files(kept_tree, inline_max_bytes=inline_max_bytes), withheld_files=withheld)

    @override
    async def prepare_files_from_contents(
        self, contents: Mapping[str, bytes], *, inline_max_bytes: int = DEFAULT_INLINE_TREE_MAX_BYTES
    ) -> PreparedFiles:
        """The `files` map that sends a tree whose bytes are at hand, by tree path, by the rule of `prepare_files`,
        the files that look like secrets left out and named the same way.

        Raises:
            SecretFileRefusedError: A file every validation reads looks like a secret, or every file does.
            PipelineRequestError: `contents` holds no file.
            ApiResponseError: The handshake or the blob route answered non-2xx.
            ApiUnreachableError: The handshake or the blob route got no answer.
            BlobUploadError: An upload failed, as the standard's own client raises it (`mthds.runners.api.exceptions`);
                not this SDK's error, so it does not name the files left out.
        """
        # Read once, here: the caller's mapping may change while the thread searches its values.
        given = dict(contents)
        kept, withheld = await asyncio.to_thread(screen_contents, given, call="prepare_files_from_contents", unsent=_NOTHING_SENT)
        with naming_withheld(withheld):
            return PreparedFiles(await super().prepare_files_from_contents(kept, inline_max_bytes=inline_max_bytes), withheld_files=withheld)

    async def prepare_files_map(self, files: MethodFiles, *, read_scope: str | None = None) -> dict[str, FileEntry]:
        """Make a `files` map one the platform takes inline, for a caller posting it to a route of its own.

        The calls taking a `files` map prepare it this way themselves; this serves a route the client
        does not call, such as the build assistant's `POST /v1/build-assistant/sessions/{id}/runs`. A
        map whose inline entries (a text, a Base64 entry) weigh no more than 256 KiB
        (`DEFAULT_INLINE_TREE_MAX_BYTES`) is answered as given, with no request, and so is a map carrying
        no inline entry. The weight is counted as the platform counts it against its `max_inline_bytes`:
        the map as JSON with no whitespace, in UTF-8, less each hash entry from its key to the end of its
        value. Past 256 KiB the version handshake is asked: when the platform keeps a blob store, each
        inline entry is hashed, `POST /v1/blobs/missing` is asked which of them the organization lacks,
        those are uploaded, and each inline entry is answered as its hash entry; when it keeps none, the
        map is answered as given. A hash entry given is answered as given and its file is never read or
        downloaded, since the organization holds it already. An inline entry whose bytes the client
        cannot read (a text holding a lone surrogate, Base64 that is not canonical, any other shape)
        stays as given, for the platform to refuse naming its path. The answer keeps the map's order,
        and hashing is deterministic, so a map prepared again answers the same map. The twin of
        `@pipelex/sdk`'s `prepareFilesMap`.

        Args:
            files: The method's tree as the protocol's map of file entries, inline and hash entries mixed.
            read_scope: The `read_scope` `POST /v1/blobs/missing` is asked under, for a request carrying one.

        Returns:
            The map to send as `files`.

        Raises:
            RequestArgumentError: `files` is not a map.
            MethodFileTransferError: A file the organization lacks could not be uploaded.
            ApiResponseError: The handshake or the blob route answered non-2xx.
            ApiUnreachableError: The handshake or the blob route got no answer.
        """
        given_files = _given_files(files, call="prepare_files_map")
        if given_files is None:
            msg = "prepare_files_map() takes the method's tree as a files map, from tree path to file entry, got None."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="not_a_map"))
        return await self._files_map_to_send(given_files, unsent=_REQUEST_NOT_SENT, read_scope=read_scope)

    async def _files_map_to_send(self, files: dict[str, FileEntry], *, unsent: str, read_scope: str | None) -> dict[str, FileEntry]:
        """The map that sends `files`: as given, or with its inline entries by hash past 256 KiB; see `prepare_files_map`.

        The blobs are asked for and uploaded through the base's own machinery (`missing_blobs`,
        `_upload_missing`), under `read_scope` (`_TREE_READ_SCOPE`), and a failed upload is raised as
        `_prepared_tree_files` raises one, its message ending with `unsent`.
        """
        if not _carries_inline_entry(files) or _inline_entries_bytes(files) <= DEFAULT_INLINE_TREE_MAX_BYTES:
            return files
        version_info = await self.version()
        if not version_info.blob_store:
            return files
        held_bytes = _inline_entries_bytes_by_path(files)
        if not held_bytes:
            return files
        tree_files = await asyncio.to_thread(tree_files_from_contents, held_bytes)
        file_of_blob: dict[str, TreeFile] = {}
        for tree_file in tree_files:
            file_of_blob.setdefault(tree_file.sha256, tree_file)
        blobs = [BlobRef(sha256=tree_file.sha256, size=tree_file.size) for tree_file in file_of_blob.values()]

        async def prepare() -> dict[str, FileEntry]:
            answer = await self.missing_blobs(blobs)
            await self._upload_missing(answer.missing, file_of_blob=file_of_blob, read=lambda tree_file: held_bytes[tree_file.path])
            by_path = {tree_file.path: tree_file for tree_file in tree_files}
            sent: dict[str, FileEntry] = {}
            for tree_path, entry in files.items():
                tree_file = by_path.get(tree_path)
                sent[tree_path] = entry if tree_file is None else HashFileEntry(sha256=tree_file.sha256, size=tree_file.size)
            return sent

        read_scope_token = _TREE_READ_SCOPE.set(read_scope or None)
        try:
            return await self._prepared_tree_files(prepare, unsent=unsent)
        finally:
            _TREE_READ_SCOPE.reset(read_scope_token)

    async def _prepared_tree_files(self, prepare: Callable[[], Awaitable[dict[str, FileEntry]]], *, unsent: str) -> dict[str, FileEntry]:
        """Run `mthds`'s tree preparation, its failures raised as this SDK's errors, each carrying a verdict.

        A failed upload, which the standard's client raises as its `BlobUploadError`, becomes a
        `MethodFileTransferError` whose message and members name the blob and the status, never the
        target's link or storage's error body, which can echo the signed request, so the standard's
        error, which keeps that body, is kept as neither the cause nor the context. An upload storage
        answered carries the problem its status reads as, never the one the standard's client read from
        the answer: a target that answers with a problem document of its own, as a runner signing its
        own upload targets does, may quote the signed request in it. An upload that got no usable answer
        has no status and carries the problem the standard's client stated for it: one that got no
        answer at all reads `client.unreachable` or `client.timeout` and is `unreachable`, and a target
        the client cannot send to reads `client.response_unreadable` and is `refused`. The API's own refusals and failures
        already carry a verdict, and the standard client's bare refusals become a `RequestArgumentError`.
        """
        transfer_error: MethodFileTransferError
        try:
            return await prepare()
        except _MthdsBlobUploadError as exc:
            upload_host = urlsplit(exc.upload_url).hostname or "storage"
            # The client's own problem names no link; a problem storage answered with may quote the signed request.
            problem: Problem | None
            if exc.status is not None:
                problem = None
                status_line = f"{exc.status} {exc.status_text or ''}".rstrip()
                msg = f"Uploading the file with SHA-256 {exc.sha256} to {upload_host} failed ({status_line}), so {unsent}."
                reason = method_file_transfer_reason_of_status(exc.status)
            else:
                problem = exc.problem
                match exc.problem.code:
                    case CoreCode.CLIENT_UNREACHABLE | CoreCode.CLIENT_TIMEOUT:
                        msg = f"Uploading the file with SHA-256 {exc.sha256} to {upload_host} failed: no answer came back, so {unsent}."
                        reason = MethodFileTransferReason.UNREACHABLE
                    case _:
                        msg = (
                            f"Uploading the file with SHA-256 {exc.sha256} failed: the API named an upload target the client cannot send to, "
                            f"so {unsent}."
                        )
                        reason = MethodFileTransferReason.REFUSED
            transfer_error = MethodFileTransferError(
                msg, operation=MethodFileTransferOperation.UPLOAD, reason=reason, sha256=exc.sha256, status=exc.status, problem=problem
            )
        except PipelineRequestError as exc:
            refined = _as_sdk_error(exc)
            if refined is exc:
                raise
            raise refined from exc
        # Raised outside the handler, so the failure it replaces is not even its context.
        raise transfer_error

    @override
    async def _request(self, method: str, endpoint: str, *, content: bytes | None, creates_run: bool) -> httpx.Response:
        """Send a request of an inherited route as the base does, `POST /v1/blobs/missing` under the read scope of the tree being prepared.

        The base asks the blob route with no scope of its own, so while a crate request carrying a
        `read_scope` prepares its tree (`_TREE_READ_SCOPE`) the route is asked under that scope, as its
        `read_scope` query, the Pipelex API's extension naming the blob store asked: the blobs are
        uploaded into the store the request's hash entries are read from, each upload target the runner
        answers being signed for that scope. The hosted platform's own route reads the caller's
        organization and ignores the query, as it ignores the request's `read_scope`. The base reads the
        answer under the endpoint it named, so an error about it names `/v1/blobs/missing`.

        A run route sent while `execute` or `start` holds the run's `callback_urls` and `workspace_id`
        (`_RUN_BODY_MEMBERS`) carries them in its body, added here because they cannot ride `extra` without counting
        as something to run.
        """
        if endpoint == _MISSING_BLOBS:
            endpoint = _missing_blobs_endpoint()
        body_members = _RUN_BODY_MEMBERS.get()
        if body_members and endpoint in _RUN_ROUTES and content is not None:
            content = _with_members(content, body_members)
        return await super()._request(method, endpoint, content=content, creates_run=creates_run)

    async def method_tree_limits(self) -> TreeLimits:
        """The limits the deployment holds a method's tree to, as `mthds`'s lister takes them — `GET /v1/version`.

        The hosted platform announces them under `limits.method_tree` of its public version handshake:
        how many files, how large one file, how large all of them together. A limit the server does not
        announce is left unset, so a bare runner, which announces none, yields no limit, and none is ever
        assumed. A value that is not a positive integer is left out rather than trusted.

        Raises:
            ApiResponseError: The server answers non-2xx, or a 2xx that is not a version.
            ApiUnreachableError: No answer came back.
        """
        return _announced_tree_limits(await self.version())

    async def list_method_tree(self, path: Path) -> MethodTree:
        """List the method tree of a directory or of a `.mthds` file, under the limits the deployment announces.

        `mthds`'s lister (`mthds.method_tree.lister.list_method_tree`) finds the method's root by
        Manifest Discovery, applies the standard's membership rule and hashes every file, stopping at
        the first limit `method_tree_limits` reports before hashing anything, so a tree the platform
        would refuse is refused here, naming the limit. The listing runs off the event loop. The tree is
        what `MethodWriteInput.tree` and `MethodDraftInput.tree` take.

        Args:
            path: The directory, or the `.mthds` file, to list.

        Raises:
            TreeLimitError: The tree passes one of the deployment's limits (`mthds.method_tree.exceptions`).
            MethodTreeRefusedError: The tree breaks the standard's rules, or holds no file.
            TreeSourceError: The path is missing or a file cannot be read.
            ApiResponseError: The version handshake answered non-2xx.
            ApiUnreachableError: The version handshake got no answer.
        """
        limits = await self.method_tree_limits()
        return await asyncio.to_thread(list_method_tree, path, limits=limits)

    async def write_method_tree(self, files: Sequence[SavedMethodFile], *, destination: Path) -> None:
        """Write a saved method's tree to disk: each file of a listing `get_method` or `get_method_version` served, at its tree path.

        Each file is downloaded through its link, with no credential of this client, and checked
        against the listing: its size and its SHA-256 must be the ones listed, so what lands on disk is
        the tree the method's digest names. The files are written into a fresh hidden directory beside
        `destination`, which takes the name `destination` only once every file is written: an
        interrupted, failed or cancelled write never leaves a partial tree under that name, and its
        hidden directory is removed. `destination` is made absolute and normalized first, without
        following a symbolic link, so a relative name, `Path(".")` included, names the directory it
        means; it must not exist, or be an empty directory, and a directory already holding files is
        refused rather than written into or replaced. An empty listing writes an empty directory.

        A bounded number of files move at a time, each holding its turn until its bytes are on disk, and
        the first failure stops the write: the downloads still running are cancelled. The checks on
        disk, the directories, the move into place and the cleanup run off the event loop.

        The links expire about fifteen minutes after the read that served them: write the tree soon
        after reading the method, and read it again for fresh links when a download is refused.

        Args:
            files: The listing, as `MethodDetail.files` or `MethodVersion.files` carries it.
            destination: The directory the tree is written as.

        Raises:
            RequestArgumentError: `destination` exists and is not an empty directory, or is the root of
                a filesystem, or the listing holds a path that is not a tree path, the same path twice,
                or paths that collide once case-folded or where one names a directory of another;
                nothing is downloaded.
            MethodFileTransferError: A file could not be downloaded, or its bytes are not the file
                listed; nothing is left under `destination`.
        """
        _refuse_unwritable_listing(files)
        target = Path(os.path.normpath(destination.absolute()))
        if not target.name:
            msg = f"Cannot write a method tree at '{destination}': it is the root of a filesystem, and a tree is written as a directory of its own."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="destination", reason="filesystem_root"))
        staging = target.parent / f".{target.name}.{secrets.token_hex(8)}.writing"
        is_in_place = False
        try:
            # Made inside the cleanup's scope and run to its end, so a cancellation while it is made still removes it.
            await _run_to_end_in_thread(_make_staging_directory, target, staging)
            async with self._make_download_client() as download_client:
                await self._download_tree_into(download_client, files=files, staging=staging)
            await _run_to_end_in_thread(_move_into_place, staging, target)
            is_in_place = True
        finally:
            if not is_in_place:
                # Shielded, so a cancellation arriving now still leaves no hidden directory behind.
                await asyncio.shield(asyncio.to_thread(shutil.rmtree, staging, ignore_errors=True))

    async def _download_tree_into(self, download_client: httpx.AsyncClient, *, files: Sequence[SavedMethodFile], staging: Path) -> None:
        """Download every file of a listing into `staging`, a bounded number at a time, stopping at the first failure.

        A file holds its slot from its request until its bytes are written, so no more than
        `_MAX_CONCURRENT_DOWNLOADS` files are ever held in memory. At the first failure the downloads
        still running are cancelled and awaited, a write in progress running to its end, so nothing
        writes into `staging` once this returns; the first failure in listing order among those met is
        then raised.
        """
        slots = asyncio.Semaphore(_MAX_CONCURRENT_DOWNLOADS)

        async def download_one(saved_file: SavedMethodFile) -> None:
            async with slots:
                data = await self._download_method_file(download_client, saved_file=saved_file)
                await _run_to_end_in_thread(_write_new_file, staging.joinpath(*saved_file.path.split("/")), data)

        tasks = [asyncio.create_task(download_one(saved_file)) for saved_file in files]
        if not tasks:
            return
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        for task in tasks:
            failure = None if task.cancelled() else task.exception()
            if failure is not None:
                raise failure

    def _make_download_client(self) -> httpx.AsyncClient:
        """The HTTP client a saved method's files are downloaded through, apart from the API client: no default header, no auth, no event hook.

        A link is presigned storage, another server than the API, so neither the API key nor this
        client's headers go with it. Redirects are not followed: a presigned link names its object.
        """
        return httpx.AsyncClient()

    async def _download_method_file(self, download_client: httpx.AsyncClient, *, saved_file: SavedMethodFile) -> bytes:
        """Download one file of a listing and check its bytes against it, reading no more than its listed size and one byte.

        The whole exchange, its body included, is bounded by `request_timeout_seconds`, as each of
        httpx's phases is: a body that stalls after its headers arrived times out as surely as a
        server that never answers.

        Raises:
            MethodFileTransferError: Storage gave no answer in time, refused the request, or sent a body
                httpx cannot decode, or the bytes are not the file listed. Neither the message, nor a
                member, nor a cause or context carries the link.
        """
        host = urlsplit(saved_file.url).hostname or "storage"
        failure_name: str | None = None
        received = bytearray()
        try:
            async with asyncio.timeout(self.request_timeout_seconds):
                received = await self._received_bytes(download_client, saved_file=saved_file, host=host)
        except TimeoutError:
            failure_name = "TimeoutError"
        except (httpx.HTTPError, httpx.InvalidURL) as exc:
            # httpx's error holds the request, whose URL is the signed link, so only its class name travels.
            failure_name = type(exc).__name__
        if failure_name is not None:
            # Raised outside the handler, so httpx's error is not even its context.
            msg = f"Downloading '{saved_file.path}' from {host} failed: no answer came back ({failure_name})."
            raise MethodFileTransferError(
                msg,
                operation=MethodFileTransferOperation.DOWNLOAD,
                reason=MethodFileTransferReason.UNREACHABLE,
                sha256=saved_file.sha256,
                path=saved_file.path,
            )
        data = bytes(received)
        data_sha256 = await asyncio.to_thread(sha256_hex, data)
        if len(data) != saved_file.size or data_sha256 != saved_file.sha256:
            msg = (
                f"The bytes downloaded for '{saved_file.path}' are not the file listed: the listing names {saved_file.size} bytes "
                f"hashing to {saved_file.sha256}, and {'more than that' if len(data) > saved_file.size else f'{len(data)} bytes'} came back"
                + ("." if len(data) > saved_file.size else f", hashing to {data_sha256}.")
            )
            raise MethodFileTransferError(
                msg,
                operation=MethodFileTransferOperation.DOWNLOAD,
                reason=MethodFileTransferReason.MISMATCH,
                sha256=saved_file.sha256,
                path=saved_file.path,
            )
        return data

    async def _received_bytes(self, download_client: httpx.AsyncClient, *, saved_file: SavedMethodFile, host: str) -> bytearray:
        """Send one file's download and read its body, stopping once it passes the listed size.

        Raises:
            MethodFileTransferError: Storage refused the request; a refused link may have expired.
        """
        async with download_client.stream("GET", saved_file.url, timeout=self.request_timeout_seconds) as response:
            if not response.is_success:
                status_line = f"{response.status_code} {response.reason_phrase}".rstrip()
                msg = (
                    f"Downloading '{saved_file.path}' from {host} failed ({status_line}). A refused link may have expired: "
                    "read the method again for fresh links."
                )
                raise MethodFileTransferError(
                    msg,
                    operation=MethodFileTransferOperation.DOWNLOAD,
                    reason=method_file_transfer_reason_of_status(response.status_code),
                    sha256=saved_file.sha256,
                    path=saved_file.path,
                    status=response.status_code,
                )
            received = bytearray()
            async for chunk in response.aiter_bytes():
                received.extend(chunk)
                if len(received) > saved_file.size:
                    break
        return received

    async def rename_method(self, method_id: str, name: str, *, expected_name: str | None = None) -> MethodData:
        """Rename a method — `PATCH /v1/methods/{id}`.

        The name belongs to the method, not to a version: a rename changes nothing else, moves no
        token and never commits the draft, so the `updated_at` a caller holds stays valid for its
        next `write_draft` or `publish_method`.

        Args:
            method_id: The method's bare catalog id.
            name: The new name.
            expected_name: The name this rename expects to replace. Given, the rename lands only while the
                method still holds it; omitted, the rename is unconditional. A client applying a name nobody
                typed, such as a proposed one, uses it so that a name a person set meanwhile is never overwritten.

        Raises:
            ApiResponseError: `404` `pipelex.catalog.not_found`; `409` `pipelex.catalog.being_deleted`; `409`
                `pipelex.catalog.update_conflict` naming `expected_name` when the method is no longer named so,
                nothing written; `403`
                for a read-only key; `422` for an empty name or one holding a lone surrogate; `413`
                `request.too_large` for a name so long it would leave the method too large to publish; a
                `503` that wrote nothing, safe to retry, when draft writes kept landing under the rename.
        """
        return await self._request_product(
            "PATCH",
            _method_path(method_id, call="rename_method"),
            body={"name": name} if expected_name is None else {"name": name, "expected_name": expected_name},
            read=MethodData.model_validate,
        )

    async def publish_method(self, method_id: str, *, expected_draft_updated_at: str) -> MethodPublishResult:
        """Publish a method's draft as its next version — `POST /v1/methods/{id}/publish`.

        `expected_draft_updated_at` is the draft token the caller last saw (`MethodData.updated_at`),
        and it is required: a publish never takes a draft its caller has not seen. The platform
        checks the token, answers `unchanged` without asking the runner when the draft's digest
        equals the latest version's, and otherwise validates the draft and, when it validates and
        runs, writes version N+1. A publish moves no token.

        Only a draft that differs from the latest version reaches the runner, and a runner that cannot
        be reached, answers unusably or does not finish within the platform's deadline is a `502` or a
        `503` with nothing written, so a retry is safe; a runner that refuses the request itself is
        relayed under its own status. A retry of a publish that landed while its answer was lost, as
        on a client timeout, answers `unchanged` with the version it wrote. A method made public while its
        publish ran is a `503` with nothing written, safe to retry, which a retry judges as a public
        method's publish.

        Args:
            method_id: The method's bare catalog id.
            expected_draft_updated_at: The draft token the caller last saw, echoed verbatim.

        Returns:
            A `MethodPublishResult` discriminated on `outcome` — branch on it: `MethodPublished` with
            the new `version`; `MethodPublishUnchanged` with the existing latest `version`;
            `MethodPublishRefused` with a `reason`, a `message` and the runner's `validation` verdict. The
            reason is `invalid`, or `not_runnable` for a draft that validates with pending signatures, and for
            a public method also `thumbnail_missing`, `thumbnail_invalid`, `storage_reference` or `showcase_missing` (see
            `MethodPublishRefusalReason`); a reason this SDK does not know keeps its raw string and is still a
            verdict, so show its `message`. Every arm carries the `method`.

        Raises:
            RequestArgumentError: `expected_draft_updated_at` is not a `str` — `None` included; nothing
                is sent.
            ApiResponseError: When no verdict was produced: `409` `pipelex.catalog.update_conflict` for a draft
                that moved since the token; `409` `pipelex.catalog.being_deleted`; `404`
                `pipelex.catalog.not_found`; `422` for a draft with no `.mthds` file or whose file names a
                run could not assemble (one name used by a `.mthds` and a Python file); `413`
                `request.too_large` for a draft too large to publish; `403` for a read-only key; `502` or `503` from the runner, as above.
        """
        # Checked as an `object`, as `get_method_version` checks its version: a caller forwarding an
        # optional `updated_at` would otherwise send a null token and read the platform's `422`.
        token = cast("object", expected_draft_updated_at)
        if not isinstance(token, str):
            msg = (
                "publish_method() needs expected_draft_updated_at: the draft token (the method's updated_at) the caller "
                f"last saw, so a publish never takes a draft it has not seen; got {type(token).__name__}."
            )
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="expected_draft_updated_at", reason="not_a_string"))
        body = {"expected_draft_updated_at": token}
        endpoint = f"{_method_path(method_id, call='publish_method')}/publish"
        return await self._request_product("POST", endpoint, body=body, read=MethodPublishResultAdapter.validate_python)

    async def list_method_versions(self, method_id: str, *, limit: int | None = None, cursor: str | None = None) -> MethodVersionPage:
        """List one page of a method's published versions, newest first — `GET /v1/methods/{id}/versions`.

        Args:
            method_id: The method's bare catalog id.
            limit: Page size, from 1 to 100; the API defaults to 20 and refuses a `limit` outside
                that range with a `422`.
            cursor: The `next_cursor` of the previous page, passed back opaquely.

        Returns:
            A `MethodVersionPage` of `MethodVersionSummary` rows, without their files. `next_cursor`
            is `None` on the last page; a page may be short while it is set, because the platform
            reads versions whole. A method never published answers an empty page. Another
            organization's public method lists its versions too, each without its `published_by` and its `note`.

        Raises:
            ApiResponseError: `404` `pipelex.catalog.not_found` for an unknown method and for another
                organization's internal one; `409` `pipelex.catalog.being_deleted` while the erasure of the
                caller's own method runs; `422` `request.invalid` for a cursor the listing did not issue for
                this method or a `limit` outside 1 to 100.
        """
        query = _product_query({"limit": limit, "cursor": cursor})
        endpoint = f"{_method_path(method_id, call='list_method_versions')}/versions{query}"
        return await self._request_product("GET", endpoint, read=MethodVersionPage.model_validate)

    async def get_method_version(self, method_id: str, version: int) -> MethodVersion:
        """Read one published version of a method, with its files — `GET /v1/methods/{id}/versions/{n}`.

        `files` lists the version's tree in tree path order, each file with a link to its bytes valid
        for about fifteen minutes; `write_method_tree` brings the tree to disk. Another organization's
        public method reads its versions too, without their `published_by` and `note`, the files linked in the
        organization that holds it.

        Args:
            method_id: The method's bare catalog id.
            version: The version number, a positive integer.

        Raises:
            RequestArgumentError: `version` is not a positive integer — a `bool`, a `float` such as
                `2.0`, a numeric string and anything else that is not an `int` included; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found` for a version the method never
                published, for an unknown method and for another organization's internal one; `409`
                `pipelex.catalog.being_deleted` while the erasure of the caller's own method runs; a
                `500` `runtime.unexpected` for a version stored before methods were trees that the platform has
                not rewritten as one (its `tree_digest` is `None`); a `200` the SDK cannot read,
                reported with every link redacted.
        """
        # Checked as an `object`: the annotation is a promise to the type checker, not to a caller
        # forwarding a float or a CLI argument, and only an `int` puts a version number in the path.
        candidate = cast("object", version)
        if isinstance(candidate, bool) or not isinstance(candidate, int) or candidate < 1:
            msg = f"get_method_version() takes a version number, a positive integer; got {version!r}."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="version", reason="not_a_positive_integer"))
        endpoint = f"{_method_path(method_id, call='get_method_version')}/versions/{version}"
        return await self._request_product("GET", endpoint, read=MethodVersion.model_validate, carries_links=True)

    async def store_method_layout(
        self, method_id: str, version: int, layout: MethodLayoutInput, *, idempotency_key: str | None = None
    ) -> MethodLayout:
        """Store a layout designed for one pipe of a published version of a method — `POST /v1/methods/{id}/versions/{n}/layouts`.

        A layout is a data file a producer designed over the version's input-form descriptor, in the vocabulary of a
        catalog of components. The platform stores it beside the method, keyed by the content it was designed for, and
        hands it back through `list_method_layouts` and on every validate of the method by `method_id` that names
        `layouts` among its `views` and resolves the same tree (`PipelexValidationReport.layouts`). It never produces,
        parses or judges one.

        `layout.tree_digest` must be the digest of the tree `version` holds, its `MethodVersionSummary.tree_digest`: a
        producer designs over the descriptor of the version it was handed. **A write of the same identity replaces the
        layout**, the identity being `tree_digest`, `pipe_ref`, `catalog`, `provenance.shell` and `prompt_hash`, and is
        answered the same way whether it stored a new layout or replaced one. A content keeps at most 16 layouts, every
        pipe, catalog, shell and prompt hash together; past the bound a write removes first what newer prompts of the
        same pipe, catalog and shell superseded (see `docs/method-layouts.md`). `layout.sample_json` keeps a written sample with the layout, never a
        run's output.

        `idempotency_key` is sent as the `Idempotency-Key` header, and nothing is sent when it is `None`. Under the same
        key the hosted API answers a retry with the first write's stored answer and runs nothing, so a write whose
        answer was lost, on a client timeout for instance, is sent again unchanged under the key it was first sent
        with. Without a key the write runs again: it stamps the layout with a new `stored_at`, which moves it ahead of
        every layout stored since, and applies the bound again, so a newer prompt of the same pipe, catalog and shell
        stored meanwhile can be the layout removed. The write's `200` and its `4xx` refusals are stored under the key alike; a
        `5xx` and a refusal for its timing (a `408`, `425` or `429`) are not, so the same key sends the write afresh, and
        neither are the key's own `409` answers (`request.idempotency_conflict`, `request.idempotency_key_in_use`), so a
        retry after the second runs as the key's first request would.

        The write changes the method, so it takes an `admin` or a `member` of the method's organization. The body is
        `layout`'s fields, closed at both levels as the route's body is, `sample_json` and each optional provenance
        field left out for the platform's default when it is `None`.

        Args:
            method_id: The method's bare catalog id.
            version: The number of the published version the layout was designed for, a positive integer.
            layout: The layout and how it was made.
            idempotency_key: The write's idempotency key, 1 to 255 visible ASCII characters, kept with the layout
                across that write's retries; `None` sends none.

        Returns:
            The layout as stored, with the `stored_at` the platform stamped.

        Raises:
            RequestArgumentError: `version` is not a positive integer — a `bool`, a `float` such as `2.0`, a numeric
                string and anything else that is not an `int` included — `method_id` is refused as every method
                route refuses it, or `idempotency_key` is not 1 to 255 visible ASCII characters; nothing is sent.
            ApiResponseError: The platform refused the write, which stores nothing: `422` `request.invalid` for a
                field breaking its shape or bound, naming it in `params.field` and `location.field`
                (`provenance.<field>` for one of the provenance's), and, naming `tree_digest`, for a digest that is
                not the tree the version holds; `403` `auth.forbidden` naming the `member` requirement for a `runner`
                or a caller with no recognised role; `404` `pipelex.catalog.not_found` for an unknown method or
                another organization's, its `params.resource` `method`, and for a version the method never published,
                its `params.resource` `version`; `409` `pipelex.catalog.being_deleted` while the method's erasure is
                pending, under way or stopped; `500` `runtime.unexpected` for a version stored before methods were
                trees, which names no tree; and, under an idempotency key, `409` `request.idempotency_conflict` for the
                key sent with a different body and `409` `request.idempotency_key_in_use` while its earlier request is
                still being handled. A `200` that does not read as a `MethodLayout` is an answer the SDK cannot read,
                raised as an `ApiResponseError` too.
        """
        call = "store_method_layout"
        # Checked as an `object`, as `get_method_version` checks it: only an `int` puts a version number in the path.
        candidate = cast("object", version)
        if isinstance(candidate, bool) or not isinstance(candidate, int) or candidate < 1:
            raise _argument_refusal(call, _LAYOUT_VERSION_ARGUMENT, repr(version), reason="not_a_positive_integer")
        endpoint = f"{_method_path(method_id, call=call)}/versions/{version}/layouts"
        body = layout.model_dump(mode="json", exclude_none=True)
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="store the layout")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("POST", endpoint, body=body, read=MethodLayout.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def list_method_layouts(self, method_id: str, version: int) -> MethodLayoutList:
        """The layouts stored for the content of a published version of a method — `GET /v1/methods/{id}/versions/{n}/layouts`.

        Newest first, at most 16, `items` empty when none is stored. It touches only the platform's database and calls no
        runner, so it costs a host far less than the `layouts` view of `validate`, which dry-runs every pipe of the
        method. It answers what is stored whatever `layouts_off` says: the switch is the host's to honour. Another
        organization's public method reads too, with the layouts its builders stored, and a `runner` reads what it is
        shown.

        Args:
            method_id: The method's bare catalog id.
            version: The number of the published version, a positive integer.

        Returns:
            A `MethodLayoutList`, whose `items` hold each entry that reads as a `MethodLayout`: one that does not is left
            out, so one layout the SDK cannot read never costs the caller the others.

        Raises:
            RequestArgumentError: `version` is not a positive integer — a `bool`, a `float` such as `2.0`, a numeric
                string and anything else that is not an `int` included — or `method_id` is refused as every method route
                refuses it; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found` for an unknown method or another organization's internal
                one, its `params.resource` `method`, and for a version the method never published, its `params.resource`
                `version`; `409` `pipelex.catalog.being_deleted` while the erasure of the caller's own method is pending,
                under way or stopped; `500` `runtime.unexpected` for a version stored before methods were trees, which
                names no tree. A `200` whose `items` is not a list is an answer the SDK cannot read, raised as an
                `ApiResponseError` too.
        """
        call = "list_method_layouts"
        # Checked as an `object`, as `get_method_version` checks it: only an `int` puts a version number in the path.
        candidate = cast("object", version)
        if isinstance(candidate, bool) or not isinstance(candidate, int) or candidate < 1:
            raise _argument_refusal(call, _LAYOUT_LIST_VERSION_ARGUMENT, repr(version), reason="not_a_positive_integer")
        endpoint = f"{_method_path(method_id, call=call)}/versions/{version}/layouts"
        return await self._request_product("GET", endpoint, read=MethodLayoutList.model_validate)

    async def list_method_draft_layouts(self, method_id: str) -> MethodLayoutList:
        """The layouts stored for the content of a method's draft — `GET /v1/methods/{id}/draft/layouts`.

        Newest first, `items` empty for an empty draft or a draft none was designed for. A layout is keyed by its
        content, so a draft holding a published tree finds that tree's layouts here, and a builder sees the designs of
        what it is editing. It reads for the organization that holds the method alone, since a draft is its holder's.

        Args:
            method_id: The method's bare catalog id.

        Returns:
            A `MethodLayoutList`, whose `items` hold each entry that reads as a `MethodLayout`: one that does not is left
            out.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found` for a method the organization does not hold, another
                organization's public one included; `409` `pipelex.catalog.being_deleted` while its erasure is pending,
                under way or stopped. A `200` whose `items` is not a list is an answer the SDK cannot read, raised as an
                `ApiResponseError` too.
        """
        endpoint = f"{_method_path(method_id, call='list_method_draft_layouts')}/draft/layouts"
        return await self._request_product("GET", endpoint, read=MethodLayoutList.model_validate)

    async def freeze_method_showcase(
        self, method_id: str, *, run_id: str, name: str, idempotency_key: str | None = None
    ) -> MethodShowcaseFreezeResult:
        """Freeze a completed run of a method into a showcase — `POST /v1/methods/{id}/showcases`.

        A showcase is real output, frozen: the run's inputs, its main output, the forms and contracts that describe
        them, and a private copy of every stored file they name. It is keyed by the digest of the run's tree, so a
        builder freezes a run of the draft before publishing it, and another organization reads it only through a
        published version holding that tree. The run must be this method's, completed and with stored results, and its
        tree must be the draft's or the latest published version's.

        The write changes the method, so it takes an `admin` or a `member` of the method's organization. A freeze sent
        again without a key is safe in itself, since freezing a run already frozen answers `unchanged`.

        Args:
            method_id: The method's bare catalog id.
            run_id: The `pipeline_run_id` of the completed run of this method to freeze.
            name: The showcase's name, 1 to 200 characters and not blank.
            idempotency_key: The write's idempotency key, 1 to 255 visible ASCII characters, kept across that write's
                retries; `None` sends none.

        Returns:
            A `MethodShowcaseFreezeResult` discriminated on `outcome` — branch on it: `MethodShowcaseFrozen` with the new
            `showcase`, `MethodShowcaseUnchanged` with the one that stands, when this run is already a showcase, whatever
            has happened to its tree since, the name in the request being ignored, and `MethodShowcaseRefused` with a
            `reason` and a `message`, nothing written (`MethodShowcaseRefusalReason`, read open, so a later reason
            arrives as its raw string).

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it, `run_id` or `name` is not a
                non-empty `str`, or `idempotency_key` is not 1 to 255 visible ASCII characters; nothing is sent.
            ApiResponseError: When no verdict was produced: `403` `auth.forbidden` for a `runner`; `404`
                `pipelex.catalog.not_found` for a method the organization does not hold; `409`
                `pipelex.catalog.being_deleted` while its erasure is pending, under way or stopped; `422`
                `request.invalid` for a body that does not validate; and `503` `runtime.unavailable`, with `retry` `yes`,
                past the freeze's deadline. An answer that is none of the verdict's arms is an answer the SDK cannot
                read, raised as an `ApiResponseError` too.
        """
        call = "freeze_method_showcase"
        endpoint = f"{_method_path(method_id, call=call)}/showcases"
        body = {
            "run_id": _require_non_empty_id(run_id, call=call, what=_SHOWCASE_RUN_ID_ARGUMENT),
            "name": _require_non_empty_id(name, call=call, what=_SHOWCASE_NAME_ARGUMENT),
        }
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="freeze the showcase")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("POST", endpoint, body=body, read=MethodShowcaseFreezeResultAdapter.validate_python)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def withdraw_method_showcase(self, method_id: str, showcase_id: str, *, idempotency_key: str | None = None) -> None:
        """Withdraw a showcase — `DELETE /v1/methods/{id}/showcases/{showcase_id}`.

        The platform answers `204`, the row going first, so every read closes at once, and then its stored document and
        files. It runs no check, even on a public method's last showcase, because taking down something published by
        mistake is never refused; the method then stays public and its next publish needs a showcase. What another
        organization already copied stays theirs.

        A withdrawal sent again without a key answers a `404`, so a withdrawal whose answer was lost, on a client timeout
        for instance, reads as a failure: under the same key the hosted API answers the retry with the first write's
        stored answer and runs nothing, by the rule `store_method_layout` describes.

        Args:
            method_id: The method's bare catalog id.
            showcase_id: The showcase's `showcase_id`.
            idempotency_key: The write's idempotency key, 1 to 255 visible ASCII characters, kept across that write's
                retries; `None` sends none.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it, `showcase_id` is empty, `.` or
                `..`, holds a lone surrogate, or is not a `str`, or `idempotency_key` is not 1 to 255 visible ASCII
                characters; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found`, its `params.resource` `example`, when there is no such
                showcase, one already withdrawn included; `403` `auth.forbidden` for a `runner`; and `422`
                `request.invalid` for an id that is not one a showcase can have.
        """
        call = "withdraw_method_showcase"
        endpoint = f"{_method_path(method_id, call=call)}/showcases/{_id_path_segment(showcase_id, call=call, what=_SHOWCASE_ID_ARGUMENT)}"
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="withdraw the showcase")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            await self._request_product_without_answer("DELETE", endpoint)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def list_method_showcases(self, method_id: str) -> MethodShowcaseList:
        """Every showcase of a method the caller's organization holds, across every tree, oldest first — `GET /v1/methods/{id}/showcases`.

        It reads for the holding organization's members alone: another organization reads a `404`, public method or not,
        and reads a public method's showcases through `list_method_version_showcases`.

        Args:
            method_id: The method's bare catalog id.

        Returns:
            A `MethodShowcaseList`, each entry naming its digest; an entry that does not read as a
            `MethodShowcaseSummary` is left out.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found` for a method the organization does not hold and `409`
                `pipelex.catalog.being_deleted` while its erasure is pending, under way or stopped. A `200` whose `items`
                is not a list is an answer the SDK cannot read, raised as an `ApiResponseError` too.
        """
        endpoint = f"{_method_path(method_id, call='list_method_showcases')}/showcases"
        return await self._request_product("GET", endpoint, read=MethodShowcaseList.model_validate)

    async def get_method_showcase(self, method_id: str, showcase_id: str) -> MethodShowcaseDetail:
        """One showcase of a method the caller's organization holds, in full — `GET /v1/methods/{id}/showcases/{showcase_id}`.

        It reads for the holding organization's members alone.

        Args:
            method_id: The method's bare catalog id.
            showcase_id: The showcase's `showcase_id`.

        Returns:
            A `MethodShowcaseDetail`, with its frozen document and a short-lived link to each of its files.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it, or `showcase_id` is empty,
                `.` or `..`, holds a lone surrogate, or is not a `str`; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found` for a method the organization does not hold and for a
                showcase it does not have, the latter's `params.resource` being `example`; `409`
                `pipelex.catalog.being_deleted` while its erasure is pending, under way or stopped. An answer that does
                not read as a detail is an answer the SDK cannot read, raised as an `ApiResponseError` too, its signed
                links redacted.
        """
        call = "get_method_showcase"
        endpoint = f"{_method_path(method_id, call=call)}/showcases/{_id_path_segment(showcase_id, call=call, what=_SHOWCASE_ID_ARGUMENT)}"
        return await self._request_product("GET", endpoint, read=MethodShowcaseDetail.model_validate, carries_links=True)

    async def list_method_version_showcases(self, method_id: str, version: int) -> MethodShowcaseList:
        """The showcases of the tree a published version holds, oldest first — `GET /v1/methods/{id}/versions/{n}/showcases`.

        For every reader of that version, another organization's on a public method included. `items` is empty when none
        is frozen. A showcase of a tree no published version holds is never read through this route.

        Args:
            method_id: The method's bare catalog id.
            version: The number of the published version, a positive integer.

        Returns:
            A `MethodShowcaseList`; an entry that does not read as a `MethodShowcaseSummary` is left out.

        Raises:
            RequestArgumentError: `version` is not a positive integer — a `bool`, a `float` such as `2.0`, a numeric
                string and anything else that is not an `int` included — or `method_id` is refused as every method route
                refuses it; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found` for an unknown method or another organization's internal
                one, its `params.resource` `method`, and for a version the method never published, its `params.resource`
                `version`; `409` `pipelex.catalog.being_deleted` while the erasure of the caller's own method is pending,
                under way or stopped. A `200` whose `items` is not a list is an answer the SDK cannot read, raised as an
                `ApiResponseError` too.
        """
        endpoint = _method_version_showcases_path(method_id, version, call="list_method_version_showcases")
        return await self._request_product("GET", endpoint, read=MethodShowcaseList.model_validate)

    async def get_method_version_showcase(self, method_id: str, version: int, showcase_id: str) -> MethodShowcaseDetail:
        """One showcase of the tree a published version holds, in full — `GET /v1/methods/{id}/versions/{n}/showcases/{showcase_id}`.

        A showcase of another tree reads as not found, so nobody outside the holding organization reaches one until a
        published version holds its tree.

        Args:
            method_id: The method's bare catalog id.
            version: The number of the published version, a positive integer.
            showcase_id: The showcase's `showcase_id`.

        Returns:
            A `MethodShowcaseDetail`, with its frozen document and a short-lived link to each of its files.

        Raises:
            RequestArgumentError: `version` is not a positive integer, `method_id` is refused as every method route
                refuses it, or `showcase_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`; nothing is
                sent.
            ApiResponseError: The refusals of `list_method_version_showcases`, and a `404` `pipelex.catalog.not_found`
                whose `params.resource` is `example` for a showcase that tree does not hold. An answer that does not read
                as a detail is an answer the SDK cannot read, raised as an `ApiResponseError` too, its signed links
                redacted.
        """
        call = "get_method_version_showcase"
        endpoint = (
            f"{_method_version_showcases_path(method_id, version, call=call)}/{_id_path_segment(showcase_id, call=call, what=_SHOWCASE_ID_ARGUMENT)}"
        )
        return await self._request_product("GET", endpoint, read=MethodShowcaseDetail.model_validate, carries_links=True)

    async def set_method_layouts_off(self, method_id: str, catalogs: list[str], *, idempotency_key: str | None = None) -> MethodData:
        """Set which catalogs of a method have their layouts switched off — `PUT /v1/methods/{id}/layouts-off`.

        `catalogs` is the whole list and replaces the one held, each catalog id once, at most 8, empty when every design
        is on: to change one, read `layouts_off` and write the new list. The switch acts at once, with no publish, and
        holds across every publish. A layout switched off is kept, and `list_method_layouts` still answers it; a host
        draws the plain page instead. Like a rename, it never moves the draft token, so the `updated_at` a caller holds
        stays valid.

        The last write to land is the one held, and a write sent again without a key writes its list again, undoing a
        switch that landed in between. `idempotency_key` is sent as the `Idempotency-Key` header, and nothing is sent
        when it is `None`: under the same key the hosted API answers a retry with the first write's stored answer and
        runs nothing, by the rule `store_method_layout` describes.

        The write changes the method, so it takes an `admin` or a `member` of the method's organization.

        Args:
            method_id: The method's bare catalog id.
            catalogs: The ids of the catalogs whose layouts no host draws, the whole list.
            idempotency_key: The write's idempotency key, 1 to 255 visible ASCII characters, kept across that write's
                retries; `None` sends none.

        Returns:
            The method, its `layouts_off` the list as held.

        Raises:
            RequestArgumentError: `catalogs` is not a list, `method_id` is refused as every method route refuses it, or
                `idempotency_key` is not 1 to 255 visible ASCII characters; nothing is sent. The entries of `catalogs`
                are sent as given.
            ApiResponseError: `404` `pipelex.catalog.not_found` for an unknown method or another organization's, a public
                one included; `403` `auth.forbidden` naming the `member` requirement for a `runner` or a caller with no
                recognised role; `409` `pipelex.catalog.being_deleted` while the method's erasure is pending, under way
                or stopped; `413` `request.too_large` for a list that would leave the method too large to publish, which
                a list that does not grow never is; `422` `request.invalid` for more than 8 catalogs, a catalog named
                twice or one that is not a slug; and, under an idempotency key, `409` `request.idempotency_conflict` for
                the key sent with a different list and `409` `request.idempotency_key_in_use` while its earlier request
                is still being handled.
        """
        call = "set_method_layouts_off"
        endpoint = f"{_method_path(method_id, call=call)}/layouts-off"
        # Checked as an `object`: the annotation is a promise to the type checker, and a string would be sent as one list.
        candidate = cast("object", catalogs)
        if not isinstance(candidate, list):
            raise _argument_refusal(call, _LAYOUTS_OFF_CATALOGS_ARGUMENT, type(candidate).__name__, reason="not_a_list")
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="set the layouts off")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("PUT", endpoint, body={"catalogs": catalogs}, read=MethodData.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    # ----- An app's fixed inputs (`/v1/methods/{id}/fixed-inputs`) -----------------------------------------------------
    # A builder fixes the value of an input once, on the app, and the host shows the app's runners only the other
    # inputs, merging the fixed values into every run it starts under the person's own. Every route answers the whole
    # map, read entry by entry (`MethodFixedInputs`). See `docs/method-fixed-inputs.md`.

    async def get_method_fixed_inputs(self, method_id: str) -> MethodFixedInputs:
        """Every input a builder fixed on a method's app — `GET /v1/methods/{id}/fixed-inputs`.

        The map is keyed by input name, in the order the inputs were first fixed; `fixed` is empty when none is. Every
        member of the organization that holds the method reads it, the runner role included, since a runner's host
        needs the values to send them. The platform never checks a value against the method's inputs: a host sends a
        fixed value only for an input the version it runs declares, under the person's own inputs, and treats a value
        whose concept differs from the one that version declares as stale.

        Args:
            method_id: The method's bare catalog id.

        Returns:
            The map; an entry that does not read as a `MethodFixedInput` is left out.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it; nothing is sent.
            ApiResponseError: `404` `pipelex.catalog.not_found` for an unknown method or another organization's, a
                public one included; `409` `pipelex.catalog.being_deleted` while its erasure is pending, under way or
                stopped. An answer that does not read as the map, its `method_id` not a string or its `fixed` not an
                object, is an answer the SDK cannot read, raised as an `ApiResponseError` too.
        """
        endpoint = f"{_method_path(method_id, call='get_method_fixed_inputs')}/fixed-inputs"
        return await self._request_product("GET", endpoint, read=MethodFixedInputs.model_validate)

    async def fix_method_input(
        self, method_id: str, input_name: str, value: FixedInputValue, *, idempotency_key: str | None = None
    ) -> MethodFixedInputs:
        """Fix one input of a method's app to `value` — `PUT /v1/methods/{id}/fixed-inputs/{input_name}` — replacing the value it held.

        `value` is in the run wire's own shape, `{concept, content}`, and the client sends those two fields and nothing
        else, the route's body being closed, so a value read back from the map (`MethodFixedInput.value`) can be passed
        as it is. `content` is sent exactly as given, `3.0` as `3.0`. The platform holds the value to the checks a
        run's inputs are held to, refusing it with the problem a run would answer, and copies a file a run made into
        the organization's `assets/`, the value then naming the copy. It never checks the value against the method's
        inputs: an input the method does not declare is stored as any other.

        The write changes the app, so it takes an `admin` or a `member` of the method's organization. Either write sent
        again without a key is safe in itself, but lands over any write made in between, so a fix whose answer was
        lost, retried after another builder fixed the same input, puts the older value back: under the same key the
        hosted API answers the retry with the first write's stored answer and runs nothing, by the rule
        `store_method_layout` describes.

        Args:
            method_id: The method's bare catalog id.
            input_name: The input's name, a snake_case identifier as the method declares it.
            value: The value every run of the app sends for the input.
            idempotency_key: The write's idempotency key, 1 to 255 visible ASCII characters, kept across that write's
                retries; `None` sends none.

        Returns:
            The whole map, the input fixed.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it, `input_name` is empty, `.`
                or `..`, holds a lone surrogate, or is not a `str`, `value` is not a `FixedInputValue` or its `concept`
                is empty, its `content` holds a number that is not finite (NaN or an infinity), or `idempotency_key` is
                not 1 to 255 visible ASCII characters; nothing is sent. The platform judges the rest of the name's and
                the value's shape.
            ApiResponseError: `403` `auth.forbidden` naming the `member` requirement for a `runner`; `404`
                `pipelex.catalog.not_found` for an unknown method or another organization's; `409`
                `pipelex.catalog.being_deleted` during its erasure; `413` `request.too_large` for a map that would no
                longer fit the one item that holds it; `422` `request.invalid` for an input name that is not a
                snake_case identifier of at most 64 characters, a concept over 256 characters, a content nesting deeper
                than 64 levels, or a stored file that is neither an upload nor a run's file; the run inputs' own
                refusals, `403` `pipelex.org.mismatch`, `422` `pipelex.storage.uri_invalid`, `422`
                `security.input_url_refused` and `422` `pipelex.security.reserved_key`; `422`
                `input.reference_not_found` for a file of a deleted run and `422` `input.too_large` for one too large to
                copy; and `503` `runtime.unavailable`, with `retry` `yes`, when the map kept changing under the write.
                Nothing is stored on any of them.
        """
        call = "fix_method_input"
        endpoint = _method_fixed_input_path(method_id, input_name, call=call)
        # Checked as an `object`: the annotation is a promise to the type checker, not to an untyped caller.
        candidate = cast("object", value)
        if not isinstance(candidate, FixedInputValue):
            raise _argument_refusal(call, _FIXED_VALUE_ARGUMENT, type(candidate).__name__, reason="not_an_object")
        body = {"concept": _require_non_empty_id(candidate.concept, call=call, what=_FIXED_CONCEPT_ARGUMENT), "content": candidate.content}
        non_finite = _non_finite_number_at(candidate.content, root="content")
        if non_finite is not None:
            msg = (
                f"{call}() takes a content JSON can spell; got a number that is not finite (NaN or an infinity) at "
                f"`{non_finite}`, which is no JSON, so nothing was sent."
            )
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="content", reason="not_finite"))
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="fix the input")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("PUT", endpoint, body=body, read=MethodFixedInputs.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def unfix_method_input(self, method_id: str, input_name: str, *, idempotency_key: str | None = None) -> MethodFixedInputs:
        """Unfix one input of a method's app, so its runners give it again — `DELETE /v1/methods/{id}/fixed-inputs/{input_name}`.

        An input that was not fixed answers the map unchanged, so a retry is safe. The write takes an `admin` or a
        `member`, as `fix_method_input` does, and `idempotency_key` is sent as the `Idempotency-Key` header.

        Args:
            method_id: The method's bare catalog id.
            input_name: The input's name, a snake_case identifier as the method declares it.
            idempotency_key: The write's idempotency key, 1 to 255 visible ASCII characters, kept across that write's
                retries; `None` sends none.

        Returns:
            The whole map, the input no longer in it.

        Raises:
            RequestArgumentError: `method_id` or `input_name` is one `fix_method_input` refuses, or `idempotency_key`
                is not 1 to 255 visible ASCII characters; nothing is sent.
            ApiResponseError: `403` `auth.forbidden` for a `runner`, `404` `pipelex.catalog.not_found`, `409`
                `pipelex.catalog.being_deleted`, `422` `request.invalid` for an input name that is not a snake_case
                identifier of at most 64 characters, and `503` `runtime.unavailable` when the map kept changing under
                the write.
        """
        endpoint = _method_fixed_input_path(method_id, input_name, call="unfix_method_input")
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="unfix the input")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("DELETE", endpoint, read=MethodFixedInputs.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def copy_method(
        self,
        method_id: str,
        *,
        destination_org_id: str,
        name: str | None = None,
        expected_draft_updated_at: str | None = None,
        idempotency_key: str | None = None,
    ) -> MethodCopyResult:
        """Copy a method into an organization the caller may change methods in — `POST /v1/methods/{id}/copy`.

        The destination is the method's own organization for a duplicate, another team, or the caller's personal
        workspace. The copy is a new, unpublished method of the destination, the caller's, holding the original's
        draft tree (the same `draft_digest`), its name unless `name` gives another, its form inputs and every saved
        example, each stored file they name copied into the destination, and `copied_from` naming the original.
        Published versions and runs are not copied, and the original stays as it was. The copy takes the draft,
        never the latest published version; with `expected_draft_updated_at`, it takes exactly the draft the
        caller last saw.

        **Another organization's public method copies too**, a template of the catalog among them, from its
        latest published version rather than its draft: that version's tree, description and categories, and the
        method's examples, never the owner's form inputs, with `copied_from` naming the `version`. Leave
        `expected_draft_updated_at` out then: sent with such a method, it is refused with a `422`
        `request.invalid` naming it.

        The route serves web sessions only: a Pipelex API key belongs to one organization and cannot speak for
        another. The body is closed: the client sends `destination_org_id` and, when given, `name` and
        `expected_draft_updated_at`, and nothing else, a `None` reading as not given.

        Args:
            method_id: The method's bare catalog id.
            destination_org_id: The canonical id of the organization to copy into, where the caller is an admin
                or a member.
            name: The copy's name, under the creation's rules; `None` keeps the original's.
            expected_draft_updated_at: The original's draft token (`MethodData.updated_at`) the caller last saw,
                echoed verbatim: a draft that moved since is refused with a `409` `pipelex.catalog.update_conflict`, and
                nothing is copied. `None` copies the caller's own method's draft as it stands when the request is served,
                and is what a copy of another organization's public method sends, which takes that method's latest
                published version instead.
            idempotency_key: The copy's idempotency key, sent as the `Idempotency-Key` header, and not sent at all
                when `None`. Generate one per copy the caller means to make (a `str(uuid.uuid4())` is a good key),
                and keep it, with every other argument unchanged, across that copy's retries. The hosted API
                stores the copy's answer under the key for 24 hours, scoped to the caller and the method's
                organization, so the same copy sent again under the same key is answered with the stored answer and
                copies nothing more: a copy whose answer was lost, as on a client timeout, can be sent again
                unchanged and makes one copy, not two. A verdict and a `4xx` refusal of the copy are stored alike,
                so the same copy under the same key is answered the same again; a `5xx` and a refusal for its timing
                (a `408`, `425` or `429`) are not stored, and a copy that failed with one left nothing visible, but
                for the `503` whose `detail` names the copy (below), so the same key sends it afresh. The same key
                with a different body is refused (`409` `request.idempotency_conflict`, whose `retry` is `no`), as is
                a key whose earlier request is still being handled (`409` `request.idempotency_key_in_use`, whose
                `retry` is `yes`); a changed copy, such as one with a fresh draft token, goes under a new key. See
                `docs/method-copy.md`. A key is held to the rule a start's is: 1 to 255 visible ASCII characters.

        Returns:
            A `MethodCopyResult` discriminated on `outcome` — branch on it: `MethodCopied` with the copy as `method`,
            `examples_copied`, `stored_files_copied` and the counts reserved for showcases, `showcases_copied` and
            `layouts_copied`; `MethodCopyRefused` with the `reason`
            `bundle_names_other_storage`, a `message` and every `references` entry (`path`, `uri`) a `.mthds` file
            of the tree holds that the destination cannot read and, in a duplicate, that names a file under the
            original's run files, which erasing the original would remove, nothing written.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it, `destination_org_id` is
                not a non-empty `str`, `name` or `expected_draft_updated_at` is given but is not a `str`, or
                `idempotency_key` is not 1 to 255 visible ASCII characters; nothing is sent.
            ApiResponseError: When no verdict was produced, each refusal writing nothing a reader sees but for the
                `503` whose `detail` names the copy: `403` `auth.forbidden` for a request that is not from a web
                session, or for a role that may not change methods, in the method's organization or in the
                destination; `404` `pipelex.org.not_found` for a destination the caller does not belong to, still
                being set up or unknown, alike; `404` `pipelex.catalog.not_found` for an unknown method and for
                another organization's internal one; `409` `pipelex.catalog.being_deleted` while the erasure of the
                caller's own method runs; `409` `pipelex.catalog.update_conflict` for a draft that moved since
                `expected_draft_updated_at`; a `409` whose `domain` is `runtime` and `retry` `no`, for a draft whose
                tree the method's organization holds no record of or no longer holds every file of; `413`
                `request.too_large` for a copied example, or the copy's row, too large for one stored item, the row
                keeping room for the summary a publish adds, so a `name` that would leave none is refused; `422`
                `request.invalid` for a body that does not validate; `422` `pipelex.catalog.copy_too_large` past one
                of the copy's bounds on the stored files it copies, whose problem's `limit` member names it
                (`MethodCopyLimit`); a `502` `runtime.unavailable`, with `retry` `yes`, when the platform could not
                read the caller's memberships; a `503` `pipelex.storage.unavailable`, with `retry` `yes`, when
                storage failed, and a `500` `pipelex.storage.not_configured`, with `retry` `no`, when the platform
                has no usable credentials for storage; and a `503` `runtime.unavailable`, with `retry` `yes`, past
                the copy's deadline, when a stored file it copies is written over meanwhile, or when DynamoDB fails.
                When DynamoDB failed both the copy's row write and the read that would confirm it, that `503`'s
                `detail` names the copy's method id: the copy may stand in the destination, so look for that id
                there before copying again, since a retry may make a second copy.
        """
        call = "copy_method"
        endpoint = f"{_method_path(method_id, call=call)}/copy"
        body: dict[str, Any] = {"destination_org_id": _require_non_empty_id(destination_org_id, call=call, what=_COPY_DESTINATION_ARGUMENT)}
        # Checked as `object`s: the annotations are promises to the type checker, not to a caller forwarding a
        # value of another type, which would reach the platform's `422` or be sent as something else.
        if name is not None:
            if not isinstance(cast("object", name), str):
                raise _argument_refusal(call, _COPY_NAME_ARGUMENT, type(name).__name__, reason="not_a_string")
            body["name"] = name
        if expected_draft_updated_at is not None:
            if not isinstance(cast("object", expected_draft_updated_at), str):
                raise _argument_refusal(call, _COPY_DRAFT_TOKEN_ARGUMENT, type(expected_draft_updated_at).__name__, reason="not_a_string")
            body["expected_draft_updated_at"] = expected_draft_updated_at
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="copy the method")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("POST", endpoint, body=body, read=MethodCopyResultAdapter.validate_python)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def delete_method(self, method_id: str) -> MethodDeletionAccepted:
        """Erase a method and everything it produced — `DELETE /v1/methods/{id}`.

        **Asynchronous, and the return value says so.** The platform answers `202` the moment it
        has claimed the method and terminated its in-flight workflows; the rest of the cascade
        (runs, events, S3 objects) is enqueued. So a returned `MethodDeletionAccepted` means
        "accepted", never "gone" — completion is the method's row disappearing from
        `list_methods`, not any field of the acceptance body. Until then the row stays listed
        with a `deletion_state`, which is what lets a UI render it as "Deleting…", while
        `get_method` refuses it with a `409`.

        A double-clicked delete is safe: the claim is a conditional write, so the second call is
        an `ApiResponseError` (`409 pipelex.catalog.being_deleted`) rather than a second cascade over the same
        runs. An unknown or foreign-org id is a `404`. The erasure deletes the method's published
        versions with the rest.

        Args:
            method_id: The method's bare catalog id: the whole method is erased, never one of its
                versions.

        Returns:
            The platform's acceptance — `method_id`, the `deletion_state` the cascade started
            in, and the `deletion_job_id` a caller can log or correlate.
        """
        return await self._request_product("DELETE", _method_path(method_id, call="delete_method"), read=MethodDeletionAccepted.model_validate)

    # ----- method examples (`/v1/methods/{id}/examples`) -----------------------------------------
    #
    # Every example route takes a bare catalog id, as `get_method` does, and answers `404` `pipelex.catalog.not_found`
    # for an unknown method or example and `409` `pipelex.catalog.being_deleted` while the method's erasure runs.
    # The writes are `403` to a read-only key, which may still read.

    async def create_method_example(
        self,
        method_id: str,
        *,
        name: str,
        inputs: dict[str, Any],
        run_id: str | None = None,
    ) -> MethodExample:
        """Save an example on a method — `POST /v1/methods/{id}/examples`.

        An example is a named set of inputs, and with `run_id`, a run of this method that used exactly
        those inputs, recorded as its latest run. The body is `name`, `inputs` and, when given, `run_id`.

        Args:
            method_id: The method's bare catalog id.
            name: The example's name, 1 to 200 characters and not blank.
            inputs: The inputs a run of the example sends, a JSON object.
            run_id: A run of this method that used exactly these inputs, recorded as the example's
                latest run at revision 1; `None` sends no run.

        Returns:
            The example as stored, at `input_revision` 1.

        Raises:
            RequestArgumentError: `name` or `inputs` is `None`, or `run_id` is given but is empty or not a
                `str`; nothing is sent.
            ApiResponseError: `404` `run.not_found` for a `run_id` that is not one of this method's runs
                in the caller's organization, with nothing written; `413` `request.too_large` for an
                example larger than one stored item holds; `422` for a name that is empty, blank or over
                200 characters, or inputs that are not a JSON object; and the codes every example route
                answers.
        """
        endpoint = f"{_method_path(method_id, call='create_method_example')}/examples"
        _require_name_and_inputs(name, inputs, call="create_method_example", needs="the example's name and its inputs")
        body: dict[str, Any] = {"name": name, "inputs": inputs}
        if run_id is not None:
            # Checked as an `object`, as the latest-run write checks its run id: the annotation is a
            # promise to the type checker, not to a caller forwarding an id it read elsewhere.
            body["run_id"] = _require_non_empty_id(run_id, call="create_method_example", what=_CREATE_RUN_ID_ARGUMENT)
        return await self._request_product("POST", endpoint, body=body, read=MethodExample.model_validate)

    async def list_method_examples(self, method_id: str, *, limit: int | None = None, cursor: str | None = None) -> MethodExamplePage:
        """List one page of a method's examples, oldest first, inputs included — `GET /v1/methods/{id}/examples`.

        Args:
            method_id: The method's bare catalog id.
            limit: Page size, from 1 to 100; the API defaults to 50 and refuses a `limit` outside that
                range with a `422`.
            cursor: The `next_cursor` of the previous page, passed back opaquely.

        Returns:
            A `MethodExamplePage` of `MethodExample` rows. `next_cursor` is `None` on the last page; a page
            may be short while it is set, because the platform reads examples whole and stops a read at
            1 MB. For every example, prefer `iterate_method_examples`, which follows the cursors.

        Raises:
            ApiResponseError: `422` `request.invalid` for a cursor the listing did not issue for this
                method or a `limit` outside 1 to 100; and the codes every example route answers.
        """
        query = _product_query({"limit": limit, "cursor": cursor})
        endpoint = f"{_method_path(method_id, call='list_method_examples')}/examples{query}"
        return await self._request_product("GET", endpoint, read=MethodExamplePage.model_validate)

    def iterate_method_examples(self, method_id: str, *, limit: int | None = None) -> AsyncIterator[MethodExample]:
        """Yield every example of a method, oldest first, following the cursors — `GET /v1/methods/{id}/examples`.

        An iterator rather than an all-at-once list, for the reason `iterate_methods` is one: a helper
        returning a list needs a cap, and a cap is a silent truncation. It runs the loop `iterate_methods`
        and `iterate_runs` share, so it keeps going through a short or empty page that carries a cursor,
        stops on a `None` cursor or on a cursor the server failed to advance, and raises at the same page
        ceiling.

        Raises:
            RequestArgumentError: At the call, before the iterator is iterated or anything is sent, for a
                `method_id` that `list_method_examples` refuses: a suffixed one, or one that is not a `str`,
                is empty, `.` or `..`, or holds a lone surrogate.
            PagingNotTerminatingError: If the server never stops handing out cursors.
        """
        # Checked here rather than in an async generator's body, which runs only once it is iterated and
        # would refuse the id at the first `__anext__`, away from the call that passed it.
        _method_path(method_id, call="iterate_method_examples")
        return _follow_cursor("Method example", lambda cursor: self.list_method_examples(method_id, limit=limit, cursor=cursor))

    async def get_method_example(self, method_id: str, example_id: str) -> MethodExample:
        """Read one example of a method — `GET /v1/methods/{id}/examples/{example_id}`.

        The read is consistent, so an example saved a moment ago is found.

        Args:
            method_id: The method's bare catalog id.
            example_id: The example's `example_id`.

        Raises:
            RequestArgumentError: `example_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`; nothing is sent.
            ApiResponseError: `422` for an example id longer than one can be (64 characters), and the
                codes every example route answers.
        """
        endpoint = _method_example_path(method_id, example_id, call="get_method_example")
        return await self._request_product("GET", endpoint, read=MethodExample.model_validate)

    async def update_method_example(
        self,
        method_id: str,
        example_id: str,
        *,
        name: str | None = None,
        inputs: dict[str, Any] | None = None,
    ) -> MethodExample:
        """Rename an example, give it new inputs, or both — `PATCH /v1/methods/{id}/examples/{example_id}`.

        **New inputs raise `input_revision` by one and clear `latest_run_id`**, since the run no longer
        shows what the inputs produce; inputs that are the same as the stored ones, their keys in another
        order included, change nothing, while `3` becoming `3.0` is a change. A rename alone keeps both.
        The edit takes no revision or token: the latest-run write is what the revision guards. The body
        is the fields given; `None` sends nothing and keeps the stored value.

        Args:
            method_id: The method's bare catalog id.
            example_id: The example's `example_id`.
            name: The example's new name, 1 to 200 characters and not blank.
            inputs: The example's new inputs, a JSON object.

        Returns:
            The example as it now stands.

        Raises:
            RequestArgumentError: `example_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`, or neither `name` nor
                `inputs` is given; nothing is sent.
            ApiResponseError: `413` `request.too_large` for inputs larger than one stored item holds;
                `422` for a name that is empty, blank or over 200 characters, or inputs that are not a JSON
                object; a `503` that wrote nothing, safe to retry, when concurrent edits kept landing under
                the write; and the codes every example route answers.
        """
        endpoint = _method_example_path(method_id, example_id, call="update_method_example")
        body: dict[str, Any] = {}
        if name is not None:
            body["name"] = name
        if inputs is not None:
            body["inputs"] = inputs
        if not body:
            msg = "update_method_example() needs a new name, new inputs, or both; got neither."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="name", reason="nothing_to_update"))
        return await self._request_product("PATCH", endpoint, body=body, read=MethodExample.model_validate)

    async def record_method_example_latest_run(
        self,
        method_id: str,
        example_id: str,
        *,
        run_id: str,
        input_revision: int,
    ) -> MethodExampleLatestRunResult:
        """Record a run as an example's latest — `PUT /v1/methods/{id}/examples/{example_id}/latest-run`.

        **The run is recorded only while the example still holds the revision whose inputs it used.**
        `input_revision` is the example's `input_revision` the caller read when it started the run with
        the example's inputs; the platform trusts it and does not compare the run's own inputs.

        Args:
            method_id: The method's bare catalog id.
            example_id: The example's `example_id`.
            run_id: A run of this method that used the example's inputs.
            input_revision: The example's revision whose inputs the run used, a positive integer.

        Returns:
            A `MethodExampleLatestRunResult` discriminated on `outcome` — branch on it:
            `MethodExampleLatestRunRecorded`, the run is now the example's latest;
            `MethodExampleLatestRunStale`, the example's inputs were edited since and nothing was written.
            A stale run is the expected end of a run that outlasted an edit, so it is answered, never
            raised. Both arms carry the `example` as it stands.

        Raises:
            RequestArgumentError: `example_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`, `run_id` is not a
                non-empty `str`, or `input_revision` is not a positive integer (a `bool`, a `float` and a numeric string
                included); nothing is sent.
            ApiResponseError: When no verdict was produced: `404` `pipelex.catalog.not_found` for an example deleted since;
                `404` `run.not_found` for a run that is not one of this method's, with nothing written; and
                the codes every example route answers. An answer off the union is one the SDK cannot read,
                raised as an `ApiResponseError` too.
        """
        call = "record_method_example_latest_run"
        # The arguments are checked in the order the Raises section names them, each before anything is sent.
        endpoint = f"{_method_example_path(method_id, example_id, call=call)}/latest-run"
        # Checked as `object`s, as `get_method_version` checks its version: the annotations are promises
        # to the type checker, not to a caller forwarding an optional id or a CLI argument.
        checked_run_id = _require_non_empty_id(run_id, call=call, what=_RECORD_RUN_ID_ARGUMENT)
        candidate_revision = cast("object", input_revision)
        if isinstance(candidate_revision, bool) or not isinstance(candidate_revision, int) or candidate_revision < 1:
            raise _argument_refusal(call, _INPUT_REVISION_ARGUMENT, repr(input_revision), reason="not_a_positive_integer")
        body = {"run_id": checked_run_id, "input_revision": candidate_revision}
        return await self._request_product("PUT", endpoint, body=body, read=MethodExampleLatestRunResultAdapter.validate_python)

    async def save_assistant_method_example(
        self,
        method_id: str,
        *,
        name: str,
        inputs: dict[str, Any],
        example_id: str | None = None,
        input_revision: int | None = None,
    ) -> MethodExampleAssistantSaveResult:
        """Save the build assistant's test inputs as its example of the method — `POST /v1/methods/{id}/examples/assistant-save`.

        **A person's edit is never written over.** The assistant keeps one example of a method current with its
        test inputs, until a person edits that example's inputs. Find its example as the method's newest with
        `kept_by_assistant` true (`list_method_examples` answers them oldest first), and send its `example_id`
        with the `input_revision` you read it at. The platform writes the inputs into it only while it still
        exists, still carries the flag and still holds that revision, in one conditional write it never retries.
        Otherwise, and when no example is named, which is how the first save on a method creates the assistant's
        example, it saves the inputs as a new example flagged as the assistant's, under `name`. A retry of a save
        that landed answers `kept` and writes nothing again.

        Args:
            method_id: The method's bare catalog id.
            name: The name a new example takes, 1 to 200 characters and not blank; a `kept` save leaves the named
                example's own name alone.
            inputs: The assistant's test inputs, a JSON object.
            example_id: The assistant's example the caller read; `None` names none, and the save creates one.
            input_revision: The `input_revision` the caller read that example at, a positive integer; given with
                `example_id` and only with it.

        Returns:
            A `MethodExampleAssistantSaveResult` discriminated on `outcome` — branch on it:
            `MethodExampleAssistantKept`, the named example now holds the inputs, its name untouched;
            `MethodExampleAssistantCreated`, a new example holds them. Both carry the `example`, which is the
            assistant's from then on.

        Raises:
            RequestArgumentError: `name` or `inputs` is `None`, `example_id` is given but is not a non-empty `str`,
                `input_revision` is given but is not a positive integer, or only one of the two is given; nothing
                is sent.
            ApiResponseError: `403` `auth.forbidden` for a role that may not change methods, such as a runner;
                `413` `request.too_large` for an example larger than one stored item holds; `422` for a name that
                is empty, blank or over 200 characters, or inputs that are not a JSON object; and the codes every
                example route answers. An answer off the union is one the SDK cannot read, raised as an
                `ApiResponseError` too.
        """
        call = "save_assistant_method_example"
        endpoint = f"{_method_path(method_id, call=call)}/examples/assistant-save"
        _require_name_and_inputs(name, inputs, call=call, needs="the name a new example takes and the inputs")
        body: dict[str, Any] = {"name": name, "inputs": inputs}
        if example_id is not None:
            body["example_id"] = _require_non_empty_id(example_id, call=call, what=_ASSISTANT_EXAMPLE_ID_ARGUMENT)
        if input_revision is not None:
            candidate_revision = cast("object", input_revision)
            if isinstance(candidate_revision, bool) or not isinstance(candidate_revision, int) or candidate_revision < 1:
                raise _argument_refusal(call, _ASSISTANT_REVISION_ARGUMENT, repr(input_revision), reason="not_a_positive_integer")
            body["input_revision"] = candidate_revision
        if ("example_id" in body) != ("input_revision" in body):
            only = "example_id" if "example_id" in body else "input_revision"
            msg = f"{call}() names the assistant's example by both its example_id and the input_revision it was read at, or neither; got only {only}."
            missing_argument = "input_revision" if only == "example_id" else "example_id"
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument=missing_argument, reason="missing"))
        return await self._request_product("POST", endpoint, body=body, read=MethodExampleAssistantSaveResultAdapter.validate_python)

    async def delete_method_example(self, method_id: str, example_id: str) -> None:
        """Delete an example — `DELETE /v1/methods/{id}/examples/{example_id}`.

        The platform answers `204`. Deleting the example leaves its latest run in the method's history.

        Args:
            method_id: The method's bare catalog id.
            example_id: The example's `example_id`.

        Raises:
            RequestArgumentError: `example_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`; nothing is sent: `..`
                would address the method, and its erasure would answer the delete.
            ApiResponseError: `404` `pipelex.catalog.not_found` when there is no such example, one already deleted
                included, and the codes every example route answers.
        """
        endpoint = _method_example_path(method_id, example_id, call="delete_method_example")
        await self._request_product_without_answer("DELETE", endpoint)

    async def list_memberships(self) -> MembershipsResponse:
        """The caller's org memberships + active-org feature flags — `GET /v1/organizations/memberships`."""
        return await self._request_product("GET", "organizations/memberships", read=MembershipsResponse.model_validate)

    async def create_organization(self, name: str) -> Membership:
        """Create an organization — `POST /v1/organizations`."""
        return await self._request_product("POST", "organizations", body={"name": name}, read=Membership.model_validate)

    async def rename_organization(self, org_id: str, name: str) -> Membership:
        """Rename an organization — `PATCH /v1/organizations/{org_id}`."""
        endpoint = f"organizations/{_id_path_segment(org_id, call='rename_organization', what=_ORG_ID_ARGUMENT)}"
        return await self._request_product("PATCH", endpoint, body={"name": name}, read=Membership.model_validate)

    async def get_branding(self) -> OrganizationBranding:
        """The branding of the caller's active organization — `GET /v1/branding`.

        Its default kit, named by its `kit_id` and `kit_name`, both `None` for an organization with no kit. Its
        name, its light and dark colour sets, its square and wide logos with their dark variants, its preset,
        shell and typeface, its design system, and whether it holds the white-label entitlement. Any role reads
        it, `runner` included, by web session or API key, so an app scaffolded from a method-app template reads
        its organization's branding with its own key. A personal workspace, or a team that set nothing, answers
        every colour and logo `None`, no preset, shell or typeface and no design system. A logo's `uri` is a
        `pipelex-storage://` reference, which `resolve_storage_url` turns into a short-lived link to its bytes.
        An answer without one of the dark logos, the three ids or the design system, as a platform that predates
        them sends, reads it as `None`, and one without `white_label` reads it as `False`. Its `revision`, `None` for
        an organization with no kit, is what `update_organization_branding` sends back as `expected_revision` to land
        only over the kit read; an answer without one reads it as `None`.

        Raises:
            ApiResponseError: `403` `pipelex.org.required` when the caller has no active organization, `404`
                when its row is missing, and an answer that is not the branding, an empty one included.
        """
        return await self._request_product("GET", "branding", read=OrganizationBranding.model_validate)

    async def update_organization_branding(self, org_id: str, update: OrganizationBrandingUpdate) -> OrganizationBranding:
        """Set or clear an organization's branding — `PATCH /v1/organizations/{org_id}/branding`.

        A write into the active organization's default kit by the `admin` or the `member` role, never a `runner`;
        an organization with no kit gets its first, the default, named after the organization. Only the
        fields `update` sets are sent: a value sets it, an explicit `None` clears it, and a field left unset
        keeps its value (`OrganizationBrandingUpdate`), so an empty update writes nothing. A new logo is the `pipelex-storage://`
        URI of a file the organization uploaded on its own or of a logo of one of its kits, which the platform reads
        and measures, then copies
        under `branding/`: the answer's `uri` is that copy, and sending it back unchanged keeps the logo. The
        logo a write replaces or clears is erased. A preset, a shell or a typeface is an id of the shape
        `^[a-z0-9-]{1,32}$`, stored whether or not it names one that exists. A design system replaces the
        stored one whole, and `None` removes it. `update.expected_revision`, the `revision` `get_branding` answered,
        or an explicit `None` when it answered no kit, makes the write land only over the kit read
        (`OrganizationBrandingUpdate`); left unset, the write lands over whatever the kit holds.

        Args:
            org_id: The active organization's `org_id`.
            update: What to set and what to clear, and the revision the write expects.

        Returns:
            The branding as the write left it, read as `get_branding` reads it.

        Raises:
            RequestArgumentError: `org_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`;
                nothing is sent.
            ApiResponseError: The platform refuses every change of the request when it refuses one: `403`
                `pipelex.org.mismatch` when `org_id` is not the active organization, `403` `auth.forbidden` for a
                runner or a caller with no recognised role, `404` `pipelex.org.not_found` for a missing
                organization, `409` `pipelex.org.not_manageable` for a personal workspace, which has no branding,
                and `422` `request.invalid` for a colour that is not `#rrggbb`, a preset, a shell or a typeface of
                another shape, or a design system of another shape, which names the field in `location.field`: the
                problem's own when it refuses one field alone, each item's of its `errors` when it refuses several.
                A logo's refusal names its slot's key, such as `square_logo` or `dark_wide_logo`, in
                `location.field`: `422` `pipelex.storage.uri_invalid` for a URI that is not a storage URI and `403`
                `pipelex.org.mismatch` for another organization's file, both on the problem itself, and `422`
                `request.unsupported` for a file the platform refused, naming the first broken rule in
                `params.field` and `params.reason`, a `LogoRefusalCode`, and, when several rules are broken, one
                item per rule in its `errors`, each naming its own slot and reason. A `409`
                `pipelex.org.not_manageable` whose `params.reason` is `branding_kit_changed`
                (`BrandingKitRefusalReason`), naming `expected_revision` in `location.field`, refuses a write whose
                kit was written since it was read, writing nothing. A `503` `runtime.unavailable` is a failure of the
                platform's storage or its database, after which the write may have landed or not: the same update
                sent again is safe, though one setting `expected_revision` is then refused as `branding_kit_changed`
                when the first landed.
        """
        endpoint = f"organizations/{_id_path_segment(org_id, call='update_organization_branding', what=_ORG_ID_ARGUMENT)}/branding"
        body = update.model_dump(mode="json", exclude_unset=True)
        return await self._request_product("PATCH", endpoint, body=body, read=OrganizationBranding.model_validate)

    async def list_branding_kits(self, *, workspace_id: str | None = None, project_id: str | None = None) -> BrandingKitList:
        """Every branding kit of the caller's active organization — `GET /v1/branding/kits`.

        The kits oldest first within each owner, each without its design system (`BrandingKitSummary`), and which is
        the default. The kits read are the organization's when no owner is named, a workspace's own with `workspace_id`, and those a
        project's app may wear with `project_id` (the organization's, its workspace's, then its own), the default
        being that owner's, and for `project_id` the kit its app wears when it was given none (its workspace's
        default, else the organization's), never a kit the app was given. Any role reads the organization's kits,
        `runner` included, by web session or API key; a workspace's or a project's take a Builder or a workspace
        admin of the workspace. An organization or a workspace with no kit, a personal workspace among them, answers
        no kit and a `None` default, and a project a `None` default only when its workspace and organization have
        none. Each kit's dark logos, preset, shell and typeface are read as `get_branding` reads them.

        Args:
            workspace_id: The workspace whose own kits are read, sent as the `workspace_id` query parameter. Never
                given beside `project_id`.
            project_id: The project whose app's kits are read, sent as the `project_id` query parameter. Never given
                beside `workspace_id`.

        Raises:
            RequestArgumentError: Both `workspace_id` and `project_id` are given; nothing is sent.
            ApiResponseError: `404` `pipelex.org.not_found` for a workspace the caller is not in, or a project of one,
                as for one that does not exist, and when the organization's row is missing; `403` `auth.forbidden`
                naming `member` for a Runner of the workspace; `403` `pipelex.org.required` when the caller has no
                active organization; and an answer that is not the kit list.
        """
        owner = _branding_kit_owner_query(call="list_branding_kits", workspace_id=workspace_id, project_id=project_id)
        endpoint = f"branding/kits{_product_query({**owner})}"
        return await self._request_product("GET", endpoint, read=BrandingKitList.model_validate)

    async def get_branding_kit(self, kit_id: str, *, workspace_id: str | None = None, project_id: str | None = None) -> BrandingKit:
        """One branding kit of the caller's active organization, with its design system — `GET /v1/branding/kits/{kit_id}`.

        The kit is read among the organization's kits when no owner is named, a workspace's own with `workspace_id`,
        and those a project's app may wear with `project_id` (the organization's, its workspace's, then its own). Any
        role reads the organization's kits, `runner` included, by web session or API key; a workspace's or a
        project's take a Builder or a workspace admin of the workspace. Read as `get_branding` reads the default kit.

        Args:
            kit_id: The kit's `kit_id`.
            workspace_id: The workspace whose own kits it is read among, sent as the `workspace_id` query parameter.
                Never given beside `project_id`.
            project_id: The project whose app's kits it is read among, sent as the `project_id` query parameter.
                Never given beside `workspace_id`.

        Raises:
            RequestArgumentError: `kit_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`, or both
                `workspace_id` and `project_id` are given; nothing is sent.
            ApiResponseError: `422` `request.invalid` naming `kit_id` in `location.field` for a kit outside what was
                named, another organization's included; `404` `pipelex.org.not_found` for a workspace the caller is
                not in, or a project of one, as for one that does not exist; `403` `auth.forbidden` naming `member` for
                a Runner of the workspace; `403` `pipelex.org.required` and `404` `pipelex.org.not_found` as
                `get_branding` answers them; and an answer that is not a kit.
        """
        segment = _id_path_segment(kit_id, call="get_branding_kit", what=_KIT_ID_ARGUMENT)
        owner = _branding_kit_owner_query(call="get_branding_kit", workspace_id=workspace_id, project_id=project_id)
        endpoint = f"branding/kits/{segment}{_product_query({**owner})}"
        return await self._request_product("GET", endpoint, read=BrandingKit.model_validate)

    async def create_branding_kit(self, org_id: str, create: BrandingKitCreate, *, idempotency_key: str | None = None) -> BrandingKit:
        """Create a branding kit — `POST /v1/organizations/{org_id}/branding/kits`, answered `201` with the kit.

        A write to the active organization by the `admin` or the `member` role, never a `runner`, by web session. The
        body is `update_organization_branding`'s branding fields (`BrandingFieldsUpdate`) plus the kit's required
        `name` (`BrandingKitCreate`); a field left unset starts unset. The organization's first kit becomes its default; any other does not, until
        `set_default_branding_kit` makes it so. A kit is duplicated by creating one with another kit's values: its
        logos' URIs are copied into objects of the new kit's own.

        Args:
            org_id: The active organization's `org_id`.
            create: The kit's name and branding.
            idempotency_key: The creation's idempotency key, sent as the `Idempotency-Key` header, and not sent at all
                when `None`. A creation sent again without a key is refused `409` `pipelex.org.not_manageable`
                (`branding_kit_name_taken`) when the first landed, so one whose answer was lost, as on a client
                timeout, reads as a failure: under the same key the hosted API answers the retry with the first
                creation's stored answer and runs nothing. A key is 1 to 255 visible ASCII characters, kept with the
                arguments unchanged across that creation's retries, anything else refused before any request.

        Returns:
            The kit as created.

        Raises:
            RequestArgumentError: `org_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`, or
                `idempotency_key` is malformed; nothing is sent.
            ApiResponseError: `update_organization_branding`'s refusals, and `409` `pipelex.org.not_manageable` whose
                `params.reason` (`BrandingKitRefusalReason`) is `branding_kit_name_taken` for a name another kit
                carries or `branding_kit_limit` past the most kits an organization keeps, and `personal_organization`
                for a personal workspace; a `422` `request.invalid` naming `name` for a name that is empty once
                trimmed, too long or holds a control character.
        """
        endpoint = _branding_kits_path(org_id, call="create_branding_kit")
        body = create.model_dump(mode="json", exclude_unset=True)
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="create the kit")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("POST", endpoint, body=body, read=BrandingKit.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def update_branding_kit(self, org_id: str, kit_id: str, update: BrandingKitUpdate) -> BrandingKit:
        """Write into a branding kit, its name included — `PATCH /v1/organizations/{org_id}/branding/kits/{kit_id}`.

        The body is `update_organization_branding`'s branding fields (`BrandingFieldsUpdate`) plus an optional `name`
        and an optional `expected_revision` (`BrandingKitUpdate`), so a rename is an update setting `name` alone, and
        every field left unset keeps its value. `update.expected_revision`, the `revision` the kit was read at, makes
        the write land only over the kit as it was read; left unset, the write lands over whatever the kit holds. Who
        may call it is `create_branding_kit`'s.

        Args:
            org_id: The active organization's `org_id`.
            kit_id: The kit's `kit_id`.
            update: What to set and what to clear, and the revision the write expects.

        Returns:
            The kit as the write left it.

        Raises:
            RequestArgumentError: `org_id` or `kit_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`;
                nothing is sent.
            ApiResponseError: `update_organization_branding`'s refusals, `409` `pipelex.org.not_manageable` with the
                reason `branding_kit_name_taken` for a name another kit carries or `branding_kit_changed`, naming
                `expected_revision` in `location.field`, for a kit written since the revision the write expected, and
                `422` `request.invalid` naming `kit_id` for a kit the organization does not have, one deleted while the
                write ran included, which then writes nothing.
        """
        call = "update_branding_kit"
        endpoint = f"{_branding_kits_path(org_id, call=call)}/{_id_path_segment(kit_id, call=call, what=_KIT_ID_ARGUMENT)}"
        body = update.model_dump(mode="json", exclude_unset=True)
        return await self._request_product("PATCH", endpoint, body=body, read=BrandingKit.model_validate)

    async def set_default_branding_kit(self, org_id: str, kit_id: str) -> BrandingKit:
        """Make a branding kit the organization's default — `POST /v1/organizations/{org_id}/branding/kits/{kit_id}/default`.

        `get_branding` then answers it, and every method that names no kit wears it. Setting the default again
        answers the same. Who may call it is `create_branding_kit`'s.

        Args:
            org_id: The active organization's `org_id`.
            kit_id: The kit's `kit_id`.

        Returns:
            The kit, now `is_default`.

        Raises:
            RequestArgumentError: `org_id` or `kit_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`;
                nothing is sent.
            ApiResponseError: `422` `request.invalid` naming `kit_id` for a kit the organization does not have, and the
                guards' refusals `update_organization_branding` names (`403` `pipelex.org.mismatch`, `403`
                `auth.forbidden`, `404` `pipelex.org.not_found`, `409` `pipelex.org.not_manageable` for a personal
                workspace).
        """
        call = "set_default_branding_kit"
        endpoint = f"{_branding_kits_path(org_id, call=call)}/{_id_path_segment(kit_id, call=call, what=_KIT_ID_ARGUMENT)}/default"
        return await self._request_product("POST", endpoint, read=BrandingKit.model_validate)

    async def delete_branding_kit(self, org_id: str, kit_id: str, *, idempotency_key: str | None = None) -> BrandingKitDeletion:
        """Delete a branding kit — `DELETE /v1/organizations/{org_id}/branding/kits/{kit_id}`.

        Its logos and its document templates, with their files, are erased, and every method whose app wore it moves
        to the default, each listed in the answer's `moved_method_ids` (`BrandingKitDeletion`). The default kit is
        never deleted: make another kit the default first. Who may call it is `create_branding_kit`'s.

        Args:
            org_id: The active organization's `org_id`.
            kit_id: The kit's `kit_id`.
            idempotency_key: The deletion's idempotency key, sent as the `Idempotency-Key` header, and not sent at all
                when `None`. A deletion sent again without a key is refused `422` `request.invalid` naming `kit_id`,
                so one whose answer was lost reads as a failure: under the same key the hosted API answers the retry
                with the first deletion's stored answer. A key is 1 to 255 visible ASCII characters, anything else
                refused before any request.

        Returns:
            The kit deleted, the default, and the methods moved to it.

        Raises:
            RequestArgumentError: `org_id` or `kit_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`,
                or `idempotency_key` is malformed; nothing is sent.
            ApiResponseError: `409` `pipelex.org.not_manageable` with the reason `default_branding_kit` for the default
                kit, `422` `request.invalid` naming `kit_id` for a kit the organization does not have, one already
                deleted included, and the guards' refusals `set_default_branding_kit` names.
        """
        call = "delete_branding_kit"
        endpoint = f"{_branding_kits_path(org_id, call=call)}/{_id_path_segment(kit_id, call=call, what=_KIT_ID_ARGUMENT)}"
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="delete the kit")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("DELETE", endpoint, read=BrandingKitDeletion.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def get_method_branding_kit(self, method_id: str) -> MethodBrandingKit:
        """The kit a method's surfaces wear — `GET /v1/methods/{id}/branding/kit`.

        The `kit` its app was given through its design draft, else the kit the method's own branding still names (the
        top-level `kit_id`), else its workspace's default kit, else the organization's default; `None` when none exists
        (`MethodBrandingKit`). Read its id from `kit.kit_id`. The step through the method's own branding goes away when
        the platform retires per-method branding. The top-level `kit_id` is the kit a method's own
        branding still names, which the platform retires with per-method branding: do not rely on it. A Builder of
        the method's workspace reads it, by web session or API key; a `runner` is refused `403` `auth.forbidden` and
        reads the brand an app shows through `/v1/apps`.

        Args:
            method_id: The method's bare catalog id.

        Raises:
            RequestArgumentError: `method_id` is empty, `.` or `..`, holds a lone surrogate, carries a version suffix,
                or is not a `str`; nothing is sent.
            ApiResponseError: `403` `auth.forbidden` for a `runner`, `404` `pipelex.catalog.not_found` for a method
                the organization does not hold, and an answer that is not a method's kit.
        """
        endpoint = f"{_method_path(method_id, call='get_method_branding_kit')}/branding/kit"
        return await self._request_product("GET", endpoint, read=MethodBrandingKit.model_validate)

    async def get_method_app_design_export(self, method_id: str) -> MethodAppDesignExport:
        """The design a method's app was last published with, as data — `GET /v1/methods/{id}/app/design-export`.

        Its compiled stylesheet, its page shell, its name, logos and fonts, and its designed pages. Branch on the
        answer's class or its `status` (`MethodAppDesignExport`): `available` with the `design_export`, the version of
        the method it was published with and when; `no_app` when the method has no app; `not_exported`, with the
        `app_id`, when the app was last published without its design, or never published since its creation. A Builder
        of the method's workspace reads it, by web session or API key.

        The document is served as it was stored, so a later platform may answer another schema: it reads as a
        `DesignExport` when its `schema_version` is `1`, and as an `UnknownDesignExport` otherwise. A logo's `uri` is a
        `pipelex-storage://` reference, whose bytes `fetch_artifact` reads. See `docs/method-app-design-export.md`.

        Args:
            method_id: The method's bare catalog id.

        Raises:
            RequestArgumentError: `method_id` is empty, `.` or `..`, holds a lone surrogate, carries a version suffix,
                or is not a `str`; nothing is sent.
            ApiResponseError: `403` `auth.forbidden` for a `runner`, `404` `pipelex.catalog.not_found` for a method
                the organization does not hold, and an answer that is not a design export's, one whose `status` is
                none of the three included.
        """
        endpoint = f"{_method_path(method_id, call='get_method_app_design_export')}/app/design-export"
        return await self._request_product("GET", endpoint, read=MethodAppDesignExportAdapter.validate_python)

    async def list_branding_templates(
        self, *, kit_id: str | None = None, workspace_id: str | None = None, project_id: str | None = None
    ) -> DocumentTemplateList:
        """The document templates of one branding kit of the caller's active organization — `GET /v1/branding/templates`.

        The default kit's templates, or those of the kit `kit_id` names, oldest first (`DocumentTemplateList`). The kits
        it is read among are the organization's when no owner is named, a workspace's own with `workspace_id`, and
        those a project's app may wear with `project_id` (the organization's, its workspace's, then its own), the
        default kit being that owner's. Any role reads the organization's kits, `runner` included, by web session or
        API key, so a program holding only an API key, such as a method app or an agent, sees the kit's templates; a
        workspace's or a project's take a Builder or a workspace admin of the workspace. An organization or a
        workspace with no kit, a personal workspace among them, answers a `None` `kit_id` and no template, and so
        does a project whose workspace and organization have none. A template's `uri` is a
        `pipelex-storage://` reference, which `resolve_storage_url` turns into a short-lived link to its bytes.

        Args:
            kit_id: The kit whose templates to list, sent as the `kit_id` query parameter; the default kit of what was
                named when `None`.
            workspace_id: The workspace whose own kits are read, sent as the `workspace_id` query parameter. Never
                given beside `project_id`.
            project_id: The project whose app's kits are read, sent as the `project_id` query parameter. Never given
                beside `workspace_id`.

        Raises:
            RequestArgumentError: Both `workspace_id` and `project_id` are given; nothing is sent.
            ApiResponseError: `422` `request.invalid` naming `kit_id` in `location.field` for a kit outside what was
                named, another organization's included; `404` `pipelex.org.not_found` for a workspace the caller is not
                in, or a project of one, as for one that does not exist, and when the organization's row is missing;
                `403` `auth.forbidden` naming `member` for a Runner of the workspace; `403` `pipelex.org.required` when
                the caller has no active organization; and an answer that is not the template list.
        """
        owner = _branding_kit_owner_query(call="list_branding_templates", workspace_id=workspace_id, project_id=project_id)
        endpoint = f"branding/templates{_product_query({'kit_id': kit_id, **owner})}"
        return await self._request_product("GET", endpoint, read=DocumentTemplateList.model_validate)

    async def add_branding_template(self, org_id: str, create: DocumentTemplateCreate, *, idempotency_key: str | None = None) -> DocumentTemplate:
        """Add a document template to a branding kit — `POST /v1/organizations/{org_id}/branding/templates`, answered `201`.

        A write to the active organization by the `admin` or the `member` role, never a `runner`, by web session. The
        body (`DocumentTemplateCreate`) names the file by its `pipelex-storage://` URI, its role, and optionally its
        `filename` and the `kit_id` it goes on, the default kit when unset; an organization with no kit gets its first,
        the default, as `update_organization_branding` gives it. A template of another kit is copied into this one by
        sending its URI.

        Args:
            org_id: The active organization's `org_id`.
            create: The file, its role, and optionally its name and kit.
            idempotency_key: The addition's idempotency key, sent as the `Idempotency-Key` header, and not sent at all
                when `None`. An addition sent again without a key is refused `409` `pipelex.org.not_manageable`
                (`branding_template_role_taken`) when the first landed, so one whose answer was lost, as on a client
                timeout, reads as a failure: under the same key the hosted API answers the retry with the first
                addition's stored answer and runs nothing. A key is 1 to 255 visible ASCII characters, kept with the
                arguments unchanged across that addition's retries, anything else refused before any request.

        Returns:
            The template as added.

        Raises:
            RequestArgumentError: `org_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`, or
                `idempotency_key` is malformed; nothing is sent.
            ApiResponseError: the guards of `update_organization_branding`, in its order (`403` `pipelex.org.mismatch`,
                `403` `auth.forbidden` for a runner, `404` `pipelex.org.not_found`, and `409` `pipelex.org.not_manageable`
                with the reason `personal_organization` for a personal workspace); the file's refusals, `422`
                `pipelex.storage.uri_invalid` for a URI that is not a storage URI and `403` `pipelex.org.mismatch` for
                another organization's file, both naming `file` in `location.field`, and `422` `request.unsupported`
                with `params.field` `file` and a `params.reason` (`DocumentTemplateRefusalCode`) for a file the platform
                read and refused; `409` `pipelex.org.not_manageable` with the reason (`DocumentTemplateRefusalReason`)
                `branding_template_role_taken` for a role the kit already holds in the file's format or
                `branding_template_limit` past the most templates a kit holds; `422` `request.invalid` naming `role`,
                `filename` or `kit_id` for a value the platform does not accept, a kit deleted while the write ran
                included; and `503` `runtime.unavailable`, a failure of the platform's storage or its database.
        """
        endpoint = _branding_templates_path(org_id, call="add_branding_template")
        body = create.model_dump(mode="json", exclude_none=True)
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="add the template")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("POST", endpoint, body=body, read=DocumentTemplate.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def update_branding_template(self, org_id: str, template_id: str, update: DocumentTemplateUpdate) -> DocumentTemplate:
        """Replace a document template's file, or change its role or its name — `PATCH /v1/organizations/{org_id}/branding/templates/{template_id}`.

        Only the fields `update` sets to a value are sent, and every other keeps its value (`DocumentTemplateUpdate`),
        so an empty update writes nothing and answers the template as it stands. A new file of another format, sent
        without a `filename`, keeps the name it had under the new format's extension, and the previous file is erased
        once the template names the new one. Who may call it is `add_branding_template`'s, and sending the same update
        again is safe.

        Args:
            org_id: The active organization's `org_id`.
            template_id: The template's `template_id`.
            update: The new file, role or name.

        Returns:
            The template as the write left it.

        Raises:
            RequestArgumentError: `org_id` or `template_id` is empty, `.` or `..`, holds a lone surrogate, or is not a
                `str`; nothing is sent.
            ApiResponseError: `add_branding_template`'s refusals, a role already taken counting the template's new
                format, and `422` `request.invalid` naming `template_id` for a template the organization does not have,
                one deleted while the write ran included.
        """
        call = "update_branding_template"
        endpoint = f"{_branding_templates_path(org_id, call=call)}/{_id_path_segment(template_id, call=call, what=_TEMPLATE_ID_ARGUMENT)}"
        body = update.model_dump(mode="json", exclude_none=True)
        return await self._request_product("PATCH", endpoint, body=body, read=DocumentTemplate.model_validate)

    async def delete_branding_template(self, org_id: str, template_id: str, *, idempotency_key: str | None = None) -> DocumentTemplateDeletion:
        """Delete a document template, then its file — `DELETE /v1/organizations/{org_id}/branding/templates/{template_id}`.

        Who may call it is `add_branding_template`'s.

        Args:
            org_id: The active organization's `org_id`.
            template_id: The template's `template_id`.
            idempotency_key: The deletion's idempotency key, sent as the `Idempotency-Key` header, and not sent at all
                when `None`. A deletion sent again without a key once the first landed finds no template and is
                refused `422` `request.invalid` naming `template_id`, so one whose answer was lost reads as a failure:
                under the same key the hosted API answers the retry with the first deletion's stored answer. A key is
                1 to 255 visible ASCII characters, anything else refused before any request.

        Returns:
            The organization, the kit and the template deleted.

        Raises:
            RequestArgumentError: `org_id` or `template_id` is empty, `.` or `..`, holds a lone surrogate, or is not a
                `str`, or `idempotency_key` is malformed; nothing is sent.
            ApiResponseError: `422` `request.invalid` naming `template_id` for a template the organization does not have,
                one already deleted included, the guards' refusals `add_branding_template` names, and an answer that is
                not a template deletion.
        """
        call = "delete_branding_template"
        endpoint = f"{_branding_templates_path(org_id, call=call)}/{_id_path_segment(template_id, call=call, what=_TEMPLATE_ID_ARGUMENT)}"
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="delete the template")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("DELETE", endpoint, read=DocumentTemplateDeletion.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def get_webhook_secret(self, org_id: str) -> WebhookSecret:
        """The organization's webhook signing secret — `GET /v1/organizations/{org_id}/webhook-secret`.

        The `whsec_` secret every caller webhook of the organization is signed with, which a receiver hands to
        `pipelex_sdk.webhooks.verify_webhook`. The platform generates it on this first read when the organization has
        none. Treat the answer as a credential: never log or cache it. An admin's route, from a web session only: the
        hosted gateway refuses an API key on it.

        Args:
            org_id: The active organization's `org_id`.

        Returns:
            The secret, with when it was created and last rotated, and until when the one it replaced still signs.

        Raises:
            RequestArgumentError: `org_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`; nothing
                is sent.
            ApiResponseError: `403` `auth.forbidden` whose `params.requirement` names `admin` for any other role,
                `403` `pipelex.org.mismatch` for an organization other than the caller's active one, and `404`
                `pipelex.org.not_found` for one with no record.
        """
        endpoint = f"organizations/{_id_path_segment(org_id, call='get_webhook_secret', what=_ORG_ID_ARGUMENT)}/webhook-secret"
        return await self._request_product("GET", endpoint, read=WebhookSecret.model_validate)

    async def rotate_webhook_secret(self, org_id: str, *, idempotency_key: str | None = None) -> WebhookSecret:
        """Rotate the organization's webhook signing secret — `POST /v1/organizations/{org_id}/webhook-secret/rotate`.

        A new secret is current at once, and the one it replaces keeps signing beside it for 24 hours, then is
        dropped, so a receiver has a day to take the new one. An organization with no secret yet gets its first.
        Answers the new secret, as `get_webhook_secret` does, with its guards and refusals.

        Args:
            org_id: The active organization's `org_id`.
            idempotency_key: The rotation's idempotency key, sent as the `Idempotency-Key` header, and not sent at all
                when `None`. The answer carries a secret, so the platform never replays it: the same key sent again
                is refused `409` `request.already_executed` and rotates nothing more, and the secret is then read with
                `get_webhook_secret`. A key is 1 to 255 visible ASCII characters, anything else refused before any
                request.

        Returns:
            The new secret.

        Raises:
            RequestArgumentError: `org_id` is empty, `.` or `..`, holds a lone surrogate, or is not a `str`, or
                `idempotency_key` is malformed; nothing is sent.
            ApiResponseError: The refusals of `get_webhook_secret`, and `409` `request.already_executed` for a key
                sent again.
        """
        endpoint = f"organizations/{_id_path_segment(org_id, call='rotate_webhook_secret', what=_ORG_ID_ARGUMENT)}/webhook-secret/rotate"
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="rotate the secret")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("POST", endpoint, read=WebhookSecret.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def get_subscription(self) -> SubscriptionResponse:
        """The active org's subscription state — `GET /v1/billing/subscription`."""
        return await self._request_product("GET", "billing/subscription", read=SubscriptionResponse.model_validate)

    async def list_plans(self) -> list[PlanView]:
        """Available plans (with `is_current`) — `GET /v1/billing/plans`."""
        return await self._request_product("GET", "billing/plans", read=_PLAN_LIST_ADAPTER.validate_python)

    async def list_invoices(self) -> list[InvoiceView]:
        """Past invoices — `GET /v1/billing/invoices`."""
        return await self._request_product("GET", "billing/invoices", read=_INVOICE_LIST_ADAPTER.validate_python)

    async def read_run_charges(self, run_ids: list[str]) -> list[RunCharges]:
        """What each run was charged on both credit ledgers — `POST /v1/billing/run-charges`.

        The figures are the platform's charges, read from its ledgers, never the runtime's own estimate
        (`summarize_usage`): the inference credits in US dollars, the usage credits with their dollar value,
        and whether they are `settled`. Any number of runs is read, `RUN_CHARGES_BATCH_SIZE` per request, a
        repeated id once; the items come back in the order the ids were first given. A run that is unknown,
        erased, another organization's or made in a workspace the caller does not build in has no item, and
        never fails the call. The read is refused with `403` (`ApiResponseError`) to a caller who builds in no
        workspace of the organization, a Runner everywhere.

        Raises:
            RequestArgumentError: `run_ids` is not a list of strings, a lone id included, which would otherwise be
                read as its characters; nothing is sent.
        """
        unique_ids = list(dict.fromkeys(_checked_run_ids(value=run_ids)))
        charges: list[RunCharges] = []
        for start in range(0, len(unique_ids), RUN_CHARGES_BATCH_SIZE):
            batch = unique_ids[start : start + RUN_CHARGES_BATCH_SIZE]
            response = await self._request_product(
                "POST",
                "billing/run-charges",
                body={"pipeline_run_ids": batch},
                read=RunChargesResponse.model_validate,
            )
            charges.extend(response.items)
        return charges

    async def create_checkout(self, plan: str) -> CheckoutResponse:
        """Open a Stripe checkout for a plan — `POST /v1/billing/checkout`."""
        return await self._request_product("POST", "billing/checkout", body={"plan": plan}, read=CheckoutResponse.model_validate)

    async def change_plan(self, plan: str) -> ChangePlanResponse:
        """Switch the existing subscription's plan — `POST /v1/billing/change-plan`.

        A 409 `pipelex.billing.subscription_conflict` (`ApiResponseError.problem.code`) means there is no
        subscription to change — start one via `create_checkout` first.
        """
        return await self._request_product("POST", "billing/change-plan", body={"plan": plan}, read=ChangePlanResponse.model_validate)

    async def get_billing_portal(self) -> BillingPortalResponse:
        """A Stripe billing-portal session URL — `GET /v1/billing/portal`.

        A 409 `pipelex.billing.subscription_conflict` (`ApiResponseError.problem.code`) means there is no
        subscription yet.
        """
        return await self._request_product("GET", "billing/portal", read=BillingPortalResponse.model_validate)

    async def list_pipelex_api_keys(self) -> PipelexApiKeyList:
        """List the caller's Pipelex API keys — `GET /v1/pipelex-api-keys`."""
        return await self._request_product("GET", "pipelex-api-keys", read=PipelexApiKeyList.model_validate)

    async def create_pipelex_api_key(self, label: str) -> PipelexApiKeyCreated:
        """Mint a Pipelex API key — `POST /v1/pipelex-api-keys`.

        The plaintext `api_key` is returned ONCE. A 409 `pipelex.billing.plan_limit`
        (`ApiResponseError.problem.code`) means the per-account key limit is hit.
        """
        return await self._request_product("POST", "pipelex-api-keys", body={"label": label}, read=PipelexApiKeyCreated.model_validate)

    async def revoke_pipelex_api_key(self, key_id: str) -> None:
        """Revoke a Pipelex API key — `DELETE /v1/pipelex-api-keys/{id}` (empty body)."""
        segment = _id_path_segment(key_id, call="revoke_pipelex_api_key", what=_API_KEY_ID_ARGUMENT)
        await self._request_product_without_answer("DELETE", f"pipelex-api-keys/{segment}")

    async def rotate_pipelex_api_key(self, key_id: str) -> PipelexApiKeyCreated:
        """Rotate a Pipelex API key — `POST /v1/pipelex-api-keys/{id}/rotate` (no body).

        Returns the new plaintext `api_key` once; the old key stops working.
        """
        segment = _id_path_segment(key_id, call="rotate_pipelex_api_key", what=_API_KEY_ID_ARGUMENT)
        return await self._request_product("POST", f"pipelex-api-keys/{segment}/rotate", read=PipelexApiKeyCreated.model_validate)

    async def submit_onboarding(self, submission: OnboardingSubmission) -> None:
        """Submit the onboarding questionnaire — `POST /v1/onboarding/submit` (empty body)."""
        body = submission.model_dump(mode="json", exclude_none=True)
        await self._request_product_without_answer("POST", "onboarding/submit", body=body)

    async def resolve_storage_url(self, uri: str) -> ResolvedStorageUrl:
        """Resolve a storage URI to a presigned URL — `POST /v1/resolve-storage-url`.

        Only the hosted platform serves this route: a self-hosted runner, from pipelex-api 0.118.0, serves
        the bulk route alone and answers this one a `404`, so a self-hosted caller with one link to mint
        calls `resolve_artifacts` with a one-item list.
        """
        return await self._request_product("POST", "resolve-storage-url", body={"uri": uri}, read=ResolvedStorageUrl.model_validate)

    async def resolve_storage_urls_bulk(self, uris: list[str]) -> BulkResolvedStorageUrls:
        """Resolve a list of storage URIs in one request — `POST /v1/resolve-storage-url/bulk`.

        The single route applied to a list. One item per reference, in request order, duplicates
        included; a refused reference is a value on its item (`error`), and the request is a `200`
        whenever every reference got a verdict. At most `BULK_RESOLVE_MAX_URIS` references per call
        (a longer list is a `422`) — `resolve_artifacts` chunks a longer set. Served by the hosted
        platform and, from pipelex-api 0.118.0, a self-hosted runner, which resolves the references under
        the caller's own scope to links on its own origin: a deployment without the route answers a `404`
        `ApiResponseError`.
        """
        return await self._request_product("POST", "resolve-storage-url/bulk", body={"uris": uris}, read=BulkResolvedStorageUrls.model_validate)

    async def resolve_artifacts(self, uris: list[str]) -> list[ResolvedArtifact]:
        """Resolve a whole list of `pipelex-storage://` references through the bulk route, chunked at
        its bound, answering one `ResolvedArtifact` per reference in request order with per-reference
        failure as a value. The reading layer of the artifact stack: pair it with `collect_artifacts`
        (or `locate_artifacts`, which also says where each reference sits) to mint fresh links for
        everything a run produced. See `docs/artifact-download.md`.
        """
        return await _resolve_artifacts_impl(self, uris)

    def fetch_artifact(self, uri: str, options: FetchArtifactOptions | None = None) -> AbstractAsyncContextManager[ArtifactStream]:
        """A bounded stream for one `pipelex-storage://` reference, as an async context manager:
        resolved fresh, a timeout, redirects refused, the byte cap enforced mid-stream, no credentials
        forwarded, the store's headers neutral. What `download_artifacts` and a same-origin proxy
        share. See `docs/artifact-download.md`.
        """
        return _fetch_artifact_impl(self, uri, options)

    async def fetch_run_artifact(self, artifact: RunArtifact, link: RunArtifactLink, options: FetchArtifactOptions | None = None) -> dict[str, Any]:
        """Fetch one result artifact the platform handed back by reference — an entry of `RunResults.artifact_links` —
        and read it as the result fields it fills: `{"graph_spec": ...}`, `{"main_stuff": ...}`, …, and
        `{"tokens_usages": ..., "usage_assembly_error": ...}` unpacked from the usage envelope, under `fetch_artifact`'s
        bounds. The links inside the artifact are as stored, never re-signed. See `docs/run-results.md`, "Artifacts
        handed back by reference".
        """
        return await _fetch_run_artifact_impl(self, artifact, link, options)

    async def follow_artifact_links(
        self,
        results: RunResults,
        *,
        artifacts: Sequence[RunArtifact] | None = None,
        options: FetchArtifactOptions | None = None,
    ) -> RunResults:
        """`results` with the artifacts it handed back by reference fetched into their fields, every one or those
        `artifacts` names, each followed entry dropped from `artifact_links`. What the result readers do by default;
        for a result read with `follow_artifact_links=False`. Returns a new result, or the same one when it holds no
        link to follow.
        """
        return await _follow_artifact_links_impl(self, results, artifacts=artifacts, options=options)

    async def download_artifacts(
        self,
        *,
        dir_path: str | Path,
        run_id: str | None = None,
        results: RunResults | None = None,
        options: DownloadArtifactsOptions | None = None,
    ) -> DownloadArtifactsResult:
        """Save a run's produced files under a directory — the download twin of `prepare_inputs`.

        Keyed on a `run_id` (the results are re-read, so it works days after the run) or a `RunResults`
        in hand; walks the `main_stuff` scope by default, `working_memory` on request; resolves every
        link fresh (never the embedded `public_url`); names each file after the field it fills; and
        returns a produced verdict, one entry per reference with the paths it sits at, errors as
        values. See `docs/artifact-download.md`.
        """
        return await _download_artifacts_impl(self, dir_path=dir_path, run_id=run_id, results=results, options=options)

    async def request_upload_grant(self, grant_input: UploadGrantInput) -> UploadGrant:
        """Request a grant to upload one file straight to storage — `POST /v1/upload/grant`.

        What `upload_file` and `prepare_inputs` upload every file with: the file is described by its name, its exact
        size and the SHA-256 of its bytes, and `upload_with_grant` sends the bytes to storage in a presigned `PUT`,
        so they cross neither the API nor its gateway, whose request quota and 30-second answer cap no longer bound
        the file. **Branch on the answer's `stored`**: with the file's `sha256`, a file the organization already
        holds is answered `stored: true` with its `uri` and `file_id`, and nothing is to be sent; otherwise the answer
        is a short-lived, create-only `PUT` target, a bearer capability kept out of logs and out of `repr`.

        The route never replays a grant: ask again for a new one rather than retrying. A declared `size` over the
        cap is a `413` `ApiResponseError` (`request.too_large`), a malformed `sha256`, or a `size` other than the one
        the organization holds those bytes at, a `422` (`request.invalid`). A deployment without the route answers a
        `404`.

        `grant_input.kind` and `grant_input.method_id`, what the upload is recorded as, are sent only when given and
        as given: the route refuses a pair it does not take with a `422`, and `upload_file` checks the pair before
        reading any file. A test file is held to what changing its method takes, and one the route refuses for what it
        claims is the `ApiResponseError` the platform answered: `403` `auth.forbidden` for a role that may not change
        methods, `404` `pipelex.catalog.not_found` for a method that is not the organization's, `409`
        `pipelex.catalog.being_deleted` for one being erased, which `upload_file` raises as a `TestFileRefusedError`.

        `grant_input.workspace_id` names the workspace the file goes to, on a platform release that takes it, and is
        left out of the request when `None`.
        """
        body = grant_input.model_dump(mode="json", exclude_none=True)
        return await self._request_product("POST", "upload/grant", body=body, read=UploadGrant.model_validate, carries_links=True)

    # ── An organization's files (`/v1/files`) ──────────────────────────────
    #
    # The records the platform keeps of the organization's stored objects: the list and its iterator,
    # one file with its uses, the records of an address, the rename, links that name the file, and a zip
    # of files in two calls. The copy into a method's draft is with them, and a run's files are with the
    # run records. Every role of the organization reads every file, link and archive of it.

    async def list_files(
        self,
        *,
        method_id: str | None = None,
        run_id: str | None = None,
        created_by: str | None = None,
        kind: FileKind | None = None,
        formats: Sequence[str] | None = None,
        media_types: Sequence[str] | None = None,
        created_from: str | None = None,
        created_to: str | None = None,
        q: str | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> FilePage:
        """List one page of the organization's files, newest first — `GET /v1/files`.

        Each row's `uri` goes into a run's inputs as any address does. `method_id`, `run_id` and `created_by`
        choose which list serves the page: the method's, the run's own (in the order of its addresses), one
        member's, or, with none of them, the organization's. The other arguments filter that list. Each is sent
        only when given, so an empty `q`, cursor or date is sent and refused by the API rather than dropped
        into an unfiltered list.

        Args:
            method_id: The method's list, by its bare catalog id: the files its runs and examples took or made.
            run_id: The run's own list: its final outputs and its inline inputs. Beside `method_id`, the run's
                list when the method is the run's own, and an empty page otherwise.
            created_by: One member's files by user id, or `"me"` for the caller's own.
            kind: Only the files of this kind.
            formats: Only the files of one of these format keys (`pdf`, `image`, …), sent as one repeated
                `format=` parameter per value; at most 100.
            media_types: Only the files of one of these MIME types, sent as one repeated `media_type=`
                parameter per value; at most 100.
            created_from: Inclusive lower bound on creation, an instant: ISO-8601 with a UTC offset.
            created_to: Inclusive upper bound, the same instant-only rule.
            q: A case-insensitive search in the name and the name the file arrived with, at most 200 characters.
            limit: Page size, from 1 to 200; the API defaults to 50.
            cursor: The `next_cursor` of the previous page, bound to the list and the filters that issued it.

        Returns:
            A `FilePage` of `FileSummary` rows. The filters apply after the index read, so a filtered page can
            hold fewer rows than `limit`, or none, and still carry a `next_cursor`: only a `None` cursor ends
            the list. For every file, prefer `iterate_files`, which follows the cursors.

        Raises:
            TypeError: `formats` or `media_types` is a bare `str`, which read as a sequence would name its characters,
                is not iterable, or holds a value that is not a `str`.
            RequestArgumentError: `formats` or `media_types` is empty, which sent as no parameter would list every
                format; nothing is sent.
            ApiResponseError: `400` for a date bound that is not an instant with an offset, a range whose start is
                after its end, or a cursor of another list or other filters; `404` `run.not_found` for a run that
                is not the organization's; `422` for a `limit` out of range, an unknown `kind`, more than 100
                values of a repeated filter or an id that cannot be one.
        """
        query = _product_query(
            {
                "method_id": method_id,
                "run_id": run_id,
                "created_by": created_by,
                "kind": kind,
                "format": _repeated_filter(formats, call="list_files", name="formats"),
                "media_type": _repeated_filter(media_types, call="list_files", name="media_types"),
                "created_from": created_from,
                "created_to": created_to,
                "q": q,
                "limit": limit,
                "cursor": cursor,
            }
        )
        return await self._request_product("GET", f"{_FILES}{query}", read=FilePage.model_validate)

    def iterate_files(
        self,
        *,
        method_id: str | None = None,
        run_id: str | None = None,
        created_by: str | None = None,
        kind: FileKind | None = None,
        formats: Sequence[str] | None = None,
        media_types: Sequence[str] | None = None,
        created_from: str | None = None,
        created_to: str | None = None,
        q: str | None = None,
        limit: int | None = None,
    ) -> AsyncIterator[FileSummary]:
        """Yield every file of the organization the arguments select, following the cursors — `GET /v1/files`.

        The same loop as `iterate_runs`: it keeps going through an empty page that carries a cursor, which under
        any filter means "nothing matched in the slice just read", sending the same filters with every page, stops
        on a `None` cursor or on a cursor the server failed to advance, and raises at the page ceiling. Prefer
        `list_files` for anything user-facing.

        Raises:
            TypeError: At the call, for a `formats` or `media_types` that is a bare `str`, is not iterable, or holds a
                value that is not a `str`.
            RequestArgumentError: At the call, before anything is sent, for an empty `formats` or `media_types`.
            PagingNotTerminatingError: If the server never stops handing out cursors.
        """
        # Checked here rather than in an async generator's body, which runs only once it is iterated, and copied once,
        # so a one-shot iterable is sent whole with every page rather than exhausted by the first.
        checked_formats = _repeated_filter(formats, call="iterate_files", name="formats")
        checked_media_types = _repeated_filter(media_types, call="iterate_files", name="media_types")
        return _follow_cursor(
            "File",
            lambda cursor: self.list_files(
                method_id=method_id,
                run_id=run_id,
                created_by=created_by,
                kind=kind,
                formats=checked_formats,
                media_types=checked_media_types,
                created_from=created_from,
                created_to=created_to,
                q=q,
                limit=limit,
                cursor=cursor,
            ),
        )

    async def get_file(self, file_id: str, *, uses_limit: int | None = None, uses_cursor: str | None = None) -> FileDetail:
        """Read one file with its provenance, its methods and one page of its uses — `GET /v1/files/{file_id}`.

        The answer is the file's whole record, the `method_ids` whose lists hold it, and `uses`, one page of the
        examples that hold its address, then the runs that took it. A record whose upload looked unfinished past
        the upload grant's lifespan is settled by the read, which answers it `stored` when its bytes are there.

        Args:
            file_id: The file's `file_id`.
            uses_limit: How many uses the page holds, from 1 to 200; the API defaults to 50.
            uses_cursor: The previous answer's `uses.next_cursor`.

        Raises:
            RequestArgumentError: `file_id` is not a `str`, or is empty, `.` or `..`, or holds a lone surrogate;
                nothing is sent.
            ApiResponseError: `404` `pipelex.storage.not_found` for a file that is not the organization's; `422` for a
                `uses_limit` outside 1 to 200 or an id that cannot be one.
        """
        query = _product_query({"uses_limit": uses_limit, "uses_cursor": uses_cursor})
        endpoint = f"{_FILES}/{_id_path_segment(file_id, call='get_file', what=_FILE_ID_ARGUMENT)}{query}"
        return await self._request_product("GET", endpoint, read=FileDetail.model_validate)

    async def get_files_by_uri(self, uri: str, *, run_id: str | None = None) -> FileRecordList:
        """Read the records holding one `pipelex-storage://` address — `GET /v1/files/by-uri`.

        The records come in the order a surface picks the one to show, the first being it: with `run_id`, the
        records of the member who started that run first, so a run's inputs show the name its starter gave the
        file; then the caller's; then the rest, each group oldest first. A record whose upload has not finished is
        answered with its `state`, `pending`. An address no record holds answers an empty `items`, which is how a
        client tells a file stored before the platform kept records.

        Raises:
            RequestArgumentError: `uri` is not a non-empty `str`; nothing is sent.
            ApiResponseError: `pipelex.storage.uri_invalid` for a malformed address, `403` `pipelex.org.mismatch` for
                another organization's, `404` `run.not_found` for a run that is not the organization's, and `422` for an
                address over 512 characters.
        """
        checked_uri = _require_non_empty_id(uri, call="get_files_by_uri", what=_STORAGE_URI_ARGUMENT)
        endpoint = f"{_FILES}/by-uri{_product_query({'uri': checked_uri, 'run_id': run_id})}"
        return await self._request_product("GET", endpoint, read=FileRecordList.model_validate)

    async def rename_file(self, file_id: str, name: str) -> FileRecord:
        """Rename a file — `PATCH /v1/files/{file_id}` — and return its record as it now stands.

        **The platform holds the name to one rule, for every client**: it removes the characters no list or
        header can show (control and format characters, a right-to-left override among them), trims the ends,
        refuses a name with nothing left, and adds the file's own extension, the one its `original_name` ends
        with, when the name does not end with it, case aside: `March invoice` becomes `March invoice.pdf`, and
        `March.docx` becomes `March.docx.pdf`. Read the saved name from the answer's `name`. The rename changes
        `name` alone, never the file's bytes, its address or its `original_name`.

        An `admin` or a `member` renames any file; any other role, a runner among them, only the files whose
        record names it as `created_by`: its own uploads and the outputs of the runs it started.

        Raises:
            RequestArgumentError: `file_id` is refused as `get_file` refuses it, or `name` is not a `str`; nothing
                is sent.
            ApiResponseError: `403` `auth.forbidden` past the rule above; `404` `pipelex.storage.not_found` for a
                file that is not the organization's; `422` for a name over 512 characters or with nothing left once cleaned.
        """
        call = "rename_file"
        segment = _id_path_segment(file_id, call=call, what=_FILE_ID_ARGUMENT)
        if not isinstance(cast("object", name), str):
            raise _argument_refusal(call, _RENAME_NAME_ARGUMENT, type(name).__name__, reason="not_a_string")
        return await self._request_product("PATCH", f"{_FILES}/{segment}", body={"name": name}, read=FileRecord.model_validate)

    async def link_files(self, files: Sequence[FileLinkTarget]) -> FileLinksResult:
        """Fresh links to read files — `POST /v1/files/links` — one per requested file, in the request's order.

        **Branch on each item's class, never on the status**: the request is a `200` whenever every file got a
        verdict. A `FileLinked` carries its `url`, a presigned `GET` valid for fifteen minutes, with its
        `expires_at`, the `name` the download saves under and its `media_type`. A `FileLinkRefused` carries its
        `error`, a `FileLinkError` whose `code` is the platform's registry code: `request.invalid` naming `file_id`
        or `uri` for an unknown file or one whose upload has not finished, `pipelex.storage.uri_invalid` for a
        malformed address and `pipelex.org.mismatch` for another organization's.

        Each link is signed with a `Content-Disposition` naming the file, so a download saves under the name a
        person sees rather than the bytes' hash. It opens in place for an image, a PDF or plain text and downloads
        for every other type, SVG, HTML and XML included. A link is a bearer capability: keep it out of logs, and
        ask again for a fresh one rather than storing it. An answer the SDK cannot read is reported with every
        link redacted.

        Args:
            files: The files to link, each a `FileLinkTarget` naming exactly one of `file_id` and `uri`; at most 100.

        Raises:
            TypeError: `files` is a bare `str` or a `FileLinkTarget` alone, rather than a list of them, or holds an
                item that is not a `FileLinkTarget`, such as a plain `dict`; nothing is sent.
            ApiResponseError: `422` `request.invalid` for more than 100 files, or an id or address longer than one
                can be; `500` `pipelex.storage.not_configured` when the platform cannot sign at all. An answer that is
                not one item per requested file, each with its link or its error, is one the SDK cannot read, raised as
                an `ApiResponseError` too.
        """
        if isinstance(cast("object", files), (str, FileLinkTarget)):
            msg = "link_files() takes a list of FileLinkTarget, one per file to link."
            raise TypeError(msg)
        targets: list[FileLinkTarget] = list(files)
        for index_target, target in enumerate(targets):
            if not isinstance(cast("object", target), FileLinkTarget):
                msg = f"link_files() takes a list of FileLinkTarget, one per file to link; item {index_target} is a {type(target).__name__}."
                raise TypeError(msg)
        body = {"files": [target.model_dump(exclude_none=True) for target in targets]}
        requested = len(body["files"])
        return await self._request_product(
            "POST",
            f"{_FILES}/links",
            body=body,
            read=lambda answer: FileLinksResult.model_validate(answer, context={"requested_files": requested}),
            carries_links=True,
        )

    async def request_file_archive(
        self,
        *,
        file_ids: Sequence[str] | None = None,
        run_id: str | None = None,
        name: str | None = None,
    ) -> FileArchive:
        """Ask for one zip of chosen files, or of a run's files — `POST /v1/files/archives` — and return the archive, `queued`.

        The platform cannot build a zip inside a request, so the zip is two calls: this one queues the archive
        and answers at once (`202`), and `get_file_archive` reads it until its `state` is `ready`, whose `url`
        downloads the zip, or `failed`, whose `failure` says why. An archive is never a file: no list shows it,
        and it is gone a day after it was asked for.

        Args:
            file_ids: The files to zip, in the order the zip holds them, at least one; an id given twice is zipped
                once. Exactly one of `file_ids` and `run_id`.
            run_id: A run of the organization, whose zip holds what went in and what came out, never a file it made
                along the way nor an input given as a web link.
            name: The name the zip downloads under; omitted, or with nothing usable left once the platform cleans
                it, `files-<run_id>.zip` or `files-<YYYYMMDD-HHMMSS>.zip`.

        Raises:
            TypeError: `file_ids` is a bare `str`, which read as a sequence would name its characters.
            RequestArgumentError: Both or neither of `file_ids` and `run_id` are given, `file_ids` is empty or holds
                an id that is not a non-empty `str`, `run_id` is not a non-empty `str`, or `name` is not a `str`;
                nothing is sent.
            ApiResponseError: `422` `pipelex.files.archive_too_large` past a cap, at most 500 files or
                2,000,000,000 bytes, whose problem's `limit` member names it (`FileArchiveLimit`); `422`
                `request.invalid` for more than 1,000 ids listed; `404` `pipelex.storage.not_found` for a file that
                is not the organization's or a run whose files hold nothing stored to zip, `404` `run.not_found` for
                a run that is not the organization's; `409` `run.not_finished`, `retry` `yes`, for a run whose files
                are not all recorded yet, and a `409` with `retry` `no` for a selected file whose upload has not
                finished; and a `503` `runtime.unavailable`, `retry` `yes`, when the archive could not be queued.
        """
        call = "request_file_archive"
        if (file_ids is None) == (run_id is None):
            got = "neither" if file_ids is None else "both"
            msg = f"{call}() names the files to zip by exactly one of file_ids and run_id; got {got}."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="file_ids", reason="not_exactly_one"))
        body: dict[str, Any] = {}
        if file_ids is not None:
            if isinstance(cast("object", file_ids), str):
                msg = f"{call}() takes file_ids as a list of file ids, not a single string."
                raise TypeError(msg)
            if not file_ids:
                raise _argument_refusal(call, _ARCHIVE_FILE_IDS_ARGUMENT, "an empty list", reason="empty")
            body["file_ids"] = [_require_non_empty_id(file_id, call=call, what=_ARCHIVE_FILE_ID_ARGUMENT) for file_id in file_ids]
        else:
            body["run_id"] = _require_non_empty_id(run_id, call=call, what=_ARCHIVE_RUN_ID_ARGUMENT)
        if name is not None:
            if not isinstance(cast("object", name), str):
                raise _argument_refusal(call, _ARCHIVE_NAME_ARGUMENT, type(name).__name__, reason="not_a_string")
            body["name"] = name
        return await self._request_product("POST", f"{_FILES}/archives", body=body, read=FileArchive.model_validate, carries_links=True)

    async def get_file_archive(self, archive_id: str) -> FileArchive:
        """Where an archive stands — `GET /v1/files/archives/{archive_id}` — with a fresh link to its zip once it is `ready`.

        **Branch on `state`.** `queued` and `building` mean read it again shortly: a zip of a few files is ready
        within seconds, and the largest the caps allow within a few minutes. `ready` carries `url`, a presigned
        `GET` of the zip valid for fifteen minutes and signed with a `Content-Disposition` naming the archive's
        `name`; each read signs a fresh link. `failed` carries `failure`, `file_gone` or `build_failed`, and the
        remedy for both is a new request. An archive still `queued` or `building` an hour after it was asked for
        reads as `failed`. An answer the SDK cannot read is reported with its link redacted.

        Raises:
            RequestArgumentError: `archive_id` is not a `str`, or is empty, `.` or `..`, or holds a lone surrogate;
                nothing is sent.
            ApiResponseError: `404` `pipelex.storage.not_found` for an archive that is not the organization's, never
                existed, or has expired, a day after `created_at`; `500` when the link cannot be signed.
        """
        segment = _id_path_segment(archive_id, call="get_file_archive", what=_ARCHIVE_ID_ARGUMENT)
        return await self._request_product("GET", f"{_FILES}/archives/{segment}", read=FileArchive.model_validate, carries_links=True)

    async def copy_file_into_draft(
        self,
        method_id: str,
        *,
        file_id: str,
        path: str,
        expected_updated_at: str | None = None,
    ) -> DraftFileFromFileResult:
        """Copy one of the organization's files into a method's draft — `POST /v1/methods/{id}/draft/files/from-file`.

        The file becomes a file of the draft at `path`, replacing a file already there: the Pipelex Studio's "Add to method
        files". Its bytes are copied by the storage service itself, so they never cross the client or the API
        whatever their size, and the method file then lives apart from its source.

        Args:
            method_id: The method's bare catalog id.
            file_id: The file to copy, one of the organization's.
            path: The tree path the file takes in the draft, such as `assets/logo.png`.
            expected_updated_at: The draft token (`MethodData.updated_at`) the caller last read, echoed verbatim:
                a draft that moved since is refused with a `409` `pipelex.catalog.update_conflict`. `None` adds the file to
                the draft as it stands, never erasing another save.

        Returns:
            A `DraftFileFromFileResult`, discriminated on `blob`: `copied`, or `already_held` when the store held
            the bytes. Both carry the `file` as the draft's tree now names it and the `method`, whose `updated_at`
            is the new draft token.

        Raises:
            RequestArgumentError: `method_id` is refused as every method route refuses it, `file_id` or `path` is
                not a non-empty `str`, or `expected_updated_at` is given but is not a `str`; nothing is sent.
            ApiResponseError: `403` `auth.forbidden` for a role that may not change methods; `404` for an
                unknown method or a file that is not the organization's; `409` `pipelex.catalog.being_deleted`, `409`
                `pipelex.catalog.update_conflict` for a stale token, and `409` `conflict` for a file whose upload has not
                finished or whose stored bytes do not match its record; and `422` `method.package_invalid` for a
                path the draft cannot hold, naming the path in its `params`, and past the deployment's limits, its
                `params` carrying `reason` `too_large` and the integer `limit`.
        """
        call = "copy_file_into_draft"
        endpoint = f"{_method_path(method_id, call=call)}/draft/files/from-file"
        body: dict[str, Any] = {
            "file_id": _require_non_empty_id(file_id, call=call, what=_FILE_ID_ARGUMENT),
            "path": _require_non_empty_id(path, call=call, what=_DRAFT_PATH_ARGUMENT),
        }
        if expected_updated_at is not None:
            if not isinstance(cast("object", expected_updated_at), str):
                raise _argument_refusal(call, _DRAFT_TOKEN_ARGUMENT, type(expected_updated_at).__name__, reason="not_a_string")
            body["expected_updated_at"] = expected_updated_at
        return await self._request_product("POST", endpoint, body=body, read=DraftFileFromFileResult.model_validate)

    # ── Crate extensions (Pipelex API — `/v1/resolve`, `/v1/codegen`, `/v1/pipe-io`) ─────
    #
    # The second crate-family surface, mirroring the JS SDK: `/v1/resolve` emits the
    # normalized library crate, `/v1/codegen` projects that crate into stamped typed
    # artifacts plus their lock, and `/v1/pipe-io` returns a method's three I/O artifacts
    # with no dry run. Same 200-verdict discipline as `validate`, the method given as its
    # tree (the protocol's `files` map, sent as a save sends it), a `method_ref` or the
    # hosted `method_id`, under the tooling routes' strict three-way XOR (see `crate_models`).

    async def resolve(self, request: ResolveRequest) -> ResolveResponse:
        """Resolve a closure into its normalized library crate — `POST /v1/resolve`.

        The closure is loaded and statically validated, then emitted as the normalized
        library crate (fully qualified refs, refinement flattened, natives materialized,
        fingerprint set) — the MTHDS standard's Library Crate Format. It runs NO dry-run
        sweep, so a valid verdict here says the library resolves, never that it runs; that
        is `validate`'s vocabulary.

        The method arrives in exactly one of three forms — its tree, an address-form
        `method_ref` (server-resolved; the registry form a `422` `request.unsupported`), or a hosted `method_id`
        (platform-resolved) — enforced at request construction and by the server alike. The
        tree is the protocol's `files` map: `files` is sent as `prepare_files_map` prepares it, and a `tree` or `contents`
        inline when small and by hash otherwise, after uploading the files the API lacks, as
        `create_method` sends it.

        Returns a 200 verdict: branch on `is_valid` before reading the arm. A no-verdict
        condition (a tree the runner cannot read — `method.package_invalid`, `request.blobs_missing`, a
        tree holding no `.mthds` bundle — a malformed selector, a selector-resolution
        failure — fetch failure, no package at the address, an unknown or foreign-org id — auth, a
        server fault) raises `ApiResponseError`, never an `is_valid: false` verdict.

        Raises:
            RequestArgumentError: `tree` holds no file, or `contents` holds a text no UTF-8 encoder
                takes, refused before any request.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file of a `tree` or `contents` the API lacks could not be uploaded.
            TreeLimitError: A `tree` given as a path passes a limit the deployment announces.
            MethodTreeRefusedError: A `tree` given as a path breaks the standard's rules, or holds no file.
            TreeSourceError: A `tree` given as a path is missing, or a file of `tree` cannot be read
                or changed since it was listed.
            ApiResponseError: No verdict could be produced.
            ApiUnreachableError: No answer came back.
        """
        body, withheld = await self._crate_body(request, call="resolve")
        with naming_withheld(withheld):
            answer = await self._request_product(
                "POST",
                "resolve",
                body=body,
                read=ResolveResponseAdapter.validate_python,
                request_timeout=_crate_request_timeout_seconds(request.method_ref),
            )
        return name_withheld(answer, withheld)

    async def codegen(self, request: CodegenRequest) -> CodegenResponse:
        """Project a closure's crate into stamped typed artifacts — `POST /v1/codegen`.

        Resolves the closure exactly like `resolve`, then projects the crate through the two
        explicit axes — `kind` (`types` today) x `target` (`python-pydantic` for Python
        consumers, `python-structures`, `ts-zod`) — and returns the artifact set plus its
        `codegen.lock`. Write both verbatim and the tree is byte-identical to a local
        `pipelex codegen types` run, so the offline `pipelex codegen check` passes on it;
        `pipelex_sdk.codegen_writer.write_codegen_tree` does exactly that.

        Same 200-verdict discipline, same three-form method selector and same tree sending as
        `resolve`. A no-verdict condition (an unknown `kind`/`target`, a `pipe_ref` on the
        concept-set-wide `types` kind, a tree the runner cannot read, a malformed selector, a
        selector-resolution failure) raises `ApiResponseError`; a registry-form `method_ref` is a
        `422` `request.unsupported`.

        Raises:
            RequestArgumentError: `tree` holds no file, or `contents` holds a text no UTF-8 encoder
                takes, refused before any request.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file of a `tree` or `contents` the API lacks could not be uploaded.
            TreeLimitError: A `tree` given as a path passes a limit the deployment announces.
            MethodTreeRefusedError: A `tree` given as a path breaks the standard's rules, or holds no file.
            TreeSourceError: A `tree` given as a path is missing, or a file of `tree` cannot be read
                or changed since it was listed.
            ApiResponseError: No verdict could be produced.
            ApiUnreachableError: No answer came back.
        """
        body, withheld = await self._crate_body(request, call="codegen")
        with naming_withheld(withheld):
            answer = await self._request_product(
                "POST",
                "codegen",
                body=body,
                read=CodegenResponseAdapter.validate_python,
                request_timeout=_crate_request_timeout_seconds(request.method_ref),
            )
        return name_withheld(answer, withheld)

    async def pipe_io(self, request: PipeIORequest) -> PipeIOResponse:
        """Read a method's I/O artifacts without validating it — `POST /v1/pipe-io`.

        The closure resolves through the same static core as `resolve`, one pipe is selected,
        and the valid arm carries that pipe's `pipe_io_contracts`, `input_form` and
        `output_form` (the standard's artifacts, typed from `mthds.protocol`), beside the
        resolved qualified `pipe_ref`, the method's own `default_pipe_ref`, its
        `pending_signatures` and `is_runnable`. `all_pipes=True` keys the three maps by every
        pipe the closure loads instead; `include_files=True` echoes the text of the method's own
        `.mthds` bundles, keyed by tree path. It runs NO dry-run sweep, so it costs one load where
        `validate` dry-runs every pipe, and a valid verdict never says the method runs.

        Same three-form method selector and same tree sending as `resolve`, enforced at request
        construction and by the server alike. The pipe described is the request's `pipe_ref`, else
        the method's entry pipe, the one a run naming no pipe starts at. That is the `main_pipe` of
        the `METHODS.toml` at the tree's root, sent or fetched, in a domain exporting it, or, only in
        a method with no manifest, the one `main_pipe` its bundles declare.

        Returns a 200 verdict: branch on `is_valid` before reading the arm. A no-verdict
        condition raises `ApiResponseError`: a refused selection is a `422` whose code is
        `request.pipe_not_found` (an unknown ref), `request.pipe_unspecified` (neither `pipe_ref` nor
        `all_pipes`, and a manifest declaring no `main_pipe` or, with no manifest, bundles declaring none
        or several) or `request.pipe_ambiguous` (an ambiguous bare code), the candidates in its `params`;
        with neither `pipe_ref` nor `all_pipes`, a manifest `main_pipe` that no domain exporting it
        defines, or that several of them define, is a `422` `method.pipe_unresolved` or
        `method.ref_ambiguous`; a malformed request is a request-shape `422`; a tree the runner
        cannot read, the `method_ref` fetch failures and the `method_id` resolution failures are
        those of `resolve`; an artifact the server cannot derive is a `500`.

        Raises:
            RequestArgumentError: `tree` holds no file, or `contents` holds a text no UTF-8 encoder
                takes, refused before any request.
            SecretFileRefusedError: A `.mthds` bundle or the root `METHODS.toml` of a `tree` or `contents` looks like a
                secret, or every file does, so nothing of the tree was sent.
            MethodFileTransferError: A file of a `tree` or `contents` the API lacks could not be uploaded.
            TreeLimitError: A `tree` given as a path passes a limit the deployment announces.
            MethodTreeRefusedError: A `tree` given as a path breaks the standard's rules, or holds no file.
            TreeSourceError: A `tree` given as a path is missing, or a file of `tree` cannot be read
                or changed since it was listed.
            ApiResponseError: No verdict could be produced.
            ApiUnreachableError: No answer came back.
        """
        # `all_pipes` and `include_files` default to False on the server too, so a flag left at its
        # default is not sent, as `@pipelex/sdk` leaves it off. A step's files ride in the method's tree
        # itself, as the protocol sends them, never in the `resources` member `@pipelex/sdk` names.
        body, withheld = await self._crate_body(request, call="pipe_io", exclude_defaults=True)
        with naming_withheld(withheld):
            answer = await self._request_product(
                "POST",
                "pipe-io",
                body=body,
                read=PipeIOResponseAdapter.validate_python,
                request_timeout=_crate_request_timeout_seconds(request.method_ref),
            )
        return name_withheld(answer, withheld)

    async def _crate_body(
        self, request: CrateToolingRequest, *, call: str, exclude_defaults: bool = False
    ) -> tuple[dict[str, Any], tuple[SecretFinding, ...]]:
        """The body a crate request posts, its members as given and its tree as the `files` map a save would send,
        and the files of the tree left out of it.

        A `tree` or `contents` is prepared here, inline when small and by hash otherwise, uploading the
        files the API lacks first, through the helper `create_method` and `write_draft` send a tree
        with, so the three routes and a save send one tree the same way, the blob route asked under the
        request's `read_scope`. `files` travels as `prepare_files_map` prepares it and `dependencies` as given; a member left unset, or an
        empty map, is not sent.
        """
        body = request.model_dump(
            mode="json", exclude_none=True, exclude_defaults=exclude_defaults, exclude={"files", "tree", "contents", "dependencies"}
        )
        files, withheld = await self._method_tree_files(
            call=call,
            files=request.files,
            files_given=request.files is not None,
            tree=request.tree,
            contents=request.contents,
            unsent=_REQUEST_NOT_SENT,
            read_scope=request.read_scope,
        )
        if files is not None:
            body["files"] = files
        if request.dependencies is not None:
            body["dependencies"] = request.dependencies
        return body, withheld

    # ── Model reference check (Pipelex API — `/v1/models/check`) ────────────
    #
    # Served by any `pipelex-api` runner from pipelex 0.78.0 and on the hosted API. Static and
    # inference-free, so it rides `_request_product` and its management-call budget, as
    # `@pipelex/sdk`'s `checkModelReference` rides the poll budget.

    async def check_model_reference(self, reference: str, *, category: ModelCheckCategory | None = None) -> ModelReferenceVerdict:
        """Check one model reference — `GET /v1/models/check?reference=<ref>[&type=<category>]`.

        Answers whether `reference` resolves on the runner, as what kind and to which model, from the
        parser and the deck lookups a validation runs. `reference` is written as a method's `model`
        field writes it — `$preset`, `@alias`, `~waterfall`, a bare handle, or a spelled-out namespace
        (`handle:gpt-4o`) — and is sent percent-encoded. `category` checks in that category alone;
        without it, the check covers every one.

        Returns a 200 verdict whatever the resolution: a reference that resolves nowhere is a verdict
        whose `resolution` is `NOT_FOUND`, carrying the names it may have meant, never a raised error.
        The verdict is one arm per reference kind, discriminated on the wire's `kind`
        (`PresetReferenceVerdict`, `AliasReferenceVerdict`, `WaterfallReferenceVerdict`,
        `HandleReferenceVerdict`), so narrowing the verdict narrows its `matches`.

        Args:
            reference: The model reference to check, as given; the runner trims it.
            category: The category to check in, or `None` for every category the check covers.

        Raises:
            ApiResponseError: When the runner cannot produce a verdict, a `422` `request.invalid` whose
                `location.field` names the parameter it refused: `reference` for a missing, repeated or blank
                reference, a sigil or a namespace alone, or one past the runner's length limit, and `type` for a
                repeated, empty or unknown category. None of that is checked here, so the runner's rule is the
                only one.
            ApiUnreachableError: No answer came back.
        """
        query: dict[str, str] = {"reference": reference}
        if category is not None:
            query["type"] = category
        return await self._request_product("GET", f"models/check?{urlencode(query)}", read=ModelReferenceVerdictAdapter.validate_python)

    async def upload_file(
        self,
        source: UploadSource,
        *,
        filename: str | None = None,
        content_type: str | None = None,
        kind: UploadKind | None = None,
        method_id: str | None = None,
        workspace_id: str | None = None,
    ) -> UploadRecord:
        """Upload one local asset and return its `UploadRecord` — the single-asset convenience
        over the upload grant (`request_upload_grant` and `upload_with_grant`). `source` is a
        filesystem path (`str`/`Path`) or raw `bytes`. The record
        guarantees `uri`, `content_type`, `size`, and `filename`. `kind` and `method_id` record the
        upload as a method's test file (`kind=UploadKind.TEST` with its bare catalog id), and
        `workspace_id` says which workspace it goes to, the organization's Default one when `None`, each
        checked before the asset is read. Transport failures surface as the semantic input-preparation errors
        (rejected asset, refused test file, auth, unsupported capability, transport). See
        `docs/input-preparation.md` and `docs/files.md`.
        """
        return await _upload_file_impl(
            self, source, filename=filename, content_type=content_type, kind=kind, method_id=method_id, workspace_id=workspace_id
        )

    async def prepare_inputs(
        self,
        *,
        files: dict[str, FileEntry] | None = None,
        tree: MethodTree | Path | None = None,
        contents: dict[str, bytes | str] | None = None,
        dependencies: dict[str, dict[str, FileEntry]] | None = None,
        method_ref: str | None = None,
        method_id: str | None = None,
        pipe_ref: str | None = None,
        inputs: dict[str, Any],
        allow_uploads: bool = True,
        upload: UploadKindOptions | None = None,
    ) -> PreparedInputs:
        """Prepare a pipe's inputs — resolve the declared signature, upload the file-bearing
        assets, and return copy-on-write rewritten inputs (canonical content carrying
        `pipelex-storage://` in `url`) plus one upload record per prepared asset. HTTP(S) URLs
        and existing `pipelex-storage://` URIs pass through unchanged; all failures are raised
        before any run is created.

        The method is named exactly one of three ways — its tree, a `method_ref` address
        (runner-resolved) or a stored `method_id` (platform-resolved) — all server-resolved,
        with nothing expanded client-side. The tree is given as `pipe_io` takes it, in one of
        `files`, `tree` or `contents`, with the `dependencies` it calls beside it. An empty
        selector is treated as absent. The signature comes from one `POST /v1/pipe-io` (see
        `pipe_io`), which selects the pipe and returns its input-form descriptor, so the walk is
        guided by each input's DECLARED kind rather than by the shape of its value.

        `pipe_ref` is qualified-only (`domain.pipe_code`); omit it and the server selects the
        method's entry pipe. A refused selection raises `InputPreparationError` with the
        server's reason. See `docs/input-preparation.md`.

        A value at a file input that cannot be a file, such as a number or a `data:` URL that does
        not decode, raises `InvalidInputValueError`, naming the input. With `allow_uploads=False` it
        uploads nothing and reads no file: a value that would need an upload raises
        `UploadNotAllowedError`, naming the input too.

        `upload` says what every file the preparation uploads is recorded as, such as
        `UploadKindOptions(kind=UploadKind.TEST, method_id="mt_abc")` for the inputs made to try a
        method, and which workspace it goes to (`workspace_id`); omitted, each is a person's file in the
        organization's Default workspace. It is checked before any request, its members named as `upload`'s,
        such as `upload.kind`, in a refusal, and is not sent to the pipe I/O route.
        """
        return await _prepare_inputs_impl(
            self,
            files=files,
            tree=tree,
            contents=contents,
            dependencies=dependencies,
            method_ref=method_ref,
            method_id=method_id,
            pipe_ref=pipe_ref,
            inputs=inputs,
            allow_uploads=allow_uploads,
            upload=upload,
        )

    async def list_runs(
        self,
        *,
        method_id: str | Iterable[str] | None = None,
        created_from: str | None = None,
        created_to: str | None = None,
        created_by: str | Iterable[str] | None = None,
        status: RunStatus | Iterable[RunStatus] | None = None,
        method_version: int | Literal["draft"] | Iterable[int | Literal["draft"]] | None = None,
        q: str | None = None,
        include: RunListInclude | Iterable[RunListInclude] | None = None,
        facet_created_from: str | Iterable[str] | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> RunPage:
        """List one page of the run history, newest first — `GET /v1/runs`.

        The method is one filter among the others: with `method_id`, the page holds that method's
        runs, and without it the organization's runs of every method, the other filters applying
        exactly as they do with a method. Each row names its method, the version it ran and who
        started it, so a list across methods can name each from the catalog and the organization's
        members. A row also says whether its results are stored (`results_stored`), so a history
        reads no results for a row whose results were not kept, such as a blocking `execute` run's,
        whose `get_run_result` would answer `404 run.results_not_stored`. A platform that predates
        the field leaves it out, and the row then reads `None`, which does not mean `False`.

        `method_id`, `created_by`, `status` and `method_version` each take one value or several, any
        iterable read once, a generator included, and keep the runs that match any of them; a run is
        listed when every filter given keeps it. Several values are sent as one repeated parameter
        per value.

        `include=RunListInclude.FACETS`, with exactly one `method_id`, adds `facets` to the page: how
        many runs the method has, how many the filters keep, and how many each choice of version,
        member, status and date would show (`RunListFacets`).

        Args:
            method_id: Only the runs of this method, or of these, by bare catalog id, sent as `method_id`;
                `None` lists the organization's runs of every method. The history files the runs of
                every version and of the draft together under the bare id, so `mt_…@3` names no
                history of its own and the platform refuses it as `request.invalid`; strip a suffix
                with `parse_method_selector`, and filter on the version with `method_version`. An empty string
                is sent, and refused, rather than dropped into the list of every method.
            created_from: Inclusive lower bound on creation, an **instant**: ISO-8601 with a
                UTC offset. These are index key conditions rather than filters, so a bare date
                or a naive timestamp is refused by the platform as `request.invalid`, surfaced as
                `ApiResponseError`.
            created_to: Inclusive upper bound, same instant-only rule.
            created_by: Only the runs this member started, or any of these, by user id, as a row's
                `created_by_user_id` names them, or `"me"` for the caller, whom the platform resolves
                from the authenticated identity; `None` lists every run the caller may see. Naming
                another member never widens that: a caller who sees only their own runs lists nothing
                under somebody else's id, and an id that names nobody matches no run.
            status: Only runs in this status, or in one of these, sent as one repeated `status=`
                parameter per status, deduplicated into `RunStatus` order; `None` lists every status.
                The caller's
                own latest unfinished run of a method is `method_id=…`, `created_by="me"`,
                `status=[RunStatus.PENDING, RunStatus.STARTED, RunStatus.RUNNING]`, `limit=1`.
            method_version: Only the runs of this version of their method, or of any of these: a
                version's number, from 1, or `"draft"`, as a row's `method_version` says it. A facet's
                `value` is the text of one, so `int(value)` unless it is `"draft"`.
            q: Only the runs whose run id contains this text, without regard to case, applied
                server-side; at most 200 characters. A blank one searches nothing.
            include: What to add to the page: `RunListInclude.FACETS`, the counts of the filters. They
                count one method's runs, so the platform refuses them without exactly one `method_id`,
                as `request.invalid` naming `include`. They are the same on every page of a list and
                cost a read of the method's runs, so ask for them when the filters change, not with
                every page. An empty iterable asks for nothing.
            facet_created_from: The date choices the facets count, each an instant as `created_from` is
                one, at most 10: how many runs were created at or after it. Send the instants of your
                own presets, such as today or the last 7 days, since only the caller knows whose day
                they mean; `RunListFacets.created_from` answers one count per instant, in the order
                given. The platform refuses it without the facets. An empty iterable asks for none.
            limit: Page size. The API supplies the default and caps the maximum.
            cursor: The `next_cursor` of the previous page, passed back opaquely with the same
                filters: a cursor is bound to the list that issued it, so the cursor of one
                method's runs is refused on the organization's, and the other way round.

        Returns:
            A `RunPage` of `RunHistoryItem` rows — what a history row shows, nothing more. Open
            one run with `get_run_detail` for the whole record. The platform may apply any
            filter but the dates after its index read, so a filtered page can hold fewer runs than `limit`,
            or none, and still carry a `next_cursor`: an empty page is not the end, a `None` cursor
            is. For the whole history, prefer `iterate_runs`.

        Raises:
            TypeError: `method_id`, `created_by`, `include` or `facet_created_from` is neither a `str` nor
                an iterable of them, or `status` or `method_version` is neither one value nor an iterable.
            RequestArgumentError: `method_id`, `created_by`, `status` or `method_version` is an empty
                iterable, which sent as no parameter would list everything; `status` names a status that
                is no `RunStatus`; or `method_version` holds a value that is neither a positive integer
                nor `"draft"`, a `bool`, a `float` and a numeric `str` included. Nothing is sent.
            ApiResponseError: On any non-2xx, and on a page the SDK cannot read, a row without its
                `method_id` or `created_by_user_id` and `facets` that are not the counts declared
                included. Note that every `/v1/runs*` product
                route sits behind the platform's surface-access gate, which for API-key auth demands
                the `ff_api_keys` feature flag and fails closed — so a `403` here means "flag", not
                "wrong key".
        """
        query = _product_query(
            {
                "method_id": _one_or_more_filter(method_id, call="list_runs", name="method_id"),
                "created_from": created_from,
                "created_to": created_to,
                "created_by": _one_or_more_filter(created_by, call="list_runs", name="created_by"),
                "status": _status_filter(status),
                "method_version": _method_version_texts(_method_version_filter(method_version, call="list_runs")),
                "q": q,
                "include": _asked_values(include, call="list_runs", name="include"),
                "facet_created_from": _asked_values(facet_created_from, call="list_runs", name="facet_created_from"),
                "limit": limit,
                "cursor": cursor,
            }
        )
        return await self._request_product("GET", f"{_RUNS}{query}", read=RunPage.model_validate)

    def iterate_runs(
        self,
        *,
        method_id: str | Iterable[str] | None = None,
        created_from: str | None = None,
        created_to: str | None = None,
        created_by: str | Iterable[str] | None = None,
        status: RunStatus | Iterable[RunStatus] | None = None,
        method_version: int | Literal["draft"] | Iterable[int | Literal["draft"]] | None = None,
        q: str | None = None,
        limit: int | None = None,
    ) -> AsyncIterator[RunHistoryItem]:
        """Yield every run the filters select, following the cursors — `GET /v1/runs`.

        The same loop as `iterate_methods`: it keeps going **through an empty page that carries a
        live cursor**, because every filter but the dates may be applied after the index read, so a
        filtered page can hold no run and still not be the end. It stops when `next_cursor` is
        `None`, and when the server hands back the cursor it was just sent — checked *before*
        yielding, so a stuck cursor never double-counts a page.

        The page ceiling bounds the rest: a server minting fresh cursors forever, and a cursor
        that cycles across two or more values (`c1 → c2 → c1`), which the adjacent-cursor check
        does not see. Tracking every cursor seen would cost unbounded memory for the same
        protection.

        Takes the filters `list_runs` takes and sends them with every page: with a `method_id`, that
        method's runs; without one, the organization's runs of every method. `method_id`,
        `created_by`, `status` and `method_version` are checked at the call, as `list_runs` checks
        them, and their checked copies are what every page sends, so a one-shot iterable such as a
        generator filters every page rather than only the first.

        **It never asks for the facets**, which it would have nowhere to yield: it takes no `include`
        and no `facet_created_from`. Read them with `list_runs`.

        Raises:
            TypeError: At the call, for a filter `list_runs` refuses with one.
            RequestArgumentError: At the call, before anything is sent, for a filter `list_runs` refuses
                with one.
            PagingNotTerminatingError: If the server never stops handing out cursors.
        """
        # Checked here rather than in an async generator's body, which runs only once it is iterated, and copied once,
        # so a one-shot iterable is sent whole with every page rather than exhausted by the first.
        checked_method_ids = _one_or_more_filter(method_id, call="iterate_runs", name="method_id")
        checked_creators = _one_or_more_filter(created_by, call="iterate_runs", name="created_by")
        checked_status = _status_filter(status)
        checked_versions = _method_version_filter(method_version, call="iterate_runs")
        return _follow_cursor(
            "Run",
            lambda cursor: self.list_runs(
                method_id=checked_method_ids,
                created_from=created_from,
                created_to=created_to,
                created_by=checked_creators,
                status=checked_status,
                method_version=checked_versions,
                q=q,
                limit=limit,
                cursor=cursor,
            ),
        )

    async def get_run_detail(self, run_id: str) -> RunDetail:
        """Fetch one run record with what it executed — `GET /v1/runs/{id}`.

        Distinct from the two lifecycle reads: `get_run_status` polls `/status`, `get_run_result`
        fetches `/results`. This is the catalog-style record, and the only read that carries
        `mthds_contents` and `inputs`.
        """
        endpoint = f"{_RUNS}/{_id_path_segment(run_id, call='get_run_detail', what=_RUN_ID_ARGUMENT)}"
        return await self._request_product("GET", endpoint, read=RunDetail.model_validate)

    async def list_run_files(self, run_id: str, *, limit: int | None = None, cursor: str | None = None) -> RunFilesPage:
        """List one page of a run's files, sorted by where they sit in the run — `GET /v1/runs/{id}/files`.

        Each entry carries its `mark`, `input`, `final` or `intermediate`, and the record a surface shows for it:
        `inputs` are what went in, the inputs given by their address with the record of the member who started
        the run first, then the inline inputs; `outputs` are the run's final outputs; `intermediates` the files it
        made along the way. An input given as a web link gets no record and is listed in `links`, with the warning
        that replaying the run needs it to still serve the same file.

        **`state` is `listing` until the platform has recorded every file of the run**, a few seconds after it
        ends: read it again until it is `listed` before taking the list as whole. The run's own records are paged
        by address with `limit` and `cursor`; the inputs by address and the links come on the first page only.

        Args:
            run_id: The run's `pipeline_run_id`.
            limit: How many of the run's own records the page holds at most, from 1 to 200; the API defaults to 50.
            cursor: The `next_cursor` of the previous page.

        Raises:
            RequestArgumentError: `run_id` is not a `str`, or is empty, `.` or `..`, or holds a lone surrogate;
                nothing is sent.
            ApiResponseError: `404` for a run that is not the organization's, exactly as for one that does not
                exist; `400` for a run id holding a character outside letters, digits, `_` and `-`, or a cursor
                another listing issued; `422` for a `limit` outside 1 to 200.
        """
        segment = _id_path_segment(run_id, call="list_run_files", what=_RUN_ID_ARGUMENT)
        query = _product_query({"limit": limit, "cursor": cursor})
        return await self._request_product("GET", f"{_RUNS}/{segment}/files{query}", read=RunFilesPage.model_validate)

    async def list_run_webhook_deliveries(self, run_id: str) -> WebhookDeliveryList:
        """A run's caller-webhook deliveries — `GET /v1/runs/{id}/webhook-deliveries`.

        One delivery per URL the run registered in `callback_urls`, in their order, once the run has ended, each with
        its state and every attempt, its URL redacted. A run that registered none, or has not ended, lists none. Any
        member of the organization reads them, by web session or API key.

        Args:
            run_id: The run's `pipeline_run_id`.

        Raises:
            RequestArgumentError: `run_id` is not a `str`, or is empty, `.` or `..`, or holds a lone surrogate;
                nothing is sent.
            ApiResponseError: `404` `run.not_found` for a run that is not the organization's, exactly as for one that
                does not exist.
        """
        segment = _id_path_segment(run_id, call="list_run_webhook_deliveries", what=_RUN_ID_ARGUMENT)
        return await self._request_product("GET", f"{_RUNS}/{segment}/webhook-deliveries", read=WebhookDeliveryList.model_validate)

    async def get_run_webhook_delivery(self, run_id: str, delivery_id: str) -> WebhookDeliveryDetail:
        """One delivery of a run's webhooks, with its event — `GET /v1/runs/{id}/webhook-deliveries/{delivery_id}`.

        The event is the body the delivery's latest attempt sent, or, before any attempt, the body its first attempt will
        send. Every attempt and replay of the delivery sends that body, only its `attempt` changing, so the event matches
        what a receiver logged only once an attempt was made: it then equals, as JSON, the body that attempt brought the
        receiver. Compare the two as parsed JSON values, never as text: the read promises the same value, not the same
        bytes.

        Args:
            run_id: The run's `pipeline_run_id`.
            delivery_id: The delivery's `delivery_id`, the receiver's `webhook-id`.

        Raises:
            RequestArgumentError: An id is not a `str`, or is empty, `.` or `..`, or holds a lone surrogate; nothing
                is sent.
            ApiResponseError: `404` `run.not_found` for a run the caller cannot read, and `422` `request.invalid`
                naming `delivery_id` for a delivery the run does not have.
        """
        call = "get_run_webhook_delivery"
        run_segment = _id_path_segment(run_id, call=call, what=_RUN_ID_ARGUMENT)
        delivery_segment = _id_path_segment(delivery_id, call=call, what=_DELIVERY_ID_ARGUMENT)
        endpoint = f"{_RUNS}/{run_segment}/webhook-deliveries/{delivery_segment}"
        return await self._request_product("GET", endpoint, read=WebhookDeliveryDetail.model_validate)

    async def replay_run_webhook_delivery(self, run_id: str, delivery_id: str, *, idempotency_key: str | None = None) -> WebhookReplayAccepted:
        """Send a settled delivery again — `POST /v1/runs/{id}/webhook-deliveries/{delivery_id}/replay`.

        One new attempt under the same `webhook-id`, with the same `data`, the next `attempt`, a fresh timestamp, and
        the signatures of the secrets live when it is sent. A replay the receiver accepts marks the delivery
        `delivered`; one it does not leaves its state as it was, and the attempt is recorded either way. A replay
        never returns a delivery to `pending`. Anyone who can read the run asks for one, an API key included, under
        the organization's replay rate.

        Args:
            run_id: The run's `pipeline_run_id`.
            delivery_id: The delivery's `delivery_id`.
            idempotency_key: The replay's idempotency key, sent as the `Idempotency-Key` header, and not sent at all
                when `None`. Generate one per replay the caller means to ask for (a `str(uuid.uuid4())` is a good
                key), and keep it across that replay's retries. The platform stores the replay's answer under the
                key, so the same replay sent again under the same key, as after an answer lost to a time limit, gets
                the stored answer, naming the same attempt, and the delivery is not sent twice. A key reused for
                another request is refused `409` `request.idempotency_conflict`, and one whose earlier request is
                still being handled `409` `request.idempotency_key_in_use`, whose `retry` is `yes`: send it again
                under the same key after its `retry_after`. A key is 1 to 255 visible ASCII characters, anything else
                refused before any request.

        Returns:
            The attempt number the replay is sent under; a replay asked again before it is sent is that same attempt.

        Raises:
            RequestArgumentError: An id is not a `str`, or is empty, `.` or `..`, or holds a lone surrogate, or
                `idempotency_key` is malformed; nothing is sent.
            ApiResponseError: `404` `run.not_found` for a run the caller cannot read; `422` `request.invalid` naming
                `delivery_id` for a delivery the run does not have; `409` `pipelex.org.not_manageable` with the reason
                `webhook_delivery_pending` for a delivery still on its retry schedule, or
                `webhook_delivery_attempts_exhausted` for one holding the most attempts a delivery holds; `409`
                `request.idempotency_conflict` or `request.idempotency_key_in_use` for a key refused; `429`
                `account.rate_limited`, with its `retry_after`, past the organization's replay rate; and a `500` or
                `503` when the replay could not be queued, which then counts nothing against the rate.
        """
        call = "replay_run_webhook_delivery"
        run_segment = _id_path_segment(run_id, call=call, what=_RUN_ID_ARGUMENT)
        delivery_segment = _id_path_segment(delivery_id, call=call, what=_DELIVERY_ID_ARGUMENT)
        endpoint = f"{_RUNS}/{run_segment}/webhook-deliveries/{delivery_segment}/replay"
        checked_idempotency_key = _idempotency_key_of(idempotency_key, request="replay the delivery")
        key_token = _IDEMPOTENCY_KEY.set(checked_idempotency_key)
        try:
            return await self._request_product("POST", endpoint, read=WebhookReplayAccepted.model_validate)
        finally:
            _IDEMPOTENCY_KEY.reset(key_token)

    async def update_run(self, run_id: str, update_input: UpdateRunInput) -> None:
        """Patch a run's status (admin/manual) — `PUT /v1/runs/{id}` (empty body)."""
        body = update_input.model_dump(mode="json", exclude_none=True)
        endpoint = f"{_RUNS}/{_id_path_segment(run_id, call='update_run', what=_RUN_ID_ARGUMENT)}"
        await self._request_product_without_answer("PUT", endpoint, body=body)

    # ── Health ─────────────────────────────────────────────────────────────
    #
    # The origin-level liveness probe. `/health` is served at the origin, NOT under the
    # `/v1` prefix, and is out-of-protocol — the MTHDS Protocol defines no health route.
    # It rides the same transport and the same error as every route, as `@pipelex/sdk`'s does.

    async def health(self) -> dict[str, Any]:
        """Origin-level liveness probe — `GET {origin}/health` (NOT under the `/v1` prefix).

        Raises:
            ApiResponseError: The origin answered non-2xx, or a 2xx whose body is not a JSON object; the
                message names `/health`, and the problem is the edge's reading of the status, since the
                probe answers no problem document.
            ApiUnreachableError: No answer came back (DNS / connect / TLS / timeout).
        """
        url = f"{self.origin_url}/health"
        response = await self._send("GET", url, content=None, request_timeout=_POLL_REQUEST_TIMEOUT_SECONDS)
        if not response.is_success:
            raise self._api_response_error(method="GET", path="/health", request_url=url, response=response)
        return self._read_answer(_HEALTH_ANSWER_ADAPTER.validate_python, method="GET", path="/health", request_url=url, response=response)


# ── Module helpers ──────────────────────────────────────────────────────


_KNOWN_RUN_STATUS_NAMES: frozenset[str] = frozenset(RunStatus.__members__)

# The artifacts a results read can be narrowed to; a plain string equal to one's value is in it too.
_RUN_ARTIFACTS: frozenset[RunArtifact] = frozenset(RunArtifact)

# The statuses a run-history filter can name; a plain string equal to one's value is in it too.
_RUN_STATUSES: frozenset[RunStatus] = frozenset(RunStatus)


def _as_sdk_error(exc: PipelineRequestError) -> PipelineRequestError:
    """The error the inherited `execute` or `start` raised, as this SDK's own class.

    The base client raises errors of the standard's own classes: a bare `PipelineRequestError` refusing the
    arguments before any request (nothing to run was named, or `extra` carries a protocol arg), answered here
    with a `RequestArgumentError` of the same message and problem, and `mthds`'s `RunStillRunningError` on the
    protocol's 202 degrade, answered with this SDK's subclass of it, the same members carried over and its
    problem `client.follow_failed` naming the run. The message is the base's without the next step it
    appends, as this SDK's messages are (`_message_of`). An error of this SDK's own, such as the
    `ApiUnreachableError` the `_send` override raises, is returned as it is.
    """
    if isinstance(exc, PipelexRequestError):
        return exc
    message = _message_of(exc)
    if isinstance(exc, _MthdsRunStillRunningError):
        return RunStillRunningError(message, run_id=exc.run_id, retry_after_seconds=exc.retry_after_seconds, location=exc.location)
    return RequestArgumentError(message, problem=exc.problem)


def _message_of(exc: PipelineRequestError) -> str:
    """A standard error's message as it was given, without the problem's next step its base appends on its own line."""
    return str(exc).removesuffix(f"\nNext step: {exc.problem.next_step.detail}")


def _normalized_selector(*, name: str, value: object) -> str | None:
    """Normalize one method-selector argument at the client boundary.

    A **non-string** value is refused rather than dropped or forwarded. A published client
    validates its request-option types at its own boundary, so that one wrong value gets one
    answer: a bare truthiness check would silently drop the falsy wrong types (`0`, `[]`) and
    forward the truthy ones (`123`, `["mt_1"]`) to a server `422` — a different partition of
    wrong values than the JS client makes for the same argument on the same wire. Typed
    `object` rather than `str | None` deliberately — this helper *is* the runtime boundary,
    and the callers it guards against are the untyped ones a type checker never sees.

    An absent or **empty** value normalizes to `None`: an empty selector selects nothing, so
    it is not sent and does not satisfy the base client's "something to run" precondition.

    Raises:
        RequestArgumentError: If the value is present and is not a string.
    """
    if value is None:
        return None
    if not isinstance(value, str):
        msg = f"{name} must be a string, received {type(value).__name__}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument=name, reason="not_a_string"))
    return value or None


def _merge_run_extensions(extra: dict[str, Any] | None, *, method_ref: object, method_id: object) -> dict[str, Any] | None:
    """Fold this client's own named run selectors into the generic `extra` passthrough handed to
    the base client.

    This is the layering seam: `method_ref` (layer 2 — the Pipelex API's run source, read by the
    runner) and `method_id` (layer 3 — the hosted platform's run arg) are named parameters on this
    client because it is the client that types its own stack's arguments, and each reaches the wire
    as a top-level body property through the protocol client's extension mechanism — which merges it
    without knowing what it means. See `_PIPELEX_API_RUN_ARGS` / `_HOSTED_RUN_ARGS`. The run's
    `callback_urls` and `workspace_id`, reserved on `extra` too, are no run source and reach the body by
    another path (`_RUN_BODY_MEMBERS`).

    Both selectors go through `_normalized_selector`: a non-string is refused, an absent or
    empty value contributes nothing. `None` is returned for an empty result, leaving the base's own
    handling of an absent `extra` untouched.

    Args:
        extra: Server-specific extension args from the caller, or None.
        method_ref: The published method's address, or None.
        method_id: The hosted catalog id, or None.

    Returns:
        The merged extension mapping to hand to the base client, or None if there is nothing.

    Raises:
        RequestArgumentError: If `extra` carries a named arg this client reserves, or if a
            selector is present and is not a string.
    """
    extensions: dict[str, Any] = dict(extra or {})
    reserved_overlap = extensions.keys() & _RESERVED_RUN_ARGS
    if reserved_overlap:
        msg = f"extra carries reserved request args {sorted(reserved_overlap)} — pass them as named parameters instead."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="extra", reason="reserved_argument"))
    selected_method_ref = _normalized_selector(name="method_ref", value=method_ref)
    if selected_method_ref is not None:
        extensions["method_ref"] = selected_method_ref
    selected_method_id = _normalized_selector(name="method_id", value=method_id)
    if selected_method_id is not None:
        extensions["method_id"] = selected_method_id
    return extensions or None


def _checked_run_ids(*, value: object) -> list[str]:
    """The run ids `read_run_charges` was given, checked to be a sequence of strings before anything is sent.

    Text and bytes are sequences too, of characters and of octets, so a lone id would be read as its characters,
    each sent as a run id the platform finds no run for, and the call would answer nothing without an error.
    `@pipelex/sdk` refuses the same values.

    Raises:
        RequestArgumentError: `value` is not a sequence of strings.
    """
    given_kind = type(value).__name__
    if not isinstance(value, Sequence) or isinstance(value, str | bytes | bytearray):
        msg = f"read_run_charges() takes run_ids as a list of run ids; got {given_kind}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="run_ids", reason="not_a_list"))
    run_ids: list[str] = []
    for run_id in cast("Sequence[object]", value):
        if not isinstance(run_id, str):
            msg = "read_run_charges() takes each of run_ids as a string."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="run_ids", reason="not_a_string"))
        run_ids.append(run_id)
    return run_ids


def _normalized_callback_urls(*, call: str, value: object) -> list[str] | None:
    """A run's `callback_urls` as the list sent, or `None` when there is none to send.

    `None` or an empty sequence is no list to send, as the platform treats an empty list as absent. Any sequence
    is taken, as the parameter's `Sequence[str]` says, except text and bytes, which are sequences of characters
    and of octets rather than of URLs. A value that is no such sequence, or one holding anything but strings, is
    refused before anything is sent; the URLs themselves are the server's to judge, since the hosted API and a
    self-hosted runner each hold them to their own rules. `@pipelex/sdk` reads the option the same way.

    Raises:
        RequestArgumentError: `value` is not a sequence of strings.
    """
    if value is None:
        return None
    given_kind = type(value).__name__
    # Text and bytes are sequences too, of characters and of octets, so they are told apart first.
    if not isinstance(value, Sequence) or isinstance(value, str | bytes | bytearray):
        msg = f"{call}() takes callback_urls as a list of URLs; got {given_kind}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="callback_urls", reason="not_a_list"))
    urls: list[str] = []
    for url in cast("Sequence[object]", value):
        if not isinstance(url, str):
            msg = f"{call}() takes each of callback_urls as a string URL."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="callback_urls", reason="not_a_string"))
        urls.append(url)
    return urls or None


def _checked_run_workspace(*, call: str, value: object) -> str | None:
    """A run's `workspace_id` as it is sent, or `None` when it names none.

    A value that is not a string, and an empty one, are refused (`workspace_id_fault`), where an empty method
    selector reads as absent: a run sent without the workspace its caller meant would land in the Default one without
    a word. `@pipelex/sdk` reads the option the same way.

    Raises:
        RequestArgumentError: `value` is present and is not a non-empty string.
    """
    fault = workspace_id_fault(value)
    if fault is not None:
        given, reason = fault
        msg = f"{call}() takes workspace_id as a workspace's id, a non-empty string; got {given}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="workspace_id", reason=reason))
    return cast("str | None", value)


def _tree_given(*, call: str, files_given: bool, tree: object, contents: object) -> bool:
    """Whether the call carries the method's tree, refusing one given in two forms.

    The tree is given in at most one of `files`, `tree` and `contents`: two forms would leave the
    client to pick one without a word, so they are refused before anything is listed, uploaded or
    sent.

    Raises:
        RequestArgumentError: The tree is given in two forms or more.
    """
    given = [name for name, present in (("files", files_given), ("tree", tree is not None), ("contents", contents is not None)) if present]
    if len(given) > 1:
        msg = f"{call}() takes the method's tree in one form, files, tree or contents; got {' and '.join(given)}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="mutually_exclusive"))
    return bool(given)


class _RunArguments(NamedTuple):
    """What a run hands on once checked: the `extra` the base client merges into the run's body, and the
    `body_members` this client adds to it (`_RUN_BODY_MEMBERS`), its `callback_urls` and its `workspace_id`,
    each only when given.
    """

    extra: dict[str, Any] | None
    body_members: dict[str, Any]


def _checked_run_extensions(
    *,
    call: str,
    files_given: bool,
    tree: object,
    contents: object,
    extra: dict[str, Any] | None,
    method_ref: object,
    method_id: object,
    callback_urls: object,
    workspace_id: object,
) -> _RunArguments:
    """The arguments a run hands on, once the run's sources, webhooks and workspace are checked, before its tree is
    prepared.

    Folds the named selectors into `extra` (`_merge_run_extensions`), reads the run's webhooks
    (`_normalized_callback_urls`) and its workspace (`_checked_run_workspace`), then refuses a tree given in two
    forms (`_tree_given`), a `method_ref` paired with anything (`_assert_method_ref_pairs_with_nothing`) and a
    suffixed linkage id beside the tree (`_assert_linkage_method_id_is_bare`), so a refused run lists, uploads and
    sends nothing. A run naming nothing to run, whatever webhooks and workspace it names, is the base's own
    precondition to refuse.

    Raises:
        RequestArgumentError: One of those checks refuses the run's sources, webhooks or workspace.
    """
    merged_extra = _merge_run_extensions(extra, method_ref=method_ref, method_id=method_id)
    body_members: dict[str, Any] = {}
    run_webhooks = _normalized_callback_urls(call=call, value=callback_urls)
    if run_webhooks is not None:
        body_members["callback_urls"] = run_webhooks
    run_workspace = _checked_run_workspace(call=call, value=workspace_id)
    if run_workspace is not None:
        body_members["workspace_id"] = run_workspace
    carries_tree = _tree_given(call=call, files_given=files_given, tree=tree, contents=contents)
    _assert_method_ref_pairs_with_nothing(carries_tree=carries_tree, merged_extra=merged_extra)
    _assert_linkage_method_id_is_bare(carries_tree=carries_tree, merged_extra=merged_extra)
    return _RunArguments(extra=merged_extra, body_members=body_members)


def _with_members(content: bytes, body_members: dict[str, Any]) -> bytes:
    """A run's body with `body_members`, which holds at least one, added as its last members.

    The base writes the body with `to_json`: a JSON object with no space in its structure, holding at least the
    run's source once the base's precondition passed. The members are written into it, after its last, rather than
    the body being read and written again, which would cost a parse of a method sent inline.
    """
    return content.removesuffix(b"}") + b"," + _json_body(body_members).removeprefix(b"{")


def _json_body(body: object) -> bytes:
    r"""A request body as JSON, written as `@pipelex/sdk` writes the same body.

    `to_json` writes every body the client builds, but refuses a string holding a surrogate standing alone,
    such as a name ending in `\ud800`, with a `PydanticSerializationError` before any request. `JSON.stringify`
    escapes it as `\ud800` instead, so the JS twin sends the body and the platform refuses the text it cannot
    store with its own `422` `validation_failed`, as the method routes document. Such a body is therefore
    written as `JSON.stringify` writes it (`dumps_as_javascript`), so both SDKs send the same body and meet the
    same refusal. A body `to_jsonable_python` cannot take either still raises its own error.
    """
    try:
        return to_json(body)
    except PydanticSerializationError:
        return dumps_as_javascript(to_jsonable_python(body)).encode("utf-8")


def _idempotency_key_of(value: object, *, request: str = "start the run") -> str | None:
    """The idempotency key a start, a method copy, a layout write, a showcase write, a secret rotation, a delivery
    replay, a kit's creation, a kit's deletion, a template's addition, a template's deletion, an input's fix or an input's
    unfix sends, or `None` when the caller gave none.

    A key that is not a string of 1 to 255 visible ASCII characters is refused rather than dropped, an empty
    one included, since a request sent without the key its caller gave would lose the protection the caller
    asked for without a word. `request` says what the request does, as the refusal's last sentence names it
    ("start the run", "copy the method", "store the layout", "set the layouts off", "freeze the showcase", "withdraw the
    showcase", "rotate the secret", "replay the delivery", "create the kit", "delete the kit", "add the template",
    "delete the template", "fix the input", "unfix the input"). Typed `object`, as
    `_normalized_selector` is, because this is the runtime boundary an untyped caller reaches. The characters are
    checked before the length, which then counts ASCII characters alone, so this message and `@pipelex/sdk`'s, which
    counts a character outside ASCII differently, read alike for every key; neither quotes the key, which a caller may
    derive from something private.

    Raises:
        RequestArgumentError: The key is present and is not 1 to 255 visible ASCII characters.
    """
    if value is None:
        return None
    fault = _idempotency_key_fault(value)
    if fault is None and isinstance(value, str):
        return value
    words = fault.words if fault is not None else "is not a string"
    reason = fault.reason if fault is not None else "not_a_string"
    msg = (
        f"The idempotency key must be 1 to {_MAX_IDEMPOTENCY_KEY_LENGTH} visible ASCII characters (`!` to `~`), "
        f"and this one {words}. Leave it out to {request} without one."
    )
    raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="idempotency_key", reason=reason))


class _KeyFault(NamedTuple):
    """What is wrong with an idempotency key: in words for the message, and as the problem's reason."""

    words: str
    reason: str


def _idempotency_key_fault(value: object) -> _KeyFault | None:
    """What is wrong with an idempotency key, or `None` when it is a valid one."""
    if not isinstance(value, str):
        return _KeyFault(words="is not a string", reason="not_a_string")
    if not value:
        return _KeyFault(words="is empty", reason="empty")
    if not _VISIBLE_ASCII.fullmatch(value):
        return _KeyFault(words="holds a character outside visible ASCII", reason="not_visible_ascii")
    if len(value) > _MAX_IDEMPOTENCY_KEY_LENGTH:
        return _KeyFault(words=f"is {len(value)} characters long", reason="too_long")
    return None


def _assert_method_ref_pairs_with_nothing(*, carries_tree: bool, merged_extra: dict[str, Any] | None) -> None:
    """Enforce the run routes' `method_ref` exclusivity, mirroring the server's own 422s so an
    illegal pairing fails before anything hits the wire.

    A `method_ref` is a complete run source (the fetched package carries its `.mthds` and its
    entry pipe), so it pairs with NOTHING: not with the method's tree (`files`, `tree` or
    `contents`) and not with the hosted `method_id` — an address run has its own provenance and
    needs no linkage id. Reads the MERGED extensions, so the presence semantics are the normalized
    ones (an empty selector was already dropped).

    The one documented run-route exception is deliberately NOT here: the tree +
    `method_id` stays legal (the tree runs; the id demotes to run-history linkage), its
    one condition, a bare id, held by `_assert_linkage_method_id_is_bare` below.
    `pipe_code` beside a `method_ref` is legal too — it overrides the manifest's `main_pipe`.
    This SDK does not name the bundles that may ride `extra` (`mthds_contents`, `bundle_b64`), so
    their arm of the server's exclusivity has no client-side twin here; the server still enforces it.
    """
    if merged_extra is None or "method_ref" not in merged_extra:
        return
    if carries_tree:
        msg = "method_ref and the method's tree (files, tree or contents) are mutually exclusive; send one or the other."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="method_ref", reason="mutually_exclusive"))
    if "method_id" in merged_extra:
        msg = (
            "method_ref and method_id are mutually exclusive: an address run carries its own provenance "
            "and takes no run-history linkage id. Send exactly one method selector."
        )
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="method_ref", reason="mutually_exclusive"))


def _assert_linkage_method_id_is_bare(*, carries_tree: bool, merged_extra: dict[str, Any] | None) -> None:
    """Enforce the run routes' linkage clause, mirroring the platform's own `422` so a suffixed
    linkage id fails before anything hits the wire.

    Beside the method's tree (`files`, `tree` or `contents`) the `method_id` is run-history linkage
    and must be a bare catalog id: the tree is what runs, so a version suffix (`mt_…@3`,
    `mt_…@draft`) would claim a version that did not. A `method_id` alone keeps its suffix, which
    names the version to run. Reads the MERGED extensions, so an empty id was already dropped, and
    checks the suffix alone, by its `@`, since the catalog id's alphabet has none: the id itself
    stays a pass-through the platform resolves. As in `_assert_method_ref_pairs_with_nothing`, the
    bundles riding `extra` that this SDK does not name have no client-side twin; the platform still
    refuses a suffixed id beside them.

    Raises:
        RequestArgumentError: A `method_id` carrying a version suffix rides beside the tree.
    """
    if not carries_tree or merged_extra is None:
        return
    method_id = merged_extra.get("method_id")
    if not isinstance(method_id, str) or "@" not in method_id:
        return
    msg = (
        f'method_id "{method_id}" beside the method tree is run-history linkage and must be a bare catalog id: the '
        "tree is what runs, so a version suffix would claim a version that did not. Send the bare id "
        "(parse_method_selector(...).method_id), or drop the tree to run the version the selector names."
    )
    raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="method_id", reason="version_suffix_beside_inline_source"))


def _quick_request_timeout_seconds(request_timeout_seconds: float) -> float:
    """The time limit of a request that answers fast (`version`, a plain `start`): the caller's
    `request_timeout_seconds`, capped at the poll budget, since the hosted gateway cuts a response off
    at ~30s anyway.
    """
    return min(request_timeout_seconds, _POLL_REQUEST_TIMEOUT_SECONDS)


def _start_request_timeout_seconds(request_timeout_seconds: float, merged_extra: dict[str, Any] | None, *, carries_tree: bool) -> float:
    """The time limit of `POST /v1/start`, by `@pipelex/sdk`'s rule.

    The start answers its `202` fast, so it normally gets the time limit of a quick request (see
    `_quick_request_timeout_seconds`), with exceptions that get the caller's whole
    `request_timeout_seconds`, the blocking-execute ceiling by default. A method sent as its `files`
    tree, or as a bundle riding `extra` (`mthds_contents` or `bundle_b64`), can make the request body
    multi-megabyte, and its upload is charged against the limit, as is the platform's check of the
    blobs a tree names by hash: the same payload must not time out on the durable path yet succeed on
    the blocking fallback. And a `method_ref` start makes the server fetch the package before the
    acknowledgement, which can run well past 30s on a cold cache; cutting it off would blame the
    network for a server still fetching.
    """
    extension = merged_extra or {}
    carries_bundle = carries_tree or bool(extension.get("mthds_contents")) or bool(extension.get("bundle_b64"))
    fetches_package = bool(extension.get("method_ref"))
    if carries_bundle or fetches_package:
        return request_timeout_seconds
    return _quick_request_timeout_seconds(request_timeout_seconds)


def _crate_request_timeout_seconds(method_ref: str | None) -> float:
    """The request budget for a call carrying a crate closure (`/v1/resolve`, `/v1/codegen`, `/v1/pipe-io`):
    the management default, unless the closure is a `method_ref` the server may have to fetch
    first — see `_METHOD_REF_FETCH_TIMEOUT_SECONDS`.
    """
    return _METHOD_REF_FETCH_TIMEOUT_SECONDS if method_ref else _POLL_REQUEST_TIMEOUT_SECONDS


def _with_validate_markdown_render(render: list[str] | None) -> list[str]:
    """Ensure `"markdown"` rides the `/validate` render list, preserving order and de-duplicating.

    Mirrors the JS `withValidateMarkdownRender` (a `Set`): the caller's tokens come first, then
    `"markdown"` if not already present, so both valid results and produced validation-error
    verdicts carry `rendered_markdown`.
    """
    return list(dict.fromkeys([*(render or []), _VALIDATE_MARKDOWN_RENDER_FORMAT]))


def _timeout_message(run_id: str, timeout_seconds: float) -> str:
    """The shared `RunTimeoutError` message — the run survives and is resumable by id."""
    return f"Run {run_id} did not reach a terminal state within {timeout_seconds}s; it is still executing server-side and can be resumed by id."


def _loading_timeout_message(run_id: str, timeout_seconds: float) -> str:
    """The `RunTimeoutError` message of a run that completed but whose referenced artifacts or stored texts did not load
    within the wait.
    """
    return (
        f"Run {run_id} completed, but its artifacts handed back by reference or its stored texts did not load within "
        f"{timeout_seconds}s; read it again with get_run_result, or with follow_artifact_links=False and "
        "load_stored_texts=False for the wire shape."
    )


def _branding_kit_owner_query(*, call: str, workspace_id: str | None, project_id: str | None) -> dict[str, str | None]:
    """The query parameters naming the owner whose branding kits a read is among, `workspace_id` or `project_id`.

    Each is `None`, and so left out by `_product_query`, when not given, so a read naming neither reads the
    organization's kits. The platform reads the kits of at most one owner, a project's already including its
    workspace's, so naming both is a `RequestArgumentError` (`client.argument_invalid`, naming `project_id` with the
    reason `mutually_exclusive`) before any request, as the platform's own `422` names `project_id`.
    """
    if workspace_id is not None and project_id is not None:
        msg = f"{call}() reads the kits of at most one owner, workspace_id or project_id; got both. A project's kits already include its workspace's."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="project_id", reason="mutually_exclusive"))
    return {"workspace_id": workspace_id, "project_id": project_id}


def _product_query(params: dict[str, str | int | Sequence[str] | None]) -> str:
    """Build the query string of a product list route, keeping entries on **presence**.

    Presence (`is not None`), never truthiness: an explicit empty `q` or cursor is bad input
    the API should reject, not something to silently drop into an unfiltered query that reads
    as working. A sequence of strings, such as the run list's statuses, is sent as one repeated
    parameter per value. A boolean goes through `_query_flag` first, since `str(True)` is not the
    wire's `true`. Returns `""` for no parameters, otherwise a leading `?`.
    """
    kept = {key: value for key, value in params.items() if value is not None}
    if not kept:
        return ""
    return "?" + urlencode(kept, doseq=True)


def _query_flag(value: bool | None) -> str | None:
    """A boolean query parameter as the wire spells it, `true` or `false`; `None` stays absent."""
    if value is None:
        return None
    return "true" if value else "false"


_PageItemT = TypeVar("_PageItemT")
_PageItemT_co = TypeVar("_PageItemT_co", covariant=True)


class _CursorPage(Protocol[_PageItemT_co]):
    """What `_follow_cursor` reads of a page: its rows and its opaque cursor."""

    @property
    def items(self) -> Sequence[_PageItemT_co]: ...

    @property
    def next_cursor(self) -> str | None: ...


async def _follow_cursor(noun: str, read_page: Callable[[str | None], Awaitable[_CursorPage[_PageItemT]]]) -> AsyncIterator[_PageItemT]:
    """Follow a paged list's cursor until the server says there is no more, yielding every row.

    The one loop behind `iterate_methods`, `iterate_method_templates`, `iterate_runs`, `iterate_method_examples` and
    `iterate_files`, so they cannot drift apart. It keeps going through an empty page that carries a cursor, since a filtered page can hold no
    row and still not be the end. It stops when `next_cursor` is `None`, and when the server hands
    back the cursor it was just sent, checked before yielding so a stuck cursor never re-yields a
    page. Past `_MAX_LIST_PAGES` pages it raises rather than return a truncated list.

    Raises:
        PagingNotTerminatingError: If the server never stops handing out cursors.
    """
    cursor: str | None = None
    pages_seen = 0
    while True:
        page = await read_page(cursor)
        if cursor is not None and page.next_cursor == cursor:
            # The server did not advance. Stop before yielding, or this page is counted twice.
            return
        for item in page.items:
            yield item
        if page.next_cursor is None:
            return
        pages_seen += 1
        if pages_seen >= _MAX_LIST_PAGES:
            msg = f"{noun} paging did not terminate after {_MAX_LIST_PAGES} pages; this is a server-side fault, not a coverage limit."
            raise PagingNotTerminatingError(msg, _MAX_LIST_PAGES)
        cursor = page.next_cursor


def _status_filter(status: RunStatus | Iterable[RunStatus] | None) -> tuple[RunStatus, ...] | None:
    """Normalise a run-history status filter: `None` lists every status, anything else is
    deduplicated into the enum's declaration order, so the same filter always builds the same
    query, as `@pipelex/sdk` builds it. The filter is read once, so any iterable works, a one-shot
    one such as a generator included; the caller sends on the tuple it returns.

    An empty filter names no status, and sending it as no `status=` parameter at all would list
    every status, a different question from the one asked. A name that is no `RunStatus`, which a
    caller passing plain strings can send, is one the platform refuses with a `422`. Both are
    refused here first, before any request, with `RequestArgumentError`.

    A `str`, a `RunStatus` member or its name, is a filter of that one status: read as an iterable it
    would name its characters. A value that is neither a `str` nor iterable raises `TypeError`, a bug
    in the calling code that carries no problem.

    Raises:
        TypeError: `status` is neither a `str` nor iterable.
        RequestArgumentError: The filter is empty or names a status that is no `RunStatus`.
    """
    if status is None:
        return None
    candidate = cast("object", status)
    if not isinstance(candidate, Iterable):
        msg = f'"status" must be a status, or a list or tuple naming one or more of {", ".join(RunStatus)}.'
        raise TypeError(msg)
    requested: set[str] = {candidate} if isinstance(candidate, str) else set(cast("Iterable[RunStatus]", candidate))
    if not requested:
        msg = f'"status" must name one or more of {", ".join(RunStatus)}; pass status=None to list every status.'
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="status", reason="empty"))
    unknown = sorted(f"{name}" for name in requested if name not in _RUN_STATUSES)
    if unknown:
        msg = f"Unknown run status(es) {', '.join(unknown)}; valid statuses are: {', '.join(RunStatus)}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="status", reason="unknown_value"))
    return tuple(run_status for run_status in RunStatus if run_status in requested)


def _repeated_filter(values: Iterable[str] | None, *, call: str, name: str) -> list[str] | None:
    """A file list's repeated filter (`formats`, `media_types`), checked: `None` filters nothing, anything else is
    sent as one repeated parameter per value, as `@pipelex/sdk`'s `repeatedFilter` sends it.

    An empty filter names no value, and sending it as no parameter at all would list every value, a different
    question from the one asked, so it is refused before any request with `RequestArgumentError`. A bare `str` is
    no filter: read as a sequence it would name its characters, so it raises `TypeError`, a bug in the calling
    code that carries no problem, as does a value that is not iterable or not a `str`.

    The values are copied once, before anything reads them, so a one-shot iterable such as a generator is checked
    and sent whole: checking it in place would exhaust it, and the empty remainder would be sent as no parameter,
    an unfiltered list that reads as working. The copy is what the caller sends on, every page of a walk included.

    Raises:
        TypeError: `values` is a bare `str` or not iterable, or holds a value that is not a `str`.
        RequestArgumentError: `values` is empty.
    """
    if values is None:
        return None
    candidate = cast("object", values)
    if isinstance(candidate, str) or not isinstance(candidate, Iterable):
        msg = f'{call}() takes "{name}" as a list of strings.'
        raise TypeError(msg)
    copied: list[object] = list(cast("Iterable[object]", candidate))
    if not all(isinstance(value, str) for value in copied):
        msg = f'{call}() takes "{name}" as a list of strings.'
        raise TypeError(msg)
    if not copied:
        msg = f'{call}() takes "{name}" as one or more values; omit it to list every one.'
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument=name, reason="empty"))
    return cast("list[str]", copied)


def _one_or_more_filter(values: str | Iterable[str] | None, *, call: str, name: str) -> list[str] | None:
    """One of the run list's filters given as one `str` or several, as the list sent as one repeated parameter per value.

    A `str` is a list of that one, an empty one included, which the API refuses; anything else is checked and
    copied once, as `_repeated_filter` does it.

    Raises:
        TypeError: `values` is neither a `str` nor an iterable of them.
        RequestArgumentError: `values` is an empty iterable.
    """
    if isinstance(values, str):
        return [values]
    return _repeated_filter(values, call=call, name=name)


def _asked_values(values: str | Iterable[str] | None, *, call: str, name: str) -> list[str] | None:
    """What a list is asked to add or to count (`include` and `facet_created_from` of `list_runs`), one `str` or several.

    Unlike a filter's, an empty iterable says what it means when it is sent as no parameter, nothing asked, so it
    reads as `None`.

    Raises:
        TypeError: `values` is neither a `str` nor an iterable of them.
    """
    if isinstance(cast("object", values), Iterable) and not isinstance(values, str):
        values = list(cast("Iterable[str]", values))
        if not values:
            return None
    return _one_or_more_filter(values, call=call, name=name)


def _method_version_filter(
    values: int | Literal["draft"] | Iterable[int | Literal["draft"]] | None, *, call: str
) -> list[int | Literal["draft"]] | None:
    """The run list's `method_version` filter, one version or several, checked and copied once.

    Each is a positive integer or `"draft"`, never coerced: a `bool`, a `float` or a numeric `str` is refused, as
    `get_method_version` refuses a version that is none.

    Raises:
        TypeError: `values` is neither one version nor an iterable.
        RequestArgumentError: `values` is an empty iterable, or holds a value that names no version.
    """
    if values is None:
        return None
    candidate = cast("object", values)
    versions: list[object]
    if isinstance(candidate, (str, int, float)):
        versions = [candidate]
    elif isinstance(candidate, Iterable):
        versions = list(cast("Iterable[object]", candidate))
    else:
        msg = f'{call}() takes "method_version" as a version or a list of versions.'
        raise TypeError(msg)
    if not versions:
        msg = f'{call}() takes "method_version" as one or more values; omit it to list every one.'
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="method_version", reason="empty"))
    for version in versions:
        is_number = isinstance(version, int) and not isinstance(version, bool) and version >= 1
        if not is_number and version != "draft":
            msg = f'{call}() takes "method_version" as version numbers, positive integers, or "draft"; got {version!r}.'
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="method_version", reason="not_a_method_version"))
    return cast('list[int | Literal["draft"]]', versions)


def _method_version_texts(versions: Sequence[int | Literal["draft"]] | None) -> list[str] | None:
    """The checked versions as the query sends them."""
    if versions is None:
        return None
    return [str(version) for version in versions]


class _Argument(NamedTuple):
    """An argument a call refuses: its parameter's name, which the refusal's problem names, and what it is, as its message says."""

    name: str
    what: str


#: What each id a route puts in its path is, as a refusal of it names it.
_METHOD_ID_ARGUMENT = _Argument(name="method_id", what="a method id, the method's non-empty bare catalog id")
_EXAMPLE_ID_ARGUMENT = _Argument(name="example_id", what="an example id, the example's non-empty `example_id`")
_RUN_ID_ARGUMENT = _Argument(name="run_id", what="a run id, the run's non-empty `pipeline_run_id`")
_ORG_ID_ARGUMENT = _Argument(name="org_id", what="an organization id, the organization's non-empty `org_id`")
_API_KEY_ID_ARGUMENT = _Argument(name="key_id", what="an API key id, the key's non-empty `id`")

#: What the run id of each example write is, as a refusal of it names it.
_CREATE_RUN_ID_ARGUMENT = _Argument(name="run_id", what="a run_id naming a run of this method that used these inputs, a non-empty string, or none")
_RECORD_RUN_ID_ARGUMENT = _Argument(name="run_id", what="a run_id naming a run of this method that used the example's inputs, a non-empty string")
_INPUT_REVISION_ARGUMENT = _Argument(
    name="input_revision", what="an input_revision, the example's revision whose inputs the run used, a positive integer"
)

#: What the assistant's save names its example by, as a refusal of it names it.
_ASSISTANT_EXAMPLE_ID_ARGUMENT = _Argument(
    name="example_id", what="an example_id naming the assistant's example the caller read, a non-empty string, or none"
)
_ASSISTANT_REVISION_ARGUMENT = _Argument(
    name="input_revision", what="an input_revision, the revision the caller read the assistant's example at, a positive integer"
)

#: What each argument of the files routes is, as a refusal of it names it.
_FILE_ID_ARGUMENT = _Argument(name="file_id", what="a file id, the file's non-empty `file_id`")
_ARCHIVE_ID_ARGUMENT = _Argument(name="archive_id", what="an archive id, the archive's non-empty `archive_id`")

#: What a caller-webhook delivery's id is, as a refusal of it names it.
_DELIVERY_ID_ARGUMENT = _Argument(name="delivery_id", what="a delivery id, the delivery's non-empty `delivery_id`")
_KIT_ID_ARGUMENT = _Argument(name="kit_id", what="a branding kit id, the kit's non-empty `kit_id`")
_TEMPLATE_ID_ARGUMENT = _Argument(name="template_id", what="a document template id, the template's non-empty `template_id`")
_STORAGE_URI_ARGUMENT = _Argument(name="uri", what="a `pipelex-storage://` address, a non-empty string")
_RENAME_NAME_ARGUMENT = _Argument(name="name", what="the file's new name, a string")
_ARCHIVE_FILE_IDS_ARGUMENT = _Argument(name="file_ids", what="file_ids, a non-empty list of the file ids to zip")
_ARCHIVE_FILE_ID_ARGUMENT = _Argument(name="file_ids", what="a file id to zip, a non-empty string")
_ARCHIVE_RUN_ID_ARGUMENT = _Argument(name="run_id", what="a run_id naming the run whose files to zip, a non-empty string")
_ARCHIVE_NAME_ARGUMENT = _Argument(name="name", what="a name for the zip, a string, or none")
_DRAFT_PATH_ARGUMENT = _Argument(name="path", what="the tree path the file takes in the draft, a non-empty string")
_DRAFT_TOKEN_ARGUMENT = _Argument(
    name="expected_updated_at", what="the draft token the caller last read, the method's `updated_at`, a string, or none"
)

#: What each argument of a method copy is, as a refusal of it names it.
_COPY_DESTINATION_ARGUMENT = _Argument(
    name="destination_org_id", what="a destination_org_id, the canonical id of the organization to copy into, a non-empty string"
)
_COPY_NAME_ARGUMENT = _Argument(name="name", what="a name for the copy, a string, or none")
_COPY_DRAFT_TOKEN_ARGUMENT = _Argument(
    name="expected_draft_updated_at",
    what="an expected_draft_updated_at, the draft token the caller last read, the method's `updated_at`, a string, or none",
)

#: What the version of a layout write is, as a refusal of it names it.
_LAYOUT_VERSION_ARGUMENT = _Argument(name="version", what="a version number, the published version the layout was designed for, a positive integer")

#: What the version of a read of a version's layouts is, as a refusal of it names it.
_LAYOUT_LIST_VERSION_ARGUMENT = _Argument(name="version", what="a version number, the published version whose layouts to read, a positive integer")

#: What the list of a write of the layouts switched off is, as a refusal of it names it.
_LAYOUTS_OFF_CATALOGS_ARGUMENT = _Argument(name="catalogs", what="the ids of the catalogs to switch off as a list, the whole list, empty for none")

#: What the input name of a fixed-input write is, as a refusal of it names it.
_INPUT_NAME_ARGUMENT = _Argument(name="input_name", what="an input name, the snake_case name the method declares the input under")

#: What the value a fix sends is, as a refusal of it names it.
_FIXED_VALUE_ARGUMENT = _Argument(name="value", what="the value to fix, a FixedInputValue `(concept, content)`")

#: What the concept of the value a fix sends is, as a refusal of it names it.
_FIXED_CONCEPT_ARGUMENT = _Argument(name="concept", what="a value whose `concept` is a non-empty string, the concept the value is an instance of")

#: What a showcase id is, as a refusal of it names it.
_SHOWCASE_ID_ARGUMENT = _Argument(name="showcase_id", what="a showcase id, the showcase's non-empty `showcase_id`")

#: What the version of a read of a version's showcases is, as a refusal of it names it.
_SHOWCASE_VERSION_ARGUMENT = _Argument(name="version", what="a version number, the published version whose showcases to read, a positive integer")

#: What a freeze's run id is, as a refusal of it names it.
_SHOWCASE_RUN_ID_ARGUMENT = _Argument(name="run_id", what="a run id, the non-empty `pipeline_run_id` of the completed run to freeze")

#: What a freeze's name is, as a refusal of it names it.
_SHOWCASE_NAME_ARGUMENT = _Argument(name="name", what="a name for the showcase, a non-empty string")

#: The ids that are dot segments, which the URL resolves before the request leaves.
_DOT_SEGMENTS = frozenset({".", ".."})


def _argument_refusal(call: str, argument: _Argument, got: str, *, reason: str) -> RequestArgumentError:
    """The refusal of an argument a call cannot take, worded as every such refusal is: `<call>() takes <what>; got <got>.`

    Its problem is `client.argument_invalid`, naming the argument and `reason`.
    """
    msg = f"{call}() takes {argument.what}; got {got}."
    return RequestArgumentError(msg, problem=argument_invalid_problem(argument=argument.name, reason=reason))


def _require_name_and_inputs(name: object, inputs: object, *, call: str, needs: str) -> None:
    """Refuse an example write given no `name` or no `inputs`, the check the create and the assistant's save share.

    Checked as `object`s: the annotations are promises to the type checker, not to a caller forwarding an optional
    value, which would be sent as `null` for the platform to refuse. The refusal names the first argument missing.

    Args:
        name: The `name` the call was given.
        inputs: The `inputs` the call was given.
        call: The call's name, which the message opens with.
        needs: What the call needs, as its message says it.

    Raises:
        RequestArgumentError: `name` or `inputs` is `None`; nothing is sent.
    """
    name_missing = name is None
    inputs_missing = inputs is None
    got: str
    if name_missing and inputs_missing:
        got = "neither"
    elif name_missing:
        got = "no name"
    elif inputs_missing:
        got = "no inputs"
    else:
        return
    msg = f"{call}() needs {needs}; got {got}."
    missing_argument = "name" if name_missing else "inputs"
    raise RequestArgumentError(msg, problem=argument_invalid_problem(argument=missing_argument, reason="missing"))


def _require_non_empty_id(value: object, *, call: str, what: _Argument) -> str:
    """A caller's id, checked to be a non-empty `str`: the one check every id a call takes goes through.

    Whether the id enters a path (`_id_path_segment`) or a body (a run id an example write records),
    anything else is refused before anything is sent, `call` naming the method in the message and `what`
    the id it takes. The refusal names what it got: an empty string, `None`, or the type of any other value.

    Raises:
        RequestArgumentError: `value` is not a `str`, or is empty.
    """
    if isinstance(value, str) and value:
        return value
    got: str
    if isinstance(value, str):
        got = "an empty string"
    elif value is None:
        got = "None"
    else:
        got = type(value).__name__
    raise _argument_refusal(call, what, got, reason="empty" if isinstance(value, str) else "not_a_string")


def _id_path_segment(value: object, *, call: str, what: _Argument) -> str:
    """A caller's id as one segment of a route's path, percent-encoded: the one place an id enters a path.

    `quote(safe='')` escapes every character a path gives meaning to but the dot, so an id of `.` or `..`
    would reach the URL as a dot segment, which httpx resolves before the request leaves:
    `methods/mt_x/examples/..` is sent as `methods/mt_x`, and deleting that "example" would erase the
    method. An empty id addresses the route above it the same way, `runs/` for a run. So a value that is
    not a non-empty `str` (`_require_non_empty_id`) and a dot segment are each refused before anything is
    sent, and so is a string holding a lone surrogate, which has no UTF-8 spelling and so no
    percent-encoding: `quote` raises a `UnicodeEncodeError` for it. `call` names the method in the message
    and `what` the id it takes. An id spelling a dot in percent-encoding (`%2e`) is no dot segment once its
    `%` is escaped.

    Raises:
        RequestArgumentError: `value` is not a `str`, is empty, `.` or `..`, or holds a lone surrogate.
    """
    id_value = _require_non_empty_id(value, call=call, what=what)
    if id_value in _DOT_SEGMENTS:
        raise _argument_refusal(
            call, what, f'"{id_value}", a dot segment, which the URL would resolve into another route\'s path', reason="dot_segment"
        )
    try:
        return quote(id_value, safe="")
    except UnicodeEncodeError as exc:
        raise _argument_refusal(call, what, "a string holding a lone surrogate, which a URL cannot carry", reason="lone_surrogate") from exc


# How many files of a saved tree `write_method_tree` downloads at once, as many as `mthds` uploads at once.
_MAX_CONCURRENT_DOWNLOADS = 8


def _missing_blobs_endpoint() -> str:
    """`POST /v1/blobs/missing`'s endpoint below `/v1`, under the read scope of the tree being prepared when there is one."""
    read_scope = _TREE_READ_SCOPE.get()
    if read_scope is None:
        return _MISSING_BLOBS
    return f"{_MISSING_BLOBS}?{urlencode({'read_scope': read_scope})}"


def _kind_of(value: object) -> str:
    """How a value of the wrong type is named in a refusal: its type's name, a list named as such."""
    return "a list" if isinstance(value, list) else type(value).__name__


def _given_tree(tree: object, *, call: str, remedy: str) -> MethodTree | Path | None:
    """A call's `tree` as a listed tree or a path, a `str` read as the `Path` it names, refused when it is neither or holds no file.

    Typed `object`, as `_normalized_selector` is, since this is the runtime boundary an untyped caller
    reaches: a value of the wrong type would otherwise fail deep in `mthds`'s preparation, as an
    `AttributeError` naming none of the caller's arguments. A `str` is read as a path, as
    `MethodWriteInput.tree` and `MethodDraftInput.tree` read one. `remedy` ends the refusal of an
    empty tree with what the call takes instead, a save's empty draft, or nothing.

    Raises:
        RequestArgumentError: `tree` is neither a `MethodTree` nor a path, or a `MethodTree` holding no file.
    """
    if tree is None or isinstance(tree, Path):
        return tree
    if isinstance(tree, str):
        return Path(tree)
    if not isinstance(tree, MethodTree):
        msg = (
            f"{call}() takes tree as a listed method tree, a MethodTree such as list_method_tree returns, "
            f"or the path of a directory or of a .mthds file, got {_kind_of(tree)}."
        )
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="tree", reason="not_a_tree"))
    if not tree.files:
        msg = f"{call}() got a tree holding no file, and a method tree holds at least one{remedy}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="tree", reason="empty"))
    return tree


def _given_files(files: object, *, call: str) -> dict[str, FileEntry] | None:
    """A call's `files` as a plain dict, since `to_json` serializes no other mapping, refused when it is not a map.

    A `files` that is not a map, such as the retired list of bundles `validate` once took, is refused
    before any request rather than failing in `dict()` with a `ValueError` naming none of the caller's
    arguments.

    Raises:
        RequestArgumentError: `files` is not a map from tree path to file entry.
    """
    if files is None:
        return None
    if not isinstance(files, Mapping):
        msg = f"{call}() takes files as the method's tree, a map from tree path to file entry, got {_kind_of(files)}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="not_a_map"))
    return dict(cast("Mapping[str, FileEntry]", files))


def _is_hash_entry(entry: object) -> bool:
    """Whether a file entry names its bytes by hash rather than carrying them, as the platform reads one.

    A hash entry is one, and so is a map holding `sha256` and no `base64`; every other entry is inline.
    """
    if isinstance(entry, HashFileEntry):
        return True
    if isinstance(entry, Base64FileEntry) or not isinstance(entry, Mapping):
        return False
    keys = cast("Mapping[str, object]", entry)
    return SHA256_KEY in keys and BASE64_KEY not in keys


def _carries_inline_entry(files: Mapping[str, FileEntry]) -> bool:
    """Whether a `files` map carries at least one inline entry."""
    return any(not _is_hash_entry(entry) for entry in files.values())


def _inline_entries_bytes(files: dict[str, FileEntry]) -> int:
    """What a `files` map's inline entries take in a request, as the platform counts them against its `max_inline_bytes`.

    The map as the request writes it (`_json_body`), JSON with no whitespace in UTF-8, less each hash
    entry from its key to the end of its value; the comma beside a hash entry stays in the count, as it
    does in pipelex-server's `inline_bytes_of`.
    """
    total = len(_json_body(files))
    for tree_path, entry in files.items():
        if _is_hash_entry(entry):
            total -= len(_json_body(tree_path)) + 1 + len(_json_body(entry))
    return total


def _inline_entries_bytes_by_path(files: Mapping[str, FileEntry]) -> dict[str, bytes]:
    """The bytes of each inline entry the client can read, by tree path: a text in UTF-8, a Base64 entry decoded.

    A hash entry is never read. An entry whose bytes cannot be read, a text holding a lone surrogate,
    Base64 that is not canonical or any other shape, is left out, to travel as given.
    """
    held: dict[str, bytes] = {}
    for tree_path, entry in files.items():
        data = _inline_entry_bytes(entry)
        if data is not None:
            held[tree_path] = data
    return held


def _inline_entry_bytes(entry: object) -> bytes | None:
    """An inline entry's bytes, or None for an entry the client cannot read as bytes."""
    if isinstance(entry, str):
        try:
            return entry.encode("utf-8")
        except UnicodeEncodeError:
            return None
    if isinstance(entry, Base64FileEntry):
        return entry.data
    if not isinstance(entry, Mapping):
        return None
    members = cast("Mapping[str, object]", entry)
    encoded = members.get(BASE64_KEY)
    if len(members) != 1 or not isinstance(encoded, str):
        return None
    try:
        return decode_canonical_base64(encoded)
    except ValueError:
        return None


def _contents_as_bytes(contents: object, *, call: str, remedy: str) -> dict[str, bytes]:
    """A call's `contents` as each file's bytes, a text encoded in UTF-8.

    Typed `object`, as `_given_tree` is, since a `contents` of the wrong type, or holding a value of
    the wrong type, is refused here before any request. `remedy` ends the refusal of an empty
    `contents` with what the call takes instead, a save's empty draft, or nothing.

    Raises:
        RequestArgumentError: `contents` is not a map, holds no file, holds a value that is neither
            bytes nor text, or a text no UTF-8 encoder takes, one holding a lone surrogate.
    """
    if not isinstance(contents, Mapping):
        msg = f"{call}() takes contents as each file's bytes or text by tree path, got {_kind_of(contents)}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="contents", reason="not_a_map"))
    mapping = cast("Mapping[str, object]", contents)
    if not mapping:
        msg = f"{call}() got contents holding no file, and a method tree holds at least one{remedy}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="contents", reason="empty"))
    data: dict[str, bytes] = {}
    for tree_path, content in mapping.items():
        if isinstance(content, bytes):
            data[tree_path] = content
            continue
        if not isinstance(content, str):
            msg = f"{call}() takes contents as each file's bytes or text by tree path, and contents['{tree_path}'] holds {_kind_of(content)}."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="contents", reason="entry_mistyped"))
        try:
            data[tree_path] = content.encode("utf-8")
        except UnicodeEncodeError as exc:
            msg = f"{call}() got contents['{tree_path}'] holding a lone surrogate, which is no text a file can hold: give its bytes instead."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="contents", reason="lone_surrogate")) from exc
    return data


def _announced_method_tree_limit(version_info: VersionInfo, name: str) -> int | None:
    """One limit a version handshake announces under `limits.method_tree`, or `None` when absent or not a positive integer."""
    limits = (version_info.model_extra or {}).get("limits")
    announced = cast("dict[str, object]", limits).get("method_tree") if isinstance(limits, dict) else None
    if not isinstance(announced, dict):
        return None
    value = cast("dict[str, object]", announced).get(name)
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        return None
    return value


def _announced_tree_limits(version_info: VersionInfo) -> TreeLimits:
    """The tree limits a version handshake announces under `limits.method_tree`, as `mthds`'s lister takes them, each one set or not."""
    return TreeLimits(
        max_files=_announced_method_tree_limit(version_info, "max_files"),
        max_file_bytes=_announced_method_tree_limit(version_info, "max_file_bytes"),
        max_total_bytes=_announced_method_tree_limit(version_info, "max_total_bytes"),
    )


def _inline_tree_max_bytes(version_info: VersionInfo) -> int:
    """The largest inline map a tree is sent as without asking for a blob store: `DEFAULT_INLINE_TREE_MAX_BYTES`, or less when the API announces less.

    The hosted platform announces how large an inline map it takes under `limits.method_tree.max_inline_bytes`
    of its version handshake, so a tree whose inline map passes that limit goes by hash however small it is,
    and the platform is never sent inline a tree it would refuse that the client could have sent by hash.
    """
    max_inline_bytes = _announced_method_tree_limit(version_info, "max_inline_bytes")
    if max_inline_bytes is None:
        return DEFAULT_INLINE_TREE_MAX_BYTES
    return min(DEFAULT_INLINE_TREE_MAX_BYTES, max_inline_bytes)


def _refuse_unwritable_listing(files: Sequence[SavedMethodFile]) -> None:
    """Refuse a listing whose paths could not be written as a tree, before anything is downloaded.

    A platform's listing holds tree paths that never collide; the check guards the disk against any
    other listing a caller hands over, such as one built by hand, since a path such as `../x` would be
    written outside the destination.

    Raises:
        RequestArgumentError: A path is not a tree path, appears twice, or collides with another.
    """
    seen: set[str] = set()
    for saved_file in files:
        violation = tree_path_violation(saved_file.path)
        if violation is not None:
            msg = f"The listing holds '{saved_file.path}', which is not a tree path ({violation}), so the tree cannot be written."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="not_a_tree_path"))
        if saved_file.path in seen:
            msg = f"The listing holds '{saved_file.path}' twice, so the tree cannot be written."
            raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="duplicate_path"))
        seen.add(saved_file.path)
    colliding = path_collisions(seen)
    if colliding:
        msg = f"The listing holds paths that collide once case-folded, or where one names a directory of another: {', '.join(colliding)}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="files", reason="colliding_paths"))


def _refuse_occupied_destination(destination: Path) -> None:
    """Refuse a destination that exists and is not an empty directory, as `mthds`'s `write_tree` does.

    Raises:
        RequestArgumentError: `destination` exists and is not an empty directory.
    """
    if not destination.exists() and not destination.is_symlink():
        return
    if destination.is_dir() and not destination.is_symlink() and not any(destination.iterdir()):
        return
    msg = (
        f"Cannot write a method tree at '{destination}': it already exists and is not an empty directory, "
        "and a written tree holds nothing but its files."
    )
    raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="destination", reason="not_empty"))


def _write_new_file(target: Path, data: bytes) -> None:
    """Write a file that must not exist yet, its directories created first, so no file of the tree is ever written over."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as new_file:
        new_file.write(data)


def _make_staging_directory(target: Path, staging: Path) -> None:
    """Refuse an occupied `target`, then make `staging`, the hidden directory beside it a tree is written into before taking `target`'s name.

    Raises:
        RequestArgumentError: `target` exists and is not an empty directory.
    """
    _refuse_occupied_destination(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    staging.mkdir()


def _move_into_place(staging: Path, target: Path) -> None:
    """Give a written tree its name: `target`, an empty directory left there removed first.

    `rmdir` removes only an empty directory, so a file written at `target` meanwhile is never lost: the
    move fails instead.
    """
    if target.is_dir():
        target.rmdir()
    staging.rename(target)


async def _run_to_end_in_thread(func: Callable[..., None], /, *args: object) -> None:
    """Run `func(*args)` in a worker thread, and when the awaiting task is cancelled, let the thread end before the cancellation goes on.

    A thread cannot be stopped, so a task cancelled while it waits would leave the thread running on,
    writing into a directory its caller is about to remove. Awaiting its end first keeps the order.
    """
    running = asyncio.ensure_future(asyncio.to_thread(func, *args))
    try:
        await asyncio.shield(running)
    except asyncio.CancelledError:
        # The thread's own failure no longer matters once the caller is cancelled; its end does.
        await asyncio.wait({running})
        raise


def _branding_templates_path(org_id: str, *, call: str) -> str:
    """The path of an organization's document templates, `organizations/{org_id}/branding/templates`.

    Its id is refused as `_id_path_segment` refuses one.
    """
    return f"organizations/{_id_path_segment(org_id, call=call, what=_ORG_ID_ARGUMENT)}/branding/templates"


def _branding_kits_path(org_id: str, *, call: str) -> str:
    """The path of an organization's kits, `organizations/{org_id}/branding/kits`, its id refused as `_id_path_segment` refuses one."""
    return f"organizations/{_id_path_segment(org_id, call=call, what=_ORG_ID_ARGUMENT)}/branding/kits"


def _method_path(method_id: str, *, call: str) -> str:
    """The path of a method route, `methods/{id}`, for a bare catalog id, its segment refused as `_id_path_segment` refuses one.

    The method routes address the method itself, never one of its versions, and the platform does
    not parse a suffix there: `mt_x@3` would be looked up as an id of its own and answer
    `404` `pipelex.catalog.not_found`, which reads as a method that does not exist. So a suffixed id is refused
    before anything is sent, saying how to read what it names. Stripping it instead would answer
    the draft for a caller that named a version. `call` names the method in the message.

    Raises:
        RequestArgumentError: `method_id` is not a `str`, is empty, `.` or `..`, holds a lone surrogate, or carries a version suffix.
    """
    segment = _id_path_segment(method_id, call=call, what=_METHOD_ID_ARGUMENT)
    if "@" in method_id:
        msg = (
            f'"{method_id}" carries a version suffix, and the method routes take a bare catalog id: they address the method '
            "itself, never one of its versions. Strip the suffix with parse_method_selector, and read a published version "
            "with get_method_version."
        )
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="method_id", reason="version_suffix"))
    return f"methods/{segment}"


def _non_finite_number_at(value: object, *, root: str) -> str | None:
    """Where `value` holds a float that is not finite, NaN or an infinity, as a path from `root`, or `None` when it holds none.

    No JSON spells such a number, so a fixed value holding one is refused before anything is sent, as `@pipelex/sdk`
    refuses it, rather than sent as a body the platform would refuse. Walked with a stack rather than by recursion, so
    a value of any depth is measured.
    """
    pending: list[tuple[object, str]] = [(value, root)]
    while pending:
        current, where = pending.pop()
        if isinstance(current, float):
            if not math.isfinite(current):
                return where
        elif isinstance(current, list):
            for index_item, item in enumerate(cast("list[object]", current)):
                pending.append((item, f"{where}[{index_item}]"))
        elif isinstance(current, dict):
            for key, item in cast("dict[object, object]", current).items():
                pending.append((item, f"{where}.{key}"))
    return None


def _method_fixed_input_path(method_id: str, input_name: str, *, call: str) -> str:
    """The path of one fixed input of a method's app, `methods/{id}/fixed-inputs/{input_name}`.

    The method id is refused as `_method_path` refuses one and the input name as `_id_path_segment` refuses an id: an
    empty name would address the map rather than an input, and `..` the method itself. The platform judges the rest of
    the name, a snake_case identifier of at most 64 characters.
    """
    return f"{_method_path(method_id, call=call)}/fixed-inputs/{_id_path_segment(input_name, call=call, what=_INPUT_NAME_ARGUMENT)}"


def _method_example_path(method_id: str, example_id: str, *, call: str) -> str:
    """The path of one saved example, `methods/{id}/examples/{example_id}`, for a bare catalog id and an example id.

    Each is refused as `_method_path` and `_id_path_segment` refuse one: an empty example id would address
    the examples list rather than an example, and `..` the method itself. `call` names the method in the
    message.

    Raises:
        RequestArgumentError: `method_id` is refused as `_method_path` refuses it, or `example_id` is not a
            `str`, or is empty, `.` or `..`, or holds a lone surrogate.
    """
    path = _method_path(method_id, call=call)
    return f"{path}/examples/{_id_path_segment(example_id, call=call, what=_EXAMPLE_ID_ARGUMENT)}"


def _method_version_showcases_path(method_id: str, version: int, *, call: str) -> str:
    """The path of a published version's showcases, `methods/{id}/versions/{n}/showcases`.

    Each of the bare catalog id and the version is refused before anything is sent.

    Raises:
        RequestArgumentError: `method_id` is refused as `_method_path` refuses it, or `version` is not a positive `int`, a
            `bool` and a `float` such as `2.0` included.
    """
    # Checked as an `object`, as `get_method_version` checks it: only an `int` puts a version number in the path.
    candidate = cast("object", version)
    if isinstance(candidate, bool) or not isinstance(candidate, int) or candidate < 1:
        raise _argument_refusal(call, _SHOWCASE_VERSION_ARGUMENT, repr(version), reason="not_a_positive_integer")
    return f"{_method_path(method_id, call=call)}/versions/{version}/showcases"


def _artifact_selection(artifacts: Sequence[RunArtifact] | None) -> tuple[RunArtifact, ...] | None:
    """Normalise a results-read selection: `None` reads everything, anything else is deduplicated
    into the enum's declaration order, so the same selection always builds the same query.

    An empty selection names nothing to read, and a name that is no `RunArtifact`, which a caller
    passing plain strings can send, names an artifact the platform does not know; it refuses either
    with a `400`, and both are refused here first, before any request, with `RequestArgumentError`,
    as `@pipelex/sdk` refuses them. Dropping an unknown name instead would send a narrower selection
    than the caller asked for, or an empty one.

    A bare `str`, a single `RunArtifact` member included since a `StrEnum` member is one, is no
    selection: read as a sequence it would name its characters. It raises `TypeError`, a bug in the
    calling code that carries no problem, as `@pipelex/sdk` throws one for a value that is not an array.

    Raises:
        TypeError: `artifacts` is a bare `str`.
        RequestArgumentError: The selection is empty or names an artifact that is no `RunArtifact`.
    """
    if artifacts is None:
        return None
    if isinstance(artifacts, str):
        msg = f'"artifacts" must be a list or tuple naming one or more of {", ".join(RunArtifact)}.'
        raise TypeError(msg)
    requested = set(artifacts)
    if not requested:
        msg = "An artifact selection must name at least one RunArtifact; pass artifacts=None to read them all."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="artifacts", reason="empty"))
    unknown = sorted(f"{name}" for name in requested if name not in _RUN_ARTIFACTS)
    if unknown:
        msg = f"Unknown result artifact(s) {', '.join(unknown)}; valid artifacts are: {', '.join(RunArtifact)}."
        raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="artifacts", reason="unknown_value"))
    return tuple(artifact for artifact in RunArtifact if artifact in requested)


def _declines_capability(exc: ApiResponseError, capability: str) -> bool:
    """Whether a refusal is a `501` `runtime.unsupported` naming `capability` in its problem's params."""
    if exc.status != 501 or exc.problem.params is None:
        return False
    match exc.problem.code:
        case CoreCode.RUNTIME_UNSUPPORTED:
            return exc.problem.params.as_wire().get("capability") == capability
        case _:
            return False


def _declines_durable_start(exc: RunLifecycleUnavailableError | ApiResponseError) -> bool:
    """Whether a refused `POST /v1/start` declined the durable run before any run existed: a missing-route `404`,
    raised as `RunLifecycleUnavailableError`, or a `501` `runtime.unsupported` naming `asynchronous execution`, an
    open runner's answer on direct orchestration.
    """
    if isinstance(exc, RunLifecycleUnavailableError):
        return True
    return _declines_capability(exc, _ASYNCHRONOUS_EXECUTION_CAPABILITY)


def _execute_refusal_message(base_url: str, caller: _ExecuteCaller) -> str:
    """The message of the `ExecuteUnsupportedError` a declined `POST /v1/execute` raises, which never points the caller
    to the method it is in: met in `start_and_wait`'s fallback, it says the target serves neither route.
    """
    declined = f"{base_url} does not serve the blocking POST /v1/execute (501 runtime.unsupported). Nothing was run."
    match caller:
        case _ExecuteCaller.EXECUTE:
            return f"{declined} Use start_and_wait(), which starts the run with POST /v1/start and waits for its result."
        case _ExecuteCaller.FALLBACK:
            return (
                f"{base_url} serves neither the durable run (POST /v1/start) nor the blocking POST /v1/execute (501 "
                "runtime.unsupported). Nothing was run. Point PIPELEX_BASE_URL at a deployment that serves one of them."
            )
        case _ExecuteCaller.BARE_RUNNER:
            return f"{declined} Its handshake names a bare pipelex-api runner, which runs a method through it: check the deployment's configuration."


def _refuse_nothing_to_run(*, route: str, pipe_code: str | None, carries_tree: bool, extra: dict[str, Any] | None) -> None:
    """Refuse a run naming nothing to run, before any request, as the base's own precondition refuses it once the
    request is built: no pipe, no method tree and no extension arg. An extension-only run passes, the runner answering
    for what it was sent, and the run's webhooks name no run. `@pipelex/sdk`'s `execute` refuses it as early.

    Raises:
        RequestArgumentError: The run names nothing to run.
    """
    if pipe_code or carries_tree or extra:
        return
    msg = f"Either pipe_code, files or a server-specific extension arg (extra) must be provided to the API {route}."
    raise RequestArgumentError(msg, problem=argument_invalid_problem(argument="pipe_code", reason="nothing_to_run"))


def _is_missing_route_404(body: str) -> bool:
    """Whether a 404 says that no route serves the path (no run store deployed), rather than that a route
    answered it on purpose, such as a run or a method that does not exist.

    A route that answers a 404 of its own names its failure by a `code`, whether in a problem document
    (`run.not_found`, or a runner's `method.not_found` for a `method_ref` it cannot find) or in an older
    native body the platform still answers (`run_not_found`, `not_found`), and one defect elsewhere in the
    document does not make the route missing. So the 404 is a missing route when its body is not a JSON
    object naming a non-empty string `code`, as a bare runner's framework default `{"detail": "Not Found"}`
    and an empty or non-JSON body are not, or when that code is `request.not_found`, the problem a runner
    answers for a path no route serves (pipelex-api 0.90 and later). The body is decoded as the protocol
    decodes a problem body (`decode_json`). `@pipelex/sdk`'s `isMissingRoute404` reads the same rule.
    """
    decoded = decode_json(body)
    value: object = decoded.value
    if not decoded.is_json or not isinstance(value, dict):
        return True
    code: object = cast("dict[str, object]", value).get("code")
    return not isinstance(code, str) or code in {"", "request.not_found"}


def _parse_retry_after(headers: httpx.Headers) -> int | None:
    """Parse the `Retry-After` header (integer-seconds form, which the platform uses)."""
    raw = headers.get("retry-after")
    if not raw:
        return None
    try:
        seconds = int(raw)
    except ValueError:
        return None
    return seconds if seconds >= 0 else None


def _run_result_conflict(run_id: str, response: httpx.Response) -> RunResultRunning | RunResultFailed | None:
    """Read the results read's `409` answer, which the platform answers with a problem document.

    - `run.failed`: the run ended without success, and the answer is the failed arm, its `problem` that
      document as received, its `status` the terminal status its `run_status` parameter names (`FAILED` when
      it names none this SDK knows), its `message` the document's `detail`, and its `error` the run's own
      problem, which the document nests as `run_error`, or `None` when it nests none that is a problem
      document;
    - `run.not_finished`: the run is still going, and the answer is the running arm, waiting the document's
      `retry_after` (or the `Retry-After` header, or the default) before the next read.

    Any other `409`, a problem document of another code or a body that is none, is no answer about the run's
    end, so it reads as `None` and the caller raises its `ApiResponseError`. `@pipelex/sdk`'s
    `runResultConflict` reads the same answers.
    """
    problem = read_problem_document(response.text, status=response.status_code, headers=lower_case_headers(response.headers))
    if problem is None:
        return None
    match problem.code:
        case "run.not_finished":
            # The run's own delay, in whole seconds as the running arm counts them, else the header's.
            retry_after = math.ceil(problem.retry_after) if problem.retry_after is not None else _parse_retry_after(response.headers)
            return RunResultRunning(
                pipeline_run_id=run_id, retry_after_seconds=retry_after if retry_after is not None else _DEFAULT_DEGRADED_RETRY_SECONDS
            )
        case "run.failed":
            raw_status: object = problem.params.as_wire().get("run_status") if problem.params is not None else None
            status = RunStatus(raw_status) if isinstance(raw_status, str) and raw_status in _KNOWN_RUN_STATUS_NAMES else RunStatus.FAILED
            return RunResultFailed(pipeline_run_id=run_id, status=status, message=problem.detail, problem=problem, error=nested_run_error(problem))
        case _:
            return None


def _is_valid_base_url(value: str) -> bool:
    """Whether a base URL is host-only — http/https, no path, query, fragment, or
    embedded credentials (auth travels in the Authorization header, never the URL) — and one httpx
    can make a URL of. Endpoints compose as `{base}/v1/{endpoint}`, so a path-prefixed base would
    double the prefix.
    """
    # `urlsplit`, never `urlparse`: `urlparse` moves `;params` out of the path, so
    # `https://api.example.com/;token=…` would pass as host-only and send its token in every request
    # line. Split, the `;…` stays in the path, which the rule refuses, as WHATWG's parser reads it.
    try:
        parsed = urlsplit(value)
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    if not parsed.netloc:
        return False
    if parsed.path not in {"", "/"}:
        return False
    if parsed.username or parsed.password:
        return False
    if parsed.query or parsed.fragment:
        return False
    # A value httpx cannot make a URL of, such as one whose host holds a control character, would fail every
    # request; `@pipelex/sdk`'s WHATWG parser refuses it here too.
    try:
        httpx.URL(value)
    except httpx.InvalidURL:
        return False
    return True


def _describe_refused_base_url(value: str) -> str:
    """A refused base URL as its refusal may show it: the scheme and the host, then the names of the
    parts beyond them that the URL carried, never their text.

    Credentials, a query and a path are exactly where a secret travels in a URL, and the refusal
    reaches logs and, through an app that relays an error's message, a browser. A value that is not
    an http or https URL is not shown at all, since nothing says which of its characters are a
    secret: `localhost:8081`, with no scheme, parses as a URL whose scheme is `localhost`. The
    wording is `@pipelex/sdk`'s `describeRefusedBaseUrl`, word for word, so a refusal reads the same
    from either SDK.
    """
    try:
        parsed = urlsplit(value)
        hostname = parsed.hostname
        port = parsed.port
    except ValueError:
        return "(not shown: it is not an absolute URL)"
    if not parsed.scheme:
        return "(not shown: it is not an absolute URL)"
    if parsed.scheme not in DEFAULT_PORTS:
        return "(not shown: it is not an http or https URL)"
    if not hostname:
        return "(not shown: it is not an absolute URL)"
    # A host httpx cannot make a URL of is one WHATWG's parser refuses too, and `@pipelex/sdk` shows
    # such a value as no URL at all.
    try:
        httpx.URL(value)
    except httpx.InvalidURL:
        return "(not shown: it is not an absolute URL)"
    host = f"[{hostname}]" if ":" in hostname else hostname
    if port is not None and port != DEFAULT_PORTS[parsed.scheme]:
        host = f"{host}:{port}"
    parts: list[str] = []
    if parsed.username or parsed.password:
        parts.append("credentials")
    if parsed.path not in {"", "/"}:
        parts.append("a path")
    if parsed.query:
        parts.append("a query")
    if parsed.fragment:
        parts.append("a fragment")
    shown = f'"{parsed.scheme}://{host}"'
    if not parts:
        return shown
    named = parts[0] if len(parts) == 1 else f"{', '.join(parts[:-1])} and {parts[-1]}"
    return f"{shown} with {named} (not shown)"


def _origin_of(base_url: str) -> str:
    """Derive the origin (`scheme://host[:port]`) from a validated host-only base URL.

    `/health` is served at the origin, not under the `/v1` prefix.
    """
    parsed = urlparse(base_url)
    return f"{parsed.scheme}://{parsed.netloc}"


def _bare_answer_reason(response: httpx.Response) -> str:
    """The reason a non-2xx answer that is no problem document gives: the raw body (cut short, since a gateway's
    HTML page can be long), else the status text, as `@pipelex/sdk`'s message quotes it.
    """
    body = response.text.strip()
    if body:
        return body if len(body) <= _REASON_BODY_LIMIT else f"{body[:_REASON_BODY_LIMIT]}…"
    return response.reason_phrase or "no reason given"


def _what_could_not_be_read(
    failure: json.JSONDecodeError | UnicodeDecodeError | ValidationError, *, response: httpx.Response, decoded: Any = None
) -> str:
    """What a 2xx answer's body is, named by the failure its read met, for `_unreadable_answer`'s message.

    An object of the wrong shape is named with the members the read refused (`describe_refusal`): where each sits and
    what is wrong with it, never its value, and any link's query in a key redacted. `decoded` is the body the read was
    given, which tells those paths' keys from pydantic's own; `None` when the read was given something else.
    """
    match failure:
        case UnicodeDecodeError():
            return "a body that is not UTF-8"
        case json.JSONDecodeError():
            return "a body that is not JSON" if response.content else "an empty body where JSON was expected"
        case ValidationError():
            if _refuses_a_non_object(failure):
                return "a body that is not an object"
            refused = _LINK_QUERY.sub(rf"\1?{_REDACTED}", describe_refusal(failure, received=decoded))
            return f"a body that is not the answer the route returns{f' ({refused})' if refused else ''}"


def _what_the_body_is(response: httpx.Response) -> str:
    """What a 2xx answer's body is, for `_unreadable_answer`'s message, when the base refused it without a read failure.

    The base refuses a 2xx it parsed, such as a `start` acknowledgement naming no run, so the body is read
    once more here only to name it in the words a failed read would: one that does read as a JSON object is
    not the answer the route returns.
    """
    try:
        decoded = _decoded_answer(response)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        return _what_could_not_be_read(exc, response=response)
    return "a body that is not the answer the route returns" if isinstance(decoded, dict) else "a body that is not an object"


def _decoded_answer(response: httpx.Response) -> Any:
    """A 2xx answer's body decoded as JSON by the rules the protocol decodes every body by.

    The bytes are read as text in the encoding JSON's own detection finds (`json.detect_encoding`, UTF-8
    unless the body is UTF-16 or UTF-32), as `response.json()` reads them, and the text is decoded by
    `decode_json_as_written` (`pipelex_sdk._answer_json`): the guards of the base's problem decoder,
    `mthds.protocol.problem.answers.decode_json`, with the numbers kept as written, as the base keeps a
    success body's. It refuses a body nested deeper than `MAX_BODY_NESTING`,
    the constants `NaN` and `Infinity` and a number past the range of a double, all of which
    `response.json()` accepts or, for the nesting, fails on with a `RecursionError`. A body it refuses is
    raised as the `json.JSONDecodeError` of a body that is not JSON, so every reader names it so;
    `@pipelex/sdk` reads its answers by the same rules.

    Raises:
        UnicodeDecodeError: The body is not text in the encoding detected.
        json.JSONDecodeError: The body is not JSON the protocol reads, an empty one included.
    """
    content = response.content
    text = content.decode(json.detect_encoding(content), "surrogatepass")
    decoded = decode_json_as_written(text)
    if not decoded.is_json:
        msg = "The body is not JSON the protocol reads: it does not parse, nests too deeply, or holds a number JSON does not define"
        raise json.JSONDecodeError(msg, text, 0)
    return decoded.value


def _carries_links(endpoint: str) -> bool:
    """Whether an answer of the `/v1` endpoint `endpoint`, query included, holds signed links: `POST /v1/blobs/missing`'s upload targets."""
    return endpoint.partition("?")[0] == _MISSING_BLOBS
