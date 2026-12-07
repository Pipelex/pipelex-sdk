"""`upload_file` — the single-asset upload convenience over an upload grant.
Pins accepted asset forms (path str/Path, bytes), the client-side record assembly
(uri/filename/content_type/size), the file's description (size and SHA-256), and the mapping
of the grant request's failures onto the semantic preparation errors.

Ports `pipelex-sdk-js/tests/upload.test.ts`. Uses a fake grant client double, answering that the
bytes are already stored, for the logic, plus one wiring test through the real `PipelexAPIClient`
with a mocked `_send`. The `PUT` to storage is `test_upload_grant.py`'s.
"""

import asyncio
import hashlib
import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from pytest_mock import MockerFixture

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import (
    ApiResponseError,
    ApiUnreachableError,
    InvalidLocalSourceError,
    RejectedAssetError,
    UnsupportedUploadCapabilityError,
    UploadAuthenticationError,
    UploadTransportError,
    UploadTransportReason,
)
from pipelex_sdk.product_models import UploadGrant, UploadGrantInput
from pipelex_sdk.upload import _to_asset_bytes, upload_file
from tests.unit.conftest import problem_document

_BASE_URL = "http://localhost:8081"


class _FakeUploadClient:
    """A fake grant client: records each grant request, answers that the bytes are already stored (or raises)."""

    def __init__(self, *, uri: str = "pipelex-storage://user/assets/abc.bin", error: Exception | None = None) -> None:
        self.calls: list[UploadGrantInput] = []
        self._uri = uri
        self._error = error

    async def request_upload_grant(self, grant_input: UploadGrantInput) -> UploadGrant:
        if self._error is not None:
            raise self._error
        self.calls.append(grant_input)
        return UploadGrant(uri=self._uri, stored=True, file_id="fl_1")


def _api_error(status: int, detail: str | None = None) -> ApiResponseError:
    """The `ApiResponseError` of an upload answer: a problem document saying `detail`, or an empty body, as an edge may give."""
    body = "" if detail is None else json.dumps(problem_document("runtime.unexpected", status, detail=detail))
    return ApiResponseError(f"HTTP {status}", api_url=f"{_BASE_URL}/v1/upload/grant", status=status, status_text="Error", response_body=body)


class TestUploadFile:
    def test_describes_bytes_by_size_and_sha256_and_returns_a_full_record(self) -> None:
        client = _FakeUploadClient()
        data = bytes([1, 2, 3, 4, 5])

        record = asyncio.run(upload_file(client, data, filename="blob.png", content_type="image/png"))

        assert len(client.calls) == 1
        assert client.calls[0].size == 5
        assert client.calls[0].sha256 == hashlib.sha256(data).hexdigest()
        assert client.calls[0].content_type == "image/png"
        assert record.uri == "pipelex-storage://user/assets/abc.bin"
        assert record.filename == "blob.png"
        assert record.content_type == "image/png"
        assert record.size == 5

    def test_reads_a_local_path_str_deriving_filename_and_mime(self, tmp_path: Path) -> None:
        client = _FakeUploadClient()
        path = tmp_path / "diagram.png"
        path.write_bytes(bytes([10, 20, 30]))

        record = asyncio.run(upload_file(client, str(path)))

        assert client.calls[0].filename == "diagram.png"
        assert client.calls[0].content_type == "image/png"
        assert record.size == 3

    def test_accepts_a_pathlib_path(self, tmp_path: Path) -> None:
        client = _FakeUploadClient()
        path = tmp_path / "report.pdf"
        path.write_bytes(bytes([1, 2]))

        record = asyncio.run(upload_file(client, path))

        assert client.calls[0].filename == "report.pdf"
        assert client.calls[0].content_type == "application/pdf"
        assert record.size == 2

    @pytest.mark.parametrize(
        ("filename", "content_type"),
        [
            ("interview.m4a", "audio/mp4"),
            ("interview.mp3", "audio/mpeg"),
            ("interview.wav", "audio/wav"),
            ("interview.ogg", "audio/ogg"),
            ("interview.opus", "audio/ogg"),
            ("interview.oga", "audio/ogg"),
            ("interview.flac", "audio/flac"),
            ("interview.aac", "audio/aac"),
            ("interview.aiff", "audio/aiff"),
            ("interview.caf", "audio/x-caf"),
            ("interview.webm", "audio/webm"),
            ("interview.weba", "audio/webm"),
            ("interview.mka", "audio/x-matroska"),
            ("interview.wma", "audio/x-ms-wma"),
            ("interview.amr", "audio/amr"),
            ("INTERVIEW.M4A", "audio/mp4"),
        ],
    )
    def test_sends_a_local_recording_under_the_runtimes_name_for_its_format(self, tmp_path: Path, filename: str, content_type: str) -> None:
        client = _FakeUploadClient()
        path = tmp_path / filename
        path.write_bytes(bytes([1, 2, 3]))

        record = asyncio.run(upload_file(client, path))

        assert client.calls[0].filename == filename
        assert client.calls[0].content_type == content_type
        assert record.content_type == content_type

    def test_missing_path_raises_invalid_local_source(self, tmp_path: Path) -> None:
        client = _FakeUploadClient()
        missing = tmp_path / "nope.png"
        with pytest.raises(InvalidLocalSourceError) as exc_info:
            asyncio.run(upload_file(client, missing))
        # The system's error code, as `@pipelex/sdk` names it.
        assert str(exc_info.value) == f'Local file cannot be read: "{missing}" (ENOENT).'
        assert exc_info.value.source == str(missing)

    def test_413_maps_to_rejected_asset(self) -> None:
        client = _FakeUploadClient(error=_api_error(413))
        with pytest.raises(RejectedAssetError) as exc_info:
            asyncio.run(upload_file(client, bytes([1]), filename="big.pdf"))
        assert exc_info.value.filename == "big.pdf"
        assert exc_info.value.status == 413
        assert str(exc_info.value) == 'The server rejected "big.pdf": asset exceeds the service size limit.'

    @pytest.mark.parametrize(
        ("status", "problem_code"),
        [
            pytest.param(401, "auth.missing_credential", id="a bare 401"),
            pytest.param(403, "auth.invalid_credential", id="a bare 403"),
        ],
    )
    def test_401_403_map_to_upload_authentication(self, status: int, problem_code: str) -> None:
        error = _api_error(status)
        client = _FakeUploadClient(error=error)
        with pytest.raises(UploadAuthenticationError) as exc_info:
            asyncio.run(upload_file(client, bytes([1]), filename="scan.pdf"))
        assert exc_info.value.status == status
        assert exc_info.value.filename == "scan.pdf"
        assert exc_info.value.__cause__ is error
        # A bare refusal does not say whether a credential was sent, so it reads by its status, as `@pipelex/sdk` reads it.
        assert exc_info.value.problem.code == problem_code
        assert (exc_info.value.problem.domain, exc_info.value.problem.retry) == ("account", "no")

    def test_404_maps_to_unsupported_capability(self) -> None:
        error = _api_error(404)
        client = _FakeUploadClient(error=error)
        with pytest.raises(UnsupportedUploadCapabilityError) as exc_info:
            asyncio.run(upload_file(client, bytes([1]), filename="scan.pdf"))
        assert exc_info.value.filename == "scan.pdf"
        # The class carries no status of its own: the route's 404 is its cause's.
        assert exc_info.value.__cause__ is error

    def test_a_server_fault_maps_to_transport_with_its_status(self) -> None:
        error = _api_error(500, "Storage is unavailable.")
        client = _FakeUploadClient(error=error)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_file(client, bytes([1]), filename="scan.pdf"))
        assert str(exc_info.value) == 'Upload of "scan.pdf" failed (500): Storage is unavailable.'
        assert exc_info.value.status == 500
        assert exc_info.value.filename == "scan.pdf"
        assert exc_info.value.__cause__ is error

    def test_an_unreachable_api_maps_to_transport_without_a_status(self) -> None:
        error = ApiUnreachableError("down", api_url=_BASE_URL, network_code="ECONNREFUSED")
        client = _FakeUploadClient(error=error)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_file(client, bytes([1]), filename="scan.pdf"))
        assert str(exc_info.value) == 'Upload of "scan.pdf" could not reach the Pipelex API (ECONNREFUSED).'
        assert exc_info.value.status is None
        assert exc_info.value.filename == "scan.pdf"
        assert exc_info.value.__cause__ is error

    @pytest.mark.parametrize(
        ("timeout_seconds", "expected"),
        [
            (None, 'Upload of "scan.pdf" timed out before the Pipelex API answered (ABORT_TIMEOUT).'),
            (232.0, 'Upload of "scan.pdf" timed out after 232 s, before the Pipelex API answered (ABORT_TIMEOUT).'),
            (0.5, 'Upload of "scan.pdf" timed out after 0.5 s, before the Pipelex API answered (ABORT_TIMEOUT).'),
        ],
    )
    def test_the_clients_own_timeout_says_the_upload_timed_out(self, timeout_seconds: float | None, expected: str) -> None:
        """The API was reached and the time limit ran out, so the message never says it could not be reached."""
        error = ApiUnreachableError("timed out", api_url=_BASE_URL, network_code="ABORT_TIMEOUT", timeout_seconds=timeout_seconds)
        client = _FakeUploadClient(error=error)
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(upload_file(client, bytes([1]), filename="scan.pdf"))
        assert str(exc_info.value) == expected
        assert exc_info.value.reason == UploadTransportReason.TIMEOUT
        assert exc_info.value.__cause__ is error

    def test_a_cancellation_once_the_bytes_are_read_uploads_nothing(self, mocker: MockerFixture) -> None:
        """A cancellation that lands while the bytes are hashed stops before the grant request."""
        client = _FakeUploadClient()
        to_thread = asyncio.to_thread
        calls = 0

        async def to_thread_then_cancel(func: Any, /, *args: Any) -> Any:
            nonlocal calls
            calls += 1
            result = await to_thread(func, *args)
            if calls == 2:
                task = asyncio.current_task()
                assert task is not None
                task.cancel()
            return result

        mocker.patch("pipelex_sdk.upload.asyncio.to_thread", side_effect=to_thread_then_cancel)

        with pytest.raises(asyncio.CancelledError):
            asyncio.run(upload_file(client, bytes([1]), filename="scan.pdf"))
        assert client.calls == []

    def test_reads_the_local_file_off_the_event_loop(self, mocker: MockerFixture, tmp_path: Path) -> None:
        # The (possibly large) file read is offloaded via asyncio.to_thread so it never blocks
        # the event loop. `wraps` keeps the real behavior; we only assert the offload happened.
        to_thread_spy = mocker.patch("pipelex_sdk.upload.asyncio.to_thread", wraps=asyncio.to_thread)
        client = _FakeUploadClient()
        path = tmp_path / "shot.png"
        path.write_bytes(bytes([1, 2, 3, 4]))

        record = asyncio.run(upload_file(client, path))

        # The read and the hash both run off the loop, the read first.
        assert to_thread_spy.await_count == 2
        assert to_thread_spy.await_args_list[0].args[0] is _to_asset_bytes
        assert record.size == 4  # real behavior preserved through the wrapped call

    def test_wires_through_the_real_client(self, mocker: MockerFixture) -> None:
        client = PipelexAPIClient(api_key="test-token", base_url=_BASE_URL)
        granted = {"uri": "pipelex-storage://user/assets/z.bin", "stored": True, "url": None, "headers": None, "file_id": "fl_1"}
        request = httpx.Request("POST", f"{_BASE_URL}/v1/upload/grant")
        send = mocker.patch.object(client, "_send", mocker.AsyncMock(return_value=httpx.Response(200, json=granted, request=request)))

        record = asyncio.run(client.upload_file(bytes([1, 2, 3]), filename="x.png", content_type="image/png"))

        call = send.call_args
        assert call.args[0] == "POST"
        assert call.args[1] == f"{_BASE_URL}/v1/upload/grant"
        body = json.loads(call.kwargs["content"])
        assert body == {"filename": "x.png", "size": 3, "sha256": hashlib.sha256(bytes([1, 2, 3])).hexdigest(), "content_type": "image/png"}
        assert record.uri == "pipelex-storage://user/assets/z.bin"
        assert record.size == 3
