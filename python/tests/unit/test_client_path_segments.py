"""Tests for the ids a route puts in its path — a method's, an example's, a run's, an organization's, an API key's.

The twin of `pipelex-sdk-js/tests/path-segments.test.ts`. Every such id goes through one guard. An id the URL
would resolve rather than address, `.`, `..` or an empty one, is refused before anything is sent: `..` given as an
example id would otherwise reach the method itself, and a delete of it would erase the method. Every other id stays
in its own segment once the URL is resolved. The requests are recorded below `_send`, by an `httpx.MockTransport`,
so what these tests read is the URL httpx would send, dot segments resolved, not a raw string the client built.
"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any, TypeAlias, cast
from urllib.parse import quote

import httpx
import pytest

from pipelex_sdk.errors import ApiResponseError, RequestArgumentError
from pipelex_sdk.method_fixed_input_models import FixedInputValue
from pipelex_sdk.method_layout_models import MethodLayoutInput
from pipelex_sdk.product_models import (
    BrandingKitCreate,
    BrandingKitUpdate,
    DocumentTemplateCreate,
    DocumentTemplateUpdate,
    MethodDraftInput,
    OrganizationBrandingUpdate,
    UpdateRunInput,
)
from tests.unit.conftest import BASE_URL
from tests.unit.test_data import MethodExampleBodies, MethodLayoutBodies, MethodShowcaseBodies

if TYPE_CHECKING:
    from collections.abc import Callable, Coroutine

    from pipelex_sdk.client import PipelexAPIClient
    from tests.unit.conftest import RecordingClientBuilder


#: A call of one route on a client, given the id it puts in its path, as a coroutine `asyncio.run` drives.
IdRouteCall: TypeAlias = "Callable[[PipelexAPIClient, str], Coroutine[Any, Any, object]]"

#: The URL a route addresses, given its id already encoded as one segment.
IdRouteUrl: TypeAlias = "Callable[[str], str]"

_METHOD_ID = MethodExampleBodies.METHOD_ID
_EXAMPLE_ID = MethodExampleBodies.EXAMPLE_ID
_METHODS_URL = f"{BASE_URL}/v1/methods"
_EXAMPLES_URL = f"{_METHODS_URL}/{_METHOD_ID}/examples"

#: A refusal every route raises as an `ApiResponseError`, so a call ends once its one request is recorded.
_REFUSAL: dict[str, object] = {"status": 400, "code": "malformed_request", "detail": "Refused by the test."}

_A_METHOD_ID = "a method id"
_AN_EXAMPLE_ID = "an example id"
_A_RUN_ID = "a run id"
_A_SHOWCASE_ID = "a showcase id"
_AN_INPUT_NAME = "an input name"
_SHOWCASE_ID = MethodShowcaseBodies.SHOWCASE_ID

#: How a refusal words each id after its name, naming the value a caller is to give.
_WORDED_AS: dict[str, str] = {
    _A_METHOD_ID: "the method's non-empty bare catalog id",
    _AN_EXAMPLE_ID: "the example's non-empty `example_id`",
    _A_RUN_ID: "the run's non-empty `pipeline_run_id`",
    _A_SHOWCASE_ID: "the showcase's non-empty `showcase_id`",
    _AN_INPUT_NAME: "the snake_case name the method declares the input under",
    "a file id": "the file's non-empty `file_id`",
    "an archive id": "the archive's non-empty `archive_id`",
    "an organization id": "the organization's non-empty `org_id`",
    "a branding kit id": "the kit's non-empty `kit_id`",
    "a document template id": "the template's non-empty `template_id`",
    "a delivery id": "the delivery's non-empty `delivery_id`",
    "an API key id": "the key's non-empty `id`",
}

#: Each route that puts an id in its path: what the id is, the route's name as a refusal names it, the call given
#: that id, and the URL it addresses.
_ROUTES: list[tuple[str, str, IdRouteCall, IdRouteUrl]] = [
    (_A_METHOD_ID, "get_method", lambda client, id_: client.get_method(id_), lambda seg: f"{_METHODS_URL}/{seg}"),
    (
        _A_METHOD_ID,
        "write_draft",
        lambda client, id_: client.write_draft(id_, MethodDraftInput(files=None)),
        lambda seg: f"{_METHODS_URL}/{seg}/draft",
    ),
    (_A_METHOD_ID, "rename_method", lambda client, id_: client.rename_method(id_, "n"), lambda seg: f"{_METHODS_URL}/{seg}"),
    (
        _A_METHOD_ID,
        "publish_method",
        lambda client, id_: client.publish_method(id_, expected_draft_updated_at="t"),
        lambda seg: f"{_METHODS_URL}/{seg}/publish",
    ),
    (
        _A_METHOD_ID,
        "list_method_versions",
        lambda client, id_: client.list_method_versions(id_),
        lambda seg: f"{_METHODS_URL}/{seg}/versions",
    ),
    (
        _A_METHOD_ID,
        "get_method_version",
        lambda client, id_: client.get_method_version(id_, 2),
        lambda seg: f"{_METHODS_URL}/{seg}/versions/2",
    ),
    (
        _A_METHOD_ID,
        "store_method_layout",
        lambda client, id_: client.store_method_layout(id_, 2, MethodLayoutInput.model_validate(MethodLayoutBodies.INPUT)),
        lambda seg: f"{_METHODS_URL}/{seg}/versions/2/layouts",
    ),
    (
        _A_METHOD_ID,
        "list_method_layouts",
        lambda client, id_: client.list_method_layouts(id_, 2),
        lambda seg: f"{_METHODS_URL}/{seg}/versions/2/layouts",
    ),
    (
        _A_METHOD_ID,
        "set_method_layouts_off",
        lambda client, id_: client.set_method_layouts_off(id_, []),
        lambda seg: f"{_METHODS_URL}/{seg}/layouts-off",
    ),
    (
        _A_METHOD_ID,
        "get_method_fixed_inputs",
        lambda client, id_: client.get_method_fixed_inputs(id_),
        lambda seg: f"{_METHODS_URL}/{seg}/fixed-inputs",
    ),
    (
        _A_METHOD_ID,
        "fix_method_input",
        lambda client, id_: client.fix_method_input(id_, "language", FixedInputValue(concept="Text", content="fr")),
        lambda seg: f"{_METHODS_URL}/{seg}/fixed-inputs/language",
    ),
    (
        _A_METHOD_ID,
        "unfix_method_input",
        lambda client, id_: client.unfix_method_input(id_, "language"),
        lambda seg: f"{_METHODS_URL}/{seg}/fixed-inputs/language",
    ),
    (
        _AN_INPUT_NAME,
        "fix_method_input",
        lambda client, id_: client.fix_method_input(_METHOD_ID, id_, FixedInputValue(concept="Text", content="fr")),
        lambda seg: f"{_METHODS_URL}/{_METHOD_ID}/fixed-inputs/{seg}",
    ),
    (
        _AN_INPUT_NAME,
        "unfix_method_input",
        lambda client, id_: client.unfix_method_input(_METHOD_ID, id_),
        lambda seg: f"{_METHODS_URL}/{_METHOD_ID}/fixed-inputs/{seg}",
    ),
    (
        _A_METHOD_ID,
        "list_method_draft_layouts",
        lambda client, id_: client.list_method_draft_layouts(id_),
        lambda seg: f"{_METHODS_URL}/{seg}/draft/layouts",
    ),
    (
        _A_METHOD_ID,
        "freeze_method_showcase",
        lambda client, id_: client.freeze_method_showcase(id_, run_id="run_1", name="n"),
        lambda seg: f"{_METHODS_URL}/{seg}/showcases",
    ),
    (
        _A_METHOD_ID,
        "list_method_showcases",
        lambda client, id_: client.list_method_showcases(id_),
        lambda seg: f"{_METHODS_URL}/{seg}/showcases",
    ),
    (
        _A_METHOD_ID,
        "get_method_showcase",
        lambda client, id_: client.get_method_showcase(id_, _SHOWCASE_ID),
        lambda seg: f"{_METHODS_URL}/{seg}/showcases/{_SHOWCASE_ID}",
    ),
    (
        _A_METHOD_ID,
        "withdraw_method_showcase",
        lambda client, id_: client.withdraw_method_showcase(id_, _SHOWCASE_ID),
        lambda seg: f"{_METHODS_URL}/{seg}/showcases/{_SHOWCASE_ID}",
    ),
    (
        _A_METHOD_ID,
        "list_method_version_showcases",
        lambda client, id_: client.list_method_version_showcases(id_, 2),
        lambda seg: f"{_METHODS_URL}/{seg}/versions/2/showcases",
    ),
    (
        _A_METHOD_ID,
        "get_method_version_showcase",
        lambda client, id_: client.get_method_version_showcase(id_, 2, _SHOWCASE_ID),
        lambda seg: f"{_METHODS_URL}/{seg}/versions/2/showcases/{_SHOWCASE_ID}",
    ),
    (
        _A_SHOWCASE_ID,
        "get_method_showcase",
        lambda client, id_: client.get_method_showcase(_METHOD_ID, id_),
        lambda seg: f"{_METHODS_URL}/{_METHOD_ID}/showcases/{seg}",
    ),
    (
        _A_SHOWCASE_ID,
        "withdraw_method_showcase",
        lambda client, id_: client.withdraw_method_showcase(_METHOD_ID, id_),
        lambda seg: f"{_METHODS_URL}/{_METHOD_ID}/showcases/{seg}",
    ),
    (
        _A_SHOWCASE_ID,
        "get_method_version_showcase",
        lambda client, id_: client.get_method_version_showcase(_METHOD_ID, 2, id_),
        lambda seg: f"{_METHODS_URL}/{_METHOD_ID}/versions/2/showcases/{seg}",
    ),
    (_A_METHOD_ID, "delete_method", lambda client, id_: client.delete_method(id_), lambda seg: f"{_METHODS_URL}/{seg}"),
    (
        _A_METHOD_ID,
        "create_method_example",
        lambda client, id_: client.create_method_example(id_, name="n", inputs={}),
        lambda seg: f"{_METHODS_URL}/{seg}/examples",
    ),
    (
        _A_METHOD_ID,
        "list_method_examples",
        lambda client, id_: client.list_method_examples(id_),
        lambda seg: f"{_METHODS_URL}/{seg}/examples",
    ),
    (
        _A_METHOD_ID,
        "get_method_example",
        lambda client, id_: client.get_method_example(id_, _EXAMPLE_ID),
        lambda seg: f"{_METHODS_URL}/{seg}/examples/{_EXAMPLE_ID}",
    ),
    (
        _A_METHOD_ID,
        "delete_method_example",
        lambda client, id_: client.delete_method_example(id_, _EXAMPLE_ID),
        lambda seg: f"{_METHODS_URL}/{seg}/examples/{_EXAMPLE_ID}",
    ),
    (_AN_EXAMPLE_ID, "get_method_example", lambda client, id_: client.get_method_example(_METHOD_ID, id_), lambda seg: f"{_EXAMPLES_URL}/{seg}"),
    (
        _AN_EXAMPLE_ID,
        "update_method_example",
        lambda client, id_: client.update_method_example(_METHOD_ID, id_, name="n"),
        lambda seg: f"{_EXAMPLES_URL}/{seg}",
    ),
    (
        _AN_EXAMPLE_ID,
        "record_method_example_latest_run",
        lambda client, id_: client.record_method_example_latest_run(_METHOD_ID, id_, run_id="run_1", input_revision=1),
        lambda seg: f"{_EXAMPLES_URL}/{seg}/latest-run",
    ),
    (
        _AN_EXAMPLE_ID,
        "delete_method_example",
        lambda client, id_: client.delete_method_example(_METHOD_ID, id_),
        lambda seg: f"{_EXAMPLES_URL}/{seg}",
    ),
    (_A_RUN_ID, "get_run_status", lambda client, id_: client.get_run_status(id_), lambda seg: f"{BASE_URL}/v1/runs/{seg}/status"),
    (_A_RUN_ID, "get_run_progress", lambda client, id_: client.get_run_progress(id_), lambda seg: f"{BASE_URL}/v1/runs/{seg}/progress"),
    (_A_RUN_ID, "get_run_result", lambda client, id_: client.get_run_result(id_), lambda seg: f"{BASE_URL}/v1/runs/{seg}/results"),
    (_A_RUN_ID, "get_run_detail", lambda client, id_: client.get_run_detail(id_), lambda seg: f"{BASE_URL}/v1/runs/{seg}"),
    (
        _A_RUN_ID,
        "update_run",
        lambda client, id_: client.update_run(id_, UpdateRunInput(status="FAILED")),
        lambda seg: f"{BASE_URL}/v1/runs/{seg}",
    ),
    (_A_RUN_ID, "list_run_files", lambda client, id_: client.list_run_files(id_), lambda seg: f"{BASE_URL}/v1/runs/{seg}/files"),
    ("a file id", "get_file", lambda client, id_: client.get_file(id_), lambda seg: f"{BASE_URL}/v1/files/{seg}"),
    ("a file id", "rename_file", lambda client, id_: client.rename_file(id_, "n"), lambda seg: f"{BASE_URL}/v1/files/{seg}"),
    ("an archive id", "get_file_archive", lambda client, id_: client.get_file_archive(id_), lambda seg: f"{BASE_URL}/v1/files/archives/{seg}"),
    (
        "an organization id",
        "rename_organization",
        lambda client, id_: client.rename_organization(id_, "n"),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}",
    ),
    (
        "an organization id",
        "update_organization_branding",
        lambda client, id_: client.update_organization_branding(id_, OrganizationBrandingUpdate(colors=None)),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding",
    ),
    (
        "an organization id",
        "create_branding_kit",
        lambda client, id_: client.create_branding_kit(id_, BrandingKitCreate(name="n")),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding/kits",
    ),
    (
        "an organization id",
        "update_branding_kit",
        lambda client, id_: client.update_branding_kit(id_, "kit_1", BrandingKitUpdate()),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding/kits/kit_1",
    ),
    (
        "a branding kit id",
        "update_branding_kit",
        lambda client, id_: client.update_branding_kit("org-1", id_, BrandingKitUpdate()),
        lambda seg: f"{BASE_URL}/v1/organizations/org-1/branding/kits/{seg}",
    ),
    (
        "an organization id",
        "set_default_branding_kit",
        lambda client, id_: client.set_default_branding_kit(id_, "kit_1"),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding/kits/kit_1/default",
    ),
    (
        "a branding kit id",
        "set_default_branding_kit",
        lambda client, id_: client.set_default_branding_kit("org-1", id_),
        lambda seg: f"{BASE_URL}/v1/organizations/org-1/branding/kits/{seg}/default",
    ),
    (
        "an organization id",
        "delete_branding_kit",
        lambda client, id_: client.delete_branding_kit(id_, "kit_1"),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding/kits/kit_1",
    ),
    (
        "a branding kit id",
        "delete_branding_kit",
        lambda client, id_: client.delete_branding_kit("org-1", id_),
        lambda seg: f"{BASE_URL}/v1/organizations/org-1/branding/kits/{seg}",
    ),
    (
        "an organization id",
        "add_branding_template",
        lambda client, id_: client.add_branding_template(id_, DocumentTemplateCreate(file="pipelex-storage://o/u.docx", role="r")),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding/templates",
    ),
    (
        "an organization id",
        "update_branding_template",
        lambda client, id_: client.update_branding_template(id_, "doctpl_1", DocumentTemplateUpdate()),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding/templates/doctpl_1",
    ),
    (
        "a document template id",
        "update_branding_template",
        lambda client, id_: client.update_branding_template("org-1", id_, DocumentTemplateUpdate()),
        lambda seg: f"{BASE_URL}/v1/organizations/org-1/branding/templates/{seg}",
    ),
    (
        "an organization id",
        "delete_branding_template",
        lambda client, id_: client.delete_branding_template(id_, "doctpl_1"),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/branding/templates/doctpl_1",
    ),
    (
        "a document template id",
        "delete_branding_template",
        lambda client, id_: client.delete_branding_template("org-1", id_),
        lambda seg: f"{BASE_URL}/v1/organizations/org-1/branding/templates/{seg}",
    ),
    (
        "a branding kit id",
        "get_branding_kit",
        lambda client, id_: client.get_branding_kit(id_),
        lambda seg: f"{BASE_URL}/v1/branding/kits/{seg}",
    ),
    (
        _A_METHOD_ID,
        "get_method_branding_kit",
        lambda client, id_: client.get_method_branding_kit(id_),
        lambda seg: f"{_METHODS_URL}/{seg}/branding/kit",
    ),
    (
        _A_METHOD_ID,
        "get_method_app_design_export",
        lambda client, id_: client.get_method_app_design_export(id_),
        lambda seg: f"{_METHODS_URL}/{seg}/app/design-export",
    ),
    (
        "an organization id",
        "get_webhook_secret",
        lambda client, id_: client.get_webhook_secret(id_),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/webhook-secret",
    ),
    (
        "an organization id",
        "rotate_webhook_secret",
        lambda client, id_: client.rotate_webhook_secret(id_),
        lambda seg: f"{BASE_URL}/v1/organizations/{seg}/webhook-secret/rotate",
    ),
    (
        _A_RUN_ID,
        "list_run_webhook_deliveries",
        lambda client, id_: client.list_run_webhook_deliveries(id_),
        lambda seg: f"{BASE_URL}/v1/runs/{seg}/webhook-deliveries",
    ),
    (
        _A_RUN_ID,
        "get_run_webhook_delivery",
        lambda client, id_: client.get_run_webhook_delivery(id_, "whd_1"),
        lambda seg: f"{BASE_URL}/v1/runs/{seg}/webhook-deliveries/whd_1",
    ),
    (
        "a delivery id",
        "get_run_webhook_delivery",
        lambda client, id_: client.get_run_webhook_delivery("run-1", id_),
        lambda seg: f"{BASE_URL}/v1/runs/run-1/webhook-deliveries/{seg}",
    ),
    (
        _A_RUN_ID,
        "replay_run_webhook_delivery",
        lambda client, id_: client.replay_run_webhook_delivery(id_, "whd_1"),
        lambda seg: f"{BASE_URL}/v1/runs/{seg}/webhook-deliveries/whd_1/replay",
    ),
    (
        "a delivery id",
        "replay_run_webhook_delivery",
        lambda client, id_: client.replay_run_webhook_delivery("run-1", id_),
        lambda seg: f"{BASE_URL}/v1/runs/run-1/webhook-deliveries/{seg}/replay",
    ),
    (
        "an API key id",
        "revoke_pipelex_api_key",
        lambda client, id_: client.revoke_pipelex_api_key(id_),
        lambda seg: f"{BASE_URL}/v1/pipelex-api-keys/{seg}",
    ),
    (
        "an API key id",
        "rotate_pipelex_api_key",
        lambda client, id_: client.rotate_pipelex_api_key(id_),
        lambda seg: f"{BASE_URL}/v1/pipelex-api-keys/{seg}/rotate",
    ),
]

_ROUTE_PARAMS = [pytest.param(what, name, call, url, id=f"{name}-{what.split(' ', 1)[1].replace(' ', '-')}") for what, name, call, url in _ROUTES]

_DOT_SEGMENT = "a dot segment, which the URL would resolve into another route's path"

_LONE_SURROGATE = "a string holding a lone surrogate, which a URL cannot carry"

#: Ids that look like a dot segment or a path but are none once encoded: each must reach its route as one segment.
_KEPT_IDS = ["...", ".x", "x.", "%2e%2e", ".%2E", "a/..", "a\\b", "?q", "#f"]


class TestClientPathSegments:
    @pytest.mark.parametrize(
        ("refused_id", "got"),
        [
            pytest.param("", "an empty string", id="empty"),
            pytest.param(".", f'".", {_DOT_SEGMENT}', id="dot"),
            pytest.param("..", f'"..", {_DOT_SEGMENT}', id="dot-dot"),
            pytest.param(None, "None", id="none"),
            pytest.param(7, "int", id="not-a-string"),
            # A lone surrogate has no UTF-8 spelling, so `quote` raises a `UnicodeEncodeError` for it.
            pytest.param("ex_\ud800", _LONE_SURROGATE, id="lone-high-surrogate"),
            pytest.param("\udc00ex", _LONE_SURROGATE, id="lone-low-surrogate"),
        ],
    )
    @pytest.mark.parametrize(("what", "name", "call", "url"), _ROUTE_PARAMS)
    def test_a_route_refuses_an_id_it_cannot_address_before_any_request(
        self,
        recording_client: RecordingClientBuilder,
        what: str,
        name: str,
        call: IdRouteCall,
        url: IdRouteUrl,
        refused_id: object,
        got: str,
    ) -> None:
        del url
        sent: list[httpx.Request] = []
        client = recording_client(sent, 400, json_body=_REFUSAL)

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(call(client, cast("str", refused_id)))

        assert str(exc_info.value) == f"{name}() takes {what}, {_WORDED_AS[what]}; got {got}."
        problem = exc_info.value.problem
        assert (problem.code, problem.domain, problem.retry) == ("client.argument_invalid", "input", "no")
        assert sent == []

    @pytest.mark.parametrize("kept_id", _KEPT_IDS)
    @pytest.mark.parametrize(("what", "name", "call", "url"), _ROUTE_PARAMS)
    def test_a_route_keeps_any_other_id_in_its_own_segment_once_the_url_is_resolved(
        self,
        recording_client: RecordingClientBuilder,
        what: str,
        name: str,
        call: IdRouteCall,
        url: IdRouteUrl,
        kept_id: str,
    ) -> None:
        del what, name
        sent: list[httpx.Request] = []
        client = recording_client(sent, 400, json_body=_REFUSAL)

        with pytest.raises(ApiResponseError):
            asyncio.run(call(client, kept_id))

        assert len(sent) == 1
        assert sent[0].url == httpx.URL(url(quote(kept_id, safe="")))
