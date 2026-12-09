"""Tests for the target `execute` decides before it sends a run (httpx mocked at `_send`).

`execute` reads the `/v1/version` handshake `start_and_wait` reads. Against a handshake naming the Pipelex Hosted API
it raises `ExecuteUnsupportedError` without sending the run; against anything else, a bare `pipelex-api` runner, a
runner naming another implementation or none, or a handshake that answered no usable version, it posts the blocking
`POST /v1/execute`, and a `501` `runtime.unsupported` answer naming `synchronous execution` raises the same error.
`start_and_wait` never falls back to the blocking execute on a confirmed hosted target, and falls back elsewhere when
the start is declined. The JavaScript twin is `pipelex-sdk/js/tests/execute-target.test.ts`.
"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

import httpx
import pytest

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import ApiResponseError, ApiUnreachableError, ExecuteUnsupportedError, RequestArgumentError, RunLifecycleUnavailableError
from tests.unit.conftest import problem_document

if TYPE_CHECKING:
    from pytest_mock import MockerFixture

_BASE_URL = "http://localhost:8081"

_HOSTED_VERSION = {"protocol_version": "0.6.0", "implementation": "pipelex-hosted", "runner_version": "0.9.0"}
_BARE_VERSION = {"protocol_version": "0.6.0", "implementation": "pipelex-api", "runner_version": "1.2.3"}
# A compliant runner may answer the protocol's base fields alone: no `implementation` to read.
_BASE_ONLY_VERSION = {"protocol_version": "0.6.0", "runner_version": "9.9.9"}
_OTHER_VERSION = {"protocol_version": "0.6.0", "implementation": "another-runner"}

# A completed blocking-execute answer whose main stuff a blocking result can resolve.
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


def _response(status_code: int, *, json: object = None, content_type: str = "application/json") -> httpx.Response:
    request = httpx.Request("GET", f"{_BASE_URL}/x")
    if json is None:
        return httpx.Response(status_code, request=request)
    return httpx.Response(status_code, json=json, headers={"Content-Type": content_type}, request=request)


def _problem(code: str, status: int, **members: Any) -> httpx.Response:
    return _response(status, json=problem_document(code, status, **members), content_type="application/problem+json")


def _declines_synchronous_execution() -> httpx.Response:
    """The hosted API's answer to `/v1/execute`: it declines synchronous execution."""
    return _problem(
        "runtime.unsupported",
        501,
        domain="operator",
        detail="This deployment does not serve POST /v1/execute.",
        next_step={"kind": "change_input", "detail": "Start the run with POST /v1/start."},
        params={"capability": "synchronous execution"},
    )


def _declines_asynchronous_execution() -> httpx.Response:
    """An open runner's answer to `/v1/start` on direct orchestration: it declines asynchronous execution."""
    return _problem("runtime.unsupported", 501, domain="operator", params={"capability": "asynchronous execution"})


def _urls(send_mock: Any) -> list[str]:
    """The URL (second positional arg) of every `_send` call, in order."""
    return [call.args[1] for call in send_mock.call_args_list]


class TestClientExecuteTarget:
    def _client(self) -> PipelexAPIClient:
        return PipelexAPIClient(api_key="test-token", base_url=_BASE_URL)

    # ── Hosted: refused before anything is sent ──────────────────

    def test_hosted_refuses_locally_without_calling_execute(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_HOSTED_VERSION)]))

        with pytest.raises(ExecuteUnsupportedError) as exc_info:
            asyncio.run(client.execute(pipe_code="p", contents={"main.mthds": "domain = 'x'"}))

        error = exc_info.value
        assert (error.problem.code, error.problem.effective_retry) == ("runtime.unsupported", "no")
        assert error.problem.params is not None
        assert error.problem.params.as_wire() == {"capability": "synchronous execution"}
        assert error.api_url == _BASE_URL
        assert "start_and_wait()" in str(error)
        assert error.__cause__ is None
        # The handshake alone: no tree prepared, no blob route asked, no run sent.
        assert _urls(send) == [f"{_BASE_URL}/v1/version"]

    def test_the_handshake_is_asked_once_per_client(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_HOSTED_VERSION)]))

        for _ in range(2):
            with pytest.raises(ExecuteUnsupportedError):
                asyncio.run(client.execute(pipe_code="p"))
        assert _urls(send) == [f"{_BASE_URL}/v1/version"]

    def test_a_handshake_with_no_usable_version_posts_and_is_asked_again(self, mocker: MockerFixture) -> None:
        """A 503 handshake is not confirmed hosted: the run is posted, nothing is kept, and the next call asks again."""
        client = self._client()
        send = mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(side_effect=[_response(503), _response(200, json=_EXECUTE_BODY), _response(200, json=_HOSTED_VERSION)]),
        )

        first = asyncio.run(client.execute(pipe_code="p"))
        with pytest.raises(ExecuteUnsupportedError):
            asyncio.run(client.execute(pipe_code="p"))

        assert first.pipeline_run_id == "run-x"
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/execute", f"{_BASE_URL}/v1/version"]

    def test_the_arguments_are_refused_before_the_handshake(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(client, "_send", mocker.AsyncMock())

        with pytest.raises(RequestArgumentError):
            asyncio.run(client.execute(pipe_code="p", files={"main.mthds": "x"}, method_ref="github.com/acme/methods@v1.0.0"))
        send.assert_not_called()

    def test_a_run_naming_nothing_to_run_is_refused_before_the_handshake(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(client, "_send", mocker.AsyncMock())

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(client.execute(callback_urls=["https://example.com/hook"]))
        assert exc_info.value.problem.code == "client.argument_invalid"
        send.assert_not_called()

    def test_an_extension_only_run_is_sent(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(
            client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_BARE_VERSION), _response(200, json=_EXECUTE_BODY)])
        )

        result = asyncio.run(client.execute(extra={"vendor_selector": "x"}))

        assert result.pipeline_run_id == "run-x"
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/execute"]

    def test_a_handshake_with_no_answer_raises_and_is_asked_again(self, mocker: MockerFixture) -> None:
        client = self._client()
        unreachable = ApiUnreachableError("no answer", api_url=_BASE_URL, network_code="ConnectError", failure=httpx.ConnectError("refused"))
        send = mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(side_effect=[unreachable, _response(200, json=_BARE_VERSION), _response(200, json=_EXECUTE_BODY)]),
        )

        with pytest.raises(ApiUnreachableError):
            asyncio.run(client.execute(pipe_code="p"))
        result = asyncio.run(client.execute(pipe_code="p"))

        assert result.pipeline_run_id == "run-x"
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/execute"]

    # ── Not confirmed hosted: the blocking execute ───────────────

    @pytest.mark.parametrize(
        "version",
        [pytest.param(_BASE_ONLY_VERSION, id="no implementation"), pytest.param(_OTHER_VERSION, id="another implementation")],
    )
    def test_a_runner_not_naming_the_hosted_api_gets_the_post(self, mocker: MockerFixture, version: dict[str, str]) -> None:
        client = self._client()
        send = mocker.patch.object(client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=version), _response(200, json=_EXECUTE_BODY)]))

        result = asyncio.run(client.execute(pipe_code="p"))

        assert result.pipeline_run_id == "run-x"
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/execute"]

    def test_bare_runner_posts_execute_after_one_handshake(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(
                side_effect=[_response(200, json=_BARE_VERSION), _response(200, json=_EXECUTE_BODY), _response(200, json=_EXECUTE_BODY)]
            ),
        )

        first = asyncio.run(client.execute(pipe_code="p"))
        asyncio.run(client.execute(pipe_code="p"))

        assert first.main_stuff == {"text": "hi"}
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/execute", f"{_BASE_URL}/v1/execute"]

    def test_execute_posts_at_once_after_start_and_wait_found_no_durable_routes(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(
                side_effect=[
                    _response(200, json=_BASE_ONLY_VERSION),
                    _response(404, json={"detail": "Not Found"}),
                    _response(200, json=_EXECUTE_BODY),
                    _response(200, json=_EXECUTE_BODY),
                ]
            ),
        )

        asyncio.run(client.start_and_wait(pipe_code="p"))
        result = asyncio.run(client.execute(pipe_code="p"))

        assert result.pipeline_run_id == "run-x"
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/start", f"{_BASE_URL}/v1/execute", f"{_BASE_URL}/v1/execute"]

    # ── A deployment answering 501 runtime.unsupported ───────────

    def test_a_501_declining_synchronous_execution_raises_execute_unsupported_with_the_servers_problem(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_BARE_VERSION), _declines_synchronous_execution()]))

        with pytest.raises(ExecuteUnsupportedError) as exc_info:
            asyncio.run(client.execute(pipe_code="p"))

        error = exc_info.value
        assert error.problem.code == "runtime.unsupported"
        assert error.problem.detail == "This deployment does not serve POST /v1/execute."
        assert error.problem.next_step is not None
        assert error.problem.next_step.detail == "Start the run with POST /v1/start."
        assert "start_and_wait()" in str(error)
        assert isinstance(error.__cause__, ApiResponseError)
        assert error.__cause__.status == 501

    def test_a_501_naming_another_capability_stays_an_api_response_error(self, mocker: MockerFixture) -> None:
        client = self._client()
        other = _problem("runtime.unsupported", 501, domain="operator", params={"capability": "temporal orchestration"})
        mocker.patch.object(client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_BARE_VERSION), other]))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.execute(pipe_code="p"))
        assert not isinstance(exc_info.value, ExecuteUnsupportedError)
        assert exc_info.value.problem.params is not None
        assert exc_info.value.problem.params.as_wire() == {"capability": "temporal orchestration"}

    def test_a_501_under_another_code_stays_an_api_response_error(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(
            client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_BARE_VERSION), _problem("model.unavailable", 501, domain="operator")])
        )

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.execute(pipe_code="p"))
        assert not isinstance(exc_info.value, ExecuteUnsupportedError)
        assert exc_info.value.problem.code == "model.unavailable"

    # ── start_and_wait and the blocking execute ──────────────────

    def test_a_confirmed_hosted_target_never_falls_back_on_a_404(self, mocker: MockerFixture) -> None:
        """A generic 404 on start is raised as it is, no execute is posted, and execute still refuses."""
        client = self._client()
        send = mocker.patch.object(
            client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_HOSTED_VERSION), _response(404, json={"detail": "Not Found"})])
        )

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.start_and_wait(pipe_code="p"))
        with pytest.raises(ExecuteUnsupportedError):
            asyncio.run(client.execute(pipe_code="p"))

        assert exc_info.value.status == 404
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/start"]

    def test_a_confirmed_hosted_target_never_falls_back_on_declined_asynchronous_execution(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(
            client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_HOSTED_VERSION), _declines_asynchronous_execution()])
        )

        with pytest.raises(ApiResponseError):
            asyncio.run(client.start_and_wait(pipe_code="p"))
        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/start"]

    def test_another_runner_declining_asynchronous_execution_falls_back_for_one_call(self, mocker: MockerFixture) -> None:
        """An open runner resolves its orchestration per request, so the decline is not kept: the next call starts again."""
        client = self._client()
        send = mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(
                side_effect=[
                    _response(200, json=_BASE_ONLY_VERSION),
                    _declines_asynchronous_execution(),
                    _response(200, json=_EXECUTE_BODY),
                    _declines_asynchronous_execution(),
                    _response(200, json=_EXECUTE_BODY),
                ]
            ),
        )

        first = asyncio.run(client.start_and_wait(pipe_code="p"))
        asyncio.run(client.start_and_wait(pipe_code="p"))

        assert first.pipeline_run_id == "run-x"
        assert _urls(send) == [
            f"{_BASE_URL}/v1/version",
            f"{_BASE_URL}/v1/start",
            f"{_BASE_URL}/v1/execute",
            f"{_BASE_URL}/v1/start",
            f"{_BASE_URL}/v1/execute",
        ]

    def test_a_missing_start_route_is_remembered(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(
                side_effect=[
                    _response(200, json=_BASE_ONLY_VERSION),
                    _response(404, json={"detail": "Not Found"}),
                    _response(200, json=_EXECUTE_BODY),
                    _response(200, json=_EXECUTE_BODY),
                ]
            ),
        )

        asyncio.run(client.start_and_wait(pipe_code="p"))
        asyncio.run(client.start_and_wait(pipe_code="p"))

        assert _urls(send) == [f"{_BASE_URL}/v1/version", f"{_BASE_URL}/v1/start", f"{_BASE_URL}/v1/execute", f"{_BASE_URL}/v1/execute"]

    def test_a_declined_fallback_says_the_target_serves_neither_route(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(
                side_effect=[_response(200, json=_BASE_ONLY_VERSION), _response(404, json={"detail": "Not Found"}), _declines_synchronous_execution()]
            ),
        )

        with pytest.raises(ExecuteUnsupportedError) as exc_info:
            asyncio.run(client.start_and_wait(pipe_code="p"))
        assert "serves neither the durable run" in str(exc_info.value)
        assert "start_and_wait()" not in str(exc_info.value)

    def test_a_bare_runners_declined_execute_raises_it_too_never_pointing_to_itself(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(client, "_send", mocker.AsyncMock(side_effect=[_response(200, json=_BARE_VERSION), _declines_synchronous_execution()]))

        with pytest.raises(ExecuteUnsupportedError) as exc_info:
            asyncio.run(client.start_and_wait(pipe_code="p"))
        assert "start_and_wait()" not in str(exc_info.value)

    # ── A missing-route 404 before any handshake was read ────────

    def test_a_404_from_start_reads_the_handshake_before_calling_it_a_bare_runners(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = mocker.patch.object(
            client, "_send", mocker.AsyncMock(side_effect=[_response(404, json={"detail": "Not Found"}), _response(200, json=_HOSTED_VERSION)])
        )

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.start(pipe_code="p"))
        assert not isinstance(exc_info.value, RunLifecycleUnavailableError)
        assert exc_info.value.status == 404
        assert _urls(send) == [f"{_BASE_URL}/v1/start", f"{_BASE_URL}/v1/version"]

    def test_a_404_from_a_read_route_is_the_error_it_is_on_a_confirmed_hosted_target(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(
            client, "_send", mocker.AsyncMock(side_effect=[_response(404, json={"detail": "Not Found"}), _response(200, json=_HOSTED_VERSION)])
        )

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.get_run_status("run-1"))
        assert not isinstance(exc_info.value, RunLifecycleUnavailableError)

    def test_a_404_from_a_read_route_is_a_bare_runners_when_the_handshake_names_one(self, mocker: MockerFixture) -> None:
        client = self._client()
        mocker.patch.object(
            client, "_send", mocker.AsyncMock(side_effect=[_response(404, json={"detail": "Not Found"}), _response(200, json=_BARE_VERSION)])
        )

        with pytest.raises(RunLifecycleUnavailableError):
            asyncio.run(client.get_run_status("run-1"))
