"""What a runtime older than the MTHDS standard 13.0.0 writes reads as its present form, and nothing else is let through."""

from __future__ import annotations

import copy
from typing import Any

import pytest
from mthds.protocol.absence import AbsenceDocument, AbsenceKind
from mthds.protocol.pipe_io_contracts import OutputPresenceMarker
from pydantic import ValidationError

from pipelex_sdk.absence import absence_reason, read_absence
from pipelex_sdk.crate_models import PipeIOResponseAdapter, PipeIOValidReport
from pipelex_sdk.execute_result import PipelexExecuteResult, results_from_execute
from pipelex_sdk.method_showcase_models import MethodShowcaseDocument
from pipelex_sdk.older_runtime import convert_older_contracts
from pipelex_sdk.runs import RunResults
from pipelex_sdk.validation_models import PipelexValidationReport, PipelexValidationResultAdapter

_PIPE_REF = "x.greet"


def _contracts(**output_members: object) -> dict[str, Any]:
    """The contracts of one pipe, its output stating `output_members` beside what every runtime writes."""
    output: dict[str, object] = {"concept_ref": "native.Text", "multiplicity": "single", "item_count": None, "json_schema": {}, **output_members}
    return {_PIPE_REF: {"inputs": {}, "output": output}}


_OLDER_ABSENCE: dict[str, Any] = {
    "absent": True,
    "variable_name": "greeting",
    "kind": "declared_absent",
    "reason": "The condition chose no branch.",
    "producing_pipe": "greet",
    "upstream": None,
}


class TestOlderContracts:
    @pytest.mark.parametrize(
        ("is_optional", "expected"),
        [(False, OutputPresenceMarker.PLAIN), (True, OutputPresenceMarker.OPTIONAL)],
    )
    def test_every_reader_gives_an_older_output_the_presence_its_optional_says(self, is_optional: bool, expected: OutputPresenceMarker) -> None:
        contracts = _contracts(optional=is_optional)
        validated = PipelexValidationResultAdapter.validate_python({"is_valid": True, "pipe_io_contracts": contracts})
        assert isinstance(validated, PipelexValidationReport)
        described = PipeIOResponseAdapter.validate_python(
            {
                "is_valid": True,
                "pipe_ref": _PIPE_REF,
                "pipe_io_contracts": contracts,
                "input_form": {},
                "output_form": {},
                "default_pipe_ref": _PIPE_REF,
                "pending_signatures": [],
                "is_runnable": True,
            }
        )
        assert isinstance(described, PipeIOValidReport)
        durable = RunResults.model_validate({"pipeline_run_id": "run-1", "main_stuff": {}, "pipe_io_contracts": contracts})
        blocking = results_from_execute(
            PipelexExecuteResult.model_validate(
                {
                    "pipeline_run_id": "run-1",
                    "main_stuff_name": "result",
                    "pipe_output": {
                        "working_memory": {"root": {"result": {"concept": "native.Text", "content": {"text": "hi"}}}, "aliases": {}},
                        "pipeline_run_id": "run-1",
                        "pipe_io_artifacts": {"pipe_io_contracts": contracts},
                    },
                }
            )
        )
        assert durable.pipe_io_contracts is not None
        assert blocking.pipe_io_contracts is not None
        for read in (validated.pipe_io_contracts, described.pipe_io_contracts, durable.pipe_io_contracts, blocking.pipe_io_contracts):
            assert read[_PIPE_REF].output.presence is expected
            assert read[_PIPE_REF].output.optional is is_optional

    def test_a_showcase_frozen_by_an_older_runtime_states_the_presence(self) -> None:
        document = MethodShowcaseDocument(inputs={}, main_stuff={}, input_form=None, output_form=None, pipe_io_contracts=_contracts(optional=True))
        assert document.pipe_io_contracts[_PIPE_REF]["output"]["presence"] == "optional"

    def test_a_present_output_is_read_as_it_is(self) -> None:
        contracts = _contracts(presence="tolerant", optional=True)
        assert convert_older_contracts(contracts) == contracts
        results = RunResults.model_validate({"pipeline_run_id": "run-1", "pipe_io_contracts": contracts})
        assert results.pipe_io_contracts is not None
        assert results.pipe_io_contracts[_PIPE_REF].output.presence is OutputPresenceMarker.TOLERANT

    def test_the_value_received_is_not_modified(self) -> None:
        contracts = _contracts(optional=True)
        received = copy.deepcopy(contracts)
        convert_older_contracts(contracts)
        assert contracts == received

    @pytest.mark.parametrize(
        "contracts",
        [
            pytest.param(_contracts(optional=True, surprise=1), id="an-unknown-member-of-the-output"),
            pytest.param({_PIPE_REF: {**_contracts(optional=True)[_PIPE_REF], "surprise": 1}}, id="an-unknown-member-of-the-contract"),
            pytest.param(_contracts(), id="neither-presence-nor-optional"),
            pytest.param(_contracts(optional=1), id="an-optional-that-is-no-boolean"),
            pytest.param(_contracts(presence="plain", optional=True), id="a-presence-that-contradicts-optional"),
            pytest.param(_contracts(presence=None, optional=True), id="a-null-presence"),
            pytest.param({_PIPE_REF: "greet"}, id="a-contract-that-is-no-object"),
            pytest.param({_PIPE_REF: {"inputs": {}, "output": []}}, id="an-output-that-is-no-object"),
            pytest.param([], id="contracts-that-are-no-map"),
        ],
    )
    def test_any_other_drift_still_fails_the_parse(self, contracts: object) -> None:
        with pytest.raises(ValidationError):
            RunResults.model_validate({"pipeline_run_id": "run-1", "pipe_io_contracts": contracts})


class TestReadAbsence:
    def test_an_older_document_reads_in_the_present_form(self) -> None:
        absence = read_absence(_OLDER_ABSENCE)
        assert absence == {
            "_absent": True,
            "variable_name": "greeting",
            "kind": "declared_absent",
            "reason": "The condition chose no branch.",
            "producing_pipe": "greet",
        }
        assert AbsenceDocument.model_validate(absence).kind is AbsenceKind.DECLARED_ABSENT

    def test_an_older_chain_reads_in_the_present_form_down_to_its_origin(self) -> None:
        upstream = {
            "variable_name": "note",
            "kind": "not_provided",
            "reason": "The caller left out the note.",
            "producing_pipe": None,
            "upstream": None,
        }
        absence = read_absence({**_OLDER_ABSENCE, "kind": "skipped", "reason": "Pipe 'greet' was skipped.", "upstream": upstream})
        assert absence is not None
        document = AbsenceDocument.model_validate(absence)
        assert document.origin.kind is AbsenceKind.NOT_PROVIDED
        assert absence_reason(absence) == document.origin.reason == "The caller left out the note."

    def test_a_failure_the_method_accepted_is_read_as_it_is(self) -> None:
        failed = {"_absent": True, "variable_name": "greeting", "kind": "failed", "reason": "Refused.", "problem": {"code": "model.content_refused"}}
        assert read_absence(failed) == failed
        assert absence_reason(failed) == "Refused."

    def test_the_marker_alone_decides_for_the_present_form(self) -> None:
        bare = {"_absent": True, "kind": "a kind of later"}
        assert read_absence(bare) == bare
        assert absence_reason(bare) is None

    @pytest.mark.parametrize(
        "value",
        [
            pytest.param(None, id="nothing"),
            pytest.param([_OLDER_ABSENCE], id="a-list"),
            pytest.param({"text": "hi"}, id="a-value"),
            pytest.param({"_absent": 1}, id="a-marker-that-is-not-true"),
            pytest.param({"absent": True, "reason": "a field of the method's own"}, id="a-field-named-absent"),
            pytest.param({**_OLDER_ABSENCE, "employee": "Alice"}, id="the-older-document-with-one-more-key"),
            pytest.param({key: value for key, value in _OLDER_ABSENCE.items() if key != "upstream"}, id="the-older-document-missing-a-key"),
            pytest.param({**_OLDER_ABSENCE, "absent": 1}, id="an-older-marker-that-is-not-true"),
            pytest.param({**_OLDER_ABSENCE, "kind": "failed"}, id="a-kind-the-older-document-never-had"),
            pytest.param({**_OLDER_ABSENCE, "kind": ["skipped"]}, id="a-kind-that-is-no-text"),
            pytest.param({**_OLDER_ABSENCE, "reason": None}, id="an-older-document-without-its-reason"),
            pytest.param({**_OLDER_ABSENCE, "producing_pipe": 3}, id="a-pipe-that-is-no-text"),
            pytest.param({**_OLDER_ABSENCE, "upstream": "note"}, id="an-upstream-that-is-no-object"),
        ],
    )
    def test_any_other_value_is_no_absence(self, value: object) -> None:
        assert read_absence(value) is None
