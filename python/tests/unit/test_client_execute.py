"""Tests for the `execute` override against a bare runner (httpx mocked): what the blocking `POST /v1/execute`
answers and how each failure reads.

Every client here has met a bare runner's handshake already (`as_bare_runner`), so each mocked transport sees the
execute alone; `test_client_execute_target.py` tests the handshake that decides the target. A client-side timeout
and a refused connection stay the `ApiUnreachableError` the `_send` override maps them to, a 503 stays the
`ApiResponseError` every non-2xx raises, and the 202 async-degrade stays the inherited `RunStillRunningError`.
"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

import httpx
import pytest

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import ApiResponseError, ApiUnreachableError, MissingMainStuffError, RunStillRunningError
from tests.unit.conftest import as_bare_runner

if TYPE_CHECKING:
    from pytest_mock import MockerFixture

    from tests.unit.conftest import UnreachableClientBuilder

_BASE_URL = "http://localhost:8081"

# A completed execute response: `main_stuff_name` ("result") names the working-memory root key the
# `.main_stuff` accessor resolves to.
_EXECUTE_BODY: dict[str, object] = {
    "pipeline_run_id": "run-x",
    "main_stuff_name": "result",
    "pipe_output": {
        "working_memory": {
            "root": {"result": {"concept": "native.Text", "content": {"text": "hi"}}},
            "aliases": {"main_stuff": "result"},
        },
        "pipeline_run_id": "run-x",
    },
}


def _response(status_code: int, *, json: object | None = None) -> httpx.Response:
    request = httpx.Request("POST", f"{_BASE_URL}/v1/execute")
    if json is None:
        return httpx.Response(status_code, request=request)
    return httpx.Response(status_code, json=json, request=request)


class TestClientExecute:
    def _client(self) -> PipelexAPIClient:
        return as_bare_runner(PipelexAPIClient(api_key="test-token", base_url=_BASE_URL))

    @pytest.mark.parametrize("failure", [httpx.ReadTimeout, httpx.WriteTimeout])
    def test_client_timeout_stays_unreachable_and_may_have_started_a_run(
        self, unreachable_client: UnreachableClientBuilder, failure: type[httpx.TimeoutException]
    ) -> None:
        client = as_bare_runner(unreachable_client(failure))

        with pytest.raises(ApiUnreachableError) as exc_info:
            asyncio.run(client.execute(pipe_code="p"))
        assert exc_info.value.network_code == "ABORT_TIMEOUT"
        # The request had left: the run may have started.
        assert exc_info.value.problem.code == "client.outcome_unknown"
        assert isinstance(exc_info.value.__cause__, failure)

    @pytest.mark.parametrize("failure", [httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout])
    def test_a_request_that_never_left_stays_unreachable(
        self, unreachable_client: UnreachableClientBuilder, failure: type[httpx.TransportError]
    ) -> None:
        client = as_bare_runner(unreachable_client(failure))

        with pytest.raises(ApiUnreachableError) as exc_info:
            asyncio.run(client.execute(pipe_code="p"))
        assert exc_info.value.network_code == failure.__name__

    def test_503_stays_an_api_response_error(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(client, "_send", mocker.AsyncMock(return_value=_response(503)))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.execute(pipe_code="p"))
        assert exc_info.value.status == 503
        assert str(exc_info.value) == "API POST /v1/execute failed (503): Service Unavailable"
        # A bare 503 on an execute may hide a run a proxy in front of the runner let start.
        assert exc_info.value.problem.code == "client.outcome_unknown"

    def test_success_resolves_main_stuff(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(client, "_send", mocker.AsyncMock(return_value=_response(200, json=_EXECUTE_BODY)))

        result = asyncio.run(client.execute(pipe_code="p"))
        assert result.pipeline_run_id == "run-x"
        # `.main_stuff` resolves the output out of the working memory — same accessor as the durable path.
        assert result.main_stuff == {"text": "hi"}

    def test_main_stuff_raises_when_unlocatable(self, mocker: MockerFixture) -> None:
        client = self._client()
        # `main_stuff_name` names "missing", absent from the working-memory root.
        body: dict[str, object] = {
            "pipeline_run_id": "run-x",
            "main_stuff_name": "missing",
            "pipe_output": {
                "working_memory": {"root": {"other": {"concept": "native.Text", "content": {}}}, "aliases": {}},
                "pipeline_run_id": "run-x",
            },
        }
        mocker.patch.object(client, "_send", mocker.AsyncMock(return_value=_response(200, json=body)))

        result = asyncio.run(client.execute(pipe_code="p"))
        with pytest.raises(MissingMainStuffError):
            _ = result.main_stuff

    def test_202_degrade_stays_run_still_running_error(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(client, "_send", mocker.AsyncMock(return_value=_response(202, json={"pipeline_run_id": "run-x"})))

        with pytest.raises(RunStillRunningError):
            asyncio.run(client.execute(pipe_code="p"))
