"""Tests for an app's fixed inputs — the read of the map (`get_method_fixed_inputs`), the fix of one input
(`fix_method_input`) and its unfix (`unfix_method_input`), each answering the whole map.

The twin of `pipelex-sdk-js/tests/method-fixed-inputs.test.ts`. `_send` is mocked; the bodies are the platform's own
serialized shapes (`MethodFixedInputBodies`), so Pydantic's validation on the way back is part of what runs.
"""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any, cast

import pytest

from pipelex_sdk.errors import ApiResponseError, RequestArgumentError
from pipelex_sdk.method_fixed_input_models import FixedInputValue, MethodFixedInput, MethodFixedInputs
from tests.unit.conftest import BASE_URL, problem_document, refused_argument
from tests.unit.test_data import MethodFixedInputBodies

if TYPE_CHECKING:
    import httpx
    from pytest_mock import MockType

    from pipelex_sdk.client import PipelexAPIClient
    from tests.unit.conftest import RecordingClientBuilder, ResponseBuilder, SendPatcher

_METHOD_ID = MethodFixedInputBodies.METHOD_ID
_FIXED_INPUTS_URL = f"{BASE_URL}/v1/methods/{_METHOD_ID}/fixed-inputs"
_FRENCH = FixedInputValue(concept="Text", content="fr")


def _sent_method(send: MockType) -> str:
    return cast("str", send.call_args.args[0])


def _sent_url(send: MockType) -> str:
    return cast("str", send.call_args.args[1])


def _sent_content(send: MockType) -> bytes | None:
    return cast("bytes | None", send.call_args.kwargs["content"])


def _map_with(**fixed: Any) -> dict[str, Any]:
    return {**MethodFixedInputBodies.MAP, "fixed": fixed}


class TestClientMethodFixedInputs:
    # ----- the read ------------------------------------------------------------------------------

    def test_get_reads_the_map_in_the_order_the_inputs_were_first_fixed(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        result = asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert _sent_method(send) == "GET"
        assert _sent_url(send) == _FIXED_INPUTS_URL
        assert _sent_content(send) is None
        assert isinstance(result, MethodFixedInputs)
        assert list(result.fixed) == ["playbook", "language"]
        assert result.fixed["language"].value == _FRENCH
        assert result.fixed["playbook"].value.content == MethodFixedInputBodies.PLAYBOOK["value"]["content"]
        assert result.fixed["language"].fixed_by_user_id == "user_1"
        assert result.updated_at == "2026-11-29T10:02:11.000000Z"
        assert result.model_dump(exclude_none=False) == MethodFixedInputBodies.MAP

    def test_get_reads_an_empty_map_for_a_method_nothing_was_ever_fixed_on(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.EMPTY_MAP))

        result = asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert result.fixed == {}
        assert result.updated_at is None

    @pytest.mark.parametrize("updated_at", [7, ["t"]], ids=["a-number", "a-list"])
    def test_get_reads_an_updated_at_that_is_not_a_string_as_none(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, updated_at: object
    ) -> None:
        patch_send(api_client, wire_response(200, json_body={"method_id": _METHOD_ID, "fixed": {}, "updated_at": updated_at}))

        result = asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert result.updated_at is None

    def test_get_keeps_every_number_as_written(self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher) -> None:
        entry = {**MethodFixedInputBodies.LANGUAGE, "value": {"concept": "Number", "content": [3, 3.0, 12345678901234567891]}}
        patch_send(api_client, wire_response(200, json_body=_map_with(depth=entry)))

        result = asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        content = result.fixed["depth"].value.content
        assert content == [3, 3.0, 12345678901234567891]
        assert [type(number) for number in content] == [int, float, int]

    def test_get_keeps_a_member_a_later_platform_adds(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        body = {**_map_with(language={**MethodFixedInputBodies.LANGUAGE, "stale": False}), "revision_hint": 3}
        patch_send(api_client, wire_response(200, json_body=body))

        result = asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert result.model_extra == {"revision_hint": 3}
        assert result.fixed["language"].model_extra == {"stale": False}

    @pytest.mark.parametrize(
        "entry",
        [
            pytest.param(7, id="not-an-object"),
            pytest.param({"fixed_by_user_id": "user_1", "fixed_at": "t"}, id="no-value"),
            pytest.param({**MethodFixedInputBodies.LANGUAGE, "value": "fr"}, id="value-not-an-object"),
            pytest.param({**MethodFixedInputBodies.LANGUAGE, "value": {"content": "fr"}}, id="no-concept"),
            pytest.param({**MethodFixedInputBodies.LANGUAGE, "value": {"concept": "Text"}}, id="no-content"),
            pytest.param({"value": {"concept": "Text", "content": "fr"}, "fixed_at": "t"}, id="no-fixed-by"),
            pytest.param({**MethodFixedInputBodies.LANGUAGE, "fixed_at": 3}, id="fixed-at-not-a-string"),
        ],
    )
    def test_get_leaves_out_an_entry_it_cannot_read_keeping_the_others(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, entry: object
    ) -> None:
        patch_send(api_client, wire_response(200, json_body=_map_with(playbook=MethodFixedInputBodies.PLAYBOOK, broken=entry)))

        result = asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert list(result.fixed) == ["playbook"]

    def test_get_keeps_a_value_whose_content_is_none(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        entry = {**MethodFixedInputBodies.LANGUAGE, "value": {"concept": "Text", "content": None}}
        patch_send(api_client, wire_response(200, json_body=_map_with(language=entry)))

        result = asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert result.fixed["language"].value == FixedInputValue(concept="Text", content=None)

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"fixed": {}, "updated_at": None}, id="no-method-id"),
            pytest.param({**MethodFixedInputBodies.MAP, "fixed": []}, id="fixed-not-an-object"),
            pytest.param({"method_id": _METHOD_ID, "updated_at": None}, id="no-fixed"),
        ],
    )
    def test_get_refuses_an_answer_it_cannot_read(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, body: dict[str, Any]
    ) -> None:
        patch_send(api_client, wire_response(200, json_body=body))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert exc_info.value.problem.code == "client.response_unreadable"

    def test_get_refuses_a_suffixed_method_id_before_any_request(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(api_client.get_method_fixed_inputs(f"{_METHOD_ID}@3"))

        assert refused_argument(exc_info.value) == {"argument": "method_id", "reason": "version_suffix"}
        send.assert_not_called()

    @pytest.mark.parametrize(
        ("status", "code"),
        [
            pytest.param(404, "pipelex.catalog.not_found", id="unknown-method"),
            pytest.param(409, "pipelex.catalog.being_deleted", id="being-erased"),
        ],
    )
    def test_get_raises_each_refusal_as_its_problem(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, status: int, code: str
    ) -> None:
        patch_send(api_client, wire_response(status, json_body=problem_document(code, status)))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.get_method_fixed_inputs(_METHOD_ID))

        assert exc_info.value.status == status
        assert exc_info.value.problem.code == code

    # ----- the fix -------------------------------------------------------------------------------

    def test_fix_puts_the_closed_body_on_the_inputs_route_and_answers_the_map(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        result = asyncio.run(api_client.fix_method_input(_METHOD_ID, "language", _FRENCH))

        assert _sent_method(send) == "PUT"
        assert _sent_url(send) == f"{_FIXED_INPUTS_URL}/language"
        assert json.loads(cast("bytes", _sent_content(send))) == {"concept": "Text", "content": "fr"}
        assert list(result.fixed) == ["playbook", "language"]

    def test_fix_sends_a_value_read_back_from_the_map_without_its_extra_members(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        entry = MethodFixedInput.model_validate(
            {**MethodFixedInputBodies.PLAYBOOK, "value": {**MethodFixedInputBodies.PLAYBOOK["value"], "extra": 1}}
        )
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        asyncio.run(api_client.fix_method_input(_METHOD_ID, "playbook", entry.value))

        assert json.loads(cast("bytes", _sent_content(send))) == MethodFixedInputBodies.PLAYBOOK["value"]

    @pytest.mark.parametrize(
        ("content", "text"),
        [
            pytest.param(None, b'{"concept":"Number","content":null}', id="none"),
            pytest.param(3.0, b'{"concept":"Number","content":3.0}', id="a-float"),
            pytest.param(12345678901234567891, b'{"concept":"Number","content":12345678901234567891}', id="a-large-integer"),
        ],
    )
    def test_fix_sends_a_content_exactly_as_given(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, content: object, text: bytes
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        asyncio.run(api_client.fix_method_input(_METHOD_ID, "budget", FixedInputValue(concept="Number", content=content)))

        assert _sent_content(send) == text

    def test_fix_encodes_the_input_name_as_one_path_segment(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        asyncio.run(api_client.fix_method_input(_METHOD_ID, "a/b", _FRENCH))

        assert _sent_url(send) == f"{_FIXED_INPUTS_URL}/a%2Fb"

    @pytest.mark.parametrize("key", ["fix-1", None], ids=["keyed", "unkeyed"])
    def test_fix_sends_its_key_as_the_idempotency_key_header_never_in_the_body(
        self, recording_client: RecordingClientBuilder, key: str | None
    ) -> None:
        sent: list[httpx.Request] = []
        client = recording_client(sent, 200, json_body=MethodFixedInputBodies.MAP)

        asyncio.run(client.fix_method_input(_METHOD_ID, "language", _FRENCH, idempotency_key=key))

        [request] = sent
        assert request.headers.get("idempotency-key") == key
        assert json.loads(request.content) == {"concept": "Text", "content": "fr"}

    def test_fix_refuses_a_malformed_key_before_any_request(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(api_client.fix_method_input(_METHOD_ID, "language", _FRENCH, idempotency_key=""))

        assert str(exc_info.value).endswith("Leave it out to fix the input without one.")
        send.assert_not_called()

    @pytest.mark.parametrize(
        ("value", "argument", "reason"),
        [
            pytest.param({"concept": "Text", "content": "fr"}, "value", "not_an_object", id="a-dict"),
            pytest.param(None, "value", "not_an_object", id="none"),
            pytest.param(FixedInputValue(concept="", content="fr"), "concept", "empty", id="an-empty-concept"),
            pytest.param(FixedInputValue(concept="Number", content=float("nan")), "content", "not_finite", id="a-nan-content"),
            pytest.param(
                FixedInputValue(concept="Number", content={"rows": [{"total": 1}, {"total": float("inf")}]}),
                "content",
                "not_finite",
                id="a-nested-infinity",
            ),
            pytest.param(FixedInputValue(concept="Number", content=[1, float("-inf")]), "content", "not_finite", id="a-negative-infinity"),
        ],
    )
    def test_fix_refuses_a_value_before_any_request(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, value: object, argument: str, reason: str
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.MAP))

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(api_client.fix_method_input(_METHOD_ID, "language", cast("FixedInputValue", value)))

        assert refused_argument(exc_info.value) == {"argument": argument, "reason": reason}
        send.assert_not_called()

    def test_fix_names_where_the_content_holds_a_number_that_is_not_finite(self, api_client: PipelexAPIClient) -> None:
        value = FixedInputValue(concept="Number", content={"rows": [{"total": 1}, {"total": float("nan")}]})

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(api_client.fix_method_input(_METHOD_ID, "budget", value))

        assert "at `content.rows[1].total`" in str(exc_info.value)

    @pytest.mark.parametrize(
        ("status", "code"),
        [
            pytest.param(403, "auth.forbidden", id="a-runner"),
            pytest.param(404, "pipelex.catalog.not_found", id="unknown-method"),
            pytest.param(409, "pipelex.catalog.being_deleted", id="being-erased"),
            pytest.param(413, "request.too_large", id="map-too-large"),
            pytest.param(422, "request.invalid", id="invalid-name-or-body"),
            pytest.param(403, "pipelex.org.mismatch", id="another-organizations-address"),
            pytest.param(422, "pipelex.storage.uri_invalid", id="malformed-address"),
            pytest.param(422, "security.input_url_refused", id="local-path-url"),
            pytest.param(422, "pipelex.security.reserved_key", id="decoder-marker"),
            pytest.param(422, "input.reference_not_found", id="file-of-a-deleted-run"),
            pytest.param(422, "input.too_large", id="file-too-large-to-copy"),
            pytest.param(503, "runtime.unavailable", id="map-kept-changing"),
        ],
    )
    def test_fix_raises_each_refusal_as_its_problem(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, status: int, code: str
    ) -> None:
        patch_send(api_client, wire_response(status, json_body=problem_document(code, status)))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.fix_method_input(_METHOD_ID, "language", _FRENCH))

        assert exc_info.value.status == status
        assert exc_info.value.problem.code == code

    def test_fix_refuses_an_answer_that_is_not_the_map(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body={"fixed": {}}))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.fix_method_input(_METHOD_ID, "language", _FRENCH))

        assert exc_info.value.problem.code == "client.response_unreadable"

    # ----- the unfix -----------------------------------------------------------------------------

    def test_unfix_deletes_the_inputs_route_with_no_body_and_answers_the_map(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=_map_with(playbook=MethodFixedInputBodies.PLAYBOOK)))

        result = asyncio.run(api_client.unfix_method_input(_METHOD_ID, "language"))

        assert _sent_method(send) == "DELETE"
        assert _sent_url(send) == f"{_FIXED_INPUTS_URL}/language"
        assert _sent_content(send) is None
        assert list(result.fixed) == ["playbook"]

    def test_unfix_answers_the_map_unchanged_for_an_input_that_was_not_fixed(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.EMPTY_MAP))

        result = asyncio.run(api_client.unfix_method_input(_METHOD_ID, "language"))

        assert result.fixed == {}

    def test_unfix_sends_its_key_as_the_idempotency_key_header(self, recording_client: RecordingClientBuilder) -> None:
        sent: list[httpx.Request] = []
        client = recording_client(sent, 200, json_body=MethodFixedInputBodies.EMPTY_MAP)

        asyncio.run(client.unfix_method_input(_METHOD_ID, "language", idempotency_key="unfix-1"))

        [request] = sent
        assert request.headers.get("idempotency-key") == "unfix-1"

    def test_unfix_refuses_a_malformed_key_before_any_request(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher
    ) -> None:
        send = patch_send(api_client, wire_response(200, json_body=MethodFixedInputBodies.EMPTY_MAP))

        with pytest.raises(RequestArgumentError) as exc_info:
            asyncio.run(api_client.unfix_method_input(_METHOD_ID, "language", idempotency_key="a b"))

        assert str(exc_info.value).endswith("Leave it out to unfix the input without one.")
        send.assert_not_called()

    @pytest.mark.parametrize(
        ("status", "code"),
        [
            pytest.param(403, "auth.forbidden", id="a-runner"),
            pytest.param(404, "pipelex.catalog.not_found", id="unknown-method"),
            pytest.param(409, "pipelex.catalog.being_deleted", id="being-erased"),
            pytest.param(422, "request.invalid", id="not-snake-case"),
        ],
    )
    def test_unfix_raises_each_refusal_as_its_problem(
        self, api_client: PipelexAPIClient, wire_response: ResponseBuilder, patch_send: SendPatcher, status: int, code: str
    ) -> None:
        patch_send(api_client, wire_response(status, json_body=problem_document(code, status)))

        with pytest.raises(ApiResponseError) as exc_info:
            asyncio.run(api_client.unfix_method_input(_METHOD_ID, "language"))

        assert exc_info.value.status == status
        assert exc_info.value.problem.code == code
