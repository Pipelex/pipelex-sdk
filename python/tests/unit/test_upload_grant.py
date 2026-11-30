"""`upload_with_grant` — the file's bytes go straight to storage in the grant's presigned `PUT`.

Storage is an `httpx.MockTransport` injected at the one seam the module opens for it (`_new_storage_client`), so
every test sees exactly the request that would leave: its URL, its headers, its body. Ports the cases of
`pipelex-sdk-js/tests/upload-grant.test.ts` that apply to a client holding the bytes.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from pydantic import ValidationError
from typing_extensions import override

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import (
    InputPreparationError,
    RejectedAssetError,
    RejectedAssetReason,
    UploadTransportError,
    UploadTransportReason,
)
from pipelex_sdk.product_models import UploadGrant
from pipelex_sdk.upload_grant import upload_with_grant

if TYPE_CHECKING:
    from pytest_mock import MockerFixture

_BASE_URL = "http://localhost:8081"
_DATA = b"%PDF-1.4 a scan\n"
_SHA256 = hashlib.sha256(_DATA).hexdigest()
_SIGNATURE = "X-Amz-Signature=deadbeefcafe"
_TARGET = f"https://pipelex-app-dev.s3-accelerate.amazonaws.com/org_1/assets/{_SHA256}.pdf?X-Amz-Expires=300&{_SIGNATURE}"
_SIGNED_HEADERS = {
    "If-None-Match": "*",
    "Content-Type": "application/pdf",
    "x-amz-checksum-sha256": "n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=",
    "x-amz-meta-original-filename": "scan.pdf",
}
_URI = f"pipelex-storage://org_1/assets/{_SHA256}.pdf"

_Handler = Callable[[httpx.Request], Awaitable[httpx.Response]]


def _grant(**overrides: Any) -> UploadGrant:
    fields: dict[str, Any] = {
        "uri": _URI,
        "file_id": "fl_1",
        "stored": False,
        "url": _TARGET,
        "headers": dict(_SIGNED_HEADERS),
        "expires_at": "2026-11-30T10:05:00Z",
        "max_bytes": 52_428_800,
    }
    fields.update(overrides)
    return UploadGrant.model_validate(fields)


def _s3_error(status: int, code: str, message: str) -> httpx.Response:
    echoed = f"<StringToSign>{_SIGNATURE}</StringToSign>"
    body = f'<?xml version="1.0" encoding="UTF-8"?><Error><Code>{code}</Code><Message>{message}</Message>{echoed}</Error>'
    return httpx.Response(status, content=body.encode(), headers={"content-type": "application/xml"})


class _StallingBody(httpx.AsyncByteStream):
    """A body that sends its first part, then never ends."""

    def __init__(self, first_part: bytes) -> None:
        self.first_part = first_part

    @override
    async def __aiter__(self) -> AsyncIterator[bytes]:
        yield self.first_part
        await asyncio.sleep(60)


class _Storage:
    """Storage, answering each `PUT` from a queue, recording each request and the limit the client was opened with."""

    def __init__(self, answers: list[httpx.Response | type[httpx.TransportError] | _Handler]) -> None:
        self.answers = answers
        self.requests: list[httpx.Request] = []
        self.bodies: list[bytes] = []
        self.client_timeouts: list[float] = []

    async def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        self.bodies.append(await request.aread())
        answer = self.answers.pop(0)
        if isinstance(answer, httpx.Response):
            return answer
        if isinstance(answer, type):
            msg = f"simulated {answer.__name__}"
            raise answer(msg, request=request)
        return await answer(request)

    def factory(self, timeout_seconds: float) -> httpx.AsyncClient:
        self.client_timeouts.append(timeout_seconds)
        return httpx.AsyncClient(transport=httpx.MockTransport(self.handle), timeout=httpx.Timeout(timeout_seconds), follow_redirects=False)


@pytest.fixture
def no_pause(mocker: MockerFixture) -> None:
    """The pauses between attempts after a conflict, taken at once."""
    real_sleep = asyncio.sleep

    async def _instant(_delay: float) -> None:
        await real_sleep(0)

    mocker.patch("pipelex_sdk.upload_grant.asyncio.sleep", side_effect=_instant)


def _storage(mocker: MockerFixture, *answers: httpx.Response | type[httpx.TransportError] | _Handler) -> _Storage:
    storage = _Storage(list(answers))
    mocker.patch("pipelex_sdk.upload_grant._new_storage_client", side_effect=storage.factory)
    return storage


class TestUploadWithGrant:
    def test_a_stored_grant_sends_nothing(self, mocker: MockerFixture) -> None:
        storage = _storage(mocker)
        granted = asyncio.run(upload_with_grant(_grant(stored=True, url=None, headers=None), _DATA, label="scan.pdf"))
        assert (granted.uri, granted.file_id) == (_URI, "fl_1")
        assert storage.requests == []
        assert storage.client_timeouts == []

    def test_puts_the_raw_bytes_with_exactly_the_signed_headers(self, mocker: MockerFixture) -> None:
        storage = _storage(mocker, httpx.Response(200))
        granted = asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        assert (granted.uri, granted.file_id) == (_URI, "fl_1")
        [request] = storage.requests
        assert request.method == "PUT"
        assert str(request.url) == _TARGET
        assert storage.bodies == [_DATA]
        sent = {name.lower(): value for name, value in request.headers.items()}
        expected = {name.lower(): value for name, value in _SIGNED_HEADERS.items()}
        assert sent == {**expected, "host": "pipelex-app-dev.s3-accelerate.amazonaws.com", "content-length": str(len(_DATA))}

    def test_the_default_limit_grows_with_the_file(self, mocker: MockerFixture) -> None:
        storage = _storage(mocker, httpx.Response(200))
        data = bytes(5 * 32 * 1024 + 1)
        asyncio.run(upload_with_grant(_grant(), data, label="scan.pdf"))
        assert storage.client_timeouts == [66.0]

    def test_a_given_limit_replaces_the_default(self, mocker: MockerFixture) -> None:
        storage = _storage(mocker, httpx.Response(200))
        asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf", timeout_seconds=7.5))
        assert storage.client_timeouts == [7.5]

    @pytest.mark.parametrize("timeout_seconds", [0.0, -1.0, float("inf"), float("nan")])
    def test_a_limit_no_timer_honours_is_refused_before_anything_is_sent(self, mocker: MockerFixture, timeout_seconds: float) -> None:
        storage = _storage(mocker)
        with pytest.raises(InputPreparationError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf", timeout_seconds=timeout_seconds))
        assert exc_info.value.problem.code == "client.argument_invalid"
        assert storage.requests == []

    def test_a_412_on_a_grant_that_names_its_bytes_is_the_file_already_stored(self, mocker: MockerFixture) -> None:
        _storage(mocker, _s3_error(412, "PreconditionFailed", "At least one of the pre-conditions you specified did not hold"))
        granted = asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        assert granted.uri == _URI

    def test_a_412_on_a_grant_that_names_no_bytes_is_a_used_grant(self, mocker: MockerFixture) -> None:
        headers = {name: value for name, value in _SIGNED_HEADERS.items() if name != "x-amz-checksum-sha256"}
        _storage(mocker, _s3_error(412, "PreconditionFailed", "At least one of the pre-conditions you specified did not hold"))
        with pytest.raises(RejectedAssetError) as exc_info:
            asyncio.run(upload_with_grant(_grant(headers=headers), _DATA, label="scan.pdf"))
        assert exc_info.value.reason == RejectedAssetReason.GRANT_USED
        assert exc_info.value.status == 412

    def test_a_conflict_is_retried_until_storage_takes_the_file(self, mocker: MockerFixture, no_pause: None) -> None:
        conflict = _s3_error(409, "ConditionalRequestConflict", "A conflicting conditional operation is in progress.")
        storage = _storage(mocker, conflict, _s3_error(409, "ConditionalRequestConflict", "again"), httpx.Response(200))
        granted = asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        assert granted.uri == _URI
        assert len(storage.requests) == 3

    def test_a_conflict_on_every_attempt_is_a_conflict(self, mocker: MockerFixture, no_pause: None) -> None:
        conflicts = [_s3_error(409, "ConditionalRequestConflict", "in progress") for _ in range(5)]
        storage = _storage(mocker, *conflicts)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        assert exc_info.value.reason == UploadTransportReason.CONFLICT
        assert "on each of its 5 attempts" in str(exc_info.value)
        assert len(storage.requests) == 5

    @pytest.mark.parametrize(
        ("answer", "reason"),
        [
            pytest.param(_s3_error(403, "SignatureDoesNotMatch", "The signature does not match."), RejectedAssetReason.SIGNATURE_MISMATCH, id="sig"),
            pytest.param(_s3_error(400, "BadDigest", "The SHA256 you specified did not match."), RejectedAssetReason.STORE_REFUSED, id="digest"),
            pytest.param(_s3_error(403, "AccessDenied", "Request has expired"), RejectedAssetReason.GRANT_EXPIRED, id="expired"),
            pytest.param(
                _s3_error(403, "AccessDenied", "There were headers present in the request which were not signed"),
                RejectedAssetReason.UNSIGNED_HEADER,
                id="unsigned",
            ),
            pytest.param(_s3_error(400, "InvalidRequest", "Something else."), RejectedAssetReason.STORE_REFUSED, id="other"),
        ],
    )
    def test_storage_s_refusals_are_rejected_assets(self, mocker: MockerFixture, answer: httpx.Response, reason: RejectedAssetReason) -> None:
        _storage(mocker, answer)
        with pytest.raises(RejectedAssetError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        assert exc_info.value.reason == reason
        assert exc_info.value.status == answer.status_code
        assert str(exc_info.value).startswith('Storage refused the upload of "scan.pdf"')
        assert _SIGNATURE not in str(exc_info.value)

    @pytest.mark.parametrize(
        ("answer", "reason"),
        [
            pytest.param(
                _s3_error(400, "RequestTimeout", "Your socket connection to the server was not read from."),
                UploadTransportReason.STORAGE_TIMEOUT,
                id="storage-timeout",
            ),
            pytest.param(_s3_error(503, "SlowDown", "Reduce your request rate."), UploadTransportReason.SERVER_ERROR, id="503"),
            pytest.param(
                _s3_error(501, "NotImplemented", "A header you provided implies functionality that is not implemented."),
                UploadTransportReason.SERVER_ERROR,
                id="501",
            ),
            pytest.param(_s3_error(429, "TooManyRequests", "Slow down."), UploadTransportReason.UNEXPECTED, id="429"),
            pytest.param(httpx.Response(307, headers={"location": "https://elsewhere.example/"}), UploadTransportReason.REDIRECTED, id="redirect"),
        ],
    )
    def test_storage_s_failures_are_transport_failures(self, mocker: MockerFixture, answer: httpx.Response, reason: UploadTransportReason) -> None:
        _storage(mocker, answer)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        assert exc_info.value.reason == reason
        assert exc_info.value.status == answer.status_code
        assert _SIGNATURE not in str(exc_info.value)

    @pytest.mark.parametrize("failure", [httpx.ConnectError, httpx.ReadTimeout])
    def test_a_failed_attempt_s_error_holds_no_httpx_error_and_so_no_grant_url(
        self, mocker: MockerFixture, failure: type[httpx.TransportError]
    ) -> None:
        """Httpx's error holds the request, whose URL is the grant's credential: no chained context may carry it."""
        _storage(mocker, failure)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        assert exc_info.value.__context__ is None
        assert exc_info.value.__cause__ is None

    def test_storage_unreachable_names_storage_and_never_the_grant_s_url(self, mocker: MockerFixture) -> None:
        _storage(mocker, httpx.ConnectError)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf"))
        error = exc_info.value
        assert error.reason == UploadTransportReason.UNREACHABLE
        assert str(error).startswith(
            'Upload of "scan.pdf" could not reach storage at https://pipelex-app-dev.s3-accelerate.amazonaws.com (ConnectError).'
        )
        assert "Pipelex API" not in str(error)
        assert _SIGNATURE not in str(error)
        assert error.__cause__ is None
        assert error.problem.code == "client.unreachable"

    def test_the_limit_running_out_is_a_timeout_naming_the_seconds_allowed(self, mocker: MockerFixture) -> None:
        async def _stall(_request: httpx.Request) -> httpx.Response:
            await asyncio.sleep(5)
            return httpx.Response(200)

        _storage(mocker, _stall)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf", timeout_seconds=0.05))
        error = exc_info.value
        assert error.reason == UploadTransportReason.TIMEOUT
        assert str(error).startswith('Upload of "scan.pdf" did not finish within the 0.05 s allowed')
        assert error.problem.code == "client.timeout"

    def test_the_limit_running_out_during_a_pause_settles_as_the_conflict(self, mocker: MockerFixture) -> None:
        _storage(mocker, _s3_error(409, "ConditionalRequestConflict", "in progress"))
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf", timeout_seconds=0.1))
        assert exc_info.value.reason == UploadTransportReason.CONFLICT
        assert "on its one attempt before the 0.1 s allowed ran out" in str(exc_info.value)

    def test_the_limit_running_out_in_a_later_pause_names_every_attempt_made(self, mocker: MockerFixture) -> None:
        real_sleep = asyncio.sleep
        pauses: list[float] = []

        async def _third_pause_outlasts_the_limit(delay: float) -> None:
            pauses.append(delay)
            await real_sleep(60 if len(pauses) == 3 else 0)

        mocker.patch("pipelex_sdk.upload_grant.asyncio.sleep", side_effect=_third_pause_outlasts_the_limit)
        conflict = _s3_error(409, "ConditionalRequestConflict", "in progress")
        storage = _storage(mocker, conflict, conflict, conflict)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf", timeout_seconds=0.2))
        assert len(storage.requests) == 3
        assert exc_info.value.reason == UploadTransportReason.CONFLICT
        assert "on each of its 3 attempts before the 0.2 s allowed ran out" in str(exc_info.value)

    def test_the_limit_running_out_while_an_error_body_arrives_settles_as_that_answer(self, mocker: MockerFixture) -> None:
        """Storage answered before the limit ran out, so its refusal stands, read from the part of the body that came."""
        first_part = b'<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Request has expired</Message>'
        _storage(mocker, httpx.Response(403, stream=_StallingBody(first_part), headers={"content-type": "application/xml"}))
        with pytest.raises(RejectedAssetError) as exc_info:
            asyncio.run(upload_with_grant(_grant(), _DATA, label="scan.pdf", timeout_seconds=0.2))
        assert exc_info.value.reason == RejectedAssetReason.GRANT_EXPIRED
        assert exc_info.value.status == 403
        assert exc_info.value.filename == "scan.pdf"

    @pytest.mark.parametrize(
        "url",
        [None, "ftp://storage.example/object", "https://user:secret@storage.example/object", "/relative/object", "not a url"],
    )
    def test_a_grant_whose_url_cannot_be_sent_is_refused_before_anything_is_sent(self, mocker: MockerFixture, url: str | None) -> None:
        storage = _storage(mocker)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_with_grant(_grant(url=url), _DATA, label="scan.pdf"))
        assert exc_info.value.reason == UploadTransportReason.INVALID_GRANT_URL
        assert "secret" not in str(exc_info.value)
        assert storage.requests == []

    def test_upload_file_sends_a_grant_s_bytes_to_storage_and_returns_the_record(self, mocker: MockerFixture) -> None:
        storage = _storage(mocker, httpx.Response(200))
        api_requests: list[httpx.Request] = []

        def _api(request: httpx.Request) -> httpx.Response:
            api_requests.append(request)
            return httpx.Response(200, json=_grant().model_dump(mode="json"), request=request)

        client = PipelexAPIClient(api_key="test-token", base_url=_BASE_URL)
        client.client = httpx.AsyncClient(transport=httpx.MockTransport(_api), headers={"Authorization": "Bearer test-token"})
        record = asyncio.run(client.upload_file(_DATA, filename="scan.pdf"))

        assert [request.url.path for request in api_requests] == ["/v1/upload/grant"]
        assert json.loads(api_requests[0].content) == {
            "filename": "scan.pdf",
            "size": len(_DATA),
            "sha256": _SHA256,
            "content_type": "application/pdf",
        }
        assert storage.bodies == [_DATA]
        # The API key never rides along to storage.
        assert "authorization" not in {name.lower() for name in storage.requests[0].headers}
        assert (record.uri, record.filename, record.content_type, record.size) == (_URI, "scan.pdf", "application/pdf", len(_DATA))

    @pytest.mark.parametrize("stored", ["true", 1, None])
    def test_a_stored_that_is_no_json_boolean_is_refused_rather_than_read_as_stored(self, stored: object) -> None:
        with pytest.raises(ValidationError):
            _grant(stored=stored)

    def test_the_grant_s_repr_keeps_its_credential_out(self) -> None:
        assert _SIGNATURE not in repr(_grant())
