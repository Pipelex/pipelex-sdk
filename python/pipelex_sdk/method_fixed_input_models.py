"""An app's fixed inputs: the input values a builder fixed once on a method's app.

A builder fixes an input (`PipelexAPIClient.fix_method_input`, `PUT /v1/methods/{id}/fixed-inputs/{input_name}`) and
unfixes it (`unfix_method_input`, `DELETE` of the same route); every member of the organization reads the map
(`get_method_fixed_inputs`, `GET /v1/methods/{id}/fixed-inputs`). Every route answers the whole map. The host then
shows the app's runners only the other inputs and merges the fixed values into every run it starts, under the person's
own inputs. The twin of `@pipelex/sdk`'s `method-fixed-inputs.ts`.

The method itself only says, through an input's `role`, that the input rarely changes. Which inputs are fixed, and to
what, is a property of the app, stored by the hosted platform, which never checks a value against the method's inputs
and never merges one into a run (`docs/method-fixed-inputs.md`).

The map is read as the platform reads the item it stores, entry by entry: an entry that does not read as a
`MethodFixedInput` is left out, so one entry a later platform wrote differently never costs a host the others. A
value's `content` comes back exactly as it was fixed, an integer as an `int` and `3.0` as a `float`.
"""

from __future__ import annotations

from typing import Annotated, Any, cast

from pydantic import BaseModel, BeforeValidator, ConfigDict, StrictStr, ValidationError, WrapValidator

from pipelex_sdk._pydantic_utils import none_when_it_does_not_fit


class FixedInputValue(BaseModel):
    """One input's value as a run takes it, the run wire's `{concept, content}`: what `fix_method_input` sends.

    It is also what every run of the app sends for that input, so `{name: entry.value.model_dump(include={"concept",
    "content"})}` goes into a run's inputs as it stands. `fix_method_input` sends `concept` and `content` and nothing
    else, the route's body being closed, so a value read back from the map can be passed as it is. Extension-open on
    reading: a field a later platform adds rides `model_extra` and is never sent back.
    """

    model_config = ConfigDict(extra="allow")

    concept: StrictStr
    """The concept the value is an instance of, as the run wire names it, such as `Text` or `legal.NegotiationPlaybook`."""

    content: Any
    """The value's content, any JSON value the concept takes, as a run's input carries it: a text, a number, a dict, a
    file's `{"url": …}`, a list of them, or `None`. A stored file is named by its `pipelex-storage://` address in the
    organization. Required, `None` included, as the route requires it."""


class MethodFixedInput(BaseModel):
    """One fixed input as served: its value, ready to send to a run, and who fixed it when.

    Extension-open: a field a later platform adds rides `model_extra`.
    """

    model_config = ConfigDict(extra="allow")

    value: FixedInputValue
    """The value every run of the app sends for this input, exactly as it was fixed but for its files: a stored file is
    given its record's `filename` when it had none, and a file a run made is held as its copy in the organization's
    `assets/`."""

    fixed_by_user_id: StrictStr
    """The canonical id of the member who fixed this value last."""

    fixed_at: StrictStr
    """When this value was last fixed, ISO 8601 in UTC."""


def read_fixed_inputs(entries: object) -> object:
    """A map's `fixed` read entry by entry, as `@pipelex/sdk` reads it, so one entry it cannot read never costs the others.

    Each entry that reads as a `MethodFixedInput` is kept, in the answer's order, the order the inputs were first fixed,
    and anything else is left out. A value that is no dict is handed on as it came, for the field's own type to refuse:
    an answer whose `fixed` is not an object is one the SDK cannot read. An entry that already is a `MethodFixedInput`,
    as when a caller constructs the map in code, is kept as it is.

    Args:
        entries: The `fixed` member as the answer gave it.

    Returns:
        The readable entries keyed by input name, or `entries` itself when it is no dict.
    """
    if not isinstance(entries, dict):
        return entries
    fixed: dict[str, MethodFixedInput] = {}
    for name, entry in cast("dict[Any, Any]", entries).items():
        if not isinstance(name, str):
            continue
        if isinstance(entry, MethodFixedInput):
            fixed[name] = entry
            continue
        try:
            fixed[name] = MethodFixedInput.model_validate(entry)
        except ValidationError:
            continue
    return fixed


class MethodFixedInputs(BaseModel):
    """Every input a builder fixed on a method's app — what `get_method_fixed_inputs`, `fix_method_input` and `unfix_method_input` return.

    Extension-open: a field a later platform adds rides `model_extra`.
    """

    model_config = ConfigDict(extra="allow")

    method_id: StrictStr
    """The bare id of the method whose app the values specialise."""

    fixed: Annotated[dict[str, MethodFixedInput], BeforeValidator(read_fixed_inputs)]
    """The fixed inputs, keyed by input name, in the order they were first fixed; empty when nothing is fixed, which is
    also how a method nobody ever fixed anything on reads. An entry that does not read as a `MethodFixedInput` is left
    out."""

    updated_at: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """When the map last changed, a fix or an unfix, ISO 8601 in UTC, or `None` when nothing was ever fixed. Read as
    `None` when it is missing or not a string."""
