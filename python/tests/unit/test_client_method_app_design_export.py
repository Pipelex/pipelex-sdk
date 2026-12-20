"""Tests for the design a method's app was last published with — `get_method_app_design_export`
(`GET /v1/methods/{method_id}/app/design-export`).

The twin of `js/tests/method-app-design-export.test.ts`. Every request goes through an `httpx.MockTransport`, below the
client's `_send`; the bodies are the platform's own `MethodDesignExport` and `DesignExportDocument`
(`DesignExportBodies`).
"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

import httpx
import pytest

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import ApiResponseError, RequestArgumentError
from pipelex_sdk.product_models import (
    DesignExport,
    DesignExportElement,
    DesignExportSlot,
    DesignExportSlotName,
    DesignExportTag,
    MethodAppDesignExportAvailable,
    MethodAppDesignExportNoApp,
    MethodAppDesignExportNotExported,
    UnknownDesignExport,
)
from tests.unit.conftest import BASE_URL, problem_document
from tests.unit.test_data import DesignExportBodies

if TYPE_CHECKING:
    from pydantic import BaseModel

    from pipelex_sdk.product_models import MethodAppDesignExport

_METHOD_ID = DesignExportBodies.METHOD_ID
_AVAILABLE = DesignExportBodies.AVAILABLE
_NO_APP = DesignExportBodies.NO_APP
_NOT_EXPORTED = DesignExportBodies.NOT_EXPORTED
_DOCUMENT = DesignExportBodies.DOCUMENT


class _OneAnswerServer:
    """A server answering every request with one answer and recording each request it receives."""

    def __init__(self, status: int, body: dict[str, Any], *, content_type: str = "application/json") -> None:
        self._answer = httpx.Response(status, json=body, headers={"content-type": content_type})
        self.requests: list[httpx.Request] = []

    def _handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self._answer

    def read(self, method_id: str = _METHOD_ID) -> MethodAppDesignExport:
        client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)
        client.client = httpx.AsyncClient(transport=httpx.MockTransport(self._handle))
        return asyncio.run(client.get_method_app_design_export(method_id))


class TestClientMethodAppDesignExport:
    @pytest.mark.parametrize(
        ("body", "arm"),
        [
            pytest.param(_AVAILABLE, MethodAppDesignExportAvailable, id="available"),
            pytest.param(_NO_APP, MethodAppDesignExportNoApp, id="no-app"),
            pytest.param(_NOT_EXPORTED, MethodAppDesignExportNotExported, id="not-exported"),
        ],
    )
    def test_gets_the_export_and_reads_each_status_as_its_own_class(self, body: dict[str, Any], arm: type[BaseModel]) -> None:
        server = _OneAnswerServer(200, body)

        answer = server.read()

        [request] = server.requests
        assert (request.method, str(request.url)) == ("GET", f"{BASE_URL}/v1/methods/{_METHOD_ID}/app/design-export")
        assert isinstance(answer, arm)
        assert answer.model_dump(mode="json") == body

    def test_reads_a_shell_as_elements_slots_and_empty_places(self) -> None:
        answer = _OneAnswerServer(200, _AVAILABLE).read()

        assert isinstance(answer, MethodAppDesignExportAvailable)
        assert isinstance(answer.design_export, DesignExport)
        shell = answer.design_export.shell
        band, content = shell.compose.children
        assert isinstance(band, DesignExportElement)
        assert (band.tag, band.attrs) == (DesignExportTag.DIV, {"data-shell-band": True})
        assert content == DesignExportSlot(slot=DesignExportSlotName.CONTENT)
        assert shell.run.children[0] is None

    @pytest.mark.parametrize(
        ("body", "full"),
        [
            pytest.param({"method_id": _METHOD_ID, "status": "no_app"}, _NO_APP, id="no-app"),
            pytest.param({"method_id": _METHOD_ID, "status": "not_exported", "app_id": DesignExportBodies.APP_ID}, _NOT_EXPORTED, id="not-exported"),
        ],
    )
    def test_reads_what_a_status_does_not_bring_as_none_when_it_is_left_out(self, body: dict[str, Any], full: dict[str, Any]) -> None:
        assert _OneAnswerServer(200, body).read().model_dump(mode="json") == full

    def test_keeps_the_members_a_later_platform_adds(self) -> None:
        shell: dict[str, Any] = {**_DOCUMENT["shell"], "composer": {"tag": "section", "attrs": {}, "class_name": "", "children": [{"slot": "aside"}]}}
        body: dict[str, Any] = {**_AVAILABLE, "later": 1, "design_export": {**_DOCUMENT, "shell": shell, "motion": {"speed": 2}}}

        assert _OneAnswerServer(200, body).read().model_dump(mode="json") == body

    def test_reads_a_document_of_another_schema_version_as_it_was_stored(self) -> None:
        document: dict[str, Any] = {"schema_version": 2, "shells": []}

        answer = _OneAnswerServer(200, {**_AVAILABLE, "design_export": document}).read()

        assert isinstance(answer.design_export, UnknownDesignExport)
        assert answer.design_export.model_dump(mode="json") == document

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({**_NO_APP, "status": "pending"}, id="unknown-status"),
            pytest.param({**_NO_APP, "method_id": None}, id="no-method"),
            pytest.param({**_NOT_EXPORTED, "app_id": None}, id="not-exported-without-its-app"),
            pytest.param({**_AVAILABLE, "method_version": None}, id="available-without-its-version"),
            pytest.param({**_AVAILABLE, "published_at": None}, id="available-without-its-date"),
            pytest.param({**_AVAILABLE, "design_export": None}, id="available-without-its-document"),
            pytest.param({**_AVAILABLE, "design_export": {}}, id="document-without-its-version"),
            pytest.param({**_AVAILABLE, "design_export": {"schema_version": 1}}, id="malformed-document-of-a-known-version"),
        ],
    )
    def test_refuses_an_answer_it_cannot_read(self, body: dict[str, Any]) -> None:
        with pytest.raises(ApiResponseError) as caught:
            _OneAnswerServer(200, body).read()

        assert caught.value.problem.code == "client.response_unreadable"

    @pytest.mark.parametrize(("status", "code"), [(403, "auth.forbidden"), (404, "pipelex.catalog.not_found")])
    def test_relays_a_refusal(self, status: int, code: str) -> None:
        server = _OneAnswerServer(status, problem_document(code, status), content_type="application/problem+json")

        with pytest.raises(ApiResponseError) as caught:
            server.read()

        assert (caught.value.status, caught.value.problem.code) == (status, code)

    def test_refuses_a_versioned_method_id_before_any_request(self) -> None:
        server = _OneAnswerServer(200, _NO_APP)

        with pytest.raises(RequestArgumentError):
            server.read(f"{_METHOD_ID}@3")

        assert server.requests == []
