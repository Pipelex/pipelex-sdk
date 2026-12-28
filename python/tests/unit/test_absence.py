"""An absence is read from a run's output, in the present form or an older runtime's, whichever path ran the run."""

from __future__ import annotations

from typing import Any

import pytest
from mthds.protocol.absence import AbsenceDocument, AbsenceKind

from pipelex_sdk.absence import absence_reason, read_absence
from pipelex_sdk.errors import MissingMainStuffError
from pipelex_sdk.execute_result import PipelexExecuteResult, results_from_execute

_OLDER_ABSENCE: dict[str, Any] = {
    "absent": True,
    "variable_name": "greeting",
    "kind": "declared_absent",
    "reason": "The condition chose no branch.",
    "producing_pipe": "greet",
    "upstream": None,
}
#: The same absence as an older working memory records it, without the marker.
_OLDER_RECORD: dict[str, Any] = {key: member for key, member in _OLDER_ABSENCE.items() if key != "absent"}
_FAILED: dict[str, Any] = {
    "_absent": True,
    "variable_name": "greeting",
    "kind": "failed",
    "reason": "Refused.",
    "problem": {"code": "model.content_refused"},
}


def _blocking_result(working_memory: dict[str, Any]) -> PipelexExecuteResult:
    return PipelexExecuteResult.model_validate(
        {"pipeline_run_id": "run-1", "main_stuff_name": "greeting", "pipe_output": {"pipeline_run_id": "run-1", "working_memory": working_memory}}
    )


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

    @pytest.mark.parametrize(
        ("recorded", "expected"),
        [
            pytest.param(_FAILED, _FAILED, id="the-present-form"),
            pytest.param(_OLDER_RECORD, _OLDER_ABSENCE, id="an-older-record-without-its-marker"),
        ],
    )
    def test_a_blocking_run_delivers_the_absence_its_memory_records(self, recorded: dict[str, Any], expected: dict[str, Any]) -> None:
        result = _blocking_result({"root": {}, "aliases": {}, "absences": {"greeting": recorded, "main_stuff": recorded}})
        assert result.main_stuff == expected
        assert results_from_execute(result).main_stuff == expected
        assert read_absence(result.main_stuff) is not None

    def test_a_blocking_runs_value_wins_over_an_absence_of_its_name(self) -> None:
        root = {"greeting": {"concept": "native.Text", "content": {"text": "hi"}}}
        assert _blocking_result({"root": root, "aliases": {}, "absences": {"greeting": _FAILED}}).main_stuff == {"text": "hi"}

    @pytest.mark.parametrize(
        "absences",
        [
            pytest.param({"note": _FAILED}, id="another-name"),
            pytest.param({"greeting": {"reason": "no absence at all"}}, id="a-record-of-another-shape"),
            pytest.param([_FAILED], id="absences-that-are-no-map"),
        ],
    )
    def test_a_blocking_run_without_its_output_or_its_absence_still_raises(self, absences: object) -> None:
        with pytest.raises(MissingMainStuffError):
            _ = _blocking_result({"root": {}, "aliases": {}, "absences": absences}).main_stuff
