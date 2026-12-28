"""Check a run's result against the method's generated model before it is printed.

`binding.py` names the model the pipe's output is validated against, `OUTPUT_MODEL`, imported from
the tree `make codegen` writes. A method that changed on the server without the tree being
regenerated returns a result the model no longer describes, and this is where that is caught: the
result is validated against the model, a plural one element by element after `list_items` has read
it out of whichever of its two wire shapes arrived (`lib/output.py`).

**The validation is strict, and reads the result as the JSON it arrived as.** A lax validation
would coerce a value into the type a field declares, so `"12"` would pass an `int` field and `"yes"`
a `bool`, and the payload printed would not be the one the model describes. Strict validation in
JSON mode refuses those, and still takes what JSON carries for the types it cannot spell: an ISO 8601
string for a date, a date and time or a time, an enumeration's value, and an integer for a float.

The model is a check, never a filter. What is printed is the payload as the method produced it, so
a field the model does not declare is kept and nothing is reordered, and a result the model refuses
is not printed at all: the error names every field that failed, and the hint says how to
regenerate and fetch the result again.

**An optional output may be absent.** A pipe whose output is declared `?` or `??`, which its contract
says as `optional`, may succeed without producing it, and the run then delivers the standard's
absence document, `{"_absent": true, "variable_name": …, "kind": …, "reason": …}`, or nothing at
all, in place of the output. That is the method working as declared, so it is not refused: the
result is `null`, and the caller says why on stderr. A failure the method accepts with `??` is such
an absence, of the kind `failed`: its run completed. The same absence from a pipe whose output is
not optional is the method breaking its own contract, which is refused as such, with the absence's
kind and reason, rather than as a result the model does not describe.

The document is recognised before the model is consulted, whatever the output's optionality, by the
SDK's `read_absence`: by its marker `_absent`, which no output of a method can carry, or, from a
runtime older than the standard 13.0.0, by the whole shape that runtime writes, and never by the key
`absent` alone, since a model of the method's own may declare a field of that name. Validating
against the model first would not tell the two apart either, since a generated model ignores the keys
it does not declare and an opaque one allows them, so the absence document would pass as data.

**A list declared `X?[]` may have gaps.** Its contract says so as `optional_items`, and it holds one
entry per item: a value, or a gap, the absence document that says why the item is missing. The values
are validated against the model and the gaps never are; the list is printed whole, so an entry's index
stays its item's position, and the caller says on stderr how many items are missing. A gap in a list
whose contract declares none is refused, for the same reason as an absent output that is not optional.
"""

import json
from typing import Any, NamedTuple

from mthds.protocol.absence import is_absence_document
from pipelex_sdk.absence import absence_reason, read_absence
from pipelex_sdk.runs import RunResults
from pydantic import BaseModel, TypeAdapter, ValidationError

from pipelex_method_cli_python.lib.app import AppError
from pipelex_method_cli_python.lib.output import result_payload

#: How many of the model's refusals the error lists before it says how many more there are.
MAX_LISTED_ERRORS = 20


class OutputValidationError(AppError):
    """A run's result that the output model `binding.py` names refuses."""


class MissingItem(NamedTuple):
    """One gap of a list: the place of the item the run did not produce, and why."""

    #: The item's index in the list, from 0.
    position: int
    #: Why the item is missing, when its absence document says.
    reason: str | None


class NarrowedOutput(NamedTuple):
    """What the command prints for a run, once its output has been checked."""

    #: The JSON value stdout carries: the payload as the method produced it, or `None` for an absent optional output.
    payload: Any
    #: Whether the method left its optional output absent, which stdout says as `null`.
    absent: bool = False
    #: Why the output is absent, when the absence document says.
    absence_reason: str | None = None
    #: The gaps of a list declared `X?[]`, in order. The payload holds their absence documents in their places.
    missing_items: tuple[MissingItem, ...] = ()


def narrow_output(
    results: RunResults,
    *,
    output_model: type[BaseModel],
    output_is_list: bool,
    output_optional: bool,
    output_optional_items: bool = False,
    resume_hint: str | None = None,
) -> NarrowedOutput:
    """What to print for a run, once the output model has accepted it or the absence of an optional output was found.

    `output_optional` is the pipe's output contract's `optional`, under which an absent output is a
    success, and `output_optional_items` its `optional_items`, under which a list may have gaps.
    `resume_hint` is the command that fetches the result again, for a run that can be
    resumed, which the hint names after the regeneration.

    Raises:
        OutputShapeError: The binding declares a plural output and the run's output is not one.
        OutputValidationError: The model refuses the result, naming every field that failed, or the
            run left absent an output, or an item of a list, that the pipe's contract requires.
    """
    absence = read_absence(results.main_stuff)
    if absence is not None or results.main_stuff is None:
        if output_optional:
            return NarrowedOutput(payload=None, absent=True, absence_reason=_reason(absence))
        raise _required_output_absent(results, absence)
    payload = result_payload(results, output_is_list=output_is_list)
    missing_items: tuple[MissingItem, ...] = ()
    checked = payload
    #: The index in the payload of each entry that is checked, so that an error names the entry's own place.
    indexes: list[int] = []
    if output_is_list:
        missing_items = tuple(MissingItem(position=index, reason=_reason(entry)) for index, entry in enumerate(payload) if is_absence_document(entry))
        if missing_items and not output_optional_items:
            raise _required_items_missing(results, missing_items)
        indexes = [index for index, entry in enumerate(payload) if not is_absence_document(entry)]
        checked = [payload[index] for index in indexes]
    validator: TypeAdapter[Any] = TypeAdapter(list[output_model]) if output_is_list else TypeAdapter(output_model)
    try:
        validator.validate_json(json.dumps(checked), strict=True)
    except ValidationError as exc:
        errors = exc.errors()
        if output_is_list:
            for error in errors:
                error["loc"] = _in_payload(error["loc"], indexes)
        lines = tuple(f"{_location(error['loc'])}: {error['msg']}" for error in errors[:MAX_LISTED_ERRORS])
        if len(errors) > MAX_LISTED_ERRORS:
            lines = (*lines, f"…and {len(errors) - MAX_LISTED_ERRORS} more.")
        shape = f"a list of {output_model.__name__}" if output_is_list else output_model.__name__
        first = _location(errors[0]["loc"])
        msg = f"Run {results.pipeline_run_id} returned a result that {shape} refuses, first at {first}, so it is not printed."
        then = f", then fetch the result again with `{resume_hint}`" if resume_hint else ""
        hint = f"The method changed since the tree was generated: run `make codegen` and update binding.py{then}."
        raise OutputValidationError(msg, hint=hint, details=lines) from exc
    return NarrowedOutput(payload=payload, missing_items=missing_items)


def _in_payload(loc: tuple[int | str, ...], indexes: list[int]) -> tuple[int | str, ...]:
    """A location in the list of the values as one in the payload, whose gaps were left out of the check."""
    return (indexes[loc[0]], *loc[1:]) if loc and isinstance(loc[0], int) else loc


def _required_items_missing(results: RunResults, missing_items: tuple[MissingItem, ...]) -> OutputValidationError:
    """The error for a list with gaps from a pipe whose contract declares none.

    The committed contract may only be behind the method, which can have moved to `X?[]` since the tree
    was generated, so the hint names the regeneration first.
    """
    msg = f"Run {results.pipeline_run_id} returned a list with missing items, although the pipe's contract declares none, so it is not printed."
    details = tuple(f"[{item.position}]: {item.reason or 'missing, with no reason given'}" for item in missing_items[:MAX_LISTED_ERRORS])
    if len(missing_items) > MAX_LISTED_ERRORS:
        details = (*details, f"…and {len(missing_items) - MAX_LISTED_ERRORS} more.")
    hint = "If the method changed since the tree was generated, run `make codegen`; otherwise the method broke its own contract."
    return OutputValidationError(msg, hint=hint, details=details)


def _required_output_absent(results: RunResults, absence: dict[str, Any] | None) -> OutputValidationError:
    """The error for a run that left absent an output its pipe's contract does not declare optional.

    The method itself did not produce what its contract promises, so the hint points at the method
    rather than at the generated tree, and the absence's kind and reason, when the run gave them, say
    why.
    """
    msg = f"Run {results.pipeline_run_id} delivered no output, although the pipe's contract requires one, so nothing is printed."
    details: tuple[str, ...] = ()
    if absence is not None:
        reason = _reason(absence)
        details = (f"kind: {absence.get('kind')}", *((f"reason: {reason}",) if reason else ()))
    hint = "The method broke its own contract by leaving its output absent: change the method so that it always produces one, then run it again."
    return OutputValidationError(msg, hint=hint, details=details)


def _reason(absence: dict[str, Any] | None) -> str | None:
    """Why the output is absent, or `None` when the run delivered nothing at all or gave no reason."""
    reason = absence_reason(absence) if absence is not None else None
    return (reason or "").strip() or None


def _location(loc: tuple[int | str, ...]) -> str:
    """A field's location as a person reads it: `items[2].title`, or `the result` for the whole of it."""
    rendered = ""
    for part in loc:
        rendered += f"[{part}]" if isinstance(part, int) else (f".{part}" if rendered else part)
    return rendered or "the result"
