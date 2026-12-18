"""Tests for the Pipelex product surface — verb + path + body per route, model round-trips, `.code` branching.

Ports `pipelex-sdk-js/tests/product.test.ts`. `_send` is mocked; bodies use complete valid
shapes (Pydantic validates on the way back, unlike the TS interfaces).
"""

import asyncio
import inspect
import json
from typing import Any, cast

import httpx
import pytest
from pydantic import ValidationError
from pytest_mock import MockerFixture, MockType

from pipelex_sdk.client import RUN_CHARGES_BATCH_SIZE, PipelexAPIClient
from pipelex_sdk.errors import ApiResponseError, RequestArgumentError
from pipelex_sdk.product_models import (
    MethodDeletionState,
    MethodDetail,
    MethodDraftInput,
    MethodSummary,
    MethodWriteInput,
    OnboardingCurrentTool,
    OnboardingHeardFrom,
    OnboardingInputType,
    OnboardingRole,
    OnboardingSubmission,
    OrgRole,
    RunHistoryItem,
    RunListInclude,
    SavedMethodFile,
    UpdateRunInput,
)
from pipelex_sdk.runs import RunStatus
from tests.unit.conftest import problem_document, refused_argument

_BASE_URL = "http://localhost:8081"

# The platform's `MethodPublic` shape: `org_id` and `created_by_user_id` are required, and the draft is
# named by its tree digest alone.
_METHOD_BODY: dict[str, object] = {
    "method_id": "m1",
    "name": "M",
    "org_id": "org_1",
    "created_by_user_id": "u1",
    "created_at": "t",
    "updated_at": "t",
    "draft_digest": "sha256:5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47",
}

# One file of a saved tree, as `GET /v1/methods/{id}` lists it.
_SAVED_FILE: dict[str, object] = {
    "path": "main.mthds",
    "sha256": "0b5c4f1f7a3c4e9d2b8a6f0e1d3c5b7a9f2e4d6c8b0a1f3e5d7c9b2a4f6e8d0c",
    "size": 21,
    "url": "https://bucket.s3.amazonaws.com/org_1/blobs/0b5c?X-Amz-Signature=abc",
    "expires_at": "2026-10-12T09:15:00Z",
}


def _response(status_code: int, *, json_body: object | None = None, content: bytes | None = None) -> httpx.Response:
    request = httpx.Request("GET", f"{_BASE_URL}/x")
    if json_body is not None:
        return httpx.Response(status_code, json=json_body, request=request)
    if content is not None:
        return httpx.Response(status_code, content=content, request=request)
    return httpx.Response(status_code, request=request)


class _Sent:
    """The single `_send` call recorded by the spy, decoded for assertions."""

    def __init__(self, method: str, url: str, body: object | None) -> None:
        self.method = method
        self.url = url
        self.body = body


#: The counts of one method's run list, as the platform serializes them.
_RUN_FACETS: dict[str, Any] = {
    "total": {"count": 214, "is_exact": True},
    "matched": {"count": 37, "is_exact": True},
    "versions": [{"value": "12", "count": 20}, {"value": "draft", "count": 2}],
    "created_by": [{"value": "u1", "count": 30}],
    "statuses": [{"value": "PENDING", "count": 0}, {"value": "COMPLETED", "count": 30}],
    "created_from": [{"value": "2026-12-16T00:00:00+01:00", "count": 3}],
    "is_exact": True,
}


class TestClientProduct:
    def _client(self) -> PipelexAPIClient:
        return PipelexAPIClient(api_key="test-token", base_url=_BASE_URL)

    def _mock_send(self, mocker: MockerFixture, client: PipelexAPIClient, response: httpx.Response) -> MockType:
        return mocker.patch.object(client, "_send", mocker.AsyncMock(return_value=response))

    @staticmethod
    def _sent(send: MockType) -> _Sent:
        call = send.call_args
        content = call.kwargs["content"]
        body = json.loads(content) if content is not None else None
        return _Sent(method=call.args[0], url=call.args[1], body=body)

    # ── User profile ─────────────────────────────────────────────────

    def test_get_me(self, mocker: MockerFixture) -> None:
        client = self._client()
        profile = {"email": "a@b.com", "user_id": "u1", "full_name": "A B", "onboarding_completed_at": None}
        send = self._mock_send(mocker, client, _response(200, json_body=profile))

        result = asyncio.run(client.get_me())

        sent = self._sent(send)
        assert sent.method == "GET"
        assert sent.url == f"{_BASE_URL}/v1/me"
        assert result.email == "a@b.com"
        assert result.user_id == "u1"
        assert result.onboarding_completed_at is None

    # ── Methods catalog ──────────────────────────────────────────────

    def test_list_methods_returns_the_page_envelope(self, mocker: MockerFixture) -> None:
        """The route answers `{items, next_cursor}`; the rows are index projections, not full methods."""
        client = self._client()
        page = {
            "items": [{"method_id": "m1", "name": "M", "description": "d", "created_at": "t", "deletion_state": "pending"}],
            "next_cursor": "c1",
        }
        send = self._mock_send(mocker, client, _response(200, json_body=page))

        result = asyncio.run(client.list_methods())

        assert self._sent(send).url == f"{_BASE_URL}/v1/methods"
        assert result.next_cursor == "c1"
        assert result.items[0].method_id == "m1"
        assert result.items[0].description == "d"
        # A method mid-deletion stays listed, so a UI can render "Deleting…".
        assert result.items[0].deletion_state is MethodDeletionState.PENDING

    def test_list_methods_keeps_query_params_on_presence(self, mocker: MockerFixture) -> None:
        """An explicit empty `q` is forwarded — bad input the API should reject, not something to drop."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_methods(q="", limit=50, cursor="c/1"))

        assert self._sent(send).url == f"{_BASE_URL}/v1/methods?q=&limit=50&cursor=c%2F1"

    def test_list_methods_omits_absent_query_params_entirely(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_methods(limit=5))

        assert self._sent(send).url == f"{_BASE_URL}/v1/methods?limit=5"

    @pytest.mark.parametrize(("published", "expected"), [(True, "published=true"), (False, "published=false")])
    def test_list_methods_sends_published_as_the_wire_spells_it(self, mocker: MockerFixture, published: bool, expected: str) -> None:
        """`False` is a filter of its own (the methods never published), never omission, and never `False`."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_methods(q="invoice", published=published, limit=10))

        assert self._sent(send).url == f"{_BASE_URL}/v1/methods?q=invoice&{expected}&limit=10"

    @pytest.mark.parametrize(("created_by", "expected"), [("me", "created_by=me"), ("user_01ABC", "created_by=user_01ABC")])
    def test_list_methods_sends_created_by_beside_the_other_filters(self, mocker: MockerFixture, created_by: str, expected: str) -> None:
        """`"me"` or a member's user id, sent as `created_by` and combined with `q` and `published`."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_methods(q="invoice", published=True, created_by=created_by, limit=10))

        assert self._sent(send).url == f"{_BASE_URL}/v1/methods?q=invoice&published=true&{expected}&limit=10"

    def test_list_methods_omits_created_by_when_unset(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_methods(q="invoice", published=False))

        assert self._sent(send).url == f"{_BASE_URL}/v1/methods?q=invoice&published=false"

    def test_list_methods_parses_each_rows_author_and_a_row_without_one(self, mocker: MockerFixture) -> None:
        """A row names who created the method; a row from an older platform reads its author as `None`."""
        client = self._client()
        with_author = {"method_id": "m1", "name": "Mine", "created_at": "t", "created_by_user_id": "user_01ABC"}
        without_author = {"method_id": "m2", "name": "Older", "created_at": "t"}
        page = {"items": [with_author, without_author], "next_cursor": None}
        self._mock_send(mocker, client, _response(200, json_body=page))

        result = asyncio.run(client.list_methods(created_by="me"))

        first, second = result.items
        assert first.created_by_user_id == "user_01ABC"
        # A declared field, so it does not land in the extension-open overflow.
        assert first.model_extra == {}
        assert second.created_by_user_id is None

    def test_list_methods_parses_each_rows_publish_state(self, mocker: MockerFixture) -> None:
        """The three states a list tells apart from the row alone, `draft_digest` null on one of them."""
        client = self._client()
        latest_published = {
            "version": 3,
            "tree_digest": "sha256:" + "a" * 64,
            "crate_fingerprint": None,
            "runner_version": "0.73.0",
            "description": "Reads invoices",
            "published_at": "2026-10-12T09:00:00Z",
            "published_by": "user_1",
        }
        never_published = {
            "method_id": "m1",
            "name": "Draft only",
            "description": None,
            "created_at": "2026-10-12T10:00:00Z",
            "deletion_state": None,
            "latest_version": None,
            "latest_published": None,
            "draft_digest": "sha256:" + "b" * 64,
        }
        no_stored_digest = {
            **never_published,
            "method_id": "m2",
            "latest_version": 3,
            "latest_published": latest_published,
            "draft_digest": None,
        }
        draft_ahead = {**no_stored_digest, "method_id": "m3", "draft_digest": "sha256:" + "c" * 64}
        page = {"items": [never_published, no_stored_digest, draft_ahead], "next_cursor": None}
        self._mock_send(mocker, client, _response(200, json_body=page))

        result = asyncio.run(client.list_methods(published=True))

        first, second, third = result.items
        assert first.latest_version is None
        assert first.latest_published is None
        assert first.draft_digest == "sha256:" + "b" * 64
        assert second.latest_version == 3
        assert second.latest_published is not None
        assert second.latest_published.version == 3
        assert second.latest_published.tree_digest == "sha256:" + "a" * 64
        assert second.latest_published.crate_fingerprint is None
        assert second.draft_digest is None
        assert third.latest_published is not None
        assert third.draft_digest != third.latest_published.tree_digest
        # Declared fields, so none of them lands in the extension-open overflow.
        assert second.model_extra == {}

    def test_list_methods_reads_a_row_without_the_publish_state_as_none(self, mocker: MockerFixture) -> None:
        """A platform that serves no publish state still answers a row the SDK reads."""
        client = self._client()
        page = {"items": [{"method_id": "m1", "name": "M", "created_at": "t"}], "next_cursor": None}
        self._mock_send(mocker, client, _response(200, json_body=page))

        result = asyncio.run(client.list_methods())

        row = result.items[0]
        assert isinstance(row, MethodSummary)
        assert row.latest_version is None
        assert row.latest_published is None
        assert row.draft_digest is None

    def test_get_method_parses_the_method_with_its_draft_files(self, mocker: MockerFixture) -> None:
        """The read is a `MethodDetail`: the method, and the draft's tree as a listing of linked files."""
        client = self._client()
        body = {**_METHOD_BODY, "description": "d", "files": [_SAVED_FILE]}
        self._mock_send(mocker, client, _response(200, json_body=body))

        method = asyncio.run(client.get_method("m1"))

        assert isinstance(method, MethodDetail)
        assert method.org_id == "org_1"
        assert method.created_by_user_id == "u1"
        assert method.description == "d"
        assert method.deletion_state is None
        assert method.draft_digest == _METHOD_BODY["draft_digest"]
        assert method.files == [SavedMethodFile.model_validate(_SAVED_FILE)]
        assert method.model_extra == {}

    def test_get_method_reads_an_empty_draft(self, mocker: MockerFixture) -> None:
        """An empty draft names no tree: its digest is null and its listing empty."""
        client = self._client()
        self._mock_send(mocker, client, _response(200, json_body={**_METHOD_BODY, "draft_digest": None, "files": []}))

        method = asyncio.run(client.get_method("m1"))

        assert isinstance(method, MethodDetail)
        assert method.draft_digest is None
        assert method.files == []

    def test_get_method_without_its_files_is_an_answer_it_cannot_read(self, mocker: MockerFixture) -> None:
        """`files` is what the read is for, so a body without it is no method read."""
        client = self._client()
        self._mock_send(mocker, client, _response(200, json_body=_METHOD_BODY))

        with pytest.raises(ApiResponseError, match="a body that is not the answer the route returns"):
            asyncio.run(client.get_method("m1"))

    @pytest.mark.parametrize("retired", ["mthds", "python"])
    def test_the_save_inputs_refuse_the_retired_source_fields(self, retired: str) -> None:
        """No old field is kept: a caller still sending `mthds` or `python` is told so, never silently dropped."""
        with pytest.raises(ValidationError, match=retired):
            MethodWriteInput.model_validate({"name": "M", retired: "src"})
        with pytest.raises(ValidationError, match=retired):
            MethodDraftInput.model_validate({"files": None, retired: "src"})

    def test_get_method_encodes_id(self, mocker: MockerFixture) -> None:
        client = self._client()
        body: dict[str, object] = {**_METHOD_BODY, "method_id": "a/b", "files": []}
        send = self._mock_send(mocker, client, _response(200, json_body=body))

        asyncio.run(client.get_method("a/b"))

        assert self._sent(send).url == f"{_BASE_URL}/v1/methods/a%2Fb"

    def test_create_method_posts_write_body(self, mocker: MockerFixture) -> None:
        client = self._client()
        body = _METHOD_BODY
        send = self._mock_send(mocker, client, _response(200, json_body=body))

        asyncio.run(client.create_method(MethodWriteInput(name="M", files={"main.mthds": "src"}, input_data={"a": 1})))

        sent = self._sent(send)
        assert sent.method == "POST"
        assert sent.url == f"{_BASE_URL}/v1/methods"
        assert sent.body == {"name": "M", "files": {"main.mthds": "src"}, "input_data": {"a": 1}}

    def test_create_method_drops_absent_input_data(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body=_METHOD_BODY))

        asyncio.run(client.create_method(MethodWriteInput(name="M")))

        # Neither a tree nor input_data → both dropped from the wire (matches the JS undefined-drop), an empty draft.
        assert self._sent(send).body == {"name": "M"}

    def test_delete_method_returns_the_202_acceptance(self, mocker: MockerFixture) -> None:
        """The erasure is asynchronous: the caller gets the CLAIM, never a "it's gone" signal.

        Completion is the row disappearing from `list_methods`, so the honest return value is the
        acceptance body — a `deletion_job_id` to log or correlate, and the state it started in.
        """
        client = self._client()
        body = {"method_id": "m1", "deletion_state": "pending", "deletion_job_id": "job-1"}
        send = self._mock_send(mocker, client, _response(202, json_body=body))

        accepted = asyncio.run(client.delete_method("m/1"))

        sent = self._sent(send)
        assert sent.method == "DELETE"
        assert sent.url == f"{_BASE_URL}/v1/methods/m%2F1"
        assert accepted.method_id == "m1"
        assert accepted.deletion_state is MethodDeletionState.PENDING
        assert accepted.deletion_job_id == "job-1"

    # ── Organizations ────────────────────────────────────────────────

    def test_list_memberships(self, mocker: MockerFixture) -> None:
        client = self._client()
        membership = {"org_id": "o1", "workos_organization_id": None, "name": "Acme", "is_personal": True, "role_in_org": "admin"}
        body = {"memberships": [membership], "active_org_feature_flags": ["flag"]}
        send = self._mock_send(mocker, client, _response(200, json_body=body))

        result = asyncio.run(client.list_memberships())

        assert self._sent(send).url == f"{_BASE_URL}/v1/organizations/memberships"
        assert result.active_org_feature_flags == ["flag"]
        assert result.memberships[0].role_in_org is OrgRole.ADMIN

    @pytest.mark.parametrize(
        ("slug", "expected"),
        [
            ("admin", OrgRole.ADMIN),
            ("member", OrgRole.MEMBER),
            ("runner", OrgRole.RUNNER),
        ],
    )
    def test_list_memberships_reads_each_known_role_as_its_member(self, mocker: MockerFixture, slug: str, expected: OrgRole) -> None:
        client = self._client()
        membership = {"org_id": "o1", "workos_organization_id": "wo1", "name": "Acme", "is_personal": False, "role_in_org": slug}
        self._mock_send(mocker, client, _response(200, json_body={"memberships": [membership], "active_org_feature_flags": []}))

        result = asyncio.run(client.list_memberships())

        assert result.memberships[0].role_in_org is expected

    def test_list_memberships_keeps_an_unknown_role_as_its_string(self, mocker: MockerFixture) -> None:
        """A role a later platform adds reads as its raw slug, and the rest of the response still reads."""
        client = self._client()
        runner = {"org_id": "o1", "workos_organization_id": "wo1", "name": "Acme", "is_personal": False, "role_in_org": "runner"}
        unknown = {"org_id": "o2", "workos_organization_id": "wo2", "name": "Beta", "is_personal": False, "role_in_org": "auditor"}
        body = {"memberships": [runner, unknown], "active_org_feature_flags": ["flag"]}
        self._mock_send(mocker, client, _response(200, json_body=body))

        result = asyncio.run(client.list_memberships())

        assert result.memberships[0].role_in_org is OrgRole.RUNNER
        unknown_role = result.memberships[1].role_in_org
        assert type(unknown_role) is str
        assert unknown_role == "auditor"
        assert result.memberships[1].name == "Beta"
        assert result.active_org_feature_flags == ["flag"]

    def test_list_memberships_refuses_a_role_that_is_not_a_string(self, mocker: MockerFixture) -> None:
        client = self._client()
        membership = {"org_id": "o1", "workos_organization_id": None, "name": "Acme", "is_personal": True, "role_in_org": None}
        self._mock_send(mocker, client, _response(200, json_body={"memberships": [membership], "active_org_feature_flags": []}))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.list_memberships())

        assert exc_info.value.status == 200

    @pytest.mark.parametrize(
        ("slug", "expected"),
        [
            ("runner", OrgRole.RUNNER),
            ("auditor", "auditor"),
        ],
    )
    def test_create_and_rename_organization_read_any_role(self, mocker: MockerFixture, slug: str, expected: OrgRole | str) -> None:
        client = self._client()
        body = {"org_id": "o1", "workos_organization_id": "wo1", "name": "Acme", "is_personal": False, "role_in_org": slug}
        self._mock_send(mocker, client, _response(200, json_body=body))

        created = asyncio.run(client.create_organization("Acme"))
        renamed = asyncio.run(client.rename_organization("o1", "Acme"))

        assert created.role_in_org == expected
        assert type(created.role_in_org) is type(expected)
        assert renamed.role_in_org == expected
        assert type(renamed.role_in_org) is type(expected)

    def test_create_organization(self, mocker: MockerFixture) -> None:
        client = self._client()
        body = {"org_id": "o1", "workos_organization_id": None, "name": "Acme", "is_personal": False, "role_in_org": "admin"}
        send = self._mock_send(mocker, client, _response(200, json_body=body))

        asyncio.run(client.create_organization("Acme"))

        sent = self._sent(send)
        assert sent.method == "POST"
        assert sent.url == f"{_BASE_URL}/v1/organizations"
        assert sent.body == {"name": "Acme"}

    def test_rename_organization(self, mocker: MockerFixture) -> None:
        client = self._client()
        body = {"org_id": "o1", "workos_organization_id": None, "name": "Beta", "is_personal": False, "role_in_org": "member"}
        send = self._mock_send(mocker, client, _response(200, json_body=body))

        asyncio.run(client.rename_organization("o1", "Beta"))

        sent = self._sent(send)
        assert sent.method == "PATCH"
        assert sent.url == f"{_BASE_URL}/v1/organizations/o1"
        assert sent.body == {"name": "Beta"}

    # ── Billing ───────────────────────────────────────────────────────

    def test_get_subscription(self, mocker: MockerFixture) -> None:
        client = self._client()
        sub = {"plan": "pro", "status": "active", "can_use_service": True}
        send = self._mock_send(mocker, client, _response(200, json_body=sub))

        result = asyncio.run(client.get_subscription())

        assert self._sent(send).url == f"{_BASE_URL}/v1/billing/subscription"
        assert result.plan == "pro"
        assert result.can_use_service is True

    def test_list_plans_and_invoices_paths(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body=[]))

        asyncio.run(client.list_plans())
        assert self._sent(send).url == f"{_BASE_URL}/v1/billing/plans"

        send.reset_mock()
        asyncio.run(client.list_invoices())
        assert self._sent(send).url == f"{_BASE_URL}/v1/billing/invoices"

    @staticmethod
    def _run_charges(run_id: str) -> dict[str, object]:
        return {
            "pipeline_run_id": run_id,
            "inference": {"amount": 0.0412, "calls": 3, "unpriced_calls": 0},
            "usage": {"amount": 12.5, "pipes": 4, "calls": 2, "unpriced_calls": 1, "amount_usd": 0.125},
            "total_usd": 0.1662,
            "settled": True,
            "settles_at": "2026-11-18T10:05:00Z",
            "ended_at": "2026-11-18T10:00:00Z",
        }

    def test_read_run_charges(self, mocker: MockerFixture) -> None:
        """One request names the runs, each repeated id once, and each item reads both ledgers."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [self._run_charges("run_a")]}))

        result = asyncio.run(client.read_run_charges(["run_a", "run_b", "run_a"]))

        sent = self._sent(send)
        assert sent.method == "POST"
        assert sent.url == f"{_BASE_URL}/v1/billing/run-charges"
        assert sent.body == {"pipeline_run_ids": ["run_a", "run_b"]}
        assert len(result) == 1
        assert result[0].pipeline_run_id == "run_a"
        assert result[0].inference.amount == 0.0412
        assert result[0].inference.unpriced_calls == 0
        assert result[0].usage.amount == 12.5
        assert result[0].usage.amount_usd == 0.125
        assert result[0].usage.calls == 2
        assert result[0].usage.unpriced_calls == 1
        assert result[0].settled is True

    def test_read_run_charges_batches_and_skips_an_empty_read(self, mocker: MockerFixture) -> None:
        """More runs than one request reads go in batches, in order; no runs sends nothing."""
        client = self._client()
        run_ids = [f"run_{index_run}" for index_run in range(RUN_CHARGES_BATCH_SIZE + 1)]
        send = mocker.patch.object(
            client,
            "_send",
            mocker.AsyncMock(
                side_effect=[
                    _response(200, json_body={"items": [self._run_charges("run_0")]}),
                    _response(200, json_body={"items": [self._run_charges(run_ids[-1])]}),
                ]
            ),
        )

        result = asyncio.run(client.read_run_charges(run_ids))

        bodies = [json.loads(call.kwargs["content"]) for call in send.call_args_list]
        assert [len(body["pipeline_run_ids"]) for body in bodies] == [RUN_CHARGES_BATCH_SIZE, 1]
        assert bodies[1]["pipeline_run_ids"] == [run_ids[-1]]
        assert [item.pipeline_run_id for item in result] == ["run_0", run_ids[-1]]

        send.reset_mock()
        assert asyncio.run(client.read_run_charges([])) == []
        send.assert_not_called()

    @pytest.mark.parametrize(
        ("run_ids", "reason"),
        [
            pytest.param("run_a", "not_a_list", id="lone-id"),
            pytest.param(b"run_a", "not_a_list", id="bytes"),
            pytest.param(None, "not_a_list", id="none"),
            pytest.param(["run_a", 7], "not_a_string", id="non-string-id"),
        ],
    )
    def test_read_run_charges_refuses_what_is_not_a_list_of_ids(self, mocker: MockerFixture, run_ids: object, reason: str) -> None:
        """A lone id, or anything but a list of strings, is refused before any request rather than read as characters."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": []}))

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(client.read_run_charges(cast("list[str]", run_ids)))

        assert exc_info.value.problem.params is not None
        assert exc_info.value.problem.params.as_wire() == {"argument": "run_ids", "reason": reason}
        send.assert_not_called()

    def test_create_checkout(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"checkout_url": "https://stripe"}))

        result = asyncio.run(client.create_checkout("pro"))

        sent = self._sent(send)
        assert sent.method == "POST"
        assert sent.url == f"{_BASE_URL}/v1/billing/checkout"
        assert sent.body == {"plan": "pro"}
        assert result.checkout_url == "https://stripe"

    def test_change_plan_409_conflict_surfaces_code(self, mocker: MockerFixture) -> None:
        client = self._client()
        body = problem_document("pipelex.billing.subscription_conflict", 409, detail="No subscription to change.")
        self._mock_send(mocker, client, _response(409, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.change_plan("pro"))

        err = exc_info.value
        assert err.status == 409
        assert err.problem.code == "pipelex.billing.subscription_conflict"
        assert err.problem.detail == "No subscription to change."

    def test_billing_portal_409_conflict_surfaces_code(self, mocker: MockerFixture) -> None:
        client = self._client()
        self._mock_send(mocker, client, _response(409, json_body=problem_document("pipelex.billing.subscription_conflict", 409)))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.get_billing_portal())

        assert exc_info.value.problem.code == "pipelex.billing.subscription_conflict"

    # ── Pipelex API keys ─────────────────────────────────────────────

    def test_list_pipelex_api_keys(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"keys": []}))

        result = asyncio.run(client.list_pipelex_api_keys())

        assert self._sent(send).url == f"{_BASE_URL}/v1/pipelex-api-keys"
        assert result.keys == []

    def test_create_pipelex_api_key_returns_once_only_plaintext(self, mocker: MockerFixture) -> None:
        client = self._client()
        created = {"api_key": "plx_sk_secret", "id": "k1", "label": "L", "prefix": "plx_sk", "created_at": "t"}
        send = self._mock_send(mocker, client, _response(201, json_body=created))

        result = asyncio.run(client.create_pipelex_api_key("L"))

        sent = self._sent(send)
        assert sent.method == "POST"
        assert sent.body == {"label": "L"}
        assert result.api_key == "plx_sk_secret"

    def test_create_pipelex_api_key_409_limit_surfaces_the_plan_limit(self, mocker: MockerFixture) -> None:
        client = self._client()
        body = problem_document(
            "pipelex.billing.plan_limit",
            409,
            domain="account",
            detail="Limit reached.",
            next_step={"kind": "check_account", "detail": "Revoke a key, then try again."},
        )
        self._mock_send(mocker, client, _response(409, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.create_pipelex_api_key("L"))

        assert exc_info.value.problem.code == "pipelex.billing.plan_limit"
        assert exc_info.value.problem.domain == "account"

    def test_revoke_pipelex_api_key_encodes_id(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(204))

        asyncio.run(client.revoke_pipelex_api_key("a/b"))

        sent = self._sent(send)
        assert sent.method == "DELETE"
        assert sent.url == f"{_BASE_URL}/v1/pipelex-api-keys/a%2Fb"

    def test_rotate_pipelex_api_key_sends_no_body(self, mocker: MockerFixture) -> None:
        client = self._client()
        created = {"api_key": "plx_sk_new", "id": "k1", "label": "L", "prefix": "plx_sk", "created_at": "t"}
        send = self._mock_send(mocker, client, _response(200, json_body=created))

        asyncio.run(client.rotate_pipelex_api_key("k1"))

        sent = self._sent(send)
        assert sent.url == f"{_BASE_URL}/v1/pipelex-api-keys/k1/rotate"
        assert sent.method == "POST"
        assert sent.body is None

    # ── Onboarding ───────────────────────────────────────────────────

    def test_submit_onboarding_drops_absent_optionals(self, mocker: MockerFixture) -> None:
        client = self._client()
        submission = OnboardingSubmission(
            role=OnboardingRole.DEVELOPER,
            use_case="automate document review for the team",
            process_to_transform="manual review",
            input_types=[OnboardingInputType.DOCUMENTS],
            material_domain="legal",
            current_tool=OnboardingCurrentTool.NONE,
            heard_from=OnboardingHeardFrom.TWITTER,
        )
        send = self._mock_send(mocker, client, _response(204))

        result = asyncio.run(client.submit_onboarding(submission))

        sent = self._sent(send)
        assert result is None
        assert sent.method == "POST"
        assert sent.url == f"{_BASE_URL}/v1/onboarding/submit"
        assert sent.body == {
            "role": "developer",
            "use_case": "automate document review for the team",
            "process_to_transform": "manual review",
            "input_types": ["documents"],
            "material_domain": "legal",
            "current_tool": "none",
            "heard_from": "twitter",
        }

    # ── Storage ──────────────────────────────────────────────────────

    def test_resolve_storage_url(self, mocker: MockerFixture) -> None:
        client = self._client()
        resolved = {"url": "https://s3", "expires_at": "t", "content_type": "application/pdf"}
        send = self._mock_send(mocker, client, _response(200, json_body=resolved))

        result = asyncio.run(client.resolve_storage_url("s3://bucket/key"))

        sent = self._sent(send)
        assert sent.url == f"{_BASE_URL}/v1/resolve-storage-url"
        assert sent.body == {"uri": "s3://bucket/key"}
        assert result.url == "https://s3"
        assert result.content_type == "application/pdf"

    # ── Runs list / update ───────────────────────────────────────────

    def test_list_runs_encodes_query_value(self, mocker: MockerFixture) -> None:
        client = self._client()
        page = {
            "items": [
                {"pipeline_run_id": "r1", "method_id": "m/1", "created_by_user_id": "u1", "pipe_code": "p", "status": "RUNNING", "created_at": "t"}
            ],
            "next_cursor": "c1",
        }
        send = self._mock_send(mocker, client, _response(200, json_body=page))

        result = asyncio.run(client.list_runs(method_id="m/1"))

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs?method_id=m%2F1"
        assert result.next_cursor == "c1"
        assert result.items[0].pipeline_run_id == "r1"
        assert result.items[0].status is RunStatus.RUNNING

    @pytest.mark.parametrize("call_name", ["list_runs", "iterate_runs"])
    def test_the_run_list_takes_the_method_as_an_optional_keyword(self, call_name: str) -> None:
        """The method is one filter among the others: keyword-only and `None` by default, never a first argument."""
        parameter = inspect.signature(getattr(PipelexAPIClient, call_name)).parameters["method_id"]

        assert parameter.kind is inspect.Parameter.KEYWORD_ONLY
        assert parameter.default is None

    def test_list_runs_without_a_method_lists_the_organizations_runs(self, mocker: MockerFixture) -> None:
        """No method is no `method_id` parameter at all: the organization's runs of every method."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_runs())

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs"

    def test_list_runs_sends_the_filters_without_a_method_as_with_one(self, mocker: MockerFixture) -> None:
        """The Runs page's read: the caller's own runs across methods over a period."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(
            client.list_runs(
                created_by="me",
                status=[RunStatus.FAILED],
                created_from="2026-10-01T00:00:00Z",
                created_to="2026-10-31T23:59:59Z",
                limit=25,
                cursor="c1",
            )
        )

        assert self._sent(send).url == (
            f"{_BASE_URL}/v1/runs?created_from=2026-10-01T00%3A00%3A00Z&created_to=2026-10-31T23%3A59%3A59Z"
            "&created_by=me&status=FAILED&limit=25&cursor=c1"
        )

    def test_list_runs_sends_an_empty_method_id_rather_than_list_every_method(self, mocker: MockerFixture) -> None:
        """Dropped, an empty id would turn a broken selection into the organization's whole history."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_runs(method_id=""))

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs?method_id="

    def test_list_runs_reads_each_rows_method_version_and_author(self, mocker: MockerFixture) -> None:
        """A list across methods names each row's method and author, which the rows now carry."""
        client = self._client()
        rows = [
            {
                "pipeline_run_id": "r1",
                "method_id": "mt_receipts01",
                "created_by_user_id": "u7",
                "status": "COMPLETED",
                "created_at": "t1",
                "method_version": 3,
            },
            {
                "pipeline_run_id": "r2",
                "method_id": "mt_invoices02",
                "created_by_user_id": "u8",
                "status": "RUNNING",
                "created_at": "t0",
                "method_version": "draft",
            },
        ]
        self._mock_send(mocker, client, _response(200, json_body={"items": rows, "next_cursor": None}))

        result = asyncio.run(client.list_runs())

        assert [(row.method_id, row.method_version, row.created_by_user_id) for row in result.items] == [
            ("mt_receipts01", 3, "u7"),
            ("mt_invoices02", "draft", "u8"),
        ]

    @pytest.mark.parametrize("missing", ["method_id", "created_by_user_id"])
    def test_a_run_row_without_its_method_or_author_is_an_answer_it_cannot_read(self, mocker: MockerFixture, missing: str) -> None:
        """The platform serves both on every row, so a row without one is no run-list answer."""
        client = self._client()
        row = {"pipeline_run_id": "r1", "method_id": "m1", "created_by_user_id": "u1", "status": "RUNNING", "created_at": "t"}
        del row[missing]
        self._mock_send(mocker, client, _response(200, json_body={"items": [row], "next_cursor": None}))

        with pytest.raises(ApiResponseError, match="a body that is not the answer the route returns") as exc_info:
            asyncio.run(client.list_runs())

        assert exc_info.value.problem.code == "client.response_unreadable"

    def test_list_runs_keeps_date_bounds_and_paging_params_on_presence(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_runs(method_id="m1", created_from="2026-08-01T00:00:00+00:00", created_to="", limit=10, cursor="c1"))

        # Instants are percent-encoded; an explicit empty bound is forwarded, not dropped.
        assert self._sent(send).url == (
            f"{_BASE_URL}/v1/runs?method_id=m1&created_from=2026-08-01T00%3A00%3A00%2B00%3A00&created_to=&limit=10&cursor=c1"
        )

    def test_list_runs_sends_created_by_and_each_status_as_a_repeated_parameter(self, mocker: MockerFixture) -> None:
        """The method screen's read: the caller's own latest unfinished run."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(
            client.list_runs(
                method_id="m1",
                created_by="me",
                status=[RunStatus.PENDING, RunStatus.STARTED, RunStatus.RUNNING],
                limit=1,
            )
        )

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs?method_id=m1&created_by=me&status=PENDING&status=STARTED&status=RUNNING&limit=1"

    def test_list_runs_sends_the_statuses_deduplicated_in_the_enum_order(self, mocker: MockerFixture) -> None:
        """The same filter always builds the same query, the one `@pipelex/sdk` builds; a plain string is a status too."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_runs(method_id="m1", status=[RunStatus.FAILED, cast("RunStatus", "PENDING"), RunStatus.FAILED]))

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs?method_id=m1&status=PENDING&status=FAILED"

    def test_list_runs_takes_any_iterable_of_statuses_a_generator_included(self, mocker: MockerFixture) -> None:
        """`status` is read once, so a one-shot iterable filters as a list does."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_runs(status=(run_status for run_status in [RunStatus.FAILED, RunStatus.PENDING])))

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs?status=PENDING&status=FAILED"

    def test_list_runs_omits_the_filters_when_absent(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_runs(method_id="m1"))

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs?method_id=m1"

    @pytest.mark.parametrize(
        ("status", "message"),
        [
            ([], "must name one or more"),
            ((), "must name one or more"),
            ([RunStatus.RUNNING, cast("RunStatus", "running")], "Unknown run status"),
        ],
    )
    def test_list_runs_refuses_an_empty_or_unknown_status_before_any_request(
        self, mocker: MockerFixture, status: list[RunStatus] | tuple[RunStatus, ...], message: str
    ) -> None:
        """Sending no `status=` at all would list every status, and an unknown one is the platform's `422`."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        with pytest.raises(RequestArgumentError, match=message):
            asyncio.run(client.list_runs(method_id="m1", status=status))

        send.assert_not_called()

    def test_list_runs_sends_every_filter_each_value_of_a_repeating_one_as_its_own_parameter(self, mocker: MockerFixture) -> None:
        """The query `@pipelex/sdk` builds; a one-shot iterable filters as a list does."""
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(
            client.list_runs(
                method_id=["m1", "m2"],
                created_by=(creator for creator in ["me", "u7"]),
                status=[RunStatus.FAILED, RunStatus.PENDING],
                method_version=[12, "draft"],
                q="A1 b",
                limit=10,
            )
        )

        assert self._sent(send).url == (
            f"{_BASE_URL}/v1/runs?method_id=m1&method_id=m2&created_by=me&created_by=u7"
            "&status=PENDING&status=FAILED&method_version=12&method_version=draft&q=A1+b&limit=10"
        )

    def test_list_runs_takes_a_single_value_of_each_repeating_filter(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(
            client.list_runs(
                method_id="m1",
                created_by="u7",
                status=RunStatus.FAILED,
                method_version=3,
                include=RunListInclude.FACETS,
                facet_created_from="2026-12-16T00:00:00+01:00",
            )
        )

        assert self._sent(send).url == (
            f"{_BASE_URL}/v1/runs?method_id=m1&created_by=u7&status=FAILED&method_version=3"
            "&include=facets&facet_created_from=2026-12-16T00%3A00%3A00%2B01%3A00"
        )

    def test_list_runs_reads_the_facets_it_asked_for(self, mocker: MockerFixture) -> None:
        """The date choices go in the order given, and a field a later platform adds to the facets stays readable."""
        client = self._client()
        facets = {**_RUN_FACETS, "origins": [{"value": "app", "count": 1}]}
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": "c1", "facets": facets}))

        page = asyncio.run(
            client.list_runs(method_id="m1", include=[RunListInclude.FACETS], facet_created_from=["2026-12-16T00:00:00Z", "2026-12-01T00:00:00Z"])
        )

        assert self._sent(send).url == (
            f"{_BASE_URL}/v1/runs?method_id=m1&include=facets&facet_created_from=2026-12-16T00%3A00%3A00Z&facet_created_from=2026-12-01T00%3A00%3A00Z"
        )
        assert page.facets is not None
        assert (page.facets.total.count, page.facets.matched.count, page.facets.is_exact) == (214, 37, True)
        assert [(choice.value, choice.count) for choice in page.facets.versions] == [("12", 20), ("draft", 2)]
        assert page.facets.model_dump(mode="json") == facets

    def test_list_runs_asks_for_nothing_with_an_empty_include_or_no_date_choice(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        asyncio.run(client.list_runs(method_id="m1", include=[], facet_created_from=[]))

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs?method_id=m1"

    @pytest.mark.parametrize("extra", [{}, {"facets": None}])
    def test_a_run_page_without_facets_reads_none(self, mocker: MockerFixture, extra: dict[str, Any]) -> None:
        """A platform that serves no facets leaves them out, and its page still reads."""
        client = self._client()
        self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None, **extra}))

        page = asyncio.run(client.list_runs(method_id="m1", include=RunListInclude.FACETS))

        assert page.facets is None

    @pytest.mark.parametrize(
        "facets",
        [
            pytest.param("many", id="no-object"),
            pytest.param({key: value for key, value in _RUN_FACETS.items() if key != "versions"}, id="no-versions"),
            pytest.param({**_RUN_FACETS, "total": {"count": "214", "is_exact": True}}, id="count-no-integer"),
            pytest.param({**_RUN_FACETS, "statuses": [{"value": "FAILED"}]}, id="choice-without-count"),
            pytest.param({**_RUN_FACETS, "is_exact": None}, id="no-exactness"),
        ],
    )
    def test_run_facets_that_are_not_the_counts_are_an_answer_it_cannot_read(self, mocker: MockerFixture, facets: object) -> None:
        client = self._client()
        self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None, "facets": facets}))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(client.list_runs(method_id="m1", include=RunListInclude.FACETS))

        assert exc_info.value.problem.code == "client.response_unreadable"

    @pytest.mark.parametrize(
        ("filters", "argument", "reason"),
        [
            ({"method_id": []}, "method_id", "empty"),
            ({"created_by": []}, "created_by", "empty"),
            ({"method_version": []}, "method_version", "empty"),
            ({"method_version": 0}, "method_version", "not_a_method_version"),
            ({"method_version": True}, "method_version", "not_a_method_version"),
            ({"method_version": [1, 2.0]}, "method_version", "not_a_method_version"),
            ({"method_version": "3"}, "method_version", "not_a_method_version"),
        ],
    )
    def test_list_runs_refuses_a_filter_naming_nothing_before_any_request(
        self, mocker: MockerFixture, filters: dict[str, Any], argument: str, reason: str
    ) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(client.list_runs(**filters))

        assert refused_argument(exc_info.value) == {"argument": argument, "reason": reason}
        send.assert_not_called()

    @pytest.mark.parametrize("name", ["method_id", "created_by", "status", "method_version", "include", "facet_created_from"])
    def test_list_runs_refuses_a_filter_that_is_neither_a_value_nor_an_iterable(self, mocker: MockerFixture, name: str) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(200, json_body={"items": [], "next_cursor": None}))
        filters: dict[str, Any] = {name: object()}

        with pytest.raises(TypeError, match=name):
            asyncio.run(client.list_runs(**filters))

        send.assert_not_called()

    def test_run_row_parses_the_history_fields_with_a_null_pipe_code(self, mocker: MockerFixture) -> None:
        """A history row is exactly the history fields; a run started at the method's entry pipe names no pipe."""
        client = self._client()
        row = {
            "pipeline_run_id": "r1",
            "method_id": "m1",
            "created_by_user_id": "u1",
            "pipe_code": None,
            "status": "FAILED",
            "created_at": "2026-10-01T10:00:00Z",
            "finished_at": "2026-10-01T10:00:05Z",
            "error": problem_document("model.content_refused", 422, detail="boom"),
        }
        self._mock_send(mocker, client, _response(200, json_body={"items": [row], "next_cursor": None}))

        result = asyncio.run(client.list_runs(method_id="m1"))

        pipeline_run = result.items[0]
        assert isinstance(pipeline_run, RunHistoryItem)
        assert set(RunHistoryItem.model_fields) == {
            "pipeline_run_id",
            "method_id",
            "created_by_user_id",
            "status",
            "created_at",
            "finished_at",
            "pipe_code",
            "error",
            "method_version",
            "source_digest",
            "results_stored",
        }
        assert pipeline_run.pipeline_run_id == "r1"
        assert pipeline_run.method_id == "m1"
        assert pipeline_run.created_by_user_id == "u1"
        assert pipeline_run.status == RunStatus.FAILED
        assert pipeline_run.created_at == "2026-10-01T10:00:00Z"
        assert pipeline_run.finished_at == "2026-10-01T10:00:05Z"
        assert pipeline_run.pipe_code is None
        assert pipeline_run.model_extra == {}
        assert pipeline_run.error is not None
        assert pipeline_run.error.code == "model.content_refused"
        assert pipeline_run.error.detail == "boom"

    @pytest.mark.parametrize(
        ("status", "results_stored"),
        [
            ("COMPLETED", True),
            ("COMPLETED", False),
            ("RUNNING", False),
            ("COMPLETED", None),
        ],
    )
    def test_a_run_row_says_whether_its_results_are_stored(self, mocker: MockerFixture, status: str, results_stored: bool | None) -> None:
        """`results_stored` reads as served, and a row from a platform that predates it reads `None`.

        A blocking execute run completes with its result sent inline, so its row says `False` for good and its
        results read answers `404 run.results_not_stored`; a run still going says `False` until it completes.
        """
        client = self._client()
        row: dict[str, Any] = {
            "pipeline_run_id": "r1",
            "method_id": "m1",
            "created_by_user_id": "u1",
            "status": status,
            "created_at": "2026-10-01T10:00:00Z",
        }
        if results_stored is not None:
            row["results_stored"] = results_stored
        self._mock_send(mocker, client, _response(200, json_body={"items": [row], "next_cursor": None}))

        result = asyncio.run(client.list_runs())

        history_row = result.items[0]
        assert history_row.results_stored is results_stored
        assert ("results_stored" in history_row.model_fields_set) is (results_stored is not None)
        assert history_row.model_extra == {}

    @pytest.mark.parametrize(
        "results_stored",
        [
            pytest.param("true", id="string-true"),
            pytest.param("false", id="string-false"),
            pytest.param(1, id="integer"),
            pytest.param(0, id="zero"),
        ],
    )
    def test_a_run_rows_results_stored_is_never_coerced(self, mocker: MockerFixture, results_stored: object) -> None:
        """A caller branches on `results_stored`, so a value that is not a boolean is refused, never read as one."""
        client = self._client()
        row = {
            "pipeline_run_id": "r1",
            "method_id": "m1",
            "created_by_user_id": "u1",
            "status": "COMPLETED",
            "created_at": "t",
            "results_stored": results_stored,
        }
        self._mock_send(mocker, client, _response(200, json_body={"items": [row], "next_cursor": None}))

        with pytest.raises(ValidationError):
            RunHistoryItem.model_validate(row)
        with pytest.raises(ApiResponseError, match="a body that is not the answer the route returns") as exc_info:
            asyncio.run(client.list_runs())

        assert exc_info.value.problem.code == "client.response_unreadable"

    def test_a_run_rows_error_that_is_no_problem_document_reads_none(self, mocker: MockerFixture) -> None:
        client = self._client()
        row = {
            "pipeline_run_id": "r9",
            "method_id": "m1",
            "created_by_user_id": "u1",
            "status": "FAILED",
            "created_at": "2026-10-01T09:00:00Z",
            "error": {"error_type": "PipeRunError", "message": "the model refused"},
        }
        self._mock_send(mocker, client, _response(200, json_body={"items": [row], "next_cursor": None}))

        result = asyncio.run(client.list_runs(method_id="m1"))

        assert result.items[0].error is None

    def test_get_run_detail_encodes_id_and_returns_what_ran(self, mocker: MockerFixture) -> None:
        """The detail read is the only one carrying `mthds_contents` and `inputs`."""
        client = self._client()
        body = {
            "pipeline_run_id": "r/1",
            "method_id": "m1",
            "pipe_code": "p",
            "status": "COMPLETED",
            "created_at": "t",
            "mthds_contents": ["domain = 'x'"],
            "inputs": {"topic": "quantum"},
            "request_id": "req_r1",
        }
        send = self._mock_send(mocker, client, _response(200, json_body=body))

        detail = asyncio.run(client.get_run_detail("r/1"))

        assert self._sent(send).url == f"{_BASE_URL}/v1/runs/r%2F1"
        assert detail.mthds_contents == ["domain = 'x'"]
        assert detail.inputs == {"topic": "quantum"}
        assert detail.request_id == "req_r1"
        assert detail.status is RunStatus.COMPLETED
        assert detail.model_extra == {}

    def test_update_run_drops_absent_finished_at_and_tolerates_empty_body(self, mocker: MockerFixture) -> None:
        client = self._client()
        send = self._mock_send(mocker, client, _response(204))

        result = asyncio.run(client.update_run("r1", UpdateRunInput(status="COMPLETED", result_url="https://x")))

        sent = self._sent(send)
        assert result is None
        assert sent.method == "PUT"
        assert sent.url == f"{_BASE_URL}/v1/runs/r1"
        assert sent.body == {"status": "COMPLETED", "result_url": "https://x"}
