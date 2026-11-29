"""Tests for an organization's branding — `get_branding` (`GET /v1/branding`) and `update_organization_branding`
(`PATCH /v1/organizations/{org_id}/branding`).

The twin of `pipelex-sdk-js/tests/branding.test.ts`. `_send` is mocked; the bodies are the platform's own
`BrandingResponse` and problem documents (`BrandingBodies`), so Pydantic's validation on the way back is part
of what runs.
"""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any, cast

import pytest
from pydantic import ValidationError

from pipelex_sdk.errors import ApiResponseError, BrandingKitRefusalReason, LogoRefusalCode
from pipelex_sdk.product_models import BrandingColorsUpdate, OrganizationBranding, OrganizationBrandingUpdate
from tests.unit.conftest import BASE_URL, problem_document
from tests.unit.test_data import BrandingBodies

if TYPE_CHECKING:
    from pytest_mock import MockType

    from pipelex_sdk.client import PipelexAPIClient
    from tests.unit.conftest import ResponseBuilder, SendPatcher

_ORG_ID = BrandingBodies.ORG_ID
_BRANDING_URL = f"{BASE_URL}/v1/organizations/{_ORG_ID}/branding"


def _sent_method(send: MockType) -> str:
    return cast("str", send.call_args.args[0])


def _sent_url(send: MockType) -> str:
    return cast("str", send.call_args.args[1])


def _sent_body(send: MockType) -> Any:
    content = send.call_args.kwargs["content"]
    return None if content is None else json.loads(content)


def _problem(
    *, code: str, status: int, title: str, detail: str, errors: list[dict[str, Any]] | None = None, domain: str = "input", retry: str = "no"
) -> dict[str, Any]:
    """The platform's problem document for `code`, as its error handler renders one."""
    body = problem_document(
        code,
        status,
        title=title,
        detail=detail,
        domain=domain,
        retry=retry,
        next_step={"kind": "change_input", "detail": "Change the branding and send it again."},
    )
    if errors is not None:
        body["errors"] = errors
    return body


def _refusal_reasons(error: ApiResponseError) -> list[tuple[str | None, LogoRefusalCode]]:
    """Each logo refusal of `error` as its slot and reason: its `errors` when it has some, else the problem itself."""
    problem = error.problem
    reasons: list[tuple[str | None, LogoRefusalCode]] = []
    if problem.errors:
        for item in problem.errors:
            assert item.params is not None
            reasons.append((item.location.field if item.location is not None else None, LogoRefusalCode(item.params.as_wire()["reason"])))
    else:
        assert problem.params is not None
        reasons.append((problem.location.field if problem.location is not None else None, LogoRefusalCode(problem.params.as_wire()["reason"])))
    return reasons


def _item_fields(error: ApiResponseError) -> list[tuple[str | None, str, str]]:
    """Each item of a refusal as the field it names, its code and its detail."""
    return [(item.location.field if item.location is not None else None, item.code, item.detail) for item in error.problem.errors or []]


class TestClientBranding:
    # ----- get_branding ------------------------------------------------------------------------

    def test_get_branding_reads_the_platform_shape(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.BRANDED))

        branding = asyncio.run(api_client.get_branding())

        assert _sent_method(send) == "GET"
        assert _sent_url(send) == f"{BASE_URL}/v1/branding"
        assert _sent_body(send) is None
        assert isinstance(branding, OrganizationBranding)
        assert branding.org_id == _ORG_ID
        assert branding.org_name == "Acme Corp"
        assert branding.colors.action == "#14213d"
        assert branding.colors.accent == "#fca311"
        assert branding.colors.header is None
        assert branding.dark_colors.action is None
        assert branding.dark_colors.header == "#e5e5e5"
        assert branding.square_logo is not None
        assert branding.square_logo.uri == BrandingBodies.SQUARE_LOGO_URI
        assert branding.square_logo.content_type == "image/png"
        assert branding.square_logo.width == pytest.approx(512.0)
        assert branding.wide_logo is None
        assert branding.dark_square_logo is not None
        assert branding.dark_square_logo.uri == BrandingBodies.DARK_SQUARE_LOGO_URI
        assert branding.dark_wide_logo is None
        assert branding.preset == "corporate"
        assert branding.shell == "masthead"
        assert branding.typeface == "source-sans-3"
        assert branding.design_system == BrandingBodies.DESIGN_SYSTEM
        assert branding.white_label is False
        assert branding.model_dump(mode="json") == BrandingBodies.BRANDED

    def test_the_branding_has_no_style_field(self) -> None:
        # The preset replaced the app style: the platform no longer answers it, and the model names no such field.
        assert "style" not in OrganizationBranding.model_fields
        assert "style" not in OrganizationBrandingUpdate.model_fields

    def test_get_branding_reads_no_branding_as_every_value_none(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body=BrandingBodies.UNBRANDED))

        branding = asyncio.run(api_client.get_branding())

        assert branding.model_dump(mode="json") == BrandingBodies.UNBRANDED

    def test_get_branding_reads_an_answer_without_the_choices_as_unset(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        # A platform that predates the dark logos, the choices, the design system and the entitlement leaves them out.
        patch_send(api_client, wire_response(200, json_body=BrandingBodies.BEFORE_CHOICES))

        branding = asyncio.run(api_client.get_branding())

        assert (branding.dark_square_logo, branding.dark_wide_logo) == (None, None)
        assert (branding.preset, branding.shell, branding.typeface, branding.design_system) == (None, None, None, None)
        assert branding.white_label is False
        assert branding.model_dump(mode="json") == BrandingBodies.UNBRANDED

    def test_get_branding_reads_the_white_label_entitlement(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body={**BrandingBodies.UNBRANDED, "white_label": True}))

        branding = asyncio.run(api_client.get_branding())

        assert branding.white_label is True

    @pytest.mark.parametrize(
        "choices",
        [
            pytest.param({"preset": None, "shell": None, "typeface": None, "design_system": None, "white_label": None}, id="null"),
            pytest.param({"preset": 3, "shell": 5, "typeface": 4, "design_system": 6, "white_label": 1}, id="a-number"),
            pytest.param({"preset": {"id": "corporate"}, "shell": [], "typeface": [], "design_system": [], "white_label": {}}, id="an-object"),
            pytest.param(
                {"preset": None, "shell": None, "typeface": None, "design_system": '{"color": {}}', "white_label": "true"},
                id="a-string-for-the-flag-and-the-document",
            ),
        ],
    )
    def test_get_branding_reads_a_choice_of_another_type_as_unset(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, choices: dict[str, Any]
    ) -> None:
        patch_send(api_client, wire_response(200, json_body={**BrandingBodies.BRANDED, **choices}))

        branding = asyncio.run(api_client.get_branding())

        assert (branding.preset, branding.shell, branding.typeface, branding.design_system, branding.white_label) == (None, None, None, None, False)
        assert branding.colors.action == "#14213d"

    def test_get_branding_keeps_an_id_it_does_not_know(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        # The platform holds an id to a shape, never to a list, so the SDK keeps an id it does not know as it came;
        # reading it as unset is the application's call, against the list it knows.
        unknown = {"preset": "a-preset-from-next-year", "shell": "a-shell-from-next-year", "typeface": "x" * 32}
        patch_send(api_client, wire_response(200, json_body={**BrandingBodies.UNBRANDED, **unknown}))

        branding = asyncio.run(api_client.get_branding())

        assert (branding.preset, branding.shell, branding.typeface) == ("a-preset-from-next-year", "a-shell-from-next-year", "x" * 32)

    def test_get_branding_keeps_an_svg_logo_fractional_size(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body={**BrandingBodies.UNBRANDED, "wide_logo": BrandingBodies.WIDE_SVG_LOGO}))

        branding = asyncio.run(api_client.get_branding())

        assert branding.wide_logo is not None
        assert branding.wide_logo.content_type == "image/svg+xml"
        assert branding.wide_logo.width == pytest.approx(240.5)
        assert branding.wide_logo.height == pytest.approx(64.25)

    def test_get_branding_keeps_a_field_this_sdk_does_not_name(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body={**BrandingBodies.BRANDED, "favicon": None}))

        branding = asyncio.run(api_client.get_branding())

        assert branding.model_dump(mode="json")["favicon"] is None

    @pytest.mark.parametrize(
        "answer",
        [
            pytest.param(None, id="empty"),
            pytest.param({"org_id": _ORG_ID}, id="no-colours"),
            pytest.param({**BrandingBodies.BRANDED, "colors": {"action": "#14213d"}}, id="a-colour-key-missing"),
        ],
    )
    def test_get_branding_refuses_an_answer_that_is_not_the_branding(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, answer: dict[str, Any] | None
    ) -> None:
        patch_send(api_client, wire_response(200, json_body=answer))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.get_branding())

        assert exc_info.value.status == 200

    # ----- update_organization_branding --------------------------------------------------------

    def test_update_patches_the_branding_route_and_reads_the_branding_as_written(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.BRANDED))
        update = OrganizationBrandingUpdate(
            colors=BrandingColorsUpdate(action="#14213D", accent="#fca311"),
            square_logo=BrandingBodies.SQUARE_UPLOAD_URI,
        )

        branding = asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        assert _sent_method(send) == "PATCH"
        assert _sent_url(send) == _BRANDING_URL
        assert _sent_body(send) == {"colors": {"action": "#14213D", "accent": "#fca311"}, "square_logo": BrandingBodies.SQUARE_UPLOAD_URI}
        assert branding.model_dump(mode="json") == BrandingBodies.BRANDED
        # The answer names the platform's copy of the logo, never the upload the write sent.
        assert branding.square_logo is not None
        assert branding.square_logo.uri == BrandingBodies.SQUARE_LOGO_URI

    def test_update_sends_a_logo_answered_uri_back_unchanged_to_keep_it(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.BRANDED), wire_response(200, json_body=BrandingBodies.BRANDED))
        read = asyncio.run(api_client.get_branding())
        assert read.square_logo is not None

        asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(square_logo=read.square_logo.uri)))

        assert _sent_body(send) == {"square_logo": BrandingBodies.SQUARE_LOGO_URI}

    def test_update_sends_an_explicit_none_and_leaves_out_what_is_unset(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.UNBRANDED))
        update = OrganizationBrandingUpdate(colors=BrandingColorsUpdate(header=None), dark_colors=None, wide_logo=None)

        asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        assert _sent_body(send) == {"colors": {"header": None}, "dark_colors": None, "wide_logo": None}

    def test_update_reads_an_update_from_a_dict_as_it_was_written(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.UNBRANDED))
        update = OrganizationBrandingUpdate.model_validate({"dark_colors": {"accent": None}, "square_logo": None})

        asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        assert _sent_body(send) == {"dark_colors": {"accent": None}, "square_logo": None}

    @pytest.mark.parametrize(
        "expected_revision",
        [pytest.param(BrandingBodies.BRANDED["revision"], id="the-revision-read"), pytest.param(None, id="none-for-no-kit-read")],
    )
    def test_update_sends_the_expected_revision_it_is_given(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, expected_revision: str | None
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.BRANDED))

        asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(preset="warm", expected_revision=expected_revision)))

        assert _sent_body(send) == {"preset": "warm", "expected_revision": expected_revision}

    def test_update_surfaces_a_kit_written_since_it_was_read_naming_expected_revision(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        body = {
            **_problem(
                code="pipelex.org.not_manageable",
                status=409,
                title="Organization not manageable",
                detail="The branding kit changed since it was read.",
            ),
            "params": {"reason": "branding_kit_changed"},
            "location": {"field": "expected_revision"},
        }
        patch_send(api_client, wire_response(409, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(preset="warm", expected_revision="stale")))

        assert (exc_info.value.status, exc_info.value.problem.code) == (409, "pipelex.org.not_manageable")
        assert exc_info.value.problem.params is not None
        assert BrandingKitRefusalReason(exc_info.value.problem.params.as_wire()["reason"]) == BrandingKitRefusalReason.KIT_CHANGED
        assert exc_info.value.problem.location is not None
        assert exc_info.value.problem.location.field == "expected_revision"

    def test_get_branding_reads_a_revision_of_another_type_as_none(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body={**BrandingBodies.BRANDED, "revision": 42}))

        branding = asyncio.run(api_client.get_branding())

        assert branding.revision is None

    def test_an_empty_update_sends_an_empty_object(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.BRANDED))

        branding = asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate()))

        assert _sent_body(send) == {}
        assert branding.org_name == "Acme Corp"

    def test_update_sets_a_preset_a_shell_and_a_typeface(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.BRANDED))
        # Built from a dict: a `shell=` keyword reads to the linter as a subprocess call.
        update = OrganizationBrandingUpdate.model_validate({"preset": "corporate", "shell": "masthead", "typeface": "source-sans-3"})

        branding = asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        assert _sent_body(send) == {"preset": "corporate", "shell": "masthead", "typeface": "source-sans-3"}
        assert (branding.preset, branding.shell, branding.typeface) == ("corporate", "masthead", "source-sans-3")

    def test_update_clears_a_preset_with_none_and_keeps_the_choices_it_leaves_unset(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body={**BrandingBodies.BRANDED, "preset": None}))

        branding = asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(preset=None)))

        assert _sent_body(send) == {"preset": None}
        assert (branding.preset, branding.shell, branding.typeface) == (None, "masthead", "source-sans-3")

    def test_update_sets_and_removes_a_dark_logo(self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher) -> None:
        send = patch_send(api_client, wire_response(200, json_body=BrandingBodies.BRANDED))
        update = OrganizationBrandingUpdate(dark_square_logo=BrandingBodies.SQUARE_UPLOAD_URI, dark_wide_logo=None)

        branding = asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        assert _sent_body(send) == {"dark_square_logo": BrandingBodies.SQUARE_UPLOAD_URI, "dark_wide_logo": None}
        # The answer names the platform's copy of the dark logo, never the upload the write sent.
        assert branding.dark_square_logo is not None
        assert branding.dark_square_logo.uri == BrandingBodies.DARK_SQUARE_LOGO_URI

    def test_update_sends_the_design_system_whole_and_removes_it_with_none(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(
            api_client,
            wire_response(200, json_body=BrandingBodies.BRANDED),
            wire_response(200, json_body={**BrandingBodies.BRANDED, "design_system": None}),
        )

        written = asyncio.run(
            api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(design_system=BrandingBodies.DESIGN_SYSTEM))
        )
        assert _sent_body(send) == {"design_system": BrandingBodies.DESIGN_SYSTEM}
        assert written.design_system == BrandingBodies.DESIGN_SYSTEM

        removed = asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(design_system=None)))
        assert _sent_body(send) == {"design_system": None}
        assert removed.design_system is None

    def test_an_update_refuses_the_retired_style(self) -> None:
        # The preset replaced the app style, and the platform refuses a body naming `style` as any key it does not
        # know: the model refuses it at construction, so no request carrying it is ever built.
        with pytest.raises(ValidationError) as exc_info:
            OrganizationBrandingUpdate.model_validate({"style": "editorial"})

        assert [(error["type"], error["loc"]) for error in exc_info.value.errors()] == [("extra_forbidden", ("style",))]

    def test_update_reads_the_answer_of_a_platform_that_predates_the_choices(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body=BrandingBodies.BEFORE_CHOICES))

        branding = asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(colors=None)))

        assert branding.model_dump(mode="json") == BrandingBodies.UNBRANDED

    def test_an_update_has_no_white_label_field(self) -> None:
        # The entitlement is Pipelex staff's to grant: an update naming it is refused at construction, so no
        # request carrying it is ever built.
        with pytest.raises(ValidationError) as exc_info:
            OrganizationBrandingUpdate.model_validate({"white_label": True})

        assert [(error["type"], error["loc"]) for error in exc_info.value.errors()] == [("extra_forbidden", ("white_label",))]
        assert "white_label" not in OrganizationBrandingUpdate.model_fields

    @pytest.mark.parametrize(
        ("field", "update"),
        [
            pytest.param(
                "dark_colors.header", OrganizationBrandingUpdate(dark_colors=BrandingColorsUpdate(header="#14213g")), id="colour-not-hexadecimal"
            ),
            pytest.param("preset", OrganizationBrandingUpdate(preset="Corporate"), id="preset-upper-case"),
            pytest.param("shell", OrganizationBrandingUpdate.model_validate({"shell": "master_head"}), id="shell-with-an-underscore"),
            pytest.param("typeface", OrganizationBrandingUpdate(typeface="source sans"), id="typeface-with-a-space"),
            pytest.param("design_system", OrganizationBrandingUpdate(design_system={"color": {"a.b": {}}}), id="design-system-of-another-shape"),
        ],
    )
    def test_a_lone_refused_field_is_named_by_the_problem_itself(
        self,
        api_client: PipelexAPIClient,
        wire_response: ResponseBuilder,
        patch_send: SendPatcher,
        field: str,
        update: OrganizationBrandingUpdate,
    ) -> None:
        # A lone refused field is the problem's own: no `errors`, the field in `params` and `location`.
        body = {
            **_problem(code="request.invalid", status=422, title="Invalid request", detail="The request body is invalid."),
            "params": {"field": field},
            "location": {"field": field},
        }
        send = patch_send(api_client, wire_response(422, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        # The value is sent as it was given: the platform alone holds it to its shape.
        assert _sent_body(send) == update.model_dump(mode="json", exclude_unset=True)
        problem = exc_info.value.problem
        assert (exc_info.value.status, problem.code) == (422, "request.invalid")
        assert problem.params is not None
        assert problem.params.as_wire() == {"field": field}
        assert problem.location is not None
        assert problem.location.field == field
        assert problem.errors is None

    @pytest.mark.parametrize(
        "payload",
        [
            pytest.param({"logo": "x"}, id="unknown-key"),
            pytest.param({"colors": {"primary": "#000000"}}, id="unknown-colour-role"),
        ],
    )
    def test_an_update_refuses_a_key_the_route_does_not_take(self, payload: dict[str, Any]) -> None:
        with pytest.raises(ValidationError):
            OrganizationBrandingUpdate.model_validate(payload)

    def test_logo_refusals_name_each_broken_rule_by_its_slot_and_reason(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(422, json_body=BrandingBodies.LOGOS_REFUSED))
        update = OrganizationBrandingUpdate(square_logo=BrandingBodies.SQUARE_UPLOAD_URI, dark_wide_logo=BrandingBodies.WIDE_UPLOAD_URI)

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        error = exc_info.value
        assert error.status == 422
        problem = error.problem
        assert problem.code == "request.unsupported"
        assert (problem.domain, problem.retry) == ("input", "no")
        # The problem names the first broken rule; each broken rule has its item, with its own slot and reason.
        assert problem.params is not None
        assert problem.params.as_wire() == {"field": "square_logo", "reason": "logo_too_small"}
        assert _refusal_reasons(error) == [
            ("square_logo", LogoRefusalCode.TOO_SMALL),
            ("dark_wide_logo", LogoRefusalCode.TOO_SHORT),
        ]
        assert [item.code for item in problem.errors or []] == ["request.unsupported", "request.unsupported"]

    @pytest.mark.parametrize(
        ("field", "uri", "reason"),
        [
            pytest.param("wide_logo", BrandingBodies.WIDE_UPLOAD_URI, LogoRefusalCode.ACTIVE_CONTENT, id="svg-active-content"),
            # A branding object no kit names any more may be erased already, so it reads as not found.
            pytest.param("wide_logo", BrandingBodies.STRAY_BRANDING_URI, LogoRefusalCode.NOT_FOUND, id="stray-branding-copy"),
            # A logo is an upload or a kit's logo, never a run's file; a dark logo's refusal names its own key.
            pytest.param("dark_square_logo", BrandingBodies.RUN_FILE_URI, LogoRefusalCode.NOT_AN_UPLOAD, id="run-file"),
            pytest.param("square_logo", BrandingBodies.SQUARE_UPLOAD_URI, LogoRefusalCode.NOT_FOUND, id="missing-upload"),
            pytest.param("square_logo", BrandingBodies.SQUARE_UPLOAD_URI, LogoRefusalCode.TOO_LARGE, id="too-large"),
            pytest.param("square_logo", BrandingBodies.SQUARE_UPLOAD_URI, LogoRefusalCode.UNREADABLE, id="raster-unreadable"),
            # A logo is a still image: an animated raster is refused as a type a logo may not be.
            pytest.param("wide_logo", BrandingBodies.WIDE_UPLOAD_URI, LogoRefusalCode.TYPE_NOT_ACCEPTED, id="animated-png"),
            pytest.param("square_logo", BrandingBodies.SQUARE_UPLOAD_URI, LogoRefusalCode.NOT_SQUARE, id="not-square"),
            pytest.param("wide_logo", BrandingBodies.WIDE_UPLOAD_URI, LogoRefusalCode.NOT_WIDE, id="not-wide"),
        ],
    )
    def test_a_lone_refused_logo_is_named_by_the_problem_itself(
        self,
        api_client: PipelexAPIClient,
        wire_response: ResponseBuilder,
        patch_send: SendPatcher,
        field: str,
        uri: str,
        reason: LogoRefusalCode,
    ) -> None:
        # One broken rule: the problem itself names the slot and the reason, and carries no `errors`.
        body = {
            **_problem(
                code="request.unsupported",
                status=422,
                title="The request uses a form this runtime does not accept",
                detail=f"This runtime does not accept the form the request's field '{field}' uses (reason: {reason}).",
            ),
            "params": {"field": field, "reason": str(reason)},
            "location": {"field": field},
        }
        patch_send(api_client, wire_response(422, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate.model_validate({field: uri})))

        problem = exc_info.value.problem
        assert problem.code == "request.unsupported"
        assert problem.errors is None
        assert _refusal_reasons(exc_info.value) == [(field, reason)]

    def test_several_refused_fields_are_named_each_in_an_item_a_colour_by_its_dotted_key(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(422, json_body=BrandingBodies.FIELDS_REFUSED))
        update = OrganizationBrandingUpdate(dark_colors=BrandingColorsUpdate(header="#14213g"), preset="Corporate")

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, update))

        assert exc_info.value.problem.code == "request.invalid"
        assert [(field, code) for field, code, _ in _item_fields(exc_info.value)] == [
            ("dark_colors.header", "request.invalid"),
            ("preset", "request.invalid"),
        ]

    @pytest.mark.parametrize(
        ("status", "code", "title", "detail"),
        [
            pytest.param(
                422,
                "pipelex.storage.uri_invalid",
                "Invalid storage URI",
                "The square logo is not a valid storage URI: Storage URI must start with pipelex-storage://",
                id="invalid-storage-uri",
            ),
            pytest.param(
                403,
                "pipelex.org.mismatch",
                "Organization mismatch",
                "The square logo is a file of a different organization.",
                id="another-organization",
            ),
        ],
    )
    def test_a_logo_uri_refused_before_any_read_names_its_slot(
        self,
        api_client: PipelexAPIClient,
        wire_response: ResponseBuilder,
        patch_send: SendPatcher,
        status: int,
        code: str,
        title: str,
        detail: str,
    ) -> None:
        # Refused before any file is read: the problem itself names the slot, with no `errors`.
        body = {**_problem(code=code, status=status, title=title, detail=detail), "location": {"field": "square_logo"}}
        patch_send(api_client, wire_response(status, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(square_logo="https://example.com/logo.png")))

        problem = exc_info.value.problem
        assert exc_info.value.status == status
        assert problem.code == code
        assert problem.errors is None
        assert problem.location is not None
        assert problem.location.field == "square_logo"

    @pytest.mark.parametrize(
        ("status", "code", "title", "detail"),
        [
            pytest.param(
                403,
                "auth.forbidden",
                "Forbidden",
                "Your role in this organization is runner: it runs the organization's published versions and changes no branding.",
                id="a-runner",
            ),
            pytest.param(
                409,
                "pipelex.org.not_manageable",
                "Organization not manageable",
                "A personal workspace has no branding: logos and colours belong to a team organization.",
                id="personal-workspace",
            ),
            pytest.param(404, "pipelex.org.not_found", "Organization not found", "Organization not found", id="missing-organization"),
        ],
    )
    def test_a_write_the_platform_refuses_raises_with_its_code(
        self,
        api_client: PipelexAPIClient,
        wire_response: ResponseBuilder,
        patch_send: SendPatcher,
        status: int,
        code: str,
        title: str,
        detail: str,
    ) -> None:
        patch_send(api_client, wire_response(status, json_body=_problem(code=code, status=status, title=title, detail=detail)))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(colors=None)))

        assert exc_info.value.status == status
        assert exc_info.value.problem.code == code
        assert exc_info.value.problem.detail == detail
        assert exc_info.value.problem.errors is None

    def test_a_storage_failure_while_handling_a_logo_is_a_retryable_503(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        body = _problem(
            code="runtime.unavailable",
            status=503,
            title="Unavailable",
            detail="Storage backend failure while storing a logo.",
            domain="runtime",
            retry="yes",
        )
        patch_send(api_client, wire_response(503, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.update_organization_branding(_ORG_ID, OrganizationBrandingUpdate(square_logo=BrandingBodies.SQUARE_UPLOAD_URI)))

        assert exc_info.value.status == 503
        assert exc_info.value.problem.code == "runtime.unavailable"
        assert (exc_info.value.problem.domain, exc_info.value.problem.retry) == ("runtime", "yes")
        assert exc_info.value.problem.errors is None
