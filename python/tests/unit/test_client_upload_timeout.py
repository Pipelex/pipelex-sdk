"""An upload's time limit grows with what it sends, never the poll budget (L-261129-e84c51).

An upload carries its whole file, so on a slow link a file of a few megabytes needs far more than the 30 seconds a
status read gets; cut off there, it surfaced as an unreachable API. The rule (`upload_timeout_seconds`) bounds a
grant's `PUT` to storage and the raw base64 `POST /v1/upload`; the grant request itself is a small JSON call and keeps
the poll budget.
"""

from __future__ import annotations

import asyncio
import base64
from typing import TYPE_CHECKING, cast

import httpx
import pytest

from pipelex_sdk.client import _POLL_REQUEST_TIMEOUT_SECONDS, PipelexAPIClient
from pipelex_sdk.errors import ApiUnreachableError, UploadTransportError, UploadTransportReason
from pipelex_sdk.product_models import UploadInput
from pipelex_sdk.upload_grant import upload_timeout_seconds

if TYPE_CHECKING:
    from pytest_mock import MockerFixture

_BASE_URL = "http://localhost:8081"
_UPLOADED: dict[str, object] = {"uri": "pipelex-storage://org/uploads/scan.png", "filename": "scan.png", "file_id": "file_1"}
# The scan that could not be uploaded over a 50 to 70 KB/s link, cut off at the 30-second poll budget.
_SCAN_BYTES = 4_225_881


class _Server:
    """An API answering every request with `answer`, recording the time limits the client gave each request."""

    def __init__(self, answer: dict[str, object]) -> None:
        self.answer = answer
        self.timeouts: list[dict[str, float | None]] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.timeouts.append(cast("dict[str, float | None]", request.extensions["timeout"]))
        return httpx.Response(200, json=self.answer, request=request)

    def client(self) -> PipelexAPIClient:
        client = PipelexAPIClient(api_key="test-token", base_url=_BASE_URL)
        client.client = httpx.AsyncClient(transport=httpx.MockTransport(self.handle))
        return client


class TestClientUploadTimeout:
    @pytest.mark.parametrize(
        ("sent_bytes", "expected_seconds"),
        [
            (0, 60.0),
            (1, 61.0),
            (32 * 1024, 61.0),
            (32 * 1024 + 1, 62.0),
            (50 * 1024 * 1024, 1660.0),
        ],
    )
    def test_the_limit_is_a_minute_plus_a_second_per_started_32_kib(self, sent_bytes: int, expected_seconds: float) -> None:
        assert upload_timeout_seconds(sent_bytes) == expected_seconds

    def test_the_limit_is_never_below_the_poll_budget(self) -> None:
        assert upload_timeout_seconds(0) > _POLL_REQUEST_TIMEOUT_SECONDS

    @pytest.mark.parametrize("sent", ["raw", "base64"])
    def test_the_scan_that_was_cut_off_gets_room_for_a_50_kb_per_second_link(self, sent: str) -> None:
        sent_bytes = _SCAN_BYTES if sent == "raw" else len(base64.b64encode(bytes(_SCAN_BYTES)))
        seconds_at_50_kb_per_second = sent_bytes / 50_000
        assert upload_timeout_seconds(sent_bytes) > 1.5 * seconds_at_50_kb_per_second

    def test_the_raw_upload_sends_with_the_limit_of_its_base64_text(self) -> None:
        server = _Server(_UPLOADED)
        data = "A" * (3 * 32 * 1024 + 5)
        uploaded = asyncio.run(server.client().upload(UploadInput(filename="scan.png", data=data, content_type="image/png")))
        assert uploaded.uri == _UPLOADED["uri"]
        assert server.timeouts == [{"connect": 64.0, "read": 64.0, "write": 64.0, "pool": 64.0}]

    def test_the_grant_request_keeps_the_poll_budget(self) -> None:
        server = _Server({"uri": "pipelex-storage://org/assets/a.png", "stored": True, "url": None, "headers": None})
        asyncio.run(server.client().upload_file(bytes(1_000_000), filename="scan.png"))
        assert [timeout["read"] for timeout in server.timeouts] == [_POLL_REQUEST_TIMEOUT_SECONDS]

    def test_a_timed_out_grant_request_says_it_timed_out_and_names_its_limit(self, mocker: MockerFixture) -> None:
        """The API was reached and the time limit ran out, so the message never says it could not be reached."""
        handle = mocker.Mock(side_effect=httpx.ReadTimeout("simulated ReadTimeout"))
        client = PipelexAPIClient(api_key="test-token", base_url=_BASE_URL)
        client.client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(client.upload_file(bytes(10), filename="scan.png"))
        assert handle.call_count == 1
        error = exc_info.value
        assert error.reason == UploadTransportReason.TIMEOUT
        assert str(error) == 'Upload of "scan.png" timed out after 30 s, before the Pipelex API answered (ABORT_TIMEOUT).'
        cause = error.__cause__
        assert isinstance(cause, ApiUnreachableError)
        assert cause.problem.code == "client.timeout"
