"""`upload_with_grant` — the sender of an upload grant (`PipelexAPIClient.request_upload_grant`,
`POST /v1/upload/grant`): the file's raw bytes go straight to storage in a presigned, create-only `PUT`, unless the
grant says the organization already holds them. Python counterpart of `@pipelex/sdk`'s `uploadWithGrant`, with the
same answers, reasons and words. `upload_file` and `prepare_inputs` upload every file this way. See
`docs/input-preparation.md`.

Also the one source of an upload's time limit (`upload_timeout_seconds`), which grows with the bytes it sends: the
`PUT` here, and the raw base64 `POST /v1/upload` the client still offers.

The grant is a bearer capability: nothing here logs it, and no error this raises carries its URL, storage's error
body or an httpx error that could hold either.
"""

from __future__ import annotations

import asyncio
import math
import re
from html import unescape
from typing import NamedTuple
from urllib.parse import urlsplit

import httpx
from mthds.protocol.problem.client_problems import make_client_problem
from mthds.protocol.problem.registry import CoreCode
from pydantic import Field
from pydantic.dataclasses import dataclass

from pipelex_sdk.errors import (
    InputPreparationError,
    RejectedAssetError,
    RejectedAssetReason,
    UploadTransportError,
    UploadTransportReason,
    argument_invalid_problem,
)
from pipelex_sdk.product_models import GrantedUpload, UploadGrant

# An upload's time limit: a minute to open the exchange and hear back, plus one second for every started 32 KiB
# it sends, which carries the file over a link as slow as 256 kbit/s, 1660 s for a 50 MiB file. Links to the API's
# region have been measured at 50 to 70 KB/s, where the 30-second poll budget an upload once had cut off any file
# above about 2 MB and reported a healthy API as unreachable. Mirrors `@pipelex/sdk`'s `uploadTimeoutMs`.
UPLOAD_TIMEOUT_BASE_SECONDS = 60.0
UPLOAD_TIMEOUT_BYTES_PER_SECOND = 32 * 1024

# How much of storage's error body is read. S3 writes `<Code>` and `<Message>` first, and the longest document this
# meets, a signature mismatch echoing the canonical request, runs to a few kilobytes after them.
_ERROR_BODY_MAX_BYTES = 16 * 1024

# The pauses before each new `PUT` after storage's `409 ConditionalRequestConflict`, which says another write of the
# key was in flight and documents a retry: four more attempts, within the call's one time limit.
_CONFLICT_RETRY_DELAYS_SECONDS: tuple[float, ...] = (0.25, 0.5, 1.0, 2.0)

# The signed header that holds the body to the SHA-256 the grant was requested with.
_CHECKSUM_HEADER = "x-amz-checksum-sha256"


def upload_timeout_seconds(sent_bytes: int) -> float:
    """The time limit of an upload sending `sent_bytes`: a minute plus one second for every started 32 KiB.

    Args:
        sent_bytes: What the request carries: the file itself in a grant's `PUT`, its base64 text in `POST /v1/upload`.

    Returns:
        The limit in seconds, never below the minute.
    """
    return UPLOAD_TIMEOUT_BASE_SECONDS + math.ceil(sent_bytes / UPLOAD_TIMEOUT_BYTES_PER_SECOND)


def _new_storage_client(timeout_seconds: float) -> httpx.AsyncClient:
    """The httpx client the file goes to storage with: our own, never the API client's.

    It carries no credential of ours (the grant's authorization is in its query string, and nothing must ride along
    to storage), refuses redirects rather than following them, since a presigned URL signs its host, and bounds every
    stalled connect, read and write at the call's limit. The seam the unit tests replace with a mock transport.
    """
    return httpx.AsyncClient(timeout=httpx.Timeout(timeout_seconds), follow_redirects=False)


class _StorageRefusal(NamedTuple):
    """Storage's own error, read off the S3 XML body; either field is `None` on another body."""

    code: str | None
    message: str | None


class _Answer(NamedTuple):
    """Storage's answer to one `PUT` that is no success: its status, its reason phrase and the start of its body."""

    status: int
    reason_phrase: str
    refusal: _StorageRefusal


@dataclass
class _Exchange:
    """How far the exchange with storage got, kept up to date in place so that a time limit running out mid-read
    settles as storage's last word.

    `attempts` counts the `PUT`s sent. `status`, `reason_phrase` and `received` describe the answer to the current
    one that is no success, from the moment its status arrives, `received` holding as much of its body as came in;
    `status` is `None` while no such answer stands.
    """

    attempts: int = 0
    status: int | None = None
    reason_phrase: str = ""
    received: list[bytes] = Field(default_factory=list[bytes])

    def begin_attempt(self) -> None:
        self.attempts += 1
        self.status = None
        self.reason_phrase = ""
        self.received.clear()

    def answer(self) -> _Answer | None:
        if self.status is None:
            return None
        return _Answer(status=self.status, reason_phrase=self.reason_phrase, refusal=_parse_storage_error(_body_text(self.received)))


def _body_text(chunks: list[bytes]) -> str:
    """The text of the body chunks read so far, a split or invalid UTF-8 sequence read as U+FFFD."""
    return b"".join(chunks).decode("utf-8", errors="replace")


async def upload_with_grant(grant: UploadGrant, data: bytes, *, label: str, timeout_seconds: float | None = None) -> GrantedUpload:
    """Store a file with an upload grant, and return the reference it now carries.

    **A grant that says `stored: true` sends nothing**: the organization already holds these bytes, so the call
    returns the grant's `uri` and `file_id` at once. Otherwise `data` goes to the grant's `url` as the raw body of a
    `PUT`, with the grant's signed headers exactly and no other but the ones httpx derives from the request (`Host`,
    `Content-Length`); the grant signed the length, so `data` must be exactly the size it was requested for, and
    when it was requested with the file's SHA-256, storage holds the body to it.

    Two answers from storage are no failure. A `412` refuses the create-only `PUT` because the object exists: when
    the grant names the file by its bytes (it signs `x-amz-checksum-sha256`), that object can only hold those bytes,
    so the call succeeds as for a stored grant. A `409 ConditionalRequestConflict` says another write of the object
    was in flight, so the `PUT` is sent again after a short pause, a few times at most.

    The whole exchange runs under one time limit, the pauses after a conflict included: `timeout_seconds` when
    given, else `upload_timeout_seconds` of the file's size. When it runs out while storage's error body is
    arriving, or during the pause after a conflict, storage has already answered, and the call settles as that
    answer.

    Args:
        grant: The grant `request_upload_grant` answered, passed on unchanged.
        data: The file's bytes, exactly the ones the grant was requested for.
        label: The file's name, which every message names.
        timeout_seconds: The time limit on the whole exchange with storage, replacing the default.

    Returns:
        The grant's `uri`, which now names the stored file, and its `file_id`.

    Raises:
        InputPreparationError: `timeout_seconds` is not a positive, finite number; nothing was sent.
        RejectedAssetError: Storage refused the file: a used grant (`grant_used`), a size, type or metadata other
            than the ones signed (`signature_mismatch`), an expired grant (`grant_expired`), a header the grant did
            not sign (`unsigned_header`), or any other `4xx` but a `408` or a `429` (`store_refused`), a
            `400 BadDigest` for bytes other than the ones hashed among them.
        UploadTransportError: The time limit ran out (`timeout`, `client.timeout`), storage could not be reached
            (`unreachable`, `client.unreachable`), a `5xx` (`server_error`), storage timed out waiting for the body
            (`storage_timeout`), another write stayed in flight on every attempt (`conflict`), storage timed out or
            throttled the request (`unexpected`, a `408` or a `429`), storage redirected the write (`redirected`), or
            the grant's `url` is not an absolute `http(s)` URL free of user info (`invalid_grant_url`).
    """
    if timeout_seconds is not None and not (math.isfinite(timeout_seconds) and timeout_seconds > 0):
        msg = f'"timeout_seconds" must be a positive, finite number, got {timeout_seconds!r}.'
        raise InputPreparationError(msg, problem=argument_invalid_problem(argument="timeout_seconds", reason="not_positive"))
    # The organization already holds the bytes: the grant is the whole answer.
    if grant.stored:
        return _granted(grant)
    url, origin = _storage_target(grant, label)
    limit_seconds = timeout_seconds if timeout_seconds is not None else upload_timeout_seconds(len(data))
    # What storage last answered, while the call holds it: a time limit running out then settles as that answer.
    exchange = _Exchange()
    storage_client = _new_storage_client(limit_seconds)
    try:
        async with asyncio.timeout(limit_seconds):
            return await _put_until_settled(
                storage_client, grant=grant, data=data, url=url, origin=origin, label=label, limit_seconds=limit_seconds, exchange=exchange
            )
    except TimeoutError:
        answered = exchange.answer()
        if answered is not None:
            raise _answer_error(label, grant, answered, attempts=exchange.attempts, limit_seconds=limit_seconds, timed_out=True) from None
        raise _timeout_error(label, limit_seconds, grant) from None
    finally:
        await storage_client.aclose()


async def _put_until_settled(
    storage_client: httpx.AsyncClient,
    *,
    grant: UploadGrant,
    data: bytes,
    url: str,
    origin: str,
    label: str,
    limit_seconds: float,
    exchange: _Exchange,
) -> GrantedUpload:
    """Send the `PUT`, again after a conflict, until storage settles it; see `upload_with_grant`.

    `exchange` holds each answer that is no success from the moment its status arrives, its body filling in as it
    is read, and is reset before each new attempt, so that the caller's time limit, running out, settles as
    storage's last word only while that word stands.
    """
    while True:
        exchange.begin_attempt()
        sent = await _send_put(storage_client, grant=grant, data=data, url=url, origin=origin, label=label, limit_seconds=limit_seconds)
        if isinstance(sent, UploadTransportError):
            # Raised outside the handler that built it, so its `__context__` holds no httpx error, whose request
            # carries the grant's URL, its credential.
            raise sent
        response = sent
        try:
            status = response.status_code
            if 200 <= status < 300 or (status == 412 and _names_its_bytes(grant)):
                return _granted(grant)
            if 300 <= status < 400:
                msg = (
                    f'Upload of "{label}" was redirected by storage, and the redirect was refused: a presigned upload is '
                    "valid only at the URL it was signed for."
                )
                raise UploadTransportError(msg, status=status, filename=label, reason=UploadTransportReason.REDIRECTED)
            # The status stands from here: a time limit running out while the body arrives settles as this answer.
            exchange.status = status
            exchange.reason_phrase = response.reason_phrase
            await _read_error_prefix(response, into=exchange.received)
        finally:
            await response.aclose()
        answer = _Answer(status=status, reason_phrase=response.reason_phrase, refusal=_parse_storage_error(_body_text(exchange.received)))
        retries_done = exchange.attempts - 1
        if status == 409 and answer.refusal.code == "ConditionalRequestConflict" and retries_done < len(_CONFLICT_RETRY_DELAYS_SECONDS):
            await asyncio.sleep(_CONFLICT_RETRY_DELAYS_SECONDS[retries_done])
            continue
        raise _answer_error(label, grant, answer, attempts=exchange.attempts, limit_seconds=limit_seconds, timed_out=False)


async def _send_put(
    storage_client: httpx.AsyncClient,
    *,
    grant: UploadGrant,
    data: bytes,
    url: str,
    origin: str,
    label: str,
    limit_seconds: float,
) -> httpx.Response | UploadTransportError:
    """Send one `PUT` and answer storage's response, or the error the attempt met, returned rather than raised so
    that the caller raises it with no httpx error in its `__context__`: that error holds the request, whose URL is the
    grant's credential.
    """
    try:
        # A request built outside the client carries exactly the grant's headers (httpx adds only `Host` and
        # `Content-Length`), where `client.put` would merge the client's defaults in.
        request = httpx.Request("PUT", url, content=data, headers=grant.headers or {})
        return await storage_client.send(request, stream=True)
    except httpx.TimeoutException:
        # httpx's own stall bound equals the call's limit, which then ran out as surely as the overall one.
        return _timeout_error(label, limit_seconds, grant)
    except (httpx.InvalidURL, httpx.UnsupportedProtocol):
        return _invalid_grant_url_error(label)
    except httpx.TransportError as exc:
        # Only the class name travels: httpx's error holds the request, whose URL is the grant's credential.
        msg = (
            f'Upload of "{label}" could not reach storage at {origin} ({type(exc).__name__}). If the connection failed '
            f"after the file went out, storage may have stored it anyway. {_same_grant_retry(grant)}"
        )
        return UploadTransportError(
            msg,
            filename=label,
            reason=UploadTransportReason.UNREACHABLE,
            problem=make_client_problem(CoreCode.CLIENT_UNREACHABLE, params={"base_url": origin}),
        )


async def _read_error_prefix(response: httpx.Response, *, into: list[bytes]) -> None:
    """Read the first `_ERROR_BODY_MAX_BYTES` of storage's error body into `into`, chunk by chunk, so whatever arrived
    before the body ended, failed, reached the cap or was cancelled stands, since even a partial body may carry S3's
    code.
    """
    held = 0
    try:
        async for chunk in response.aiter_bytes():
            kept = chunk[: _ERROR_BODY_MAX_BYTES - held]
            into.append(kept)
            held += len(kept)
            if held >= _ERROR_BODY_MAX_BYTES:
                break
    except httpx.HTTPError:
        # The body failed mid-stream: what arrived stands.
        pass


def _answer_error(
    label: str, grant: UploadGrant, answer: _Answer, *, attempts: int, limit_seconds: float, timed_out: bool
) -> RejectedAssetError | UploadTransportError:
    """The error of storage's answer that is no success, as `@pipelex/sdk`'s `uploadWithGrant` reads it."""
    status = answer.status
    refusal = answer.refusal
    described = _describe_status(answer)
    if status == 400 and refusal.code == "RequestTimeout":
        msg = (
            f'Upload of "{label}" timed out at storage ({described}): storage stopped waiting for the file\'s bytes and '
            f"wrote nothing. Retry with the same grant{_before_expiry(grant)}, or with a new one."
        )
        return UploadTransportError(msg, status=status, filename=label, reason=UploadTransportReason.STORAGE_TIMEOUT)
    if status == 409 and refusal.code == "ConditionalRequestConflict":
        tries = "on its one attempt" if attempts == 1 else f"on each of its {attempts} attempts"
        ran_out = f" before the {_format_seconds(limit_seconds)} s allowed ran out" if timed_out else ""
        msg = (
            f'Upload of "{label}" met another write of the same object still in progress at storage ({described}) '
            f"{tries}{ran_out}, so whether the file was stored is unknown. {_same_grant_retry(grant)}"
        )
        return UploadTransportError(msg, status=status, filename=label, reason=UploadTransportReason.CONFLICT)
    # A 408 or a 429 refuses the request for its timing, never the file.
    if 400 <= status < 500 and status not in {408, 429}:
        reason, advice = _classify_refusal(status, refusal, grant)
        return RejectedAssetError(f'Storage refused the upload of "{label}" ({described}): {advice}', label, status, reason=reason)
    failure = f'Upload of "{label}" failed at storage ({described})'
    if refusal.message:
        failure = f"{failure}: {refusal.message.rstrip().removesuffix('.')}"
    if status == 501:
        msg = (
            f"{failure}. Storage does not implement the request it was sent, so it stored nothing, and sending the file "
            "again will meet the same answer."
        )
        return UploadTransportError(msg, status=status, filename=label, reason=UploadTransportReason.SERVER_ERROR)
    if status in {408, 429}:
        verb = "throttled" if status == 429 else "timed out"
        msg = f"{failure}. Storage {verb} the request rather than refusing the file, so a later attempt can succeed. {_same_grant_retry(grant)}"
        return UploadTransportError(msg, status=status, filename=label, reason=UploadTransportReason.UNEXPECTED)
    transport_reason = UploadTransportReason.SERVER_ERROR if status >= 500 else UploadTransportReason.UNEXPECTED
    msg = f"{failure}. Whether the file was stored is unknown. {_same_grant_retry(grant)}"
    return UploadTransportError(msg, status=status, filename=label, reason=transport_reason)


def _classify_refusal(status: int, refusal: _StorageRefusal, grant: UploadGrant) -> tuple[RejectedAssetReason, str]:
    """What a `4xx` from storage, a `408` and a `429` aside, means for the caller: the reason it branches on, and
    words it can act on. An expired grant and an unsigned header both answer `403 AccessDenied`, so only S3's
    message tells them apart.
    """
    if status == 412:
        advice = (
            "this grant was already used. A grant that does not name the file by its bytes writes one object, once. If an "
            "earlier attempt with it failed at storage, that attempt may have stored the file under the grant's URI; "
            "otherwise request a new grant."
        )
        return RejectedAssetReason.GRANT_USED, advice
    if refusal.code == "BadDigest":
        advice = (
            "the file's bytes differ from the ones whose SHA-256 the grant was requested with. Send exactly the file the "
            "grant was requested for, or describe the file again and request a new grant."
        )
        return RejectedAssetReason.STORE_REFUSED, advice
    if refusal.code == "SignatureDoesNotMatch":
        advice = (
            "the file's size, content type or metadata differ from what the grant signed. Send exactly the file the grant "
            "was requested for, with the grant's headers unchanged."
        )
        return RejectedAssetReason.SIGNATURE_MISMATCH, advice
    if refusal.message and re.search(r"expired", refusal.message, re.IGNORECASE):
        expired_at = f" at {grant.expires_at}" if grant.expires_at else ""
        return RejectedAssetReason.GRANT_EXPIRED, f"the grant expired{expired_at}. Request a new grant."
    if refusal.message and re.search(r"not signed", refusal.message, re.IGNORECASE):
        advice = "the request carried a header the grant did not sign. Send the grant's headers and no other storage header."
        return RejectedAssetReason.UNSIGNED_HEADER, advice
    return RejectedAssetReason.STORE_REFUSED, refusal.message or "request a new grant, or check the file against the one it was requested for."


def _granted(grant: UploadGrant) -> GrantedUpload:
    return GrantedUpload(uri=grant.uri, file_id=grant.file_id)


def _names_its_bytes(grant: UploadGrant) -> bool:
    """Whether the grant names its object by the file's bytes: it signs the SHA-256 they were described with, which
    the platform signs on every grant asked for with a hash and on no other. The key's shape is never read.
    """
    return any(name.lower() == _CHECKSUM_HEADER for name in grant.headers or {})


def _storage_target(grant: UploadGrant, label: str) -> tuple[str, str]:
    """The grant's URL as given, and its origin, checked before anything is sent: only an absolute `http(s)` URL with
    no user info is sent, and the refusal names none of it.
    """
    if grant.url is None:
        raise _invalid_grant_url_error(label)
    try:
        parts = urlsplit(grant.url)
        hostname = parts.hostname
    except ValueError:
        raise _invalid_grant_url_error(label) from None
    if parts.scheme not in {"http", "https"} or not hostname or parts.username is not None or parts.password is not None:
        raise _invalid_grant_url_error(label)
    origin = f"{parts.scheme}://{parts.netloc}"
    return grant.url, origin


def _invalid_grant_url_error(label: str) -> UploadTransportError:
    msg = (
        f'Upload of "{label}" was not sent: the grant says the file is not stored yet, and its url is not an absolute '
        "http(s) URL free of user info, so it is not the one request_upload_grant returned. Pass the grant on unchanged."
    )
    return UploadTransportError(msg, filename=label, reason=UploadTransportReason.INVALID_GRANT_URL)


def _timeout_error(label: str, limit_seconds: float, grant: UploadGrant) -> UploadTransportError:
    msg = (
        f'Upload of "{label}" did not finish within the {_format_seconds(limit_seconds)} s allowed, so whether storage '
        f"stored the file is unknown. On a slow link, send it with upload_with_grant and a longer timeout_seconds. "
        f"{_same_grant_retry(grant)}"
    )
    return UploadTransportError(
        msg,
        filename=label,
        reason=UploadTransportReason.TIMEOUT,
        problem=make_client_problem(CoreCode.CLIENT_TIMEOUT, params={"seconds": limit_seconds}),
    )


def _same_grant_retry(grant: UploadGrant) -> str:
    """What to do when the upload may have been stored: the grant itself tells, on a retry."""
    if _names_its_bytes(grant):
        return (
            f"Retrying with the same grant{_before_expiry(grant)} stores the file or finds it already stored, and either "
            "way the grant's uri then names the file; calling upload_file again asks for a new grant, which finds the "
            "file if storage stored it."
        )
    return (
        f"Retrying with the same grant{_before_expiry(grant)} either stores the file or reports the grant as used, and "
        "then the grant's uri already names the file."
    )


def _before_expiry(grant: UploadGrant) -> str:
    return f" before it expires at {grant.expires_at}" if grant.expires_at else ""


def _format_seconds(seconds: float) -> str:
    return f"{round(seconds, 3):g}"


def _parse_storage_error(body: str) -> _StorageRefusal:
    """Read `<Code>` and `<Message>` off an S3 error document."""
    return _StorageRefusal(code=_xml_element_text(body, "Code"), message=_xml_element_text(body, "Message"))


def _xml_element_text(body: str, element: str) -> str | None:
    match = re.search(f"<{element}>([^<]*)</{element}>", body)
    if match is None or not match.group(1):
        return None
    return unescape(match.group(1))


def _describe_status(answer: _Answer) -> str:
    reason = answer.refusal.code or answer.reason_phrase
    return f"{answer.status} {reason}" if reason else str(answer.status)
