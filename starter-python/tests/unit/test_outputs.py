"""Offline gates for `widget/outputs.py` — the shapes a plural output is read through, a list with gaps included."""

from __future__ import annotations

import io
from typing import Any

import pytest
from pydantic import BaseModel
from rich.console import Console

from widget.outputs import dump_entries, list_items, print_missing_items, read_entries

#: What a list declared `X?[]` holds in the place of an item its run skipped after an earlier failure.
GAP: dict[str, Any] = {
    "_absent": True,
    "variable_name": "summary",
    "kind": "skipped",
    "reason": "Its input was missing.",
    "producing_pipe": "demo.summarize",
    "upstream": {"variable_name": "page", "kind": "not_attempted", "reason": "The batch [stopped] at page 2.", "producing_pipe": "demo.read"},
}


class Note(BaseModel):
    """A model whose every field is optional, which would accept a gap."""

    word: str | None = None


class TestListItems:
    def test_a_bare_array_is_its_own_element_sequence(self):
        assert list_items([{"word": "fox"}, {"word": "tree"}]) == [{"word": "fox"}, {"word": "tree"}]

    def test_an_items_envelope_is_unwrapped(self):
        """The shape a self-hosted runner's one-request answer carries for the same method a durable run returns bare."""
        assert list_items({"items": [{"word": "fox"}]}) == [{"word": "fox"}]

    def test_an_empty_plural_output_reads_as_no_elements(self):
        assert list_items([]) == []
        assert list_items({"items": []}) == []

    @pytest.mark.parametrize("main_stuff", [{"word": "fox"}, "fox", 3, None, {"items": "fox"}])
    def test_anything_else_is_raised_rather_than_coerced(self, main_stuff: object):
        """Wrapping a single object in a list would turn a protocol surprise into a field error."""
        with pytest.raises(TypeError):
            list_items(main_stuff)

    @pytest.mark.parametrize("main_stuff", [[{"word": "fox"}, GAP], {"items": [{"word": "fox"}, GAP]}])
    def test_a_gap_is_refused_rather_than_handed_over_as_an_element(self, main_stuff: object):
        with pytest.raises(TypeError, match="item 2 of the list is missing .*The batch"):
            list_items(main_stuff)


class TestListWithGaps:
    @pytest.mark.parametrize("wrap", [False, True])
    def test_a_gap_keeps_its_place_and_is_never_read_as_a_value(self, wrap: bool):
        items = [{"word": "fox"}, GAP, {"word": "tree"}]
        entries = read_entries({"items": items} if wrap else items, Note)
        assert [isinstance(entry, Note) for entry in entries] == [True, False, True]
        assert dump_entries(entries) == items

    def test_what_is_missing_is_said_with_the_reason_it_started_from(self):
        output = io.StringIO()
        print_missing_items(Console(file=output, width=200), read_entries([{"word": "fox"}, GAP, GAP], Note))
        assert output.getvalue() == "The result is missing 2 of its 3 items. First missing: item 2 (The batch [stopped] at page 2.).\n"

    def test_a_list_without_gaps_says_nothing(self):
        output = io.StringIO()
        print_missing_items(Console(file=output), read_entries([{"word": "fox"}], Note))
        assert output.getvalue() == ""
