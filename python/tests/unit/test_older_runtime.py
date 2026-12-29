"""An output contract a runtime older than the MTHDS standard 13.0.0 writes reads as its present form, and nothing else is let through."""

from __future__ import annotations

import copy
import json
from typing import Any

import pytest
from mthds.protocol.pipe_io_contracts import OutputPresenceMarker, PipeIOContract
from pydantic import TypeAdapter, ValidationError

from pipelex_sdk.artifacts import parse_run_artifact
from pipelex_sdk.crate_models import PipeIOResponseAdapter, PipeIOValidReport
from pipelex_sdk.execute_result import PipelexExecuteResult, results_from_execute
from pipelex_sdk.method_showcase_models import MethodShowcaseDocument
from pipelex_sdk.older_runtime import ReceivedPipeIOContracts, convert_older_contracts
from pipelex_sdk.runs import RunArtifact, RunResults
from pipelex_sdk.validation_models import PipelexValidationReport, PipelexValidationResultAdapter

_PIPE_REF = "x.greet"


def _contracts(**output_members: object) -> dict[str, Any]:
    """The contracts of one pipe, its output stating `output_members` beside what every runtime writes."""
    output: dict[str, object] = {"concept_ref": "native.Text", "multiplicity": "single", "item_count": None, "json_schema": {}, **output_members}
    return {_PIPE_REF: {"inputs": {}, "output": output}}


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

    def test_an_artifact_read_from_its_own_file_is_converted_too(self) -> None:
        content = json.dumps(_contracts(optional=True))
        read = parse_run_artifact(RunArtifact.PIPE_IO_CONTRACTS, content)["pipe_io_contracts"]
        assert PipeIOContract.model_validate(read[_PIPE_REF]).output.presence is OutputPresenceMarker.OPTIONAL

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
        """The conversion lets nothing else through. What a model of an answer makes of these is `test_received_artifacts.py`'s."""
        with pytest.raises(ValidationError):
            TypeAdapter(ReceivedPipeIOContracts).validate_python(contracts)
