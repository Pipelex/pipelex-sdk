"""Tests for an organization's branding kits — `list_branding_kits` and `get_branding_kit`
(`GET /v1/branding/kits[/{kit_id}]`), the kit writes under `/v1/organizations/{org_id}/branding/kits`, and the kit a
method's app wears (`/v1/methods/{method_id}/branding/kit`).

The twin of `js/tests/branding-kits.test.ts`. Every request goes through an `httpx.MockTransport`, below the client's
`_send`, so what is asserted is what goes on the wire, the `Idempotency-Key` header included; the bodies are the
platform's own `BrandingKitResponse`, `BrandingKitListResponse`, `DeleteBrandingKitResponse` and
`MethodBrandingKitResponse` (`BrandingKitBodies`).
"""

from __future__ import annotations

import asyncio
import json
from typing import Any, cast

import httpx
import pytest
from pydantic import ValidationError

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import ApiResponseError, BrandingKitRefusalReason, RequestArgumentError
from pipelex_sdk.product_models import (
    BrandingFieldsUpdate,
    BrandingKit,
    BrandingKitCreate,
    BrandingKitList,
    BrandingKitSummary,
    BrandingKitUpdate,
    OrganizationBrandingUpdate,
)
from tests.unit.conftest import BASE_URL, problem_document, refused_argument
from tests.unit.test_data import BrandingBodies, BrandingKitBodies

_HEADER = "idempotency-key"
_ORG_ID = BrandingKitBodies.ORG_ID
_METHOD_ID = BrandingKitBodies.METHOD_ID
_DEFAULT_KIT_ID = BrandingKitBodies.DEFAULT_KIT_ID
_EVENT_KIT_ID = BrandingKitBodies.EVENT_KIT_ID
_WORKSPACE_ID = BrandingKitBodies.WORKSPACE_ID
_PROJECT_ID = BrandingKitBodies.PROJECT_ID
_OWNERS = [
    pytest.param({"workspace_id": _WORKSPACE_ID}, f"workspace_id={_WORKSPACE_ID}", id="workspace"),
    pytest.param({"project_id": _PROJECT_ID}, f"project_id={_PROJECT_ID}", id="project"),
]
_KITS_PATH = f"/v1/organizations/{_ORG_ID}/branding/kits"
_METHOD_KIT_PATH = f"/v1/methods/{_METHOD_ID}/branding/kit"
_KIT_LIST: dict[str, Any] = {
    "org_id": _ORG_ID,
    "default_kit_id": _DEFAULT_KIT_ID,
    "kits": [BrandingKitBodies.summary_of(BrandingKitBodies.DEFAULT_KIT), BrandingKitBodies.summary_of(BrandingKitBodies.EVENT_KIT)],
}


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


class TestClientBrandingKits:
    # ----- list_branding_kits ------------------------------------------------------------------

    def test_lists_every_kit_and_the_default(self) -> None:
        server = _RecordingServer({"/v1/branding/kits": [httpx.Response(200, json=_KIT_LIST)]})

        kit_list = asyncio.run(server.client().list_branding_kits())

        [request] = server.requests
        assert (request.method, str(request.url)) == ("GET", f"{BASE_URL}/v1/branding/kits")
        assert request.content == b""
        assert isinstance(kit_list, BrandingKitList)
        assert kit_list.model_dump(mode="json") == _KIT_LIST
        assert [kit.name for kit in kit_list.kits] == ["Acme Corp", "Summit 2027"]
        assert [kit.kit_id for kit in kit_list.kits if kit.is_default] == [kit_list.default_kit_id]

    def test_lists_an_organization_with_no_kit_as_no_kit_and_no_default(self) -> None:
        body: dict[str, Any] = {"org_id": _ORG_ID, "default_kit_id": None, "kits": []}
        server = _RecordingServer({"/v1/branding/kits": [httpx.Response(200, json=body)]})

        kit_list = asyncio.run(server.client().list_branding_kits())

        assert kit_list.model_dump(mode="json") == body

    def test_reads_each_listed_kit_choices_and_dark_logos_as_get_branding_reads_them(self) -> None:
        summary = BrandingKitBodies.summary_of(BrandingKitBodies.EVENT_KIT)
        older = {key: value for key, value in summary.items() if key not in {"dark_square_logo", "dark_wide_logo"}}
        body = {**_KIT_LIST, "kits": [{**older, "preset": 3, "shell": ["masthead"], "typeface": {"id": "x"}}]}
        server = _RecordingServer({"/v1/branding/kits": [httpx.Response(200, json=body)]})

        kit_list = asyncio.run(server.client().list_branding_kits())

        assert [kit.model_dump(mode="json") for kit in kit_list.kits] == [{**summary, "preset": None, "shell": None, "typeface": None}]

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"org_id": _ORG_ID, "default_kit_id": None}, id="no-kits"),
            pytest.param({"org_id": _ORG_ID, "default_kit_id": None, "kits": {}}, id="kits-not-a-list"),
            pytest.param({"org_id": _ORG_ID, "default_kit_id": None, "kits": ["kit_1"]}, id="a-kit-not-an-object"),
        ],
    )
    def test_refuses_a_list_it_cannot_read(self, body: dict[str, Any]) -> None:
        server = _RecordingServer({"/v1/branding/kits": [httpx.Response(200, json=body)]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().list_branding_kits())

        assert caught.value.problem.code == "client.response_unreadable"

    @pytest.mark.parametrize(("owner", "query"), _OWNERS)
    def test_lists_the_kits_of_the_owner_named_in_the_query(self, owner: dict[str, str], query: str) -> None:
        server = _RecordingServer({"/v1/branding/kits": [httpx.Response(200, json=_KIT_LIST)]})

        kit_list = asyncio.run(server.client().list_branding_kits(**owner))

        assert [str(request.url) for request in server.requests] == [f"{BASE_URL}/v1/branding/kits?{query}"]
        assert kit_list.model_dump(mode="json") == _KIT_LIST

    def test_refuses_to_list_a_workspace_and_a_project_together_before_any_request(self) -> None:
        server = _RecordingServer({})

        with pytest.raises(RequestArgumentError) as caught:
            asyncio.run(server.client().list_branding_kits(workspace_id=_WORKSPACE_ID, project_id=_PROJECT_ID))

        assert refused_argument(caught.value) == {"argument": "project_id", "reason": "mutually_exclusive"}
        assert server.requests == []

    def test_a_summary_carries_no_design_system_and_none_of_the_organization_fields(self) -> None:
        for field in ("design_system", "org_id", "org_name", "white_label", "kit_name"):
            assert field not in BrandingKitSummary.model_fields

    # ----- get_branding_kit --------------------------------------------------------------------

    def test_gets_one_kit_with_its_design_system(self) -> None:
        path = f"/v1/branding/kits/{_DEFAULT_KIT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=BrandingKitBodies.DEFAULT_KIT)]})

        kit = asyncio.run(server.client().get_branding_kit(_DEFAULT_KIT_ID))

        [request] = server.requests
        assert (request.method, str(request.url)) == ("GET", f"{BASE_URL}{path}")
        assert isinstance(kit, BrandingKit)
        assert kit.model_dump(mode="json") == BrandingKitBodies.DEFAULT_KIT
        assert kit.is_default is True
        assert kit.design_system == {"color": {"$type": "color"}}

    @pytest.mark.parametrize(("owner", "query"), _OWNERS)
    def test_gets_a_kit_among_those_of_the_owner_named_in_the_query(self, owner: dict[str, str], query: str) -> None:
        path = f"/v1/branding/kits/{_EVENT_KIT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=BrandingKitBodies.EVENT_KIT)]})

        kit = asyncio.run(server.client().get_branding_kit(_EVENT_KIT_ID, **owner))

        assert [str(request.url) for request in server.requests] == [f"{BASE_URL}{path}?{query}"]
        assert kit.model_dump(mode="json") == BrandingKitBodies.EVENT_KIT

    def test_refuses_to_get_a_kit_of_a_workspace_and_a_project_together_before_any_request(self) -> None:
        server = _RecordingServer({})

        with pytest.raises(RequestArgumentError) as caught:
            asyncio.run(server.client().get_branding_kit(_EVENT_KIT_ID, workspace_id=_WORKSPACE_ID, project_id=_PROJECT_ID))

        assert refused_argument(caught.value) == {"argument": "project_id", "reason": "mutually_exclusive"}
        assert server.requests == []

    def test_reads_a_kit_choices_design_system_and_entitlement_as_get_branding_reads_them(self) -> None:
        path = f"/v1/branding/kits/{_DEFAULT_KIT_ID}"
        body = {**BrandingKitBodies.DEFAULT_KIT, "preset": 1, "design_system": "{}", "white_label": "true"}
        server = _RecordingServer({path: [httpx.Response(200, json=body)]})

        kit = asyncio.run(server.client().get_branding_kit(_DEFAULT_KIT_ID))

        expected = {**BrandingKitBodies.DEFAULT_KIT, "preset": None, "design_system": None, "white_label": False}
        assert kit.model_dump(mode="json") == expected

    def test_surfaces_a_kit_the_organization_does_not_have_as_a_refusal_naming_kit_id(self) -> None:
        path = "/v1/branding/kits/kit_of_another_org"
        server = _RecordingServer({path: [_refusal(422, "request.invalid", params={"field": "kit_id"}, location={"field": "kit_id"})]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().get_branding_kit("kit_of_another_org"))

        assert (caught.value.status, caught.value.problem.code) == (422, "request.invalid")
        assert caught.value.problem.location is not None
        assert caught.value.problem.location.field == "kit_id"

    # ----- create_branding_kit -----------------------------------------------------------------

    def test_creates_a_kit_with_its_name_and_branding_and_reads_the_201(self) -> None:
        server = _RecordingServer({_KITS_PATH: [httpx.Response(201, json=BrandingKitBodies.EVENT_KIT)]})
        create = BrandingKitCreate(name="Summit 2027", colors=None, preset="warm")

        kit = asyncio.run(server.client().create_branding_kit(_ORG_ID, create))

        [request] = server.requests
        assert (request.method, request.url.path) == ("POST", _KITS_PATH)
        assert _sent_body(request) == {"name": "Summit 2027", "colors": None, "preset": "warm"}
        assert _HEADER not in request.headers
        assert kit.model_dump(mode="json") == BrandingKitBodies.EVENT_KIT

    def test_duplicates_a_kit_by_sending_another_kit_logo_which_the_answer_names_as_its_own_copy(self) -> None:
        copy = {**BrandingKitBodies.EVENT_KIT, "square_logo": {**BrandingBodies.SQUARE_LOGO, "uri": BrandingKitBodies.COPIED_LOGO_URI}}
        server = _RecordingServer({_KITS_PATH: [httpx.Response(201, json=copy)]})
        create = BrandingKitCreate(name="Acme Corp (copy)", square_logo=BrandingBodies.SQUARE_LOGO_URI)

        kit = asyncio.run(server.client().create_branding_kit(_ORG_ID, create))

        assert _sent_body(server.requests[0]) == {"name": "Acme Corp (copy)", "square_logo": BrandingBodies.SQUARE_LOGO_URI}
        assert kit.square_logo is not None
        assert kit.square_logo.uri == BrandingKitBodies.COPIED_LOGO_URI

    def test_creates_under_the_idempotency_key_given(self) -> None:
        server = _RecordingServer({_KITS_PATH: [httpx.Response(201, json=BrandingKitBodies.EVENT_KIT)]})

        asyncio.run(server.client().create_branding_kit(_ORG_ID, BrandingKitCreate(name="Summit 2027"), idempotency_key="kit-1"))

        assert server.requests[0].headers[_HEADER] == "kit-1"

    def test_refuses_a_malformed_idempotency_key_before_anything_is_sent(self) -> None:
        server = _RecordingServer({})

        with pytest.raises(RequestArgumentError) as caught:
            asyncio.run(server.client().create_branding_kit(_ORG_ID, BrandingKitCreate(name="Summit 2027"), idempotency_key="a key"))

        assert str(caught.value).endswith("Leave it out to create the kit without one.")
        assert server.requests == []

    def test_a_creation_needs_a_name(self) -> None:
        with pytest.raises(ValidationError):
            BrandingKitCreate.model_validate({"preset": "warm"})

    @pytest.mark.parametrize(
        "reason", [BrandingKitRefusalReason.NAME_TAKEN, BrandingKitRefusalReason.LIMIT, BrandingKitRefusalReason.PERSONAL_ORGANIZATION]
    )
    def test_surfaces_a_creation_refused_as_not_manageable_with_its_reason(self, reason: BrandingKitRefusalReason) -> None:
        server = _RecordingServer({_KITS_PATH: [_refusal(409, "pipelex.org.not_manageable", params={"reason": reason})]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().create_branding_kit(_ORG_ID, BrandingKitCreate(name="Acme corp")))

        assert (caught.value.status, caught.value.problem.code) == (409, "pipelex.org.not_manageable")
        assert caught.value.problem.params is not None
        assert BrandingKitRefusalReason(caught.value.problem.params.as_wire()["reason"]) == reason

    def test_names_the_reasons_a_kit_write_is_refused_as_not_manageable(self) -> None:
        assert {str(reason) for reason in BrandingKitRefusalReason} == {
            "branding_kit_changed",
            "default_branding_kit",
            "branding_kit_name_taken",
            "branding_kit_limit",
            "personal_organization",
        }

    # ----- update_branding_kit -----------------------------------------------------------------

    def test_renames_a_kit_with_an_update_setting_the_name_alone(self) -> None:
        path = f"{_KITS_PATH}/{_EVENT_KIT_ID}"
        renamed = {**BrandingKitBodies.EVENT_KIT, "kit_name": "Summit 2028"}
        server = _RecordingServer({path: [httpx.Response(200, json=renamed)]})

        kit = asyncio.run(server.client().update_branding_kit(_ORG_ID, _EVENT_KIT_ID, BrandingKitUpdate(name="Summit 2028")))

        [request] = server.requests
        assert (request.method, request.url.path) == ("PATCH", path)
        assert _sent_body(request) == {"name": "Summit 2028"}
        assert kit.kit_name == "Summit 2028"

    def test_an_update_leaves_the_name_out_to_keep_it(self) -> None:
        path = f"{_KITS_PATH}/{_EVENT_KIT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=BrandingKitBodies.EVENT_KIT)]})

        asyncio.run(server.client().update_branding_kit(_ORG_ID, _EVENT_KIT_ID, BrandingKitUpdate(preset="warm", wide_logo=None)))

        assert _sent_body(server.requests[0]) == {"preset": "warm", "wide_logo": None}

    def test_an_update_refuses_a_none_name_since_a_kit_always_has_one(self) -> None:
        with pytest.raises(ValidationError, match="A kit always has a name"):
            BrandingKitUpdate(name=None)

    def test_the_kit_writes_take_the_branding_write_fields(self) -> None:
        branding_fields = set(BrandingFieldsUpdate.model_fields)
        assert set(OrganizationBrandingUpdate.model_fields) == branding_fields | {"expected_revision"}
        assert set(BrandingKitCreate.model_fields) == branding_fields | {"name"}
        assert set(BrandingKitUpdate.model_fields) == branding_fields | {"name", "expected_revision"}
        assert BrandingKitCreate.model_fields["name"].is_required()
        assert not BrandingKitUpdate.model_fields["name"].is_required()

    def test_a_creation_refuses_an_expected_revision_since_it_reads_no_kit(self) -> None:
        with pytest.raises(ValidationError):
            BrandingKitCreate.model_validate({"name": "Summit 2027", "expected_revision": "r1"})

    def test_an_update_sends_the_revision_the_kit_was_read_at(self) -> None:
        path = f"{_KITS_PATH}/{_EVENT_KIT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=BrandingKitBodies.EVENT_KIT)]})
        revision = BrandingKitBodies.EVENT_KIT["revision"]

        asyncio.run(server.client().update_branding_kit(_ORG_ID, _EVENT_KIT_ID, BrandingKitUpdate(preset="warm", expected_revision=revision)))

        assert _sent_body(server.requests[0]) == {"preset": "warm", "expected_revision": revision}

    def test_an_update_refuses_a_none_revision_since_the_kit_is_named(self) -> None:
        with pytest.raises(ValidationError, match="expects a revision"):
            BrandingKitUpdate(expected_revision=None)

    def test_surfaces_a_kit_written_since_it_was_read_as_not_manageable_naming_expected_revision(self) -> None:
        path = f"{_KITS_PATH}/{_EVENT_KIT_ID}"
        refusal = _refusal(409, "pipelex.org.not_manageable", params={"reason": "branding_kit_changed"}, location={"field": "expected_revision"})
        server = _RecordingServer({path: [refusal]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().update_branding_kit(_ORG_ID, _EVENT_KIT_ID, BrandingKitUpdate(preset="warm", expected_revision="stale")))

        assert (caught.value.status, caught.value.problem.code) == (409, "pipelex.org.not_manageable")
        assert caught.value.problem.params is not None
        assert BrandingKitRefusalReason(caught.value.problem.params.as_wire()["reason"]) == BrandingKitRefusalReason.KIT_CHANGED
        assert caught.value.problem.location is not None
        assert caught.value.problem.location.field == "expected_revision"

    def test_reads_a_kit_revision_left_out_or_of_another_type_as_none(self) -> None:
        older = {key: value for key, value in BrandingKitBodies.EVENT_KIT.items() if key != "revision"}
        odd_summary = {**BrandingKitBodies.summary_of(BrandingKitBodies.DEFAULT_KIT), "revision": 7}
        server = _RecordingServer(
            {
                f"/v1/branding/kits/{_EVENT_KIT_ID}": [httpx.Response(200, json=BrandingKitBodies.EVENT_KIT), httpx.Response(200, json=older)],
                "/v1/branding/kits": [httpx.Response(200, json={**_KIT_LIST, "kits": [odd_summary]})],
            }
        )
        client = server.client()

        kit = asyncio.run(client.get_branding_kit(_EVENT_KIT_ID))
        older_kit = asyncio.run(client.get_branding_kit(_EVENT_KIT_ID))
        kit_list = asyncio.run(client.list_branding_kits())

        assert kit.revision == BrandingKitBodies.EVENT_KIT["revision"]
        assert older_kit.revision is None
        assert [summary.revision for summary in kit_list.kits] == [None]

    # ----- set_default_branding_kit ------------------------------------------------------------

    def test_makes_a_kit_the_default_with_no_body(self) -> None:
        path = f"{_KITS_PATH}/{_EVENT_KIT_ID}/default"
        server = _RecordingServer({path: [httpx.Response(200, json={**BrandingKitBodies.EVENT_KIT, "is_default": True})]})

        kit = asyncio.run(server.client().set_default_branding_kit(_ORG_ID, _EVENT_KIT_ID))

        [request] = server.requests
        assert (request.method, request.url.path) == ("POST", path)
        assert request.content == b""
        assert kit.is_default is True

    # ----- delete_branding_kit -----------------------------------------------------------------

    def test_deletes_a_kit_under_the_key_given_and_reads_the_methods_moved(self) -> None:
        path = f"{_KITS_PATH}/{_EVENT_KIT_ID}"
        server = _RecordingServer({path: [httpx.Response(200, json=BrandingKitBodies.DELETION)]})

        deletion = asyncio.run(server.client().delete_branding_kit(_ORG_ID, _EVENT_KIT_ID, idempotency_key="delete-1"))

        [request] = server.requests
        assert (request.method, request.url.path) == ("DELETE", path)
        assert request.headers[_HEADER] == "delete-1"
        assert deletion.model_dump(mode="json") == BrandingKitBodies.DELETION
        assert deletion.moved_method_ids == [_METHOD_ID]

    def test_surfaces_the_refusal_of_the_default_kit_which_is_never_deleted(self) -> None:
        path = f"{_KITS_PATH}/{_DEFAULT_KIT_ID}"
        server = _RecordingServer({path: [_refusal(409, "pipelex.org.not_manageable", params={"reason": "default_branding_kit"})]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().delete_branding_kit(_ORG_ID, _DEFAULT_KIT_ID))

        assert caught.value.problem.params is not None
        assert BrandingKitRefusalReason(caught.value.problem.params.as_wire()["reason"]) == BrandingKitRefusalReason.DEFAULT_KIT

    @pytest.mark.parametrize(
        "response",
        [
            pytest.param(httpx.Response(200), id="empty"),
            pytest.param(httpx.Response(200, json={"org_id": _ORG_ID, "deleted_kit_id": _EVENT_KIT_ID}), id="partial"),
        ],
    )
    def test_refuses_a_deletion_answer_it_cannot_read(self, response: httpx.Response) -> None:
        path = f"{_KITS_PATH}/{_EVENT_KIT_ID}"
        server = _RecordingServer({path: [response]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().delete_branding_kit(_ORG_ID, _EVENT_KIT_ID))

        assert caught.value.problem.code == "client.response_unreadable"

    # ----- the kit a method's app wears --------------------------------------------------------

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"method_id": _METHOD_ID, "kit_id": None, "kit": BrandingKitBodies.DEFAULT_KIT}, id="follows-the-default"),
            pytest.param({"method_id": _METHOD_ID, "kit_id": _EVENT_KIT_ID, "kit": BrandingKitBodies.EVENT_KIT}, id="names-a-kit"),
            pytest.param({"method_id": _METHOD_ID, "kit_id": None, "kit": None}, id="no-kit-at-all"),
        ],
    )
    def test_gets_the_kit_a_method_app_wears(self, body: dict[str, Any]) -> None:
        server = _RecordingServer({_METHOD_KIT_PATH: [httpx.Response(200, json=body)]})

        method_kit = asyncio.run(server.client().get_method_branding_kit(_METHOD_ID))

        [request] = server.requests
        assert (request.method, request.url.path) == ("GET", _METHOD_KIT_PATH)
        assert method_kit.model_dump(mode="json") == body

    def test_reads_the_kit_a_method_wears_as_get_branding_kit_reads_a_kit(self) -> None:
        body = {"method_id": _METHOD_ID, "kit_id": _EVENT_KIT_ID, "kit": {**BrandingKitBodies.EVENT_KIT, "shell": 4}}
        server = _RecordingServer({_METHOD_KIT_PATH: [httpx.Response(200, json=body)]})

        method_kit = asyncio.run(server.client().get_method_branding_kit(_METHOD_ID))

        assert method_kit.kit is not None
        assert method_kit.kit.model_dump(mode="json") == {**BrandingKitBodies.EVENT_KIT, "shell": None}

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"method_id": _METHOD_ID, "kit_id": None, "kit": "kit_1"}, id="kit-not-an-object"),
            pytest.param({"method_id": _METHOD_ID, "kit_id": None}, id="kit-missing"),
        ],
    )
    def test_refuses_a_method_kit_answer_whose_kit_is_missing_or_neither_a_kit_nor_none(self, body: dict[str, Any]) -> None:
        server = _RecordingServer({_METHOD_KIT_PATH: [httpx.Response(200, json=body)]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().get_method_branding_kit(_METHOD_ID))

        assert caught.value.problem.code == "client.response_unreadable"

    @pytest.mark.parametrize("kit_id", [pytest.param(_EVENT_KIT_ID, id="a-kit"), pytest.param(None, id="the-default")])
    def test_names_the_kit_a_method_app_wears(self, kit_id: str | None) -> None:
        body = {"method_id": _METHOD_ID, "kit_id": kit_id, "kit": BrandingKitBodies.EVENT_KIT}
        server = _RecordingServer({_METHOD_KIT_PATH: [httpx.Response(200, json=body)]})

        method_kit = asyncio.run(server.client().set_method_branding_kit(_METHOD_ID, kit_id))

        [request] = server.requests
        assert (request.method, request.url.path) == ("PUT", _METHOD_KIT_PATH)
        assert _sent_body(request) == {"kit_id": kit_id}
        assert method_kit.kit_id == kit_id

    @pytest.mark.parametrize("kit_id", [pytest.param("", id="empty"), pytest.param(7, id="not-a-string")])
    def test_refuses_a_kit_id_that_is_neither_a_kit_nor_none_before_anything_is_sent(self, kit_id: object) -> None:
        server = _RecordingServer({})

        with pytest.raises(RequestArgumentError) as caught:
            asyncio.run(server.client().set_method_branding_kit(_METHOD_ID, cast("str", kit_id)))

        assert caught.value.problem.params is not None
        assert caught.value.problem.params.as_wire()["argument"] == "kit_id"
        assert server.requests == []

    def test_surfaces_a_kit_the_organization_does_not_have_named_on_a_method(self) -> None:
        server = _RecordingServer({_METHOD_KIT_PATH: [_refusal(422, "request.invalid", location={"field": "kit_id"})]})

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(server.client().set_method_branding_kit(_METHOD_ID, "kit_gone"))

        assert caught.value.problem.location is not None
        assert caught.value.problem.location.field == "kit_id"
