"""`upload_file` — the single-asset upload convenience over an upload grant. Accepts
`str`/`pathlib.Path` filesystem paths and raw `bytes`, describes the file by its name, size and
SHA-256, asks `POST /v1/upload/grant` for a grant, and sends the raw bytes straight to storage
with `upload_with_grant` unless the organization already holds them. Returns an `UploadRecord`
assembled client-side. Python counterpart of `pipelex-sdk-js`'s `uploadFile`. See
`docs/input-preparation.md`.

The MIME type and size are known client-side at upload time, so the record is built
from the grant's `uri` and what the client knows.

What an upload is recorded as and where travels with it: its `kind`, for a test file the method it is for, and
the workspace it goes to (`UploadKindOptions`), checked here before any file is read, as the upload route checks them
(`checked_upload_kind`). See `docs/files.md`, "Uploading a test file".
"""

from __future__ import annotations

import asyncio
import errno
import hashlib
import json
import mimetypes
from pathlib import Path, PurePath
from typing import Final, Protocol, cast

from mthds.protocol.problem.answers import read_problem_document
from pydantic import BaseModel, ConfigDict

from pipelex_sdk.errors import (
    ABORT_TIMEOUT_CODE,
    ApiResponseError,
    ApiUnreachableError,
    InputPreparationError,
    InvalidLocalSourceError,
    MethodErrorCode,
    RejectedAssetError,
    RejectedAssetReason,
    RequestArgumentError,
    TestFileRefusalReason,
    TestFileRefusedError,
    UnsupportedUploadCapabilityError,
    UploadAuthenticationError,
    UploadTransportError,
    UploadTransportReason,
    argument_invalid_problem,
)
from pipelex_sdk.method_selector import parse_method_selector
from pipelex_sdk.product_models import UploadGrant, UploadGrantInput, UploadKind
from pipelex_sdk.upload_grant import upload_with_grant

DEFAULT_CONTENT_TYPE = "application/octet-stream"
DEFAULT_FILENAME = "upload.bin"

# A local asset `upload_file` accepts. A bare string in `upload_file` is a filesystem
# path; `prepare_inputs` classifies strings (url vs path) before they reach here.
UploadSource = str | Path | bytes


class UploadRecord(BaseModel):
    """The record `upload_file` returns for a prepared asset. Beyond the source identity it
    guarantees the resulting `uri`, the MIME `content_type`, the `size` in bytes, and the
    `filename`. A content checksum is deliberately not included — best-effort at most, and
    within-preparation dedup keys on source identity.
    """

    uri: str
    filename: str
    content_type: str
    size: int


class UploadKindOptions(BaseModel):
    """What an upload is recorded as and where, sent with its grant request to `POST /v1/upload/grant`: its `kind`,
    for a test file the method it is for, and the workspace it goes to. `prepare_inputs` takes it as its `upload`
    argument, for every file it uploads; `upload_file` takes the same members as its `kind`, `method_id` and
    `workspace_id` arguments.

    It holds the members and checks only each member's type, as pydantic does when it is built: a `kind` that
    names no `UploadKind` is refused there. The rules the upload route holds them to are checked by
    `checked_upload_kind`, before any file is read, so `prepare_inputs` refuses what the route would
    refuse with the `InputPreparationError` `upload_file` raises. The twin of `@pipelex/sdk`'s
    `UploadKindOptions`.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    kind: UploadKind | None = None
    """What the upload is recorded as; `uploaded` when `None`."""
    method_id: str | None = None
    """The bare catalog id of the method a `test` file is for, required with `kind="test"` and refused
    without it."""
    workspace_id: str | None = None
    """The id of the workspace the file is uploaded to (`ws_…`), the organization's Default workspace when `None`. A
    run reads the files of its own workspace, so name the workspace of the run the file is for. It needs a release of
    the hosted platform that takes it; see `UploadGrantInput.workspace_id`."""


def _described_argument(value: object) -> str:
    """A value an upload's kind or method was given as, described for a refusal without quoting more than an id."""
    if isinstance(value, str):
        return json.dumps(value)
    return type(value).__name__


def _checked_kind(kind: object, *, refusal: str, field: str) -> UploadKind | None:
    """The upload's `kind` as the `UploadKind` it names, `None` when absent, refused when it names none."""
    if kind is None:
        return None
    if isinstance(kind, str):
        try:
            return UploadKind(kind)
        except ValueError:
            pass
    msg = f'{refusal}: `{field}kind` is "uploaded", "attachment" or "test", got {_described_argument(kind)}.'
    raise InputPreparationError(msg, problem=argument_invalid_problem(argument=f"{field}kind", reason="unknown_value"))


def _checked_method_id(method_id: object, *, refusal: str, field: str) -> str | None:
    """The upload's `method_id`, `None` when absent, refused unless it is a bare catalog id."""
    if method_id is None:
        return None
    argument = f"{field}method_id"
    if not isinstance(method_id, str):
        msg = f"{refusal}: `{argument}` names a method by its bare catalog id, got {_described_argument(method_id)}."
        raise InputPreparationError(msg, problem=argument_invalid_problem(argument=argument, reason="not_a_string"))
    try:
        parsed = parse_method_selector(method_id)
    except RequestArgumentError as exc:
        msg = f"{refusal}: `{argument}` {json.dumps(method_id)} is not a catalog id, which is mt_ followed by letters, digits, _ or -."
        raise InputPreparationError(msg, problem=argument_invalid_problem(argument=argument, reason="not_a_catalog_id")) from exc
    if parsed.version is not None:
        msg = (
            f"{refusal}: `{argument}` names the method a test file is for by its bare catalog id, with no version suffix, "
            f"got {json.dumps(method_id)}."
        )
        raise InputPreparationError(msg, problem=argument_invalid_problem(argument=argument, reason="version_suffix"))
    return method_id


def workspace_id_fault(value: object) -> tuple[str, str] | None:
    """Why a `workspace_id` cannot be sent, as what was given in its place and the reason its problem carries.

    `None` for one that can, and for an absent one. An empty string is refused rather than read as absent: a file or a
    run sent without the workspace its caller meant would land in the Default one without a word. Whether the id names
    a workspace the caller is in is the platform's to say. The twin of `@pipelex/sdk`'s `workspaceIdFault`.
    """
    if value is None:
        return None
    if not isinstance(value, str):
        return type(value).__name__, "not_a_string"
    if not value:
        return '""', "empty"
    return None


def _checked_workspace_id(workspace_id: object, *, refusal: str, field: str) -> str | None:
    """The upload's `workspace_id`, `None` when absent, refused unless it is a non-empty string."""
    fault = workspace_id_fault(workspace_id)
    if fault is not None:
        given, reason = fault
        argument = f"{field}workspace_id"
        msg = f"{refusal}: `{argument}` is a workspace's id, a non-empty string; got {given}."
        raise InputPreparationError(msg, problem=argument_invalid_problem(argument=argument, reason=reason))
    return cast("str | None", workspace_id)


def checked_upload_kind(*, kind: object, method_id: object, workspace_id: object, refusal: str, field: str = "") -> UploadKindOptions:
    """The `kind`, `method_id` and `workspace_id` an upload is sent with, checked as the upload route checks them.

    A request the route would refuse with a `422` is refused here, before any file is read: a `kind` is
    `uploaded`, `attachment` or `test` (a `str` naming one is read as the `UploadKind` it names), a `method_id` is a
    bare catalog id, `kind="test"` needs one and only a test file names one, and a `workspace_id` is a non-empty
    string. `None` reads as absent, and
    an absent member is not sent. The twin of `@pipelex/sdk`'s `uploadKindFields`.

    Args:
        kind: The upload's kind, as the caller gave it.
        method_id: The method a test file is for, as the caller gave it.
        workspace_id: The workspace the file goes to, as the caller gave it.
        refusal: What the refusal's message opens with, such as `Cannot upload`.
        field: What each member's name is prefixed with in a refusal, such as `upload.` for
            `prepare_inputs`, which names `upload.kind`, `upload.method_id` and `upload.workspace_id`.

    Returns:
        The checked members, each member `None` when it is not to be sent.

    Raises:
        InputPreparationError: A member the upload route would refuse, its `problem`
            `client.argument_invalid` naming the member as `field` prefixes it.
    """
    checked_kind = _checked_kind(kind, refusal=refusal, field=field)
    checked_method_id = _checked_method_id(method_id, refusal=refusal, field=field)
    is_test_file: bool
    match checked_kind:
        case UploadKind.TEST:
            is_test_file = True
        case UploadKind.UPLOADED | UploadKind.ATTACHMENT | None:
            is_test_file = False
    if is_test_file and checked_method_id is None:
        msg = f'{refusal}: a test file names the method it is for; give `{field}method_id` with `{field}kind="test"`.'
        raise InputPreparationError(msg, problem=argument_invalid_problem(argument=f"{field}method_id", reason="missing"))
    if not is_test_file and checked_method_id is not None:
        msg = f'{refusal}: only a test file names a method; give `{field}method_id` with `{field}kind="test"` alone.'
        raise InputPreparationError(msg, problem=argument_invalid_problem(argument=f"{field}method_id", reason="without_test_kind"))
    checked_workspace_id = _checked_workspace_id(workspace_id, refusal=refusal, field=field)
    return UploadKindOptions(kind=checked_kind, method_id=checked_method_id, workspace_id=checked_workspace_id)


class _UploadClient(Protocol):
    """The client surface `upload_file` needs — the grant request, `POST /v1/upload/grant`."""

    async def request_upload_grant(self, grant_input: UploadGrantInput) -> UploadGrant: ...


#: Each audio format under the one name the runtime gives it, by extension. The standard library's table names
#: several by another (`.m4a` as `audio/mp4a-latm`, `.wav` as `audio/x-wav`, `.webm` as `video/webm`), lacks others
#: (`.caf`, `.wma`) and depends on the system's own MIME files, so these are stated rather than guessed: an M4A is
#: `audio/mp4`, and an Opus file is the Ogg container it travels in. The form kernel offers the first seven formats;
#: the runtime also reads CAF, WebM, Matroska, WMA and AMR recordings. `@pipelex/sdk`'s `guessContentType` holds the
#: same table.
_AUDIO_CONTENT_TYPES: Final[dict[str, str]] = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".flac": "audio/flac",
    ".aac": "audio/aac",
    ".aif": "audio/aiff",
    ".aiff": "audio/aiff",
    ".caf": "audio/x-caf",
    ".webm": "audio/webm",
    ".weba": "audio/webm",
    ".mka": "audio/x-matroska",
    ".wma": "audio/x-ms-wma",
    ".amr": "audio/amr",
}


def _guess_content_type(filename: str) -> str:
    """MIME guess from a filename extension; `application/octet-stream` when unknown.

    An audio extension reads the SDK's own table, `_AUDIO_CONTENT_TYPES`; any other, the standard library's.
    """
    audio_type = _AUDIO_CONTENT_TYPES.get(PurePath(filename).suffix.lower())
    if audio_type is not None:
        return audio_type
    guessed, _ = mimetypes.guess_type(filename)
    return guessed or DEFAULT_CONTENT_TYPE


def _read_path(path: Path) -> bytes:
    """Read a filesystem path into bytes, mapping read failures to `InvalidLocalSourceError`.

    The message names the system's error code (`ENOENT`, `EACCES`, …), the one `@pipelex/sdk`'s
    `uploadFile` names, so the refusal reads the same from either SDK.
    """
    try:
        return path.read_bytes()
    except OSError as exc:
        code = errno.errorcode.get(exc.errno, "read error") if exc.errno is not None else "read error"
        msg = f'Local file cannot be read: "{path}" ({code}).'
        raise InvalidLocalSourceError(msg, source=str(path)) from exc


def _to_asset_bytes(source: UploadSource, filename: str | None, content_type: str | None) -> tuple[bytes, str, str]:
    """Normalize any accepted asset form into bytes plus a filename and MIME."""
    if isinstance(source, bytes):
        resolved_name = filename or DEFAULT_FILENAME
        return source, resolved_name, content_type or _guess_content_type(resolved_name)
    path = Path(source)
    data = _read_path(path)
    resolved_name = filename or path.name or DEFAULT_FILENAME
    return data, resolved_name, content_type or _guess_content_type(resolved_name)


def _test_file_refusal_of(error: ApiResponseError, method_id: str | None) -> TestFileRefusalReason | None:
    """Which refusal of a test file an upload's error is, or `None` for any other.

    Each is read off the problem's code, never the status alone, and only for an upload that named a method,
    as a test file does: a `403` that is not `auth.forbidden` is a refused credential, and a `404` is an
    unknown method only when the answer is the platform's `pipelex.catalog.not_found`, not the `404` of a
    deployment without the route. `@pipelex/sdk`'s `testFileRefusalOf` reads the same codes.
    """
    if method_id is None:
        return None
    match error.problem.code:
        case "auth.forbidden":
            return TestFileRefusalReason.ROLE_NOT_PERMITTED
        case MethodErrorCode.BEING_DELETED:
            return TestFileRefusalReason.METHOD_BEING_DELETED
        case MethodErrorCode.NOT_FOUND:
            return TestFileRefusalReason.METHOD_NOT_FOUND
        case _:
            return None


def _refuses_workspace(error: ApiResponseError, workspace_id: str | None) -> bool:
    """Whether an upload's error refuses the workspace it named, read off the problem's code and only for an upload that
    named one.

    `pipelex.org.not_found` is a workspace the caller is not in, or that does not exist, and `auth.forbidden` one they
    may not upload to. Read by its status alone, the first would pass for a deployment without the upload route and
    the second for a refused credential. A test file's `auth.forbidden` is read before this one, as a refusal of its
    kind. `@pipelex/sdk`'s `refusesWorkspace` reads the same codes.
    """
    return workspace_id is not None and error.problem.code in {"pipelex.org.not_found", "auth.forbidden"}


def _test_file_refusal_message(reason: TestFileRefusalReason, error: ApiResponseError, filename: str, *, claimed: UploadKindOptions) -> str:
    """The message of a test file's refusal, naming the file, the method, the workspace when it named one and what to do."""
    where = "" if claimed.workspace_id is None else f' to the workspace "{claimed.workspace_id}"'
    refused = f'Upload of "{filename}" as a test file{where} was refused ({error.status})'
    method = "the method it names" if claimed.method_id is None else f'the method "{claimed.method_id}"'
    match reason:
        case TestFileRefusalReason.ROLE_NOT_PERMITTED:
            detail = _without_final_period(error.problem.detail)
            if claimed.workspace_id is None:
                return f'{refused}: {detail}. Upload it as "uploaded", or with the credential of a member who may change methods.'
            return (
                f"{refused}: {detail}. Upload it with the credential of a member who may change methods in that workspace, "
                'or as "uploaded" if you may upload there.'
            )
        case TestFileRefusalReason.METHOD_NOT_FOUND:
            return f"{refused}: {method} is not one of the organization's methods."
        case TestFileRefusalReason.METHOD_BEING_DELETED:
            return f"{refused}: {method} is being deleted."


def _answered_detail(error: ApiResponseError) -> str | None:
    """The problem's `detail`, without its final period, when the API answered a problem document; else `None`."""
    if not error.problem.detail or read_problem_document(error.response_body, status=error.status, headers={}) is None:
        return None
    return _without_final_period(error.problem.detail)


def _without_final_period(text: str) -> str:
    """`text` without the period that ends it, for a sentence quoted inside another."""
    return text.removesuffix(".")


def _upload_timeout_message(filename: str, timeout_seconds: float | None) -> str:
    """The message of an upload whose time limit ran out, naming the limit when the error gives it, as `@pipelex/sdk` words it."""
    after = f" after {timeout_seconds:g} s," if timeout_seconds is not None else ""
    return f'Upload of "{filename}" timed out{after} before the Pipelex API answered ({ABORT_TIMEOUT_CODE}).'


def _map_upload_error(error: ApiResponseError | ApiUnreachableError, filename: str, *, claimed: UploadKindOptions) -> InputPreparationError:
    """Translate a `request_upload_grant` failure into the matching preparation error, as `@pipelex/sdk`'s
    `mapUploadError` does.

    The wrapped error is passed as the new error's `cause`, whose problem it carries: the refusal as the API or
    its edge answered it, and a bare `401` or `403` reads by its status. `claimed` holds the checked members the
    upload was sent with: a refusal is read as one of a test file only when the upload named a method, and as one of
    its workspace only when it named one.
    """
    method_id = claimed.method_id
    if isinstance(error, ApiUnreachableError):
        # The client's own request timeout surfaces as an unreachable host with this code; the API was reached,
        # so the message says the upload ran out of time rather than that the API could not be reached.
        if error.network_code == ABORT_TIMEOUT_CODE:
            return UploadTransportError(
                _upload_timeout_message(filename, error.timeout_seconds), filename=filename, reason=UploadTransportReason.TIMEOUT, cause=error
            )
        msg = f'Upload of "{filename}" could not reach the Pipelex API ({error.network_code or "unreachable"}).'
        return UploadTransportError(msg, filename=filename, reason=UploadTransportReason.UNREACHABLE, cause=error)
    if 200 <= error.status < 300:
        # A 2xx the client could not read: storage may hold the file, but under no reference the SDK
        # can return.
        msg = (
            f'Upload of "{filename}" was answered ({error.status}) with a body the SDK could not read, '
            "so whether and where the file was stored is unknown."
        )
        return UploadTransportError(msg, status=error.status, filename=filename, reason=UploadTransportReason.UNEXPECTED, cause=error)
    # A test file refused for what it claims, its role or its method, before the status alone is read as a
    # refused credential or a deployment without upload.
    refusal = _test_file_refusal_of(error, method_id)
    if refusal is not None:
        return TestFileRefusedError(
            _test_file_refusal_message(refusal, error, filename, claimed=claimed),
            status=error.status,
            reason=refusal,
            filename=filename,
            method_id=method_id,
            cause=error,
        )
    if _refuses_workspace(error, claimed.workspace_id):
        detail = _without_final_period(error.problem.detail)
        return UploadAuthenticationError(
            f'Upload of "{filename}" to the workspace "{claimed.workspace_id}" was refused ({error.status}): {detail}.',
            status=error.status,
            filename=filename,
            cause=error,
        )
    match error.status:
        case 413:
            detail = _answered_detail(error) or "asset exceeds the service size limit"
            return RejectedAssetError(
                f'The server rejected "{filename}": {detail}.',
                filename=filename,
                status=error.status,
                reason=RejectedAssetReason.TOO_LARGE,
                problem=error.problem,
            )
        case 401 | 403:
            return UploadAuthenticationError(
                f'Upload of "{filename}" was not authorized ({error.status}). Check the configured Pipelex API key.',
                status=error.status,
                filename=filename,
                cause=error,
            )
        case 404:
            return UnsupportedUploadCapabilityError(
                "The configured Pipelex deployment does not support file upload (no /v1/upload/grant route). Upload is a hosted Pipelex capability.",
                filename=filename,
            )
        case _:
            detail = _answered_detail(error) or error.status_text
            reason = UploadTransportReason.SERVER_ERROR if error.status >= 500 else UploadTransportReason.UNEXPECTED
            return UploadTransportError(
                f'Upload of "{filename}" failed ({error.status}): {detail}.', status=error.status, filename=filename, reason=reason, cause=error
            )


async def upload_file(
    client: _UploadClient,
    source: UploadSource,
    *,
    filename: str | None = None,
    content_type: str | None = None,
    kind: UploadKind | None = None,
    method_id: str | None = None,
    workspace_id: str | None = None,
) -> UploadRecord:
    """Upload one local asset and return its `UploadRecord`.

    `source` is a filesystem path (`str`/`Path`) or raw `bytes`. `kind` and `method_id` say what the
    upload is recorded as, `uploaded` when no kind is given, and a `test` file names the method it is
    for by its bare catalog id; `workspace_id` says which workspace it goes to, the organization's Default one
    when `None`, on a platform release that takes it (`UploadGrantInput.workspace_id`). They are checked before the
    asset is read (`checked_upload_kind`) and sent only when given.

    The file is described by its name, its size and the SHA-256 of its bytes, and `POST /v1/upload/grant`
    answers either that the organization already holds those bytes, and nothing is sent, or a presigned,
    create-only `PUT`, which `upload_with_grant` sends the raw bytes in, straight to storage, under a time
    limit that grows with the file (`upload_timeout_seconds`). Neither the API nor its gateway carries the bytes.

    The grant request's failures map onto the semantic input-preparation errors: a `413` is a rejected asset,
    a test file refused for its role or its method a `TestFileRefusedError`, a workspace the caller may not upload to
    an auth failure naming it, any other `401`/`403` an auth
    failure, any other `404` an unsupported upload capability, an unreachable host or the client's own time
    limit a transport failure, and a `2xx` answer the client could not read an `unexpected` transport failure.
    The auth failure's problem is `auth.missing_credential` when the client holds no API key, so sent none, and
    `auth.invalid_credential` when it sent one. Storage's refusals and failures are `upload_with_grant`'s, whose
    messages name storage, never the API.

    Raises:
        InputPreparationError: A `kind`, `method_id` or `workspace_id` the upload route would refuse, before the
            asset is read; or one of the subclasses above.
    """
    claimed = checked_upload_kind(kind=kind, method_id=method_id, workspace_id=workspace_id, refusal="Cannot upload")
    # Offload the (possibly large) synchronous file read and its hash off the event loop: `read_bytes` and
    # `hashlib` both release the GIL on a large buffer, so other coroutines run meanwhile.
    data, resolved_name, resolved_type = await asyncio.to_thread(_to_asset_bytes, source, filename, content_type)
    sha256 = await asyncio.to_thread(_sha256_hex, data)
    # A cancellation that landed once the bytes were read, while they were hashed, stops here, before the grant
    # request, rather than at the request's own first wait: nothing is uploaded once the caller has stopped.
    await asyncio.sleep(0)
    grant_input = UploadGrantInput(
        filename=resolved_name,
        size=len(data),
        sha256=sha256,
        content_type=resolved_type,
        kind=claimed.kind,
        method_id=claimed.method_id,
        workspace_id=claimed.workspace_id,
    )
    try:
        grant = await client.request_upload_grant(grant_input)
    except (ApiResponseError, ApiUnreachableError) as exc:
        raise _map_upload_error(exc, resolved_name, claimed=claimed) from exc
    # Storage's own refusals and failures are raised by the sender, naming storage rather than the API.
    granted = await upload_with_grant(grant, data, label=resolved_name)
    return UploadRecord(uri=granted.uri, filename=resolved_name, content_type=resolved_type, size=len(data))


def _sha256_hex(data: bytes) -> str:
    """The SHA-256 of `data` in lowercase hexadecimal, as the grant route takes it."""
    return hashlib.sha256(data).hexdigest()
