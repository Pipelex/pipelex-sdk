"""A list result declared `X?[]` reads with its gaps, on the example of the standard's page "CLI I/O Contract", "A Gap in a List".

The JavaScript twin is `js/tests/lists-with-gaps.test.ts`.
"""

from __future__ import annotations

from typing import Any

import pytest
from mthds.protocol.absence import AbsenceDocument, AbsenceKind
from pydantic import BaseModel, ValidationError

from pipelex_sdk.absence import list_entries, read_list_with_gaps, without_gaps

_REFUSED = "The model 'some-model' or its provider refused the request's content on policy grounds."
_OUT_OF_QUOTA = "This deployment's account with the provider 'some-provider' is out of quota."
_VALUE: dict[str, Any] = {"readings": ["The meter reads 1204."]}


class GroupReading(BaseModel):
    """The generated model of a concept."""

    readings: list[str]


class Remark(BaseModel):
    """The generated model of a concept whose fields are all optional, which would accept an absence document."""

    reason: str | None = None
    absent: bool | None = None


def _failed(code: str, reason: str) -> dict[str, Any]:
    return {
        "_absent": True,
        "variable_name": "readings",
        "kind": "failed",
        "reason": reason,
        "producing_pipe": "read_group",
        "problem": {
            "type": f"https://mthds.ai/errors/{code}",
            "title": "The item failed",
            "detail": reason,
            "code": code,
            "domain": "input",
            "retry": "no",
            "next_step": {"kind": "change_input", "detail": "Change the inputs."},
            "location": {"pipe": "read_group", "path": ["read_all_groups", "read_group"]},
        },
    }


_NOT_ATTEMPTED: dict[str, Any] = {
    "_absent": True,
    "variable_name": "readings",
    "kind": "not_attempted",
    "reason": "This item was not started, because the provider's quota ran out on an earlier item.",
    "producing_pipe": "read_group",
}
_READINGS: list[dict[str, Any]] = [
    _VALUE,
    _failed("model.content_refused", _REFUSED),
    _failed("provider.quota_exhausted", _OUT_OF_QUOTA),
    _NOT_ATTEMPTED,
]


class TestReadListWithGaps:
    @pytest.mark.parametrize("content", [pytest.param(_READINGS, id="a-bare-list"), pytest.param({"items": _READINGS}, id="the-items-envelope")])
    def test_each_slot_reads_as_a_value_or_a_gap_with_its_reason(self, content: object) -> None:
        readings = read_list_with_gaps(content, GroupReading)
        assert [entry.origin.reason if isinstance(entry, AbsenceDocument) else entry for entry in readings] == [
            GroupReading(readings=["The meter reads 1204."]),
            _REFUSED,
            _OUT_OF_QUOTA,
            _NOT_ATTEMPTED["reason"],
        ]
        last = readings[-1]
        assert isinstance(last, AbsenceDocument)
        assert last.kind is AbsenceKind.NOT_ATTEMPTED

    def test_a_skipped_gap_gives_the_reason_of_the_first_absence(self) -> None:
        upstream = {key: member for key, member in _failed("model.content_refused", _REFUSED).items() if key != "_absent"}
        [gap] = read_list_with_gaps([{**_NOT_ATTEMPTED, "kind": "skipped", "reason": "Skipped.", "upstream": upstream}], GroupReading)
        assert isinstance(gap, AbsenceDocument)
        assert gap.origin.reason == _REFUSED

    def test_the_marker_alone_tells_a_gap_from_a_value(self) -> None:
        remarks = read_list_with_gaps([{"reason": "sick", "absent": True}, _NOT_ATTEMPTED], Remark)
        assert without_gaps(remarks) == [Remark(reason="sick", absent=True)]

    def test_a_raw_gap_is_no_value_either(self) -> None:
        assert without_gaps(list_entries([_VALUE, _NOT_ATTEMPTED]) or []) == [_VALUE]

    def test_a_value_the_model_refuses_is_named_by_its_index(self) -> None:
        with pytest.raises(ValidationError) as caught:
            read_list_with_gaps([_VALUE, _NOT_ATTEMPTED, {"other": 1}], GroupReading)
        assert caught.value.errors()[0]["loc"][0] == 2

    @pytest.mark.parametrize("content", [None, "text", {"text": "hi"}, _NOT_ATTEMPTED])
    def test_what_is_no_list_is_refused(self, content: object) -> None:
        with pytest.raises(TypeError):
            read_list_with_gaps(content, GroupReading)

    def test_the_entries_pair_with_the_inputs_by_position(self) -> None:
        groups = ["north", "east", "south", "west"]
        readings = read_list_with_gaps(_READINGS, GroupReading)
        missing = [group for group, reading in zip(groups, readings, strict=True) if isinstance(reading, AbsenceDocument)]
        assert missing == ["east", "south", "west"]
        assert without_gaps(readings) == [GroupReading(readings=["The meter reads 1204."])]
