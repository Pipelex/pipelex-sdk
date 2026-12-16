"""Tests for a branding kit's document templates — `list_branding_templates` (`GET /v1/branding/templates`) and the
template writes under `/v1/organizations/{org_id}/branding/templates`.

The twin of `js/tests/branding-templates.test.ts`. Every request goes through an `httpx.MockTransport`, below the
client's `_send`, so what is asserted is what goes on the wire, the `Idempotency-Key` header included; the bodies are
the platform's own `DocumentTemplateResponse`, `DocumentTemplateListResponse` and `DeleteDocumentTemplateResponse`
(`DocumentTemplateBodies`). Each call runs under `_run`, whose ceiling makes a call that waits a failure rather than
a hang.
"""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any, TypeVar

import httpx
import pytest
from pydantic import ValidationError

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import ApiResponseError, DocumentTemplateRefusalCode, DocumentTemplateRefusalReason, RequestArgumentError
from pipelex_sdk.product_models import (
    DocumentTemplate,
    DocumentTemplateCreate,
    DocumentTemplateFormat,
    DocumentTemplateList,
    DocumentTemplateRole,
    DocumentTemplateUpdate,
)
from tests.unit.conftest import BASE_URL, problem_document, refused_argument
from tests.unit.test_data import DocumentTemplateBodies

if TYPE_CHECKING:
    from collections.abc import Coroutine

_HEADER = "idempotency-key"
_ORG_ID = DocumentTemplateBodies.ORG_ID
_DEFAULT_KIT_ID = DocumentTemplateBodies.DEFAULT_KIT_ID
_EVENT_KIT_ID = DocumentTemplateBodies.EVENT_KIT_ID
_WORKSPACE_ID = DocumentTemplateBodies.WORKSPACE_ID
_PROJECT_ID = DocumentTemplateBodies.PROJECT_ID
_LETTERHEAD_ID = DocumentTemplateBodies.LETTERHEAD_ID
_REPORT_ID = DocumentTemplateBodies.REPORT_ID
_UPLOAD_URI = DocumentTemplateBodies.UPLOAD_URI
_LIST_PATH = "/v1/branding/templates"
_TEMPLATES_PATH = f"/v1/organizations/{_ORG_ID}/branding/templates"
#: Each call's own ceiling: every answer is mocked, so a call that waits is a call that hangs.
_CALL_TIMEOUT_SECONDS = 5.0

_ResultT = TypeVar("_ResultT")


def _run(call: Coroutine[Any, Any, _ResultT]) -> _ResultT:
    return asyncio.run(asyncio.wait_for(call, timeout=_CALL_TIMEOUT_SECONDS))


class _RecordingServer:
    """A server answering each path from a queue and recording every request it receives."""

    def __init__(self, answers: dict[str, list[httpx.Response]]) -> None:
        self.answers = answers
        self.requests: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.answers[request.url.path].pop(0)

    def client(self) -> PipelexAPIClient:
        client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)
        client.client = httpx.AsyncClient(transport=httpx.MockTransport(self.handle))
        return client


def _sent_body(request: httpx.Request) -> Any:
    return json.loads(request.content) if request.content else None


def _refusal(status: int, code: str, **members: Any) -> httpx.Response:
    return httpx.Response(status, json=problem_document(code, status, **members), headers={"content-type": "application/problem+json"})


class TestClientBrandingTemplates:
    # ----- list_branding_templates -------------------------------------------------------------

    def test_lists_the_default_kits_templates(self) -> None:
        server = _RecordingServer({_LIST_PATH: [httpx.Response(200, json=DocumentTemplateBodies.LIST)]})

        template_list = _run(server.client().list_branding_templates())

        [request] = server.requests
        assert (request.method, str(request.url)) == ("GET", f"{BASE_URL}{_LIST_PATH}")
        assert request.content == b""
        assert isinstance(template_list, DocumentTemplateList)
        assert template_list.model_dump(mode="json") == DocumentTemplateBodies.LIST
        assert [template.role for template in template_list.templates] == [DocumentTemplateRole.LETTERHEAD, DocumentTemplateRole.REPORT]
        assert [template.format for template in template_list.templates] == [DocumentTemplateFormat.DOCX, DocumentTemplateFormat.HTML]

    def test_names_the_kit_to_list_in_the_query(self) -> None:
        body: dict[str, Any] = {"org_id": _ORG_ID, "kit_id": _EVENT_KIT_ID, "templates": []}
        server = _RecordingServer({_LIST_PATH: [httpx.Response(200, json=body)]})

        template_list = _run(server.client().list_branding_templates(kit_id=_EVENT_KIT_ID))

        [request] = server.requests
        assert str(request.url) == f"{BASE_URL}{_LIST_PATH}?kit_id={_EVENT_KIT_ID}"
        assert template_list.model_dump(mode="json") == body

    @pytest.mark.parametrize(
        ("owner", "query"),
        [
            pytest.param({"workspace_id": _WORKSPACE_ID}, f"workspace_id={_WORKSPACE_ID}", id="workspace"),
            pytest.param({"project_id": _PROJECT_ID}, f"project_id={_PROJECT_ID}", id="project"),
        ],
    )
    def test_names_the_owner_whose_kits_it_reads_in_the_query(self, owner: dict[str, str], query: str) -> None:
        body: dict[str, Any] = {"org_id": _ORG_ID, "kit_id": _EVENT_KIT_ID, "templates": []}
        server = _RecordingServer({_LIST_PATH: [httpx.Response(200, json=body), httpx.Response(200, json=body)]})

        _run(server.client().list_branding_templates(**owner))
        _run(server.client().list_branding_templates(kit_id=_EVENT_KIT_ID, **owner))

        assert [str(request.url) for request in server.requests] == [
            f"{BASE_URL}{_LIST_PATH}?{query}",
            f"{BASE_URL}{_LIST_PATH}?kit_id={_EVENT_KIT_ID}&{query}",
        ]

    def test_refuses_a_workspace_and_a_project_together_before_any_request(self) -> None:
        server = _RecordingServer({})

        with pytest.raises(RequestArgumentError) as caught:
            _run(server.client().list_branding_templates(workspace_id=_WORKSPACE_ID, project_id=_PROJECT_ID))

        assert refused_argument(caught.value) == {"argument": "project_id", "reason": "mutually_exclusive"}
        assert server.requests == []

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"org_id": _ORG_ID, "kit_id": None, "templates": []}, id="no-kit"),
            pytest.param({"org_id": _ORG_ID, "templates": []}, id="kit-id-missing"),
            pytest.param({"org_id": _ORG_ID, "kit_id": 7, "templates": []}, id="kit-id-not-a-string"),
        ],
    )
    def test_reads_an_organization_with_no_kit_as_no_kit_and_no_template(self, body: dict[str, Any]) -> None:
        server = _RecordingServer({_LIST_PATH: [httpx.Response(200, json=body)]})

        template_list = _run(server.client().list_branding_templates())

        assert template_list.kit_id is None
        assert template_list.templates == []

    def test_reads_a_format_and_a_role_it_does_not_know_as_their_raw_strings(self) -> None:
        unknown = {**DocumentTemplateBodies.LETTERHEAD, "role": "Board minutes", "format": "markdown"}
        body = {**DocumentTemplateBodies.LIST, "templates": [unknown]}
        server = _RecordingServer({_LIST_PATH: [httpx.Response(200, json=body)]})

        [template] = _run(server.client().list_branding_templates()).templates

        assert template.role == "Board minutes"
        assert not isinstance(template.role, DocumentTemplateRole)
        assert template.format == "markdown"
        assert not isinstance(template.format, DocumentTemplateFormat)

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"org_id": _ORG_ID, "kit_id": None}, id="no-templates"),
            pytest.param({"org_id": _ORG_ID, "kit_id": None, "templates": {}}, id="templates-not-a-list"),
            pytest.param({"org_id": _ORG_ID, "kit_id": _DEFAULT_KIT_ID, "templates": [_LETTERHEAD_ID]}, id="a-template-not-an-object"),
        ],
    )
    def test_refuses_a_list_it_cannot_read(self, body: dict[str, Any]) -> None:
        server = _RecordingServer({_LIST_PATH: [httpx.Response(200, json=body)]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().list_branding_templates())

        assert caught.value.problem.code == "client.response_unreadable"

    def test_hands_back_the_refusal_of_a_kit_the_organization_does_not_have(self) -> None:
        refusal = _refusal(422, "request.invalid", params={"field": "kit_id"}, location={"field": "kit_id"})
        server = _RecordingServer({_LIST_PATH: [refusal]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().list_branding_templates(kit_id="kit_of_another_org"))

        assert caught.value.status == 422
        assert caught.value.problem.code == "request.invalid"
        assert caught.value.problem.location is not None
        assert caught.value.problem.location.field == "kit_id"

    # ----- add_branding_template ---------------------------------------------------------------

    def test_adds_a_template_with_the_file_and_the_role_alone(self) -> None:
        server = _RecordingServer({_TEMPLATES_PATH: [httpx.Response(201, json=DocumentTemplateBodies.LETTERHEAD)]})

        template = _run(server.client().add_branding_template(_ORG_ID, DocumentTemplateCreate(file=_UPLOAD_URI, role="letterhead")))

        [request] = server.requests
        assert (request.method, request.url.path) == ("POST", _TEMPLATES_PATH)
        assert request.headers["content-type"] == "application/json"
        assert _sent_body(request) == {"file": _UPLOAD_URI, "role": "letterhead"}
        assert _HEADER not in request.headers
        assert isinstance(template, DocumentTemplate)
        assert template.model_dump(mode="json") == DocumentTemplateBodies.LETTERHEAD

    def test_sends_the_name_and_the_kit_it_is_given(self) -> None:
        on_event = {**DocumentTemplateBodies.LETTERHEAD, "kit_id": _EVENT_KIT_ID}
        server = _RecordingServer({_TEMPLATES_PATH: [httpx.Response(201, json=on_event)]})
        create = DocumentTemplateCreate(
            file=DocumentTemplateBodies.LETTERHEAD["uri"],
            role=DocumentTemplateRole.LETTERHEAD,
            filename="Summit letterhead.docx",
            kit_id=_EVENT_KIT_ID,
        )

        template = _run(server.client().add_branding_template(_ORG_ID, create))

        assert _sent_body(server.requests[0]) == {
            "file": DocumentTemplateBodies.LETTERHEAD["uri"],
            "role": "letterhead",
            "filename": "Summit letterhead.docx",
            "kit_id": _EVENT_KIT_ID,
        }
        assert template.kit_id == _EVENT_KIT_ID

    def test_sends_the_idempotency_key_it_is_given(self) -> None:
        server = _RecordingServer({_TEMPLATES_PATH: [httpx.Response(201, json=DocumentTemplateBodies.LETTERHEAD)]})

        _run(server.client().add_branding_template(_ORG_ID, DocumentTemplateCreate(file=_UPLOAD_URI, role="letterhead"), idempotency_key="tpl-1"))

        assert server.requests[0].headers[_HEADER] == "tpl-1"

    def test_refuses_a_malformed_idempotency_key_before_any_request(self) -> None:
        server = _RecordingServer({})

        with pytest.raises(RequestArgumentError) as caught:
            _run(server.client().add_branding_template(_ORG_ID, DocumentTemplateCreate(file=_UPLOAD_URI, role="letterhead"), idempotency_key="a key"))

        assert str(caught.value).endswith("Leave it out to add the template without one.")
        assert server.requests == []

    @pytest.mark.parametrize("reason", list(DocumentTemplateRefusalCode))
    def test_hands_back_the_refusal_of_a_file_the_platform_read(self, reason: DocumentTemplateRefusalCode) -> None:
        refusal = _refusal(422, "request.unsupported", params={"field": "file", "reason": reason})
        server = _RecordingServer({_TEMPLATES_PATH: [refusal]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().add_branding_template(_ORG_ID, DocumentTemplateCreate(file=_UPLOAD_URI, role="letterhead")))

        assert caught.value.status == 422
        assert caught.value.problem.code == "request.unsupported"
        assert caught.value.problem.params is not None
        params = caught.value.problem.params.as_wire()
        assert params["field"] == "file"
        assert DocumentTemplateRefusalCode(params["reason"]) is reason

    @pytest.mark.parametrize("reason", list(DocumentTemplateRefusalReason))
    def test_hands_back_the_409_refusals(self, reason: DocumentTemplateRefusalReason) -> None:
        server = _RecordingServer({_TEMPLATES_PATH: [_refusal(409, "pipelex.org.not_manageable", params={"reason": reason})]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().add_branding_template(_ORG_ID, DocumentTemplateCreate(file=_UPLOAD_URI, role="Letterhead")))

        assert caught.value.status == 409
        assert caught.value.problem.code == "pipelex.org.not_manageable"
        assert caught.value.problem.params is not None
        assert DocumentTemplateRefusalReason(caught.value.problem.params.as_wire()["reason"]) is reason

    def test_names_every_refusal_reason_the_platform_gives(self) -> None:
        assert {member.value for member in DocumentTemplateRefusalCode} == {
            "template_not_an_upload",
            "template_not_found",
            "template_too_large",
            "template_type_not_accepted",
            "template_macro_enabled",
            "template_unreadable",
        }
        assert {member.value for member in DocumentTemplateRefusalReason} == {
            "branding_template_role_taken",
            "branding_template_limit",
            "personal_organization",
        }

    def test_hands_back_the_refusal_of_a_uri_that_is_not_a_storage_uri(self) -> None:
        server = _RecordingServer({_TEMPLATES_PATH: [_refusal(422, "pipelex.storage.uri_invalid", location={"field": "file"})]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().add_branding_template(_ORG_ID, DocumentTemplateCreate(file="https://example.com/a.docx", role="report")))

        assert caught.value.problem.code == "pipelex.storage.uri_invalid"
        assert caught.value.problem.location is not None
        assert caught.value.problem.location.field == "file"

    def test_the_body_refuses_a_field_the_platform_does_not_know(self) -> None:
        with pytest.raises(ValidationError):
            DocumentTemplateCreate.model_validate({"file": _UPLOAD_URI, "role": "report", "format": "docx"})

    # ----- update_branding_template ------------------------------------------------------------

    def test_updates_a_template_with_the_fields_it_sets_alone(self) -> None:
        path = f"{_TEMPLATES_PATH}/{_REPORT_ID}"
        renamed = {**DocumentTemplateBodies.REPORT, "role": "quarterly report", "filename": "Q4.html"}
        server = _RecordingServer({path: [httpx.Response(200, json=renamed)]})

        template = _run(
            server.client().update_branding_template(_ORG_ID, _REPORT_ID, DocumentTemplateUpdate(role="quarterly report", filename="Q4.html"))
        )

        [request] = server.requests
        assert (request.method, request.url.path) == ("PATCH", path)
        assert _sent_body(request) == {"role": "quarterly report", "filename": "Q4.html"}
        assert _HEADER not in request.headers
        assert template.model_dump(mode="json") == renamed

    def test_an_update_sends_none_as_nothing_and_an_empty_update_as_an_empty_body(self) -> None:
        path = f"{_TEMPLATES_PATH}/{_LETTERHEAD_ID}"
        answers = [httpx.Response(200, json=DocumentTemplateBodies.LETTERHEAD) for _ in range(2)]
        server = _RecordingServer({path: answers})
        client = server.client()

        _run(client.update_branding_template(_ORG_ID, _LETTERHEAD_ID, DocumentTemplateUpdate(file=_UPLOAD_URI, role=None)))
        _run(client.update_branding_template(_ORG_ID, _LETTERHEAD_ID, DocumentTemplateUpdate()))

        assert [_sent_body(request) for request in server.requests] == [{"file": _UPLOAD_URI}, {}]

    def test_hands_back_the_refusal_of_a_template_the_organization_does_not_have(self) -> None:
        path = f"{_TEMPLATES_PATH}/doctpl_gone"
        server = _RecordingServer({path: [_refusal(422, "request.invalid", location={"field": "template_id"})]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().update_branding_template(_ORG_ID, "doctpl_gone", DocumentTemplateUpdate(role="x")))

        assert caught.value.status == 422
        assert caught.value.problem.location is not None
        assert caught.value.problem.location.field == "template_id"

    # ----- delete_branding_template ------------------------------------------------------------

    def test_deletes_a_template_with_no_body(self) -> None:
        path = f"{_TEMPLATES_PATH}/{_REPORT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=DocumentTemplateBodies.DELETION)]})

        deletion = _run(server.client().delete_branding_template(_ORG_ID, _REPORT_ID))

        [request] = server.requests
        assert (request.method, request.url.path) == ("DELETE", path)
        assert request.content == b""
        assert _HEADER not in request.headers
        assert deletion.model_dump(mode="json") == DocumentTemplateBodies.DELETION

    def test_sends_the_deletions_idempotency_key(self) -> None:
        path = f"{_TEMPLATES_PATH}/{_REPORT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=DocumentTemplateBodies.DELETION)]})

        _run(server.client().delete_branding_template(_ORG_ID, _REPORT_ID, idempotency_key="del-1"))

        assert server.requests[0].headers[_HEADER] == "del-1"

    def test_refuses_a_malformed_deletion_key_before_any_request(self) -> None:
        server = _RecordingServer({})

        with pytest.raises(RequestArgumentError) as caught:
            _run(server.client().delete_branding_template(_ORG_ID, _REPORT_ID, idempotency_key=""))

        assert str(caught.value).endswith("Leave it out to delete the template without one.")
        assert server.requests == []

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"kit_id": _DEFAULT_KIT_ID, "deleted_template_id": _REPORT_ID}, id="no-org-id"),
            pytest.param({"org_id": _ORG_ID, "deleted_template_id": _REPORT_ID}, id="no-kit-id"),
            pytest.param({"org_id": _ORG_ID, "kit_id": _DEFAULT_KIT_ID}, id="no-deleted-template-id"),
            pytest.param({**DocumentTemplateBodies.DELETION, "kit_id": None}, id="kit-id-not-a-string"),
        ],
    )
    def test_refuses_a_deletion_it_cannot_read(self, body: dict[str, Any]) -> None:
        path = f"{_TEMPLATES_PATH}/{_REPORT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=body)]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().delete_branding_template(_ORG_ID, _REPORT_ID))

        assert caught.value.problem.code == "client.response_unreadable"

    def test_hands_back_the_refusal_of_a_runner(self) -> None:
        path = f"{_TEMPLATES_PATH}/{_REPORT_ID}"
        server = _RecordingServer({path: [_refusal(403, "auth.forbidden", params={"requirement": "member"})]})

        with pytest.raises(ApiResponseError) as caught:
            _run(server.client().delete_branding_template(_ORG_ID, _REPORT_ID))

        assert caught.value.status == 403
        assert caught.value.problem.code == "auth.forbidden"
