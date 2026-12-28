"""`lib/narrow.py`: a run's result is checked strictly against the generated output model, and printed as it came."""

from datetime import date, datetime, time
from typing import Any

import pytest
from pydantic import BaseModel, ConfigDict

from pipelex_method_cli_python.lib.narrow import MAX_LISTED_ERRORS, MissingItem, NarrowedOutput, OutputValidationError, narrow_output
from pipelex_method_cli_python.lib.output import OutputShapeError
from tests.support import ABSENCE_OUTPUT, FAILED_OUTPUT, OLDER_ABSENCE_OUTPUT, RUN_ID, Greeting, run_results


class Measured(BaseModel):
    """A model standing in for a generated one whose fields JSON spells only as strings or as numbers."""

    count: int
    ratio: float
    agreed: bool
    day: date
    moment: datetime
    clock: time


#: A payload `Measured` accepts, each value as the runtime's JSON carries it.
MEASURED: dict[str, Any] = {"count": 12, "ratio": 2, "agreed": True, "day": "2026-07-06", "moment": "2026-07-06T15:40:00Z", "clock": "15:40:00"}


class Attendance(BaseModel):
    """A model standing in for a generated one that declares an `absent` field of its own."""

    absent: bool
    employee: str


class Opaque(BaseModel):
    """A model standing in for an opaque concept's, which takes any key."""

    model_config = ConfigDict(extra="allow")


class TestNarrowOutput:
    def test_an_accepted_result_is_the_payload_untouched(self):
        payload = {"extra": 1, "text": "hi"}
        narrowed = narrow_output(run_results(payload), output_model=Greeting, output_is_list=False, output_optional=False)
        assert narrowed == NarrowedOutput(payload=payload)
        # Never reordered and never filtered: the model is a check.
        assert list(narrowed.payload) == ["extra", "text"]

    def test_a_plural_result_is_checked_item_by_item(self):
        items = [{"text": "a"}, {"text": "b"}]
        assert narrow_output(run_results({"items": items}), output_model=Greeting, output_is_list=True, output_optional=False).payload == items

    def test_a_refused_result_names_each_field_that_failed(self):
        with pytest.raises(OutputValidationError) as caught:
            narrow_output(
                run_results([{"text": "a"}, {"text": 3}, {}]),
                output_model=Greeting,
                output_is_list=True,
                output_optional=False,
                resume_hint="cli --resume run-1",
            )
        error = caught.value
        assert error.message == f"Run {RUN_ID} returned a result that a list of Greeting refuses, first at [1].text, so it is not printed."
        assert error.details == ("[1].text: Input should be a valid string", "[2].text: Field required")
        assert error.hint is not None and error.hint.endswith("then fetch the result again with `cli --resume run-1`.")

    def test_a_result_that_is_not_an_object_is_refused_as_the_result(self):
        with pytest.raises(OutputValidationError, match="first at the result"):
            narrow_output(run_results("plain text"), output_model=Greeting, output_is_list=False, output_optional=False)

    def test_a_long_list_of_refusals_is_cut_and_counted(self):
        items: list[dict[str, Any]] = [{} for _ in range(MAX_LISTED_ERRORS + 3)]
        with pytest.raises(OutputValidationError) as caught:
            narrow_output(run_results(items), output_model=Greeting, output_is_list=True, output_optional=False)
        assert len(caught.value.details) == MAX_LISTED_ERRORS + 1
        assert caught.value.details[-1] == "…and 3 more."

    def test_a_plural_binding_over_a_single_result_is_a_shape_error_first(self):
        with pytest.raises(OutputShapeError):
            narrow_output(run_results({"text": "one"}), output_model=Greeting, output_is_list=True, output_optional=False)


class TestStrictValidation:
    """The result is read as the JSON it arrived as, and never coerced into the type a field declares."""

    def test_what_json_spells_for_each_type_is_accepted(self):
        assert narrow_output(run_results(MEASURED), output_model=Measured, output_is_list=False, output_optional=False).payload == MEASURED

    @pytest.mark.parametrize(
        ("field", "value"),
        [
            pytest.param("count", "12", id="a numeric string for an int"),
            pytest.param("agreed", "yes", id="a word for a bool"),
            pytest.param("day", 0, id="a number for a date"),
            pytest.param("count", 12.5, id="a fraction for an int"),
        ],
    )
    def test_a_value_a_lax_validation_would_coerce_is_refused(self, field: str, value: object):
        with pytest.raises(OutputValidationError, match=f"first at {field}"):
            narrow_output(run_results({**MEASURED, field: value}), output_model=Measured, output_is_list=False, output_optional=False)


class TestAbsentOutput:
    """An optional output a successful run left absent is printed as `null`; a required one is refused."""

    @pytest.mark.parametrize(
        ("document", "reason"),
        [
            pytest.param(ABSENCE_OUTPUT, "The condition chose no branch.", id="declared absent"),
            pytest.param(OLDER_ABSENCE_OUTPUT, "The condition chose no branch.", id="from an older runtime"),
            pytest.param(FAILED_OUTPUT, "The model refused the page.", id="an accepted failure"),
            pytest.param(
                {"_absent": True, "variable_name": "greeting", "kind": "skipped", "reason": "Skipped.", "upstream": FAILED_OUTPUT},
                "The model refused the page.",
                id="skipped, with the reason it was skipped for",
            ),
            pytest.param({"_absent": True, "kind": "postponed"}, None, id="a kind this version does not know, without a reason"),
        ],
    )
    def test_the_absence_document_of_an_optional_output_is_null_with_its_reason(self, document: dict[str, Any], reason: str | None):
        narrowed = narrow_output(run_results(document), output_model=Greeting, output_is_list=False, output_optional=True)
        assert narrowed == NarrowedOutput(payload=None, absent=True, absence_reason=reason)

    def test_no_main_output_at_all_is_an_absence_too(self):
        narrowed = narrow_output(run_results(None), output_model=Greeting, output_is_list=False, output_optional=True)
        assert narrowed == NarrowedOutput(payload=None, absent=True)

    def test_an_optional_output_that_is_there_is_checked_as_any_other(self):
        narrowed = narrow_output(run_results({"text": "hi"}), output_model=Greeting, output_is_list=False, output_optional=True)
        assert narrowed == NarrowedOutput(payload={"text": "hi"})

    @pytest.mark.parametrize("model", [Greeting, Opaque])
    def test_the_absence_document_of_an_output_that_is_not_optional_is_refused_as_an_absence(self, model: type[BaseModel]):
        # An opaque model allows any key, so validating first would print the document as data.
        with pytest.raises(OutputValidationError) as caught:
            narrow_output(
                run_results(ABSENCE_OUTPUT), output_model=model, output_is_list=False, output_optional=False, resume_hint="cli --resume run-1"
            )
        error = caught.value
        assert error.message == f"Run {RUN_ID} delivered no output, although the pipe's contract requires one, so nothing is printed."
        assert error.details == ("kind: declared_absent", "reason: The condition chose no branch.")
        # The method broke its own contract: fetching the result again would deliver the same absence.
        assert error.hint is not None
        assert "make codegen" not in error.hint and "--resume" not in error.hint

    def test_no_main_output_at_all_for_an_output_that_is_not_optional_is_refused_as_an_absence(self):
        with pytest.raises(OutputValidationError, match="delivered no output, although the pipe's contract requires one") as caught:
            narrow_output(run_results(None), output_model=Opaque, output_is_list=False, output_optional=False)
        assert caught.value.details == ()

    def test_a_payload_whose_own_absent_field_is_true_is_data(self):
        payload = {"absent": True, "employee": "Alice"}
        narrowed = narrow_output(run_results(payload), output_model=Attendance, output_is_list=False, output_optional=True)
        assert narrowed == NarrowedOutput(payload=payload)

    def test_the_absence_document_is_an_absence_even_where_the_model_would_take_it(self):
        # An opaque model allows any key, so validating first would print the document as data.
        narrowed = narrow_output(run_results(ABSENCE_OUTPUT), output_model=Opaque, output_is_list=False, output_optional=True)
        assert narrowed == NarrowedOutput(payload=None, absent=True, absence_reason="The condition chose no branch.")

    def test_a_payload_that_only_resembles_an_older_absence_document_is_data(self):
        payload = {**OLDER_ABSENCE_OUTPUT, "employee": "Alice"}
        narrowed = narrow_output(run_results(payload), output_model=Opaque, output_is_list=False, output_optional=True)
        assert narrowed == NarrowedOutput(payload=payload)


class TestListWithGaps:
    """The gaps of a list declared `X?[]` keep their places, and none is ever taken for a value."""

    def test_the_gaps_are_kept_in_place_and_named_with_their_reasons(self):
        items = [{"text": "a"}, FAILED_OUTPUT, {"text": "c"}]
        narrowed = narrow_output(
            run_results({"items": items}), output_model=Greeting, output_is_list=True, output_optional=False, output_optional_items=True
        )
        assert narrowed == NarrowedOutput(payload=items, missing_items=(MissingItem(position=1, reason=FAILED_OUTPUT["reason"]),))

    def test_a_refused_value_is_named_by_its_place_among_the_gaps(self):
        items = [FAILED_OUTPUT, {"text": "b"}, FAILED_OUTPUT, {"text": 4}]
        with pytest.raises(OutputValidationError) as caught:
            narrow_output(run_results(items), output_model=Greeting, output_is_list=True, output_optional=False, output_optional_items=True)
        assert caught.value.details == ("[3].text: Input should be a valid string",)

    def test_a_gap_the_contract_does_not_declare_is_refused_even_where_the_model_would_take_it(self):
        with pytest.raises(OutputValidationError, match="declares none") as caught:
            narrow_output(run_results([{"text": "a"}, FAILED_OUTPUT]), output_model=Opaque, output_is_list=True, output_optional=False)
        assert caught.value.details == (f"[1]: {FAILED_OUTPUT['reason']}",)
