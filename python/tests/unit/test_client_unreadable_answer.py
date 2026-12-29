"""Tests for the answers the client cannot read: a 2xx whose body is not JSON, not UTF-8, empty where JSON was
expected, JSON that is not an object where the route answers one, or JSON that is not what the route returns.
Each is raised as the `ApiResponseError` whose verdict the fallback reads from the 2xx, `runtime` and not
retryable, the parse failure as its `__cause__`, as `@pipelex/sdk` throws it. An answer carrying signed links
chains a redacted copy of a pydantic refusal, and nothing for a body that is not JSON, whose failure holds it whole.

Every request goes through an `httpx.MockTransport`, below `_send`, so the protocol routes the client
inherits from `mthds`, which parse their answer themselves, meet it as they would on the wire.
"""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any, TypeAlias

import httpx
import pytest
from mthds.protocol.models import ModelCategory
from pydantic import ValidationError

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.crate_models import PipeIORequest
from pipelex_sdk.errors import ApiResponseError, UploadTransportError, UploadTransportReason
from pipelex_sdk.product_models import UpdateRunInput, UploadGrantInput
from tests.unit.conftest import BASE_URL, as_bare_runner

if TYPE_CHECKING:
    from collections.abc import Callable, Coroutine

_Call: TypeAlias = "Callable[[PipelexAPIClient], Coroutine[Any, Any, object]]"

_REQUEST_ID = "req-7"

# Every route shape the client reads a 2xx answer on: the protocol routes inherited from `mthds`, the
# liveness probe at the origin, the run reads, a validation by inline content and by selector, and the
# product routes, an object, a page, a list, a discriminated union and a verdict among them.
_ROUTES: list[tuple[str, _Call, str]] = [
    ("health", lambda client: client.health(), "GET /health"),
    ("version", lambda client: client.version(), "GET /v1/version"),
    ("models", lambda client: client.models(), "GET /v1/models"),
    ("models-by-category", lambda client: client.models(ModelCategory.LLM), "GET /v1/models?type=llm"),
    ("execute", lambda client: as_bare_runner(client).execute(pipe_code="p", files={"main.mthds": "x"}), "POST /v1/execute"),
    ("start", lambda client: client.start(pipe_code="p", files={"main.mthds": "x"}), "POST /v1/start"),
    ("validate-tree", lambda client: client.validate({"main.mthds": "x"}), "POST /v1/validate"),
    ("validate-selector", lambda client: client.validate(method_id="mt_x"), "POST /v1/validate"),
    ("get_run_status", lambda client: client.get_run_status("run-1"), "GET /v1/runs/run-1/status"),
    ("get_run_progress", lambda client: client.get_run_progress("run-1"), "GET /v1/runs/run-1/progress"),
    ("get_run_result", lambda client: client.get_run_result("run-1"), "GET /v1/runs/run-1/results"),
    ("get_me", lambda client: client.get_me(), "GET /v1/me"),
    ("list_methods", lambda client: client.list_methods(), "GET /v1/methods"),
    ("get_method", lambda client: client.get_method("m1"), "GET /v1/methods/m1"),
    ("publish_method", lambda client: client.publish_method("m1", expected_draft_updated_at="t0"), "POST /v1/methods/m1/publish"),
    ("get_subscription", lambda client: client.get_subscription(), "GET /v1/billing/subscription"),
    ("list_plans", lambda client: client.list_plans(), "GET /v1/billing/plans"),
    ("list_invoices", lambda client: client.list_invoices(), "GET /v1/billing/invoices"),
    ("pipe_io", lambda client: client.pipe_io(PipeIORequest(files={"main.mthds": "x"})), "POST /v1/pipe-io"),
    (
        "check_model_reference",
        lambda client: client.check_model_reference("$writing-factual"),
        "GET /v1/models/check?reference=%24writing-factual",
    ),
    (
        "resolve_storage_urls_bulk",
        lambda client: client.resolve_storage_urls_bulk(["pipelex-storage://a"]),
        "POST /v1/resolve-storage-url/bulk",
    ),
    ("list_runs", lambda client: client.list_runs(method_id="m1"), "GET /v1/runs?method_id=m1"),
    ("get_run_detail", lambda client: client.get_run_detail("run-1"), "GET /v1/runs/run-1"),
]
_ROUTE_PARAMS = [pytest.param(call, route, id=name) for name, call, route in _ROUTES]

# The routes whose answer carries signed links, a method's listing, so that no failure holding the body is chained.
_LINK_BEARING_ROUTES = frozenset({"GET /v1/methods/m1"})

# The routes that answer a list rather than an object. JSON that is not a list, an object included, is not their
# answer, and the message says so rather than calling it JSON that is not an object.
_LIST_ROUTE_NAMES = frozenset({"list_plans", "list_invoices"})
_OBJECT_ROUTE_PARAMS = [pytest.param(call, route, id=name) for name, call, route in _ROUTES if name not in _LIST_ROUTE_NAMES]
_LIST_ROUTE_PARAMS = [pytest.param(call, route, id=name) for name, call, route in _ROUTES if name in _LIST_ROUTE_NAMES]

# A route of each way a reader refuses JSON that is not an object at the root of the body: a model (an inherited
# protocol route), a discriminated union and the liveness probe's free-form object.
_ROOT_REFUSAL_ROUTES: list[tuple[str, _Call, str]] = [
    ("start", lambda client: client.start(pipe_code="p", files={"main.mthds": "x"}), "POST /v1/start"),
    ("validate-tree", lambda client: client.validate({"main.mthds": "x"}), "POST /v1/validate"),
    ("health", lambda client: client.health(), "GET /health"),
]

# Routes answering an object that refuse one of the wrong shape: an inherited protocol route, a discriminated union,
# a run read, a page and a product object, each with the members the message says were refused.
_WRONG_SHAPE_ROUTES: list[tuple[str, _Call, str, str]] = [
    ("start", lambda client: client.start(pipe_code="p", files={"main.mthds": "x"}), "POST /v1/start", "pipeline_run_id: missing"),
    ("validate-tree", lambda client: client.validate({"main.mthds": "x"}), "POST /v1/validate", "is_valid: missing"),
    (
        "get_run_status",
        lambda client: client.get_run_status("run-1"),
        "GET /v1/runs/run-1/status",
        "pipeline_run_id: missing; status: missing; created_at: missing",
    ),
    (
        "get_run_progress",
        lambda client: client.get_run_progress("run-1"),
        "GET /v1/runs/run-1/progress",
        "pipeline_run_id: missing; mode: missing; status: missing; and 4 more",
    ),
    ("list_methods", lambda client: client.list_methods(), "GET /v1/methods", "items: missing; next_cursor: missing"),
    ("get_me", lambda client: client.get_me(), "GET /v1/me", "email: missing; user_id: missing; full_name: missing"),
]

# Routes whose answer is JSON, answered with no body at all.
_EMPTY_BODY_ROUTES: list[tuple[str, _Call, str]] = [
    ("health", lambda client: client.health(), "GET /health"),
    ("get_me", lambda client: client.get_me(), "GET /v1/me"),
    ("get_run_detail", lambda client: client.get_run_detail("run-1"), "GET /v1/runs/run-1"),
    ("list_plans", lambda client: client.list_plans(), "GET /v1/billing/plans"),
]

# Routes answered with a body that is not UTF-8, under the 2xx status each takes: an inherited protocol
# route, a run read and a product route.
_NOT_UTF8_ROUTES: list[tuple[str, _Call, str, int]] = [
    ("start", lambda client: client.start(pipe_code="p", files={"main.mthds": "x"}), "POST /v1/start", 202),
    ("get_run_status", lambda client: client.get_run_status("run-1"), "GET /v1/runs/run-1/status", 200),
    ("get_subscription", lambda client: client.get_subscription(), "GET /v1/billing/subscription", 200),
]

# JSON-looking bodies the protocol's decoder refuses: nested deeper than its limit, far past the depth at which
# Python's own decoder raises `RecursionError`, and numbers JSON does not define, which `json.loads` accepts.
_BODIES_THE_PROTOCOL_REFUSES = [
    pytest.param(b"[" * 100_000 + b"]" * 100_000, id="nested-past-the-limit"),
    pytest.param(b'{"value": NaN}', id="nan"),
    pytest.param(b'{"value": -Infinity}', id="infinity"),
    pytest.param(b'{"value": 1e999}', id="past-a-double"),
]


# The routes that create a run: an answer to one the SDK cannot read may come from a run that started.
_RUN_CREATING_ROUTES = frozenset({"POST /v1/execute", "POST /v1/start"})


def _unreadable_code(route: str) -> str:
    """The code of a 2xx answer the SDK cannot read on `route`: `client.outcome_unknown` where the request may have
    started a run, else `client.response_unreadable`.
    """
    return "client.outcome_unknown" if route in _RUN_CREATING_ROUTES else "client.response_unreadable"


def _execute(client: PipelexAPIClient) -> Coroutine[Any, Any, object]:
    return as_bare_runner(client).execute(pipe_code="p", files={"main.mthds": "x"})


# Every route under the 2xx it answers, and the blocking execute's `202`, which `execute` reads as the protocol's acknowledgement.
_REFUSED_JSON_ROUTE_PARAMS = [pytest.param(call, route, 200, id=name) for name, call, route in _ROUTES] + [
    pytest.param(_execute, "POST /v1/execute", 202, id="execute-202")
]

# Routes that answer no content.
_NO_CONTENT_ROUTES: list[tuple[str, _Call, str]] = [
    ("revoke_pipelex_api_key", lambda client: client.revoke_pipelex_api_key("key-1"), "DELETE /v1/pipelex-api-keys/key-1"),
    ("update_run", lambda client: client.update_run("run-1", UpdateRunInput(status="COMPLETED")), "PUT /v1/runs/run-1"),
]

# A completed blocking execute one of whose usage records states its cost as a string: the extension-open
# `pipe_output` takes it, and the lift onto `RunResults` refuses it.
_UNLIFTABLE_EXECUTE_BODY: dict[str, object] = {
    "pipeline_run_id": "run-x",
    "main_stuff_name": "result",
    "pipe_output": {
        "working_memory": {
            "root": {"result": {"concept": "native.Text", "content": {"text": "hello"}}},
            "aliases": {"main_stuff": "result"},
        },
        "pipeline_run_id": "run-x",
        "tokens_usages": [{"cost": "0.02"}],
    },
}
_BARE_VERSION = {"protocol_version": "0.6.0", "implementation": "pipelex-api", "runner_version": "1.2.3"}


def _client_answering(answer: Callable[[httpx.Request], httpx.Response]) -> PipelexAPIClient:
    """A client every request of which `answer` answers, below the client's own `_send`."""
    client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)
    client.client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    return client


def _raised(call: _Call, client: PipelexAPIClient) -> ApiResponseError:
    """The `ApiResponseError` the call raises."""
    with pytest.raises(ApiResponseError) as exc_info:
        asyncio.run(call(client))
    return exc_info.value


class TestClientUnreadableAnswer:
    @pytest.mark.parametrize(("call", "route"), _ROUTE_PARAMS)
    def test_a_2xx_whose_body_is_not_json(self, call: _Call, route: str) -> None:
        client = _client_answering(lambda _: httpx.Response(200, content=b"<html>Maintenance</html>", headers={"X-Request-ID": _REQUEST_ID}))

        unreadable = _raised(call, client)

        assert str(unreadable) == f"API {route} answered 200 with a body that is not JSON"
        assert unreadable.status == 200
        assert unreadable.response_body == "<html>Maintenance</html>"
        assert unreadable.request_id == _REQUEST_ID
        if route in _LINK_BEARING_ROUTES:
            assert unreadable.__cause__ is None
            assert unreadable.__context__ is None
        else:
            assert isinstance(unreadable.__cause__, json.JSONDecodeError)
        # A 2xx the SDK cannot read: the runtime's fault, and nothing says a retry helps, unless it may have started a run.
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize("body", _BODIES_THE_PROTOCOL_REFUSES)
    @pytest.mark.parametrize(("call", "route", "status"), _REFUSED_JSON_ROUTE_PARAMS)
    def test_a_2xx_whose_json_the_protocol_refuses(self, call: _Call, route: str, status: int, body: bytes) -> None:
        """Decoded by the base's guarded decoder, as the `mthds` client decodes it: never a bare `RecursionError`, never a `NaN` read."""
        client = _client_answering(lambda _: httpx.Response(status, content=body, headers={"X-Request-ID": _REQUEST_ID}))

        unreadable = _raised(call, client)

        assert str(unreadable) == f"API {route} answered {status} with a body that is not JSON"
        assert unreadable.status == status
        assert unreadable.request_id == _REQUEST_ID
        if route in _LINK_BEARING_ROUTES:
            # The decoder's failure holds the whole document, its links among them, so none is chained.
            assert unreadable.__cause__ is None
            assert unreadable.__context__ is None
        else:
            assert isinstance(unreadable.__cause__, json.JSONDecodeError)
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize(("call", "route"), _OBJECT_ROUTE_PARAMS)
    def test_a_2xx_whose_json_is_not_an_object(self, call: _Call, route: str) -> None:
        """Worded as `@pipelex/sdk` words it, so the two commands print the same reason for it."""
        client = _client_answering(lambda _: httpx.Response(200, content=b"null", headers={"X-Request-ID": _REQUEST_ID}))

        unreadable = _raised(call, client)

        assert str(unreadable) == f"API {route} answered 200 with a body that is not an object"
        assert unreadable.status == 200
        assert unreadable.response_body == "null"
        assert unreadable.request_id == _REQUEST_ID
        assert isinstance(unreadable.__cause__, ValidationError)
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param(b"[]", id="list"),
            pytest.param(b"3", id="number"),
            pytest.param(b'"accepted"', id="string"),
            pytest.param(b"true", id="boolean"),
        ],
    )
    @pytest.mark.parametrize(("call", "route"), [pytest.param(call, route, id=name) for name, call, route in _ROOT_REFUSAL_ROUTES])
    def test_each_kind_of_json_that_is_not_an_object(self, call: _Call, route: str, body: bytes) -> None:
        unreadable = _raised(call, _client_answering(lambda _: httpx.Response(200, content=body)))

        assert str(unreadable) == f"API {route} answered 200 with a body that is not an object"
        assert isinstance(unreadable.__cause__, ValidationError)
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize(
        ("call", "route", "refused"), [pytest.param(call, route, refused, id=name) for name, call, route, refused in _WRONG_SHAPE_ROUTES]
    )
    def test_a_2xx_whose_object_is_not_the_answer_of_the_route(self, call: _Call, route: str, refused: str) -> None:
        client = _client_answering(lambda _: httpx.Response(200, json={"unexpected": True}, headers={"X-Request-ID": _REQUEST_ID}))

        unreadable = _raised(call, client)

        assert str(unreadable) == f"API {route} answered 200 with a body that is not the answer the route returns ({refused})"
        assert unreadable.status == 200
        assert unreadable.request_id == _REQUEST_ID
        assert isinstance(unreadable.__cause__, ValidationError)
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize("body", [pytest.param(b"null", id="null"), pytest.param(b"{}", id="object")])
    @pytest.mark.parametrize(("call", "route"), _LIST_ROUTE_PARAMS)
    def test_a_list_route_answered_json_that_is_not_a_list(self, call: _Call, route: str, body: bytes) -> None:
        """An object is no more a list route's answer than `null` is, so neither is worded as JSON that is not an object."""
        unreadable = _raised(call, _client_answering(lambda _: httpx.Response(200, content=body)))

        assert str(unreadable) == f"API {route} answered 200 with a body that is not the answer the route returns"
        assert isinstance(unreadable.__cause__, ValidationError)
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize(("call", "route"), [pytest.param(call, route, id=name) for name, call, route in _EMPTY_BODY_ROUTES])
    def test_an_empty_2xx_where_the_route_answers_json(self, call: _Call, route: str) -> None:
        client = _client_answering(lambda _: httpx.Response(200))

        unreadable = _raised(call, client)

        assert str(unreadable) == f"API {route} answered 200 with an empty body where JSON was expected"
        assert unreadable.response_body == ""
        assert isinstance(unreadable.__cause__, json.JSONDecodeError)
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize(
        ("call", "route", "status"), [pytest.param(call, route, status, id=name) for name, call, route, status in _NOT_UTF8_ROUTES]
    )
    def test_a_2xx_whose_body_is_not_utf8(self, call: _Call, route: str, status: int) -> None:
        # `{"pipeline_run_id": "r1\xff"}`: JSON, but with a byte UTF-8 has no place for.
        client = _client_answering(lambda _: httpx.Response(status, content=b'{"pipeline_run_id": "r1\xff"}'))

        unreadable = _raised(call, client)

        assert str(unreadable) == f"API {route} answered {status} with a body that is not UTF-8"
        assert unreadable.status == status
        assert isinstance(unreadable.__cause__, UnicodeDecodeError)
        assert unreadable.problem.code == _unreadable_code(route)

    @pytest.mark.parametrize(("call", "route"), [pytest.param(call, route, id=name) for name, call, route in _NO_CONTENT_ROUTES])
    def test_a_route_that_answers_no_content(self, call: _Call, route: str) -> None:
        """An empty 2xx is the answer; a body it does send must still be JSON."""
        assert asyncio.run(call(_client_answering(lambda _: httpx.Response(204)))) is None
        assert asyncio.run(call(_client_answering(lambda _: httpx.Response(200, json={"ok": True})))) is None

        unreadable = _raised(call, _client_answering(lambda _: httpx.Response(200, content=b"<html>Gateway</html>")))

        assert str(unreadable) == f"API {route} answered 200 with a body that is not JSON"
        assert unreadable.problem.code == _unreadable_code(route)

    def test_a_completed_run_whose_results_are_not_an_object(self) -> None:
        client = _client_answering(lambda _: httpx.Response(200, json=["not", "results"]))

        unreadable = _raised(lambda client: client.get_run_result("run-1"), client)

        assert str(unreadable) == "API GET /v1/runs/run-1/results answered 200 with a body that is not an object"

    def test_the_blocking_path_reports_an_execute_answer_it_cannot_lift(self) -> None:
        """`start_and_wait` on a bare runner lifts `execute`'s answer onto `RunResults`, which refuses a
        usage record whose cost is no number: an answer the SDK cannot read, like one `execute` itself cannot.
        """

        def _answer(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/v1/version":
                return httpx.Response(200, json=_BARE_VERSION)
            return httpx.Response(200, json=_UNLIFTABLE_EXECUTE_BODY)

        unreadable = _raised(lambda client: client.start_and_wait(pipe_code="p", files={"main.mthds": "x"}), _client_answering(_answer))

        assert str(unreadable) == (
            "API POST /v1/execute answered 200 with a body that is not the answer the route returns (tokens_usages.0.cost: wrong type)"
        )
        assert isinstance(unreadable.__cause__, ValidationError)
        # The execute was accepted, so the run may exist.
        assert unreadable.problem.code == "client.outcome_unknown"

    def test_a_refusal_met_before_any_answer_is_the_callers(self) -> None:
        """A parse failure inside an inherited route before `_send` received anything is not an answer."""
        client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)

        with pytest.raises(ValidationError), client._reading_inherited_answer(method="POST", endpoint="execute"):
            UploadGrantInput.model_validate({})

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param(b"<html>Gateway</html>", id="not-json"),
            pytest.param(b"{}", id="no-uri"),
            pytest.param(b'{"uri": null, "filename": "a.txt"}', id="null-uri"),
            pytest.param(b'{"uri": "", "filename": "a.txt"}', id="empty-uri"),
        ],
    )
    def test_upload_file_wraps_an_upload_answer_it_cannot_read(self, body: bytes) -> None:
        client = _client_answering(lambda _: httpx.Response(200, content=body, headers={"X-Request-ID": "req-9"}))

        with pytest.raises(UploadTransportError) as exc_info:
            asyncio.run(client.upload_file(b"\x01", filename="a.txt"))

        transport = exc_info.value
        assert transport.reason == UploadTransportReason.UNEXPECTED
        assert transport.status == 200
        assert (
            str(transport)
            == 'Upload of "a.txt" was answered (200) with a body the SDK could not read, so whether and where the file was stored is unknown.'
        )
        unreadable = transport.__cause__
        assert isinstance(unreadable, ApiResponseError)
        assert unreadable.request_id == "req-9"
        # Storage may hold the file, but under no reference: nothing says a retry helps.
        assert transport.problem.code == "client.response_unreadable"
