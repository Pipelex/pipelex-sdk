"""`pipe_io` and `prepare_inputs` on `POST /v1/pipe-io`, exercised against a LIVE API (no mocks).

Run it with `make e2e-test` against any API that serves the route — a local `pipelex-api` or the
hosted platform:

    PIPELEX_E2E_BASE_URL=http://127.0.0.1:8082 make e2e-test
    PIPELEX_E2E_METHOD_ID=mt_… test-account run pipelex-sdk-python-e2e -- make -C python e2e-test

Against the hosted platform it acts for the registered test account `test-account run` hands over, which `conftest.py`
checks before the first case (`live_account.py`, `docs/live-accounts.md` at the repository's root).

The whole module skips when `PIPELEX_E2E_BASE_URL` is unset, so `make agent-test`, which does not
collect this directory at all, never reaches it. The inline `files` and `method_ref` cases need only
the runner. The hosted `method_id` case needs the platform: it skips unless `PIPELEX_API_KEY` and
`PIPELEX_E2E_METHOD_ID` are both set, the second naming a method already stored in that key's
organization whose entry pipe takes a Document or an Image. It creates nothing in the catalog, and it
is the one case here that uploads, since a bare runner serves no `/v1/upload/grant`.

What the unit suite cannot prove: that the answer the models parse, the selection the route makes,
and the refusal `prepare_inputs` maps are the ones a real server produces.
"""

from __future__ import annotations

import asyncio
import os
import time
from typing import TYPE_CHECKING, Any

import pytest
from mthds.protocol.input_form import DocumentField, ImageField, ObjectField

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.crate_models import CrateInvalidReport, PipeIORequest, PipeIOValidReport
from pipelex_sdk.errors import ApiResponseError, InputPreparationError

if TYPE_CHECKING:
    from mthds.method_tree.file_entry import FileEntry

    from pipelex_sdk.crate_models import PipeIOResponse
    from pipelex_sdk.prepare_inputs import PreparedInputs

_BASE_URL = os.environ.get("PIPELEX_E2E_BASE_URL", "")
_API_KEY = os.environ.get("PIPELEX_API_KEY", "")
_METHOD_ID = os.environ.get("PIPELEX_E2E_METHOD_ID", "")

pytestmark = pytest.mark.skipif(not _BASE_URL, reason="live leg: set PIPELEX_E2E_BASE_URL to run it")

#: A published package whose entry pipe is named in its `METHODS.toml` alone.
_METHOD_REF = "github.com/Pipelex/methods/documents@v0.1.0"
_DOCUMENT_URL = "https://example.com/brief.pdf"

#: A minimal PDF with a nonce of its own, uploaded by the hosted `method_id` case. Nothing reads it.
_PDF_BYTES = (
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
    b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n"
    b"%% nonce " + str(time.time()).encode("ascii") + b"\ntrailer<</Root 1 0 R>>\n%%EOF\n"
)

#: One domain declaring its entry pipe: a Document, a Text, and a structured input with an optional
#: nested Image — no inference, and every declared input read by the template.
_ENTRY_BUNDLE = '''domain = "smoke_pipe_io"
main_pipe = "echo"

[concept.Dossier]
description = "A dossier"

[concept.Dossier.structure]
title = { type = "text", description = "Title", required = true }
cover = { type = "concept", concept_ref = "native.Image", description = "Cover" }

[pipe.echo]
type = "PipeCompose"
description = "Echo the note beside a document and a dossier"
inputs = { doc = "Document", note = "Text", dossier = "Dossier" }
output = "Text"
template = """
$note

@doc

@dossier
"""
'''

#: Two pipes and no `main_pipe`: the route cannot select an entry pipe without being told one.
_NO_ENTRY_BUNDLE = """domain = "smoke_pipe_io_open"

[pipe.first]
type = "PipeCompose"
description = "Echo a note"
inputs = { note = "Text" }
output = "Text"
template = "$note"

[pipe.second]
type = "PipeCompose"
description = "Echo a topic"
inputs = { topic = "Text" }
output = "Text"
template = "$topic"
"""


def _entry_domain_bundle(domain: str) -> str:
    """One domain declaring `run` as its `main_pipe`: two of them give the method no single entry pipe, and make the
    bare code `run` ambiguous.
    """
    return f"""domain = "{domain}"
main_pipe = "run"

[pipe.run]
type = "PipeCompose"
description = "Echo a note"
inputs = {{ note = "Text" }}
output = "Text"
template = "$note"
"""


_ENTRY_FILES: dict[str, FileEntry] = {"smoke_pipe_io.mthds": _ENTRY_BUNDLE}
_NO_ENTRY_FILES: dict[str, FileEntry] = {"smoke_pipe_io_open.mthds": _NO_ENTRY_BUNDLE}
_SEVERAL_ENTRY_FILES: dict[str, FileEntry] = {
    "alpha.mthds": _entry_domain_bundle("smoke_pipe_io_alpha"),
    "beta.mthds": _entry_domain_bundle("smoke_pipe_io_beta"),
}


def _client() -> PipelexAPIClient:
    return PipelexAPIClient(api_key=_API_KEY or None, base_url=_BASE_URL)


def _pipe_io(request: PipeIORequest) -> PipeIOResponse:
    async def _call() -> PipeIOResponse:
        async with _client() as client:
            return await client.pipe_io(request)

    return asyncio.run(_call())


class TestPipeIOLive:
    # ── The route ────────────────────────────────────────────────────

    def test_selects_the_declared_entry_pipe_and_types_its_artifacts(self) -> None:
        report = _pipe_io(PipeIORequest(files=_ENTRY_FILES))

        assert isinstance(report, PipeIOValidReport)
        assert report.pipe_ref == "smoke_pipe_io.echo"
        assert report.default_pipe_ref == "smoke_pipe_io.echo"
        assert report.is_runnable is True
        assert report.pending_signatures == []
        assert report.files is None
        assert set(report.pipe_io_contracts) == set(report.input_form) == set(report.output_form) == {"smoke_pipe_io.echo"}
        fields = report.input_form["smoke_pipe_io.echo"].fields
        assert [field.name for field in fields] == ["doc", "note", "dossier"]
        assert isinstance(fields[0], DocumentField)
        dossier = fields[2]
        assert isinstance(dossier, ObjectField)
        assert [(field.name, field.required) for field in dossier.fields] == [("title", True), ("cover", False)]

    def test_describes_a_method_with_no_entry_pipe_under_all_pipes_and_echoes_its_files(self) -> None:
        report = _pipe_io(PipeIORequest(files=_NO_ENTRY_FILES, all_pipes=True, include_files=True))

        assert isinstance(report, PipeIOValidReport)
        assert report.pipe_ref is None
        assert report.default_pipe_ref is None
        assert set(report.input_form) == {"smoke_pipe_io_open.first", "smoke_pipe_io_open.second"}
        assert report.files == {"smoke_pipe_io_open.mthds": _NO_ENTRY_BUNDLE}

    def test_an_invalid_closure_is_the_crate_verdict(self) -> None:
        broken: dict[str, FileEntry] = {"broken.mthds": _ENTRY_BUNDLE.replace('type = "PipeCompose"', 'type = "PipeNope"')}

        report = _pipe_io(PipeIORequest(files=broken, include_files=True))

        assert isinstance(report, CrateInvalidReport)
        assert report.errors
        assert all(item.code and item.detail for item in report.errors)

    def test_a_method_ref_describes_every_pipe_and_selects_the_manifest_entry_pipe(self) -> None:
        report = _pipe_io(PipeIORequest(method_ref=_METHOD_REF, all_pipes=True, include_files=True))

        assert isinstance(report, PipeIOValidReport)
        # Under `all_pipes` with no `pipe_ref`, the answer's ref is the entry pipe's: the manifest's `main_pipe`.
        assert report.pipe_ref is not None
        assert report.pipe_ref == report.default_pipe_ref
        assert set(report.pipe_io_contracts) == set(report.input_form) == set(report.output_form)
        assert report.pipe_ref in report.input_form
        assert report.files
        assert all(tree_path.endswith(".mthds") for tree_path in report.files)

    def test_a_bare_code_two_domains_define_is_an_ambiguous_selection_naming_both(self) -> None:
        # The route resolves a bare code that matches one pipe; one that matches a pipe in each of two domains is
        # refused, naming the selection and the pipes it matches. `prepare_inputs` refuses a bare code before sending
        # it, so only the route itself meets this refusal.
        with pytest.raises(ApiResponseError) as exc_info:
            _pipe_io(PipeIORequest(files=_SEVERAL_ENTRY_FILES, pipe_ref="run"))

        refusal = exc_info.value
        assert refusal.status == 422
        assert (refusal.problem.code, refusal.problem.domain) == ("request.pipe_ambiguous", "input")
        assert refusal.problem.params is not None
        assert refusal.problem.params.as_wire() == {"pipe": "run", "candidates": ["smoke_pipe_io_alpha.run", "smoke_pipe_io_beta.run"]}

    # ── prepare_inputs on the route ──────────────────────────────────

    def test_prepare_inputs_walks_the_descriptor_the_route_selected(self) -> None:
        async def _prepare() -> PreparedInputs:
            async with _client() as client:
                return await client.prepare_inputs(
                    files=_ENTRY_FILES,
                    inputs={"doc": _DOCUMENT_URL, "note": "hi", "dossier": {"title": "t", "cover": "https://example.com/c.png"}},
                )

        prepared = asyncio.run(_prepare())

        # Both file positions — the top-level Document and the OPTIONAL nested Image — are
        # recognized from the descriptor and wrapped as canonical content; http(s) is not uploaded.
        assert prepared.inputs == {
            "doc": {"url": _DOCUMENT_URL},
            "note": "hi",
            "dossier": {"title": "t", "cover": {"url": "https://example.com/c.png"}},
        }
        assert prepared.uploads == []

    def test_prepare_inputs_by_method_ref_needs_no_pipe_ref(self) -> None:
        # The package names its entry pipe in its manifest alone, which the route reads.
        async def _prepare() -> PreparedInputs:
            async with _client() as client:
                return await client.prepare_inputs(method_ref=_METHOD_REF, inputs={})

        prepared = asyncio.run(_prepare())

        assert prepared.inputs == {}
        assert prepared.uploads == []

    @pytest.mark.parametrize(
        ("files", "pipe_ref", "code", "params"),
        [
            (_ENTRY_FILES, "smoke_pipe_io.absent", "request.pipe_not_found", {"pipe": "smoke_pipe_io.absent"}),
            (_NO_ENTRY_FILES, None, "request.pipe_unspecified", {"candidates": ["smoke_pipe_io_open.first", "smoke_pipe_io_open.second"]}),
            # Several bundles declaring a `main_pipe` give the method no single pipe to start from, which the registry
            # codes `request.pipe_unspecified` too: the request names no pipe, so no selection of it is ambiguous.
            (_SEVERAL_ENTRY_FILES, None, "request.pipe_unspecified", {"candidates": ["smoke_pipe_io_alpha.run", "smoke_pipe_io_beta.run"]}),
        ],
    )
    def test_prepare_inputs_maps_a_refused_selection(
        self, files: dict[str, FileEntry], pipe_ref: str | None, code: str, params: dict[str, Any]
    ) -> None:
        # Needs the runner to answer the refusal with its pipe-selection problem code, and the hosted proxy to relay it
        # unchanged. What was refused is read from the problem's `params`, the unknown ref or the pipes the request
        # could select, since the registry's sentence for `request.pipe_unspecified` names no pipe.
        async def _prepare() -> PreparedInputs:
            async with _client() as client:
                return await client.prepare_inputs(files=files, pipe_ref=pipe_ref, inputs={})

        with pytest.raises(InputPreparationError, match="the pipe could not be selected") as exc_info:
            asyncio.run(_prepare())
        assert exc_info.value.problem.code == code
        refusal = exc_info.value.__cause__
        assert isinstance(refusal, ApiResponseError)
        assert (refusal.problem.code, refusal.problem.domain) == (code, "input")
        assert refusal.problem.params is not None
        sent_params = refusal.problem.params.as_wire()
        assert {name: sent_params.get(name) for name in params} == params

    # ── The hosted catalog selector ──────────────────────────────────

    @pytest.mark.skipif(
        not _API_KEY or not _METHOD_ID,
        reason="hosted leg: set PIPELEX_API_KEY and PIPELEX_E2E_METHOD_ID, a method stored in that key's organization",
    )
    def test_a_stored_method_id_resolves_through_the_catalog(self) -> None:
        async def _by_id() -> tuple[PipeIOResponse, dict[str, Any], PreparedInputs]:
            async with _client() as client:
                report = await client.pipe_io(PipeIORequest(method_id=_METHOD_ID, all_pipes=True, include_files=True))
                assert isinstance(report, PipeIOValidReport)
                assert report.pipe_ref is not None, "the stored method must declare an entry pipe"
                file_fields = [field.name for field in report.input_form[report.pipe_ref].fields if isinstance(field, (DocumentField, ImageField))]
                assert file_fields, "the stored method's entry pipe must take a Document or an Image"
                # One byte string at every file position: preparation uploads it once and rewrites each.
                inputs: dict[str, Any] = dict.fromkeys(file_fields, _PDF_BYTES)
                prepared = await client.prepare_inputs(method_id=_METHOD_ID, inputs=inputs)
            return report, inputs, prepared

        report, inputs, prepared = asyncio.run(_by_id())

        assert isinstance(report, PipeIOValidReport)
        assert report.pipe_ref == report.default_pipe_ref
        assert set(report.pipe_io_contracts) == set(report.input_form) == set(report.output_form)
        # The stored bundles come back under their tree paths.
        assert report.files
        assert all(tree_path.endswith(".mthds") for tree_path in report.files)
        assert len(prepared.uploads) == 1
        uploaded = prepared.uploads[0].uri
        assert uploaded.startswith("pipelex-storage://")
        assert prepared.inputs == {name: {"url": uploaded} for name in inputs}
