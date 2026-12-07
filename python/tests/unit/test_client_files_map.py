"""Tests for a `files` map whose inline entries pass the inline threshold: its weight counted as the platform counts it, its
inline entries sent by hash after the blobs the organization lacks are uploaded, and its hash entries passed through, never read.

The twin of `pipelex-sdk-js/tests/files-map-sending.test.ts`. The API and storage both answer through an `httpx.MockTransport`
below the clients.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from mthds.method_tree.file_entry import Base64FileEntry, HashFileEntry
from mthds.runners.api.client import DEFAULT_INLINE_TREE_MAX_BYTES

from pipelex_sdk import client as client_module
from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import RequestArgumentError
from pipelex_sdk.product_models import MethodDraftInput
from tests.unit.conftest import BASE_URL, refused_argument
from tests.unit.test_data import MethodVersionBodies

if TYPE_CHECKING:
    from mthds.method_tree.file_entry import FileEntry
    from pytest_mock import MockerFixture

_STORAGE = "https://app-bucket.s3.amazonaws.com"
_MAIN = 'domain = "receipts"\nmain_pipe = "review_receipt"\n'
_HELD = HashFileEntry(sha256="8f" * 32, size=5)
_OTHER_HELD = {"sha256": "a1" * 32, "size": 70_000}
_BINARY = b"\x89PNG\x00\xff\xfe"


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class _Platform:
    """The API and its storage: the version handshake, `POST /v1/blobs/missing`, the routes a map is sent to, and the uploads."""

    def __init__(self, *, blob_store: bool = True, held: frozenset[str] | None = None) -> None:
        self.blob_store = blob_store
        self.held = held or frozenset()
        self.api_requests: list[httpx.Request] = []
        self.uploads: dict[str, bytes] = {}

    def api(self, request: httpx.Request) -> httpx.Response:
        self.api_requests.append(request)
        path = request.url.path
        if path == "/v1/version":
            return httpx.Response(200, json={"protocol_version": "1", "runner_version": "0.80.0", "blob_store": self.blob_store}, request=request)
        if path == "/v1/blobs/missing":
            blobs: list[dict[str, Any]] = json.loads(request.content)["blobs"]
            missing: list[dict[str, Any]] = [
                {
                    "sha256": blob["sha256"],
                    "size": blob["size"],
                    "upload": {"method": "PUT", "url": f"{_STORAGE}/blobs/{blob['sha256']}", "headers": {}},
                }
                for blob in blobs
                if blob["sha256"] not in self.held
            ]
            return httpx.Response(200, json={"missing": missing}, request=request)
        if path == "/v1/start":
            return httpx.Response(202, json={"pipeline_run_id": "run-1", "state": "STARTED", "created_at": "t0"}, request=request)
        return httpx.Response(200, json=MethodVersionBodies.METHOD, request=request)

    def storage(self, request: httpx.Request) -> httpx.Response:
        self.uploads[request.url.path.rsplit("/", 1)[-1]] = request.content
        return httpx.Response(200, request=request)

    def paths(self) -> list[str]:
        return [f"{request.method} {request.url.path}" for request in self.api_requests]

    def body(self, path: str) -> dict[str, Any]:
        (sent,) = [request for request in self.api_requests if request.url.path == path]
        body: dict[str, Any] = json.loads(sent.content)
        return body


def _client(platform: _Platform, mocker: MockerFixture) -> PipelexAPIClient:
    client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)
    client.client = httpx.AsyncClient(transport=httpx.MockTransport(platform.api), headers={"Authorization": "Bearer test-token"})

    def storage_client() -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(platform.storage))

    mocker.patch.object(client, "_make_upload_client", side_effect=storage_client)
    return client


def _mixed_map(length: int) -> dict[str, FileEntry]:
    return {"main.mthds": _MAIN, "helper.py": _HELD, "data/notes.md": "x" * length, "data/big.bin": _OTHER_HELD}  # type: ignore[dict-item]


def _mixed_map_weighing(weight: int) -> dict[str, FileEntry]:
    """A map of `_MAIN`, two held files and one large text, its text sized so its inline entries weigh exactly `weight` bytes."""
    overhead = client_module._inline_entries_bytes(_mixed_map(0))
    return _mixed_map(weight - overhead)


class TestFilesMap:
    def test_weight_of_a_map_with_no_hash_entry_is_the_whole_map(self) -> None:
        files: dict[str, FileEntry] = {"main.mthds": _MAIN, "logo.png": Base64FileEntry(base64="iVBORw==")}
        assert client_module._inline_entries_bytes(files) == len(
            json.dumps({"main.mthds": _MAIN, "logo.png": {"base64": "iVBORw=="}}, separators=(",", ":"))
        )

    def test_weight_leaves_out_each_hash_entry_keeping_its_comma(self) -> None:
        files: dict[str, FileEntry] = {"main.mthds": _MAIN, "helper.py": _HELD, "é.md": "é"}
        inline_alone = json.dumps({"main.mthds": _MAIN, "é.md": "é"}, separators=(",", ":"), ensure_ascii=False).encode()
        assert client_module._inline_entries_bytes(files) == len(inline_alone) + 1

    def test_weight_counts_an_object_with_sha256_and_base64_as_inline(self) -> None:
        both: Any = {"sha256": "8f" * 32, "base64": "AA=="}
        files: dict[str, FileEntry] = {"a.bin": both}
        assert client_module._inline_entries_bytes(files) == len(json.dumps(files, separators=(",", ":")))

    def test_a_map_weighing_exactly_256_kib_is_answered_as_given_with_no_request(self, mocker: MockerFixture) -> None:
        platform = _Platform()
        files = _mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES)
        assert client_module._inline_entries_bytes(files) == DEFAULT_INLINE_TREE_MAX_BYTES

        assert asyncio.run(_client(platform, mocker).prepare_files_map(files)) == files
        assert platform.api_requests == []
        assert platform.uploads == {}

    def test_one_byte_past_256_kib_the_inline_entries_go_by_hash_and_the_held_ones_as_given(self, mocker: MockerFixture) -> None:
        platform = _Platform()
        files = _mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES + 1)
        notes = str(files["data/notes.md"]).encode()

        sent = asyncio.run(_client(platform, mocker).prepare_files_map(files))

        assert sent == {
            "main.mthds": HashFileEntry(sha256=_sha256(_MAIN.encode()), size=len(_MAIN.encode())),
            "helper.py": _HELD,
            "data/notes.md": HashFileEntry(sha256=_sha256(notes), size=len(notes)),
            "data/big.bin": _OTHER_HELD,
        }
        assert list(sent) == list(files)
        assert platform.paths() == ["GET /v1/version", "POST /v1/blobs/missing"]
        asked = platform.body("/v1/blobs/missing")["blobs"]
        assert sorted(blob["sha256"] for blob in asked) == sorted([_sha256(_MAIN.encode()), _sha256(notes)])
        assert platform.uploads == {_sha256(_MAIN.encode()): _MAIN.encode(), _sha256(notes): notes}

    def test_only_the_blobs_the_organization_lacks_are_uploaded(self, mocker: MockerFixture) -> None:
        platform = _Platform(held=frozenset({_sha256(_MAIN.encode())}))
        files = _mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES + 1)

        asyncio.run(_client(platform, mocker).prepare_files_map(files))

        assert list(platform.uploads) == [_sha256(str(files["data/notes.md"]).encode())]

    def test_a_base64_entry_is_decoded_and_sent_by_hash(self, mocker: MockerFixture) -> None:
        platform = _Platform()
        files: dict[str, FileEntry] = {
            "logo.png": Base64FileEntry(base64=base64.b64encode(_BINARY).decode()),
            "raw.png": {"base64": base64.b64encode(_BINARY[:3]).decode()},  # type: ignore[dict-item]
            "data/notes.md": "x" * DEFAULT_INLINE_TREE_MAX_BYTES,
        }

        sent = asyncio.run(_client(platform, mocker).prepare_files_map(files))

        assert sent["logo.png"] == HashFileEntry(sha256=_sha256(_BINARY), size=len(_BINARY))
        assert sent["raw.png"] == HashFileEntry(sha256=_sha256(_BINARY[:3]), size=3)
        assert platform.uploads[_sha256(_BINARY)] == _BINARY
        assert platform.uploads[_sha256(_BINARY[:3])] == _BINARY[:3]

    def test_an_entry_the_client_cannot_read_is_left_as_given(self, mocker: MockerFixture) -> None:
        platform = _Platform()
        odd: Any = {"base64": "AB=="}
        files: dict[str, FileEntry] = {"odd.bin": odd, "lone.md": "\ud800", "data/notes.md": "x" * DEFAULT_INLINE_TREE_MAX_BYTES}

        sent = asyncio.run(_client(platform, mocker).prepare_files_map(files))

        assert sent["odd.bin"] == {"base64": "AB=="}
        assert sent["lone.md"] == "\ud800"
        assert isinstance(sent["data/notes.md"], HashFileEntry)

    def test_a_heavy_map_is_answered_as_given_without_a_blob_store(self, mocker: MockerFixture) -> None:
        platform = _Platform(blob_store=False)
        files = _mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES + 1)

        assert asyncio.run(_client(platform, mocker).prepare_files_map(files)) == files
        assert platform.paths() == ["GET /v1/version"]

    def test_a_map_of_hash_entries_alone_is_answered_as_given_with_no_request(self, mocker: MockerFixture) -> None:
        platform = _Platform()
        files: dict[str, FileEntry] = {f"f{index}.py": _HELD for index in range(4_000)}

        assert asyncio.run(_client(platform, mocker).prepare_files_map(files)) == files
        assert platform.api_requests == []

    def test_the_blob_route_is_asked_under_the_read_scope_given(self, mocker: MockerFixture) -> None:
        platform = _Platform()

        asyncio.run(_client(platform, mocker).prepare_files_map(_mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES + 1), read_scope="org_2"))

        (asked,) = [request for request in platform.api_requests if request.url.path == "/v1/blobs/missing"]
        assert asked.url.params["read_scope"] == "org_2"

    @pytest.mark.parametrize("files", [None, ["main.mthds"], "main.mthds"])
    def test_a_value_that_is_not_a_map_is_refused(self, mocker: MockerFixture, files: Any) -> None:
        platform = _Platform()
        with pytest.raises(RequestArgumentError) as caught:
            asyncio.run(_client(platform, mocker).prepare_files_map(files))
        assert refused_argument(caught.value) == {"argument": "files", "reason": "not_a_map"}
        assert platform.api_requests == []

    def test_write_draft_sends_a_heavy_map_by_hash(self, mocker: MockerFixture) -> None:
        platform = _Platform()
        files = _mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES + 1)

        asyncio.run(_client(platform, mocker).write_draft("m1", MethodDraftInput(files=files)))

        saved = platform.body("/v1/methods/m1/draft")["files"]
        assert saved["main.mthds"] == {"sha256": _sha256(_MAIN.encode()), "size": len(_MAIN.encode())}
        assert saved["helper.py"] == _HELD.model_dump()
        assert saved["data/big.bin"] == _OTHER_HELD

    def test_write_draft_sends_a_small_map_as_given_with_no_handshake(self, mocker: MockerFixture) -> None:
        platform = _Platform()
        files: dict[str, FileEntry] = {"main.mthds": _MAIN, "helper.py": _HELD}

        asyncio.run(_client(platform, mocker).write_draft("m1", MethodDraftInput(files=files)))

        assert platform.paths() == ["PUT /v1/methods/m1/draft"]

    def test_start_sends_a_heavy_map_by_hash(self, mocker: MockerFixture) -> None:
        platform = _Platform()

        asyncio.run(_client(platform, mocker).start(pipe_code="review_receipt", files=_mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES + 1)))

        sent = platform.body("/v1/start")["files"]
        assert sent["main.mthds"] == {"sha256": _sha256(_MAIN.encode()), "size": len(_MAIN.encode())}
        assert sent["data/big.bin"] == _OTHER_HELD

    def test_start_and_wait_sends_the_map_it_prepared_with_no_handshake_after_on_starting(self, mocker: MockerFixture) -> None:
        platform = _Platform(blob_store=False)
        files = _mixed_map_weighing(DEFAULT_INLINE_TREE_MAX_BYTES + 1)
        asked_before_starting: list[int] = []

        class _StartedError(Exception):
            pass

        def on_started(_started: object) -> None:
            raise _StartedError

        with pytest.raises(_StartedError):
            asyncio.run(
                _client(platform, mocker).start_and_wait(
                    pipe_code="review_receipt",
                    files=files,
                    on_starting=lambda: asked_before_starting.append(len(platform.api_requests)),
                    on_started=on_started,
                )
            )

        (asked,) = asked_before_starting
        assert platform.paths()[asked:] == ["POST /v1/start"]
        assert platform.body("/v1/start")["files"]["data/notes.md"] == files["data/notes.md"]
