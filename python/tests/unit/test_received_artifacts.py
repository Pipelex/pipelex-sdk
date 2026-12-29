"""A run's results outlive a description this version of the SDK cannot read.

The hosted API is promoted while its callers stay on the release they pinned, so `pipe_io_contracts`, `input_form` and
`output_form` may be newer than the `mthds` the SDK pins. Whatever is wrong with one, the main output and the other two
are read: an unknown member is ignored with a warning, and any other fault makes that one artifact `None`, with a warning
and its reason on the result. No warning and no reason holds a value of the answer.
"""

from __future__ import annotations

import asyncio
import copy
import logging
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from pydantic import ValidationError

from pipelex_sdk.artifacts import follow_artifact_links
from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.crate_models import PipeIOResponseAdapter, PipeIOValidReport
from pipelex_sdk.errors import ArtifactFetchError
from pipelex_sdk.runs import RunArtifact, RunResultCompleted, RunResults
from tests.unit.conftest import BASE_URL

if TYPE_CHECKING:
    from collections.abc import Callable

    from pytest_mock import MockerFixture

_PIPE_REF = "my_domain.greet"
# Put at every refused place: customer data no warning, reason or error may repeat.
_VALUE = "CONFIDENTIAL"
_OUTPUT: dict[str, Any] = {
    "concept_ref": "native.Text",
    "multiplicity": "single",
    "item_count": None,
    "presence": "plain",
    "optional": False,
    "json_schema": {"type": "object"},
}
_INPUT_FIELD: dict[str, Any] = {"kind": "text", "name": "topic", "required": True, "presence": "plain", "gating": True}
_OUTPUT_FIELD: dict[str, Any] = {"kind": "prose", "name": "text", "required": True}
_ARTIFACTS: dict[str, Any] = {
    "pipe_io_contracts": {_PIPE_REF: {"inputs": {}, "output": _OUTPUT}},
    "input_form": {_PIPE_REF: {"fields": [_INPUT_FIELD]}},
    "output_form": {_PIPE_REF: {"field": _OUTPUT_FIELD}},
}
_MAIN_STUFF = {"text": "hello"}
_VERSION = {"protocol_version": "0.6.0", "implementation": "pipelex-api", "runner_version": "1.2.3"}


def _without(members: dict[str, Any], key: str) -> dict[str, Any]:
    return {name: value for name, value in members.items() if name != key}


# Each artifact stating members the pinned standard does not define, and the paths the warning names.
_NEWER = [
    pytest.param(
        "pipe_io_contracts",
        {_PIPE_REF: {"inputs": {}, "output": {**_OUTPUT, "novel": _VALUE}}},
        f"pipe_io_contracts.{_PIPE_REF}.output.novel: unknown member",
        id="contracts",
    ),
    pytest.param(
        "input_form",
        {_PIPE_REF: {"fields": [{**_INPUT_FIELD, "novel": _VALUE}], "extra": {"deep": _VALUE}}},
        f"input_form.{_PIPE_REF}.fields.0.novel: unknown member; input_form.{_PIPE_REF}.extra: unknown member",
        id="input-form",
    ),
    pytest.param(
        "output_form",
        {_PIPE_REF: {"field": {**_OUTPUT_FIELD, "novel": _VALUE}}},
        f"output_form.{_PIPE_REF}.field.novel: unknown member",
        id="output-form",
    ),
]

# Each artifact with a fault that ignoring a member does not cure, and the reason the result gives.
_UNREADABLE = [
    pytest.param(
        "pipe_io_contracts",
        {_PIPE_REF: {"inputs": {}, "output": _without(_OUTPUT, "concept_ref")}},
        f"pipe_io_contracts.{_PIPE_REF}.output.concept_ref: missing",
        id="contracts-missing-member",
    ),
    pytest.param(
        "pipe_io_contracts",
        {_PIPE_REF: {"inputs": {}, "output": {**_OUTPUT, "json_schema": _VALUE}}},
        f"pipe_io_contracts.{_PIPE_REF}.output.json_schema: wrong type",
        id="contracts-wrong-type",
    ),
    pytest.param(
        "pipe_io_contracts",
        {_PIPE_REF: {"inputs": {}, "output": {**_OUTPUT, "presence": _VALUE}}},
        f"pipe_io_contracts.{_PIPE_REF}.output.presence: unknown value",
        id="contracts-unknown-marker",
    ),
    pytest.param(
        "pipe_io_contracts",
        # The unknown member hides the contradiction from the first read: the read without it finds it.
        {_PIPE_REF: {"inputs": {}, "output": {**_OUTPUT, "multiplicity": "fixed", "novel": _VALUE}}},
        f"pipe_io_contracts.{_PIPE_REF}.output: refused",
        id="contracts-contradiction-beside-an-unknown-member",
    ),
    pytest.param("pipe_io_contracts", [_VALUE], "pipe_io_contracts: wrong type", id="contracts-no-map"),
    pytest.param(
        "input_form",
        {_PIPE_REF: {"fields": [_without(_INPUT_FIELD, "name")]}},
        f"input_form.{_PIPE_REF}.fields.0.name: missing",
        id="input-form-missing-member",
    ),
    pytest.param("input_form", {_PIPE_REF: {"fields": _VALUE}}, f"input_form.{_PIPE_REF}.fields: wrong type", id="input-form-wrong-type"),
    pytest.param(
        "input_form",
        {_PIPE_REF: {"fields": [{**_INPUT_FIELD, "kind": _VALUE}]}},
        f"input_form.{_PIPE_REF}.fields.0.kind: unknown value",
        id="input-form-unknown-kind",
    ),
    pytest.param("output_form", {_PIPE_REF: {}}, f"output_form.{_PIPE_REF}.field: missing", id="output-form-missing-member"),
    pytest.param(
        "output_form",
        {_PIPE_REF: {"field": {**_OUTPUT_FIELD, "required": [_VALUE]}}},
        f"output_form.{_PIPE_REF}.field.required: wrong type",
        id="output-form-wrong-type",
    ),
    pytest.param(
        "output_form",
        {_PIPE_REF: {"field": {**_OUTPUT_FIELD, "kind": _VALUE}}},
        f"output_form.{_PIPE_REF}.field.kind: unknown value",
        id="output-form-unknown-kind",
    ),
]


def _client_answering(answer: Callable[[httpx.Request], httpx.Response]) -> PipelexAPIClient:
    client = PipelexAPIClient(api_key="test-token", base_url=BASE_URL)
    client.client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    return client


def _read_hosted(artifacts: dict[str, Any]) -> RunResults:
    """The results of a hosted run whose body carries `artifacts`."""
    body = {"pipeline_run_id": "run-1", "main_stuff": _MAIN_STUFF, "a_future_artifact": 1, **artifacts}
    state = asyncio.run(_client_answering(lambda _: httpx.Response(200, json=body)).get_run_result("run-1"))
    assert isinstance(state, RunResultCompleted)
    assert state.result.model_extra == {"a_future_artifact": 1}
    return state.result


def _read_blocking(artifacts: dict[str, Any]) -> RunResults:
    """The results of a run a bare runner answered in one request, its `pipe_output` carrying `artifacts`."""
    body = {
        "pipeline_run_id": "run-1",
        "main_stuff_name": "result",
        "pipe_output": {
            "working_memory": {"root": {"result": {"concept": "native.Text", "content": _MAIN_STUFF}}, "aliases": {"main_stuff": "result"}},
            "pipeline_run_id": "run-1",
            "pipe_io_artifacts": artifacts,
        },
    }
    client = _client_answering(lambda request: httpx.Response(200, json=_VERSION if request.url.path == "/v1/version" else body))
    return asyncio.run(client.start_and_wait(pipe_code="greet", files={"main.mthds": "x"}))


_READERS = [pytest.param(_read_hosted, id="hosted"), pytest.param(_read_blocking, id="blocking")]


def _linking(name: str) -> RunResults:
    """A result holding its main stuff inline and `name` by reference."""
    link = {"url": f"https://store.example/{name}.json?sig=1", "expires_at": "2099-01-01T00:00:00Z"}
    return RunResults.model_validate({"pipeline_run_id": "run-1", "main_stuff": _MAIN_STUFF, name: None, "artifact_links": {name: link}})


class TestReceivedArtifacts:
    @pytest.mark.parametrize("read", _READERS)
    def test_artifacts_of_the_pinned_standard_read_with_no_warning(
        self, caplog: pytest.LogCaptureFixture, read: Callable[[dict[str, Any]], RunResults]
    ) -> None:
        results = read(_ARTIFACTS)

        assert {name: results.model_dump(mode="json", exclude_unset=True)[name] for name in _ARTIFACTS} == _ARTIFACTS
        assert results.unread_artifacts == {}
        assert caplog.records == []

    @pytest.mark.parametrize("read", _READERS)
    @pytest.mark.parametrize(("name", "newer", "ignored"), _NEWER)
    def test_an_unknown_member_is_ignored_with_a_warning(
        self, caplog: pytest.LogCaptureFixture, read: Callable[[dict[str, Any]], RunResults], name: str, newer: dict[str, Any], ignored: str
    ) -> None:
        received = copy.deepcopy(newer)
        results = read({**_ARTIFACTS, name: newer})

        assert results.main_stuff == _MAIN_STUFF
        # Read whole but for the unknown members, and the other two untouched.
        assert {key: results.model_dump(mode="json", exclude_unset=True)[key] for key in _ARTIFACTS} == _ARTIFACTS
        assert results.unread_artifacts == {}
        assert [(record.name, record.levelno) for record in caplog.records] == [("pipelex_sdk", logging.WARNING)]
        assert f"({ignored})" in caplog.text
        assert _VALUE not in caplog.text
        assert newer == received

    @pytest.mark.parametrize("read", _READERS)
    @pytest.mark.parametrize(("name", "unreadable", "reason"), _UNREADABLE)
    def test_any_other_fault_costs_that_one_artifact_alone(
        self, caplog: pytest.LogCaptureFixture, read: Callable[[dict[str, Any]], RunResults], name: str, unreadable: object, reason: str
    ) -> None:
        results = read({**_ARTIFACTS, name: unreadable})

        assert results.main_stuff == _MAIN_STUFF
        dumped = results.model_dump(mode="json", exclude_unset=True)
        assert {key: dumped[key] for key in _ARTIFACTS} == {**_ARTIFACTS, name: None}
        assert results.unread_artifacts == {RunArtifact(name): reason}
        assert [(record.name, record.levelno) for record in caplog.records] == [("pipelex_sdk", logging.WARNING)]
        assert f"({reason})" in caplog.text
        assert _VALUE not in caplog.text

    def test_every_artifact_may_be_unreadable_at_once(self) -> None:
        results = _read_hosted(dict.fromkeys(_ARTIFACTS, 1))

        assert results.main_stuff == _MAIN_STUFF
        assert results.unread_artifacts == {RunArtifact(name): f"{name}: wrong type" for name in _ARTIFACTS}

    def test_the_three_readings_of_a_none_artifact_are_told_apart(self) -> None:
        results = _read_hosted({"input_form": None, "output_form": {_PIPE_REF: {}}})

        assert (results.pipe_io_contracts, results.input_form, results.output_form) == (None, None, None)
        # Not carried, carried but never written, carried but not readable.
        assert [results.carries(artifact) for artifact in (RunArtifact.PIPE_IO_CONTRACTS, RunArtifact.INPUT_FORM, RunArtifact.OUTPUT_FORM)] == [
            False,
            True,
            True,
        ]
        assert set(results.unread_artifacts) == {RunArtifact.OUTPUT_FORM}

    def test_the_reasons_are_the_clients_and_no_field_of_the_answer(self) -> None:
        results = _read_hosted({"output_form": {_PIPE_REF: {}}})

        assert "unread_artifacts" not in results.model_dump()
        copied = results.model_copy(update={"main_stuff": 1})
        assert copied.unread_artifacts == results.unread_artifacts
        # What it answers is a copy: changing it changes nothing of the result.
        results.unread_artifacts.clear()
        assert set(results.unread_artifacts) == {RunArtifact.OUTPUT_FORM}

    @pytest.mark.parametrize(
        ("content", "expected", "unread"),
        [
            pytest.param({_PIPE_REF: {"field": {**_OUTPUT_FIELD, "novel": _VALUE}}}, _ARTIFACTS["output_form"], {}, id="unknown-member"),
            pytest.param({_PIPE_REF: {}}, None, {RunArtifact.OUTPUT_FORM: f"output_form.{_PIPE_REF}.field: missing"}, id="missing-member"),
        ],
    )
    def test_an_artifact_handed_back_by_reference_reads_by_the_same_rule(
        self, mocker: MockerFixture, content: dict[str, Any], expected: object, unread: dict[RunArtifact, str]
    ) -> None:
        store = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=content)))
        mocker.patch("pipelex_sdk.artifacts._new_storage_client", return_value=store)
        links = {"output_form": {"url": "https://store.example/output_form.json?sig=1", "expires_at": "2099-01-01T00:00:00Z"}}
        wire = RunResults.model_validate(
            {"pipeline_run_id": "run-1", "main_stuff": _MAIN_STUFF, "input_form": 1, "output_form": None, "artifact_links": links}
        )

        followed = asyncio.run(follow_artifact_links(PipelexAPIClient(api_key="k", base_url=BASE_URL), wire))

        assert followed.main_stuff == _MAIN_STUFF
        assert followed.model_dump(mode="json", exclude_unset=True)["output_form"] == expected
        assert followed.artifact_links is None
        # What the answer itself could not be read for is still said beside what the file was refused for.
        assert followed.unread_artifacts == {RunArtifact.INPUT_FORM: "input_form: wrong type", **unread}

    @pytest.mark.parametrize("name", list(_ARTIFACTS))
    def test_a_linked_description_that_is_not_json_costs_nothing_else(
        self, mocker: MockerFixture, caplog: pytest.LogCaptureFixture, name: str
    ) -> None:
        store = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, content=b"{not json")))
        mocker.patch("pipelex_sdk.artifacts._new_storage_client", return_value=store)

        followed = asyncio.run(follow_artifact_links(PipelexAPIClient(api_key="k", base_url=BASE_URL), _linking(name)))

        assert followed.main_stuff == _MAIN_STUFF
        assert followed.model_dump()[name] is None
        assert followed.unread_artifacts == {RunArtifact(name): f"{name}: not JSON"}
        assert f"({name}: not JSON)" in caplog.text

    def test_a_linked_description_the_store_refuses_still_raises(self, mocker: MockerFixture) -> None:
        """The link may work on another read, so the artifact is not one this version cannot read."""
        store = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(403)))
        mocker.patch("pipelex_sdk.artifacts._new_storage_client", return_value=store)

        with pytest.raises(ArtifactFetchError) as exc_info:
            asyncio.run(follow_artifact_links(PipelexAPIClient(api_key="k", base_url=BASE_URL), _linking("output_form")))
        assert exc_info.value.status == 403

    @pytest.mark.parametrize("nested", [False, True])
    def test_options_that_say_only_what_this_version_does_not_know_read_as_choices(self, caplog: pytest.LogCaptureFixture, nested: bool) -> None:
        """The standard refuses options that carry no words, which is all that is left of these once `icon` is ignored."""
        enum = {"kind": "enum", "required": True, "choices": ["a", "b"], "options": [{"value": "a", "icon": "x"}, {"value": "b", "icon": "y"}]}
        node = {"kind": "list", "name": "picks", "required": True, "item": enum} if nested else {**enum, "name": "pick"}
        body = {"output_form": {_PIPE_REF: {"field": node}}}
        before = copy.deepcopy(body)

        results = _read_hosted(body)

        assert results.unread_artifacts == {}
        read = results.model_dump(mode="json")["output_form"][_PIPE_REF]["field"]
        read_enum = read["item"] if nested else read
        assert read_enum["choices"] == ["a", "b"]
        assert "options" not in read_enum
        assert f"{'field.item' if nested else 'field'}.options.0.icon: unknown member" in caplog.text
        assert body == before

    def test_options_with_a_known_word_keep_it_beside_an_unknown_one(self) -> None:
        node = {
            "kind": "enum",
            "name": "pick",
            "required": True,
            "choices": ["a", "b"],
            "options": [{"value": "a", "label": "A"}, {"value": "b", "icon": "y"}],
        }
        results = _read_hosted({"output_form": {_PIPE_REF: {"field": node}}})
        read = results.model_dump(mode="json")["output_form"][_PIPE_REF]["field"]
        assert read["options"] == [{"value": "a", "label": "A"}, {"value": "b"}]

    @pytest.mark.parametrize(
        "options",
        [
            pytest.param([{"value": "a"}], id="no-words-and-nothing-unknown"),
            pytest.param([{"value": "other", "icon": "x"}], id="not-the-choices"),
        ],
    )
    def test_options_the_standard_refuses_for_another_reason_stay_refused(self, options: list[dict[str, Any]]) -> None:
        node = {"kind": "enum", "name": "pick", "required": True, "choices": ["a"], "options": options}
        results = _read_hosted({"output_form": {_PIPE_REF: {"field": node}}})
        assert set(results.unread_artifacts) == {RunArtifact.OUTPUT_FORM}

    def test_a_pipe_io_report_ignores_an_unknown_member_and_refuses_any_other_fault(self, caplog: pytest.LogCaptureFixture) -> None:
        answer: dict[str, Any] = {
            "is_valid": True,
            "pipe_ref": _PIPE_REF,
            "default_pipe_ref": _PIPE_REF,
            "pending_signatures": [],
            "is_runnable": True,
            **_ARTIFACTS,
        }
        newer: dict[str, Any] = {**answer, "input_form": {_PIPE_REF: {"fields": [{**_INPUT_FIELD, "novel": _VALUE}]}}}

        report = PipeIOResponseAdapter.validate_python(newer)

        assert isinstance(report, PipeIOValidReport)
        assert report.input_form[_PIPE_REF].fields[0].name == "topic"
        assert f"(input_form.{_PIPE_REF}.fields.0.novel: unknown member)" in caplog.text
        with pytest.raises(ValidationError):
            PipeIOResponseAdapter.validate_python({**answer, "output_form": {_PIPE_REF: {}}})
