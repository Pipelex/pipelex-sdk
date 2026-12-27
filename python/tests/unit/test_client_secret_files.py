"""Tests for the files of a method's tree that stay home: one that looks like a secret is never sent, by any call
taking a `tree` or `contents`, and the caller is given its tree path and why, on the answer or on the error. A bundle
or the root manifest that looks like a secret refuses the call, and nothing of the tree is sent.

The API and storage both answer through an `httpx.MockTransport` below the clients, as in
`test_client_run_trees.py`. `@pipelex/sdk`'s twin is `js/tests/tree-screen.test.ts`.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from collections import UserDict
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from mthds.method_tree.digest import tree_digest, tree_files_from_contents
from mthds.method_tree.exceptions import TreeSourceError
from mthds.method_tree.lister import list_method_tree
from typing_extensions import override

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.crate_models import CodegenRequest, PipeIORequest, ResolveRequest
from pipelex_sdk.errors import (
    ApiResponseError,
    InputPreparationError,
    MethodLoadError,
    PipelexRequestError,
    RunLifecycleUnavailableError,
    SecretFileRefusedError,
)
from pipelex_sdk.product_models import MethodDraftInput, MethodWriteInput
from pipelex_sdk.secret_guard import SecretFinding
from pipelex_sdk.tree_screen import screen_tree
from tests.unit.conftest import BASE_URL, as_bare_runner, refused_argument
from tests.unit.test_data import PipeIOBodies

if TYPE_CHECKING:
    from collections.abc import Callable, Coroutine
    from pathlib import Path

    from pytest_mock import MockerFixture

    from pipelex_sdk.runs import PipelexRunResultStart
    from pipelex_sdk.tree_screen import PreparedFiles

_STORAGE = "https://app-bucket.s3.amazonaws.com"
_MAIN = b'domain = "receipts"\nmain_pipe = "review_receipt"\n'
#: A PEM key's shape, assembled so that no literal here reads as a key to a scanner.
_PEM = "\n".join(["-----BEGIN " + "RSA PRIVATE KEY-----", "M" * 64, "Q" * 40, "-----END " + "RSA PRIVATE KEY-----"]).encode()
_ANTHROPIC_KEY = b"sk-" + b"ant-api03-" + b"c" * 40

#: The method: its bundle, a file it reads, and two that look like secrets, by name and by text.
_METHOD: dict[str, bytes] = {
    "credentials.json": b'{"password": "held-by-credentials-json"}',
    "main.mthds": _MAIN,
    "notes/setup.txt": b"Paste this when asked:\n" + _PEM,
    "notice.html": b"<p>{{ notice }}</p>",
}
_SENT = ["main.mthds", "notice.html"]
_WITHHELD = (
    SecretFinding(path="credentials.json", reason="it is named like a credentials file"),
    SecretFinding(path="notes/setup.txt", reason="it holds a private key block (PEM)"),
)

_METHOD_DATA: dict[str, Any] = {
    "method_id": "mt_1",
    "org_id": "org_1",
    "created_by_user_id": "user_1",
    "name": "Receipts",
    "created_at": "2026-10-20T09:00:00Z",
    "updated_at": "2026-10-20T09:00:00Z",
}
_ANSWERS: dict[str, tuple[int, dict[str, Any]]] = {
    "/v1/execute": (
        200,
        {
            "pipeline_run_id": "run_1",
            "main_stuff_name": "result",
            "pipe_output": {
                "working_memory": {
                    "root": {"result": {"concept": "native.Text", "content": {"text": "hi"}}},
                    "aliases": {"main_stuff": "result"},
                },
                "pipeline_run_id": "run_1",
            },
        },
    ),
    "/v1/start": (202, {"pipeline_run_id": "run_1", "state": "STARTED", "created_at": "2026-10-20T09:00:00Z"}),
    "/v1/validate": (200, {"is_valid": True, "rendered_markdown": "## ok"}),
    "/v1/resolve": (200, {"is_valid": False, "errors": [], "message": "not loaded"}),
    "/v1/codegen": (200, {"is_valid": False, "errors": [], "message": "not loaded"}),
    "/v1/pipe-io": (
        200,
        {
            "is_valid": True,
            "pipe_ref": "receipts.review_receipt",
            "default_pipe_ref": "receipts.review_receipt",
            "pipe_io_contracts": {},
            "input_form": {"receipts.review_receipt": {"fields": []}},
            "output_form": {},
            "pending_signatures": [],
            "is_runnable": True,
        },
    ),
    "/v1/methods": (201, _METHOD_DATA),
    "/v1/methods/mt_1/draft": (200, _METHOD_DATA),
}


class _Api:
    """The API and its storage, `answers` overriding its routes; it records every request that left."""

    def __init__(self, answers: dict[str, tuple[int, dict[str, Any]]] | None = None) -> None:
        self.answers = {**_ANSWERS, **(answers or {})}
        self.requests: list[httpx.Request] = []

    def answer(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if str(request.url).startswith(_STORAGE):
            return httpx.Response(200, request=request)
        if path == "/v1/version":
            version = {"protocol_version": "1", "runner_version": "0.89.0", "implementation": "another-runner", "blob_store": True}
            return httpx.Response(200, json=version, request=request)
        if path == "/v1/blobs/missing":
            missing: list[dict[str, Any]] = [
                {**blob, "upload": {"method": "PUT", "url": f"{_STORAGE}/{blob['sha256']}", "headers": {}}}
                for blob in json.loads(request.content)["blobs"]
            ]
            return httpx.Response(200, json={"missing": missing}, request=request)
        status, body = self.answers.get(path, (404, {"detail": "Not Found"}))
        return httpx.Response(status, json=body, request=request)

    def paths(self) -> list[str]:
        return [request.url.path for request in self.requests]

    def body_of(self, path: str) -> dict[str, Any]:
        bodies: list[dict[str, Any]] = [json.loads(request.content) for request in self.requests if request.url.path == path]
        return bodies[-1]

    def files_sent(self, path: str) -> list[str]:
        return list(self.body_of(path)["files"])

    def assert_no_secret_sent(self) -> None:
        hidden = [b"held-by-credentials-json", b"PRIVATE KEY"]
        hidden += [hashlib.sha256(_METHOD[finding.path]).hexdigest().encode() for finding in _WITHHELD]
        for request in self.requests:
            for secret in hidden:
                assert secret not in request.content


def _client(api: _Api, mocker: MockerFixture) -> PipelexAPIClient:
    client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)
    client.client = httpx.AsyncClient(transport=httpx.MockTransport(api.answer))

    def storage_client() -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(api.answer))

    mocker.patch.object(client, "_make_upload_client", side_effect=storage_client)
    return client


def _tree_dir(root: Path, contents: dict[str, bytes]) -> Path:
    for tree_path, data in contents.items():
        target = root.joinpath(*tree_path.split("/"))
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return root


_CALLS: list[tuple[str, str, Callable[[PipelexAPIClient, Path], Coroutine[Any, Any, Any]]]] = [
    ("validate", "/v1/validate", lambda client, tree: client.validate(tree=tree)),
    ("execute", "/v1/execute", lambda client, tree: as_bare_runner(client).execute(tree=tree)),
    ("start", "/v1/start", lambda client, tree: client.start(tree=tree)),
    ("start_and_wait", "/v1/execute", lambda client, tree: client.start_and_wait(tree=tree)),
    ("resolve", "/v1/resolve", lambda client, tree: client.resolve(ResolveRequest(tree=tree))),
    ("codegen", "/v1/codegen", lambda client, tree: client.codegen(CodegenRequest(tree=tree, kind="types", target="python-pydantic"))),
    ("pipe_io", "/v1/pipe-io", lambda client, tree: client.pipe_io(PipeIORequest(tree=tree))),
    ("prepare_inputs", "/v1/pipe-io", lambda client, tree: client.prepare_inputs(tree=tree, inputs={})),
    ("create_method", "/v1/methods", lambda client, tree: client.create_method(MethodWriteInput(name="Receipts", tree=tree))),
    ("write_draft", "/v1/methods/mt_1/draft", lambda client, tree: client.write_draft("mt_1", MethodDraftInput(tree=tree))),
]


class TestClientSecretFiles:
    @pytest.mark.parametrize(("call", "path", "send"), _CALLS, ids=[call for call, _path, _send in _CALLS])
    def test_a_tree_is_sent_without_its_secret_files(
        self,
        call: str,
        path: str,
        send: Callable[[PipelexAPIClient, Path], Coroutine[Any, Any, Any]],
        mocker: MockerFixture,
        tmp_path: Path,
    ) -> None:
        """Every call taking a method's tree leaves the files that look like secrets out of it."""
        api = _Api({"/v1/start": (404, {"detail": "Not Found"})} if call == "start_and_wait" else None)
        client = _client(api, mocker)

        answer = asyncio.run(send(client, _tree_dir(tmp_path, _METHOD)))

        assert api.files_sent(path) == _SENT
        api.assert_no_secret_sent()
        assert answer.withheld_files == _WITHHELD

    @pytest.mark.parametrize("form", ["listed_tree", "contents"])
    def test_each_form_is_screened(self, form: str, mocker: MockerFixture, tmp_path: Path) -> None:
        """A tree the caller listed, and the files' bytes, are held to the guard as a path is."""
        api = _Api()
        client = _client(api, mocker)
        report: Any
        if form == "contents":
            report = asyncio.run(client.validate(contents=_METHOD))
        else:
            report = asyncio.run(client.validate(tree=list_method_tree(_tree_dir(tmp_path, _METHOD))))

        assert api.files_sent("/v1/validate") == _SENT
        api.assert_no_secret_sent()
        assert report.withheld_files == _WITHHELD

    @pytest.mark.parametrize("form", ["tree", "contents"])
    def test_a_tree_sent_by_hash_uploads_and_digests_only_the_files_kept(self, form: str, mocker: MockerFixture, tmp_path: Path) -> None:
        """The blob route is asked about the kept files alone, under their own digest, and only they are uploaded."""
        api = _Api()
        client = _client(api, mocker)
        method = {**_METHOD, "data.csv": b"x" * (300 * 1024)}
        kept = {tree_path: data for tree_path, data in method.items() if tree_path in {*_SENT, "data.csv"}}
        report: Any
        if form == "contents":
            report = asyncio.run(client.validate(contents=method))
        else:
            report = asyncio.run(client.validate(tree=_tree_dir(tmp_path, method)))

        asked = api.body_of("/v1/blobs/missing")
        assert asked["digest"] == tree_digest(tree_files_from_contents(kept))
        assert len(asked["blobs"]) == len(kept)
        uploaded = [request.content for request in api.requests if str(request.url).startswith(_STORAGE)]
        assert sorted(uploaded) == sorted(kept.values())
        assert api.files_sent("/v1/validate") == sorted(kept)
        api.assert_no_secret_sent()
        assert report.withheld_files == _WITHHELD

    def test_an_error_names_the_files_left_home(self, mocker: MockerFixture) -> None:
        """A file left out may be why a call failed, so the error names it too."""
        api = _Api({"/v1/start": (422, {"type": "about:blank", "detail": "notes/setup.txt is missing"})})
        client = _client(api, mocker)

        with pytest.raises(ApiResponseError) as caught:
            asyncio.run(client.start(contents=_METHOD))

        assert caught.value.withheld_files == _WITHHELD

    def test_a_missing_start_route_names_the_files_left_home(self, mocker: MockerFixture) -> None:
        """The error a runner with no run store raises, built after the start's own request, names them too."""
        client = _client(_Api({"/v1/start": (404, {"detail": "Not Found"})}), mocker)

        with pytest.raises(RunLifecycleUnavailableError) as caught:
            asyncio.run(client.start(contents=_METHOD))

        assert caught.value.withheld_files == _WITHHELD

    @pytest.mark.parametrize(
        ("status", "answer", "error"),
        [
            pytest.param(200, {"is_valid": False, "errors": [], "message": "not loaded"}, MethodLoadError, id="does-not-load"),
            pytest.param(422, PipeIOBodies.SEVERAL_MAIN_PIPES_REFUSAL, InputPreparationError, id="no-pipe-selected"),
        ],
    )
    def test_a_refused_preparation_names_the_files_left_home(
        self, status: int, answer: dict[str, Any], error: type[InputPreparationError], mocker: MockerFixture
    ) -> None:
        """Inputs that cannot be prepared for want of a file name the files left out."""
        client = _client(_Api({"/v1/pipe-io": (status, answer)}), mocker)

        with pytest.raises(error) as caught:
            asyncio.run(client.prepare_inputs(contents=dict(_METHOD), inputs={}))

        assert caught.value.withheld_files == _WITHHELD

    def test_the_acknowledgement_names_them_before_the_run_ends(self, mocker: MockerFixture) -> None:
        """A caller waiting through `start_and_wait` is told at the start, and again by the failure."""
        api = _Api({"/v1/runs/run_1/results": (409, {"type": "about:blank", "detail": "the run failed"})})
        client = _client(api, mocker)
        acknowledged: list[PipelexRunResultStart] = []

        with pytest.raises(PipelexRequestError) as caught:
            asyncio.run(client.start_and_wait(contents=_METHOD, on_started=acknowledged.append))

        assert [ack.withheld_files for ack in acknowledged] == [_WITHHELD]
        assert caught.value.withheld_files == _WITHHELD

    @pytest.mark.parametrize("tree_path", ["steps/score.mthds", "METHODS.toml"])
    @pytest.mark.parametrize("form", ["tree", "contents"])
    def test_a_file_every_validation_reads_refuses_the_tree(self, tree_path: str, form: str, mocker: MockerFixture, tmp_path: Path) -> None:
        """The tree without a bundle or its root manifest is another method, so nothing of it is sent."""
        api = _Api()
        client = _client(api, mocker)
        method = {**_METHOD, tree_path: b"# " + _ANTHROPIC_KEY}

        sending = client.validate(contents=method) if form == "contents" else client.validate(tree=_tree_dir(tmp_path, method))
        with pytest.raises(SecretFileRefusedError) as caught:
            asyncio.run(sending)

        assert f"'{tree_path}' (it holds an Anthropic API key)" in str(caught.value)
        assert "The request was not sent." in str(caught.value)
        assert _ANTHROPIC_KEY.decode() not in str(caught.value)
        assert refused_argument(caught.value) == {"argument": form, "reason": "holds_a_secret"}
        assert caught.value.files == (SecretFinding(path=tree_path, reason="it holds an Anthropic API key"), *_WITHHELD)
        assert "/v1/validate" not in api.paths()
        assert "/v1/blobs/missing" not in api.paths()

    def test_a_tree_of_nothing_but_secrets_is_refused(self, mocker: MockerFixture) -> None:
        """No file would be left to send, so the save is refused before any request."""
        api = _Api()

        with pytest.raises(SecretFileRefusedError, match="every file of the method's tree looks like a secret"):
            asyncio.run(_client(api, mocker).create_method(MethodWriteInput(name="Keys", contents={"credentials.json": "{}"})))

        assert api.requests == []

    def test_a_tree_sent_whole_names_nothing(self, mocker: MockerFixture, tmp_path: Path) -> None:
        """Nothing is added to the answer, and the tree keeps its own digest."""
        tree = list_method_tree(_tree_dir(tmp_path, {"main.mthds": _MAIN}))

        report = asyncio.run(_client(_Api(), mocker).validate(tree=tree))

        assert report.withheld_files == ()
        assert "withheld_files" not in report.model_dump()
        assert screen_tree(tree, call="validate", unsent="the request was not sent") == (tree, ())

    def test_the_names_follow_the_tree_whatever_the_order_given(self, mocker: MockerFixture) -> None:
        """`contents` are named in the tree's order, as a listed tree's files and `@pipelex/sdk`'s are."""
        contents = dict(reversed(_METHOD.items()))

        report = asyncio.run(_client(_Api(), mocker).validate(contents=contents))

        assert report.withheld_files == _WITHHELD

    def test_contents_changed_while_they_are_searched_are_sent_as_searched(self, mocker: MockerFixture) -> None:
        """The caller's mapping is read once, so a value it replaces meanwhile is neither searched nor sent."""

        class ReplacedOnceRead(UserDict[str, bytes]):
            @override
            def __getitem__(self, key: str) -> bytes:
                value = super().__getitem__(key)
                self.data[key] = _ANTHROPIC_KEY
                return value

        contents = ReplacedOnceRead({"notes.txt": b"first"})
        contents.data["main.mthds"] = _MAIN

        files = asyncio.run(_client(_Api(), mocker).prepare_files_from_contents(contents))

        assert files == {"notes.txt": "first", "main.mthds": _MAIN.decode()}
        assert files.withheld_files == ()

    def test_a_files_map_is_sent_as_given(self, mocker: MockerFixture) -> None:
        """Its entries are ones the caller wrote, so none is left out."""
        api = _Api()

        report = asyncio.run(_client(api, mocker).validate(files={"main.mthds": "", "credentials.json": "{}"}))

        assert api.files_sent("/v1/validate") == ["main.mthds", "credentials.json"]
        assert report.withheld_files == ()

    @pytest.mark.parametrize("form", ["tree", "contents"])
    def test_a_map_prepared_for_several_calls_is_screened(self, form: str, mocker: MockerFixture, tmp_path: Path) -> None:
        """`prepare_files` and `prepare_files_from_contents` leave the same files out, and name them on the map."""
        api = _Api()
        client = _client(api, mocker)
        files: PreparedFiles
        if form == "contents":
            files = asyncio.run(client.prepare_files_from_contents(_METHOD, inline_max_bytes=0))
        else:
            files = asyncio.run(client.prepare_files(list_method_tree(_tree_dir(tmp_path, _METHOD)), inline_max_bytes=0))
        asyncio.run(client.validate(files=files))

        assert list(files) == _SENT
        assert files.withheld_files == _WITHHELD
        assert api.files_sent("/v1/validate") == _SENT
        api.assert_no_secret_sent()

    def test_a_file_changed_since_the_listing_is_not_sent(self, mocker: MockerFixture, tmp_path: Path) -> None:
        """What is searched is what the listing named, so a file changed since is refused as before."""
        method_dir = _tree_dir(tmp_path, {"main.mthds": _MAIN})
        tree = list_method_tree(method_dir)
        (method_dir / "main.mthds").write_bytes(_MAIN + b"# changed\n")

        with pytest.raises(TreeSourceError, match="changed after the tree was listed"):
            asyncio.run(_client(_Api(), mocker).validate(tree=tree))
