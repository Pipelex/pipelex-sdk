"""The workspace a caller names, `workspace_id`: on an upload, through `request_upload_grant`, `upload_file` and
`prepare_inputs`, and on a run, through `start`, `execute` and `start_and_wait` with its blocking fallback. Each sends
it when given and leaves it out of the body when not, refuses a value that names no workspace before anything is sent,
and never counts it as something to run. `@pipelex/sdk` holds its client to the same tests in
`tests/workspace-id.test.ts`. Every request goes through an `httpx.MockTransport`, below the client's `_send`, so what is
asserted is what goes on the wire.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any, ClassVar, cast

import httpx
import pytest

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import (
    ApiResponseError,
    InputPreparationError,
    RequestArgumentError,
    TestFileRefusedError,
    UnsupportedUploadCapabilityError,
    UploadAuthenticationError,
)
from pipelex_sdk.product_models import UploadGrantInput, UploadKind
from pipelex_sdk.upload import UploadKindOptions
from tests.unit.conftest import BASE_URL, as_bare_runner, problem_document, refused_argument
from tests.unit.test_data import PipeIOBodies, WebhookData

_WORKSPACE_ID = "ws_0199a1b2"
_METHOD_REF = "github.com/Pipelex/methods/documents@v0.1.0"


class _Server:
    """An API answering each path with the same body every time, or a path's refusals in turn, recording what it receives."""

    STORED: ClassVar[dict[str, Any]] = {"uri": "pipelex-storage://org_1/stored.png", "stored": True, "url": None, "headers": None}

    def __init__(self, answers: dict[str, tuple[int, dict[str, Any]]] | None = None) -> None:
        self.answers: dict[str, tuple[int, dict[str, Any]]] = {
            "/v1/upload/grant": (200, self.STORED),
            "/v1/pipe-io": (200, PipeIOBodies.VALID),
            "/v1/start": (202, WebhookData.ACK),
            "/v1/execute": (200, WebhookData.EXECUTE_BODY),
            **(answers or {}),
        }
        self.requests: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        status, body = self.answers[request.url.path]
        is_problem = status >= 400 and "code" in body
        return httpx.Response(status, json=body, headers={"content-type": "application/problem+json" if is_problem else "application/json"})

    def client(self) -> PipelexAPIClient:
        client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)
        client.client = httpx.AsyncClient(transport=httpx.MockTransport(self.handle))
        return client

    def bodies_sent_to(self, path: str) -> list[dict[str, Any]]:
        return [cast("dict[str, Any]", json.loads(request.content)) for request in self.requests if request.url.path == path]


def _version(implementation: str) -> tuple[int, dict[str, Any]]:
    return 200, {"protocol_version": "0.6.0", "implementation": implementation}


class TestWorkspaceId:
    FILES: ClassVar[dict[str, Any]] = {"main.mthds": 'domain = "demo"'}

    # Values that name no workspace, each with the reason its refusal gives.
    REFUSED: ClassVar[list[tuple[str, object, str]]] = [
        ("a_number", 12, "not_a_string"),
        ("a_dict", {"id": _WORKSPACE_ID}, "not_a_string"),
        ("an_empty_string", "", "empty"),
    ]

    # ── On an upload ──

    def test_request_upload_grant_sends_it_and_nothing_when_it_is_not_given(self) -> None:
        server = _Server()

        asyncio.run(server.client().request_upload_grant(UploadGrantInput(filename="a.png", size=3, workspace_id=_WORKSPACE_ID)))
        asyncio.run(server.client().request_upload_grant(UploadGrantInput(filename="a.png", size=3)))

        assert server.bodies_sent_to("/v1/upload/grant") == [
            {"filename": "a.png", "size": 3, "workspace_id": _WORKSPACE_ID},
            {"filename": "a.png", "size": 3},
        ]

    def test_upload_file_sends_it_and_nothing_when_it_is_not_given(self) -> None:
        server = _Server()

        asyncio.run(server.client().upload_file(b"\x01", filename="a.png", workspace_id=_WORKSPACE_ID))
        asyncio.run(server.client().upload_file(b"\x01", filename="a.png"))

        named, absent = server.bodies_sent_to("/v1/upload/grant")
        assert named == {**absent, "workspace_id": _WORKSPACE_ID}
        assert sorted(absent) == ["content_type", "filename", "sha256", "size"]

    def test_prepare_inputs_sends_it_with_every_file_it_uploads_and_never_to_the_pipe_io_route(self) -> None:
        server = _Server()
        inputs = {"doc": b"\x01", "dossier": {"title": "A dossier", "cover": "data:image/png;base64,AQI="}}

        asyncio.run(server.client().prepare_inputs(method_id="mt_abc", inputs=inputs, upload=UploadKindOptions(workspace_id=_WORKSPACE_ID)))
        asyncio.run(server.client().prepare_inputs(method_id="mt_abc", inputs=inputs))

        uploads = server.bodies_sent_to("/v1/upload/grant")
        assert [body.get("workspace_id") for body in uploads] == [_WORKSPACE_ID, _WORKSPACE_ID, None, None]
        assert "workspace_id" not in uploads[2]
        for body in server.bodies_sent_to("/v1/pipe-io"):
            assert "workspace_id" not in body
            assert "upload" not in body

    @pytest.mark.parametrize(("topic", "value", "reason"), REFUSED, ids=[case[0] for case in REFUSED])
    def test_upload_file_refuses_a_value_that_names_no_workspace_before_reading_the_file(self, topic: str, value: object, reason: str) -> None:
        server = _Server()

        with pytest.raises(InputPreparationError) as caught:
            asyncio.run(server.client().upload_file("/no/such/file.png", workspace_id=cast("str", value)))

        assert refused_argument(caught.value) == {"argument": "workspace_id", "reason": reason}, topic
        assert server.requests == []

    def test_prepare_inputs_refuses_an_empty_workspace_before_any_request(self) -> None:
        server = _Server()

        with pytest.raises(InputPreparationError) as caught:
            asyncio.run(server.client().prepare_inputs(method_id="mt_abc", inputs={}, upload=UploadKindOptions(workspace_id="")))

        assert str(caught.value) == 'Cannot prepare inputs: `upload.workspace_id` is a workspace\'s id, a non-empty string; got "".'
        assert refused_argument(caught.value) == {"argument": "upload.workspace_id", "reason": "empty"}
        assert server.requests == []

    @pytest.mark.parametrize(("status", "code"), [(404, "pipelex.org.not_found"), (403, "auth.forbidden")])
    def test_reads_the_route_s_refusal_of_the_workspace_as_such(self, status: int, code: str) -> None:
        refusal = problem_document(code, status, detail="You are not a member of this workspace.")
        server = _Server({"/v1/upload/grant": (status, refusal)})

        with pytest.raises(UploadAuthenticationError) as caught:
            asyncio.run(server.client().upload_file(b"\x01", filename="a.png", workspace_id=_WORKSPACE_ID))

        assert str(caught.value).startswith(
            f'Upload of "a.png" to the workspace "{_WORKSPACE_ID}" was refused ({status}): You are not a member of this workspace.'
        )
        assert (caught.value.status, caught.value.problem.code, caught.value.filename) == (status, code, "a.png")

    def test_keeps_the_reading_of_the_other_refusals_of_an_upload_naming_a_workspace(self) -> None:
        no_route = _Server({"/v1/upload/grant": (404, problem_document("request.not_found", 404))})
        with pytest.raises(UnsupportedUploadCapabilityError):
            asyncio.run(no_route.client().upload_file(b"\x01", filename="a.png", workspace_id=_WORKSPACE_ID))

        credential = _Server({"/v1/upload/grant": (403, {"message": "Forbidden"})})
        with pytest.raises(UploadAuthenticationError, match="Check the configured Pipelex API key"):
            asyncio.run(credential.client().upload_file(b"\x01", filename="a.png", workspace_id=_WORKSPACE_ID))

        role = _Server({"/v1/upload/grant": (403, problem_document("auth.forbidden", 403))})
        with pytest.raises(TestFileRefusedError, match=f'to the workspace "{_WORKSPACE_ID}" was refused'):
            asyncio.run(role.client().upload_file(b"\x01", filename="a.png", kind=UploadKind.TEST, method_id="mt_abc", workspace_id=_WORKSPACE_ID))

    # ── On a run ──

    @pytest.mark.parametrize(
        "source",
        [{"files": FILES}, {"method_ref": _METHOD_REF}, {"extra": {"mthds_contents": ["bundle"]}}, {"method_id": "mt_abc"}],
        ids=["tree", "published-address", "bundle-in-extra", "saved-method"],
    )
    def test_start_sends_it_beside_each_source_and_nothing_when_it_is_not_given(self, source: dict[str, Any]) -> None:
        server = _Server()

        asyncio.run(server.client().start(**source, workspace_id=_WORKSPACE_ID))
        asyncio.run(server.client().start(**source))

        named, absent = server.bodies_sent_to("/v1/start")
        assert named == {**absent, "workspace_id": _WORKSPACE_ID}
        assert "workspace_id" not in absent

    def test_start_sends_it_beside_the_run_s_webhooks(self) -> None:
        server = _Server()

        asyncio.run(server.client().start(method_ref=_METHOD_REF, callback_urls=WebhookData.URLS, workspace_id=_WORKSPACE_ID))

        assert server.bodies_sent_to("/v1/start") == [
            {"method_ref": _METHOD_REF, "callback_urls": WebhookData.URLS, "workspace_id": _WORKSPACE_ID},
        ]

    def test_execute_sends_it_and_nothing_when_it_is_not_given(self) -> None:
        server = _Server()

        asyncio.run(as_bare_runner(server.client()).execute(files=self.FILES, workspace_id=_WORKSPACE_ID))
        asyncio.run(as_bare_runner(server.client()).execute(files=self.FILES))

        named, absent = server.bodies_sent_to("/v1/execute")
        assert named == {**absent, "workspace_id": _WORKSPACE_ID}
        assert "workspace_id" not in absent

    def test_start_and_wait_sends_it_on_the_durable_start(self) -> None:
        server = _Server({"/v1/version": _version("pipelex-hosted"), "/v1/start": (422, problem_document("request.invalid", 422))})

        with pytest.raises(ApiResponseError):
            asyncio.run(server.client().start_and_wait(method_ref=_METHOD_REF, workspace_id=_WORKSPACE_ID))

        assert server.bodies_sent_to("/v1/start") == [{"method_ref": _METHOD_REF, "workspace_id": _WORKSPACE_ID}]

    def test_start_and_wait_sends_it_on_the_blocking_execute_too(self) -> None:
        server = _Server({"/v1/version": _version("pipelex-api")})

        asyncio.run(server.client().start_and_wait(method_ref=_METHOD_REF, workspace_id=_WORKSPACE_ID))

        assert server.bodies_sent_to("/v1/execute") == [{"method_ref": _METHOD_REF, "workspace_id": _WORKSPACE_ID}]

    @pytest.mark.parametrize("call", ["execute", "start", "start_and_wait"])
    @pytest.mark.parametrize(("topic", "value", "reason"), REFUSED, ids=[case[0] for case in REFUSED])
    def test_a_run_refuses_a_value_that_names_no_workspace_before_anything_is_sent(self, topic: str, value: object, reason: str, call: str) -> None:
        server = _Server()

        with pytest.raises(RequestArgumentError) as caught:
            asyncio.run(getattr(server.client(), call)(files=self.FILES, workspace_id=value))

        assert str(caught.value).startswith(f"{call}() takes workspace_id as a workspace's id, a non-empty string; got "), topic
        assert refused_argument(caught.value) == {"argument": "workspace_id", "reason": reason}
        assert server.requests == []

    def test_it_is_nothing_to_run_on_its_own(self) -> None:
        server = _Server()

        with pytest.raises(RequestArgumentError) as caught:
            asyncio.run(server.client().start(workspace_id=_WORKSPACE_ID))

        assert refused_argument(caught.value) == {"argument": "pipe_code", "reason": "nothing_to_run"}
        assert server.requests == []

    def test_it_is_refused_inside_extra(self) -> None:
        server = _Server()

        with pytest.raises(RequestArgumentError, match=r"reserved request args \['workspace_id'\]"):
            asyncio.run(server.client().start(files=self.FILES, extra={"workspace_id": _WORKSPACE_ID}))

        assert server.requests == []
