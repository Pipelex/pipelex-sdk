"""The standard's three I/O artifacts as a server's answer carries them, read by a client that may be older than it.

`mthds` declares `PipeIOContracts`, `InputForm` and `OutputForm` as closed shapes, which is right for whoever produces
or validates one. A client reading an answer is in another place: the hosted API is promoted while its callers stay on
the `pipelex-sdk` they pinned, so an artifact can state a member this package's `mthds` does not define. The types here
read such an artifact without that member and log a warning naming it. Every other fault, a missing member, a wrong
type or a value the standard does not list, is still refused, and what that costs is the model's to say: a validate or
pipe I/O report fails its parse, while `RunResults` reads the one artifact as `None` (`docs/run-results.md`).

An artifact a program wrote for itself, such as a committed contracts file, is not a server's answer: read it with
`pipelex_sdk.older_runtime.ReceivedPipeIOContracts` or the standard's own types, which refuse an unknown member.
"""

from __future__ import annotations

import copy
import logging
from typing import TYPE_CHECKING, Annotated, Any, Final, TypeAlias, cast

from mthds.protocol.input_form import ChoiceOption, InputForm
from mthds.protocol.output_form import OutputForm
from mthds.protocol.pipe_io_contracts import PipeIOContracts
from pydantic import TypeAdapter, ValidationError, WrapValidator

from pipelex_sdk._refused_members import describe_refusal, keys_in
from pipelex_sdk.older_runtime import convert_older_contracts

if TYPE_CHECKING:
    from pydantic import ValidatorFunctionWrapHandler

#: The SDK's one logger. It has no handler of its own, so a program that configured no logging still sees its warnings.
logger = logging.getLogger("pipelex_sdk")

_CONTRACTS_ADAPTER: Final[TypeAdapter[PipeIOContracts]] = TypeAdapter(PipeIOContracts)
_INPUT_FORM_ADAPTER: Final[TypeAdapter[InputForm]] = TypeAdapter(InputForm)
_OUTPUT_FORM_ADAPTER: Final[TypeAdapter[OutputForm]] = TypeAdapter(OutputForm)


#: What an option of an enum node says beyond its value, in the standard this package pins.
_OPTION_WORDS: Final[frozenset[str]] = frozenset(ChoiceOption.model_fields) - {"value"}


def _without_wordless_options(received: Any, refusal: ValidationError) -> Any:
    """A copy of `received` without the `options` of each node whose options say nothing but in a member `refusal` calls unknown.

    The standard writes no `options` on a node whose options carry no words, and refuses one that does. So once the
    unknown members are ignored, such a node reads by its `choices` alone, which hold the same values. Options that do
    not follow `choices` are left, and stay refused.
    """
    copied = copy.deepcopy(received)
    for error in refusal.errors(include_url=False, include_input=False):
        keys = keys_in(received, error["loc"], is_missing=False)
        if len(keys) < 3 or keys[-3] != "options" or not isinstance(keys[-2], int):
            continue
        node: Any = copied
        for key in keys[:-3]:
            node = node[key]
        options = cast("list[dict[str, Any]]", node.get("options", []))
        if any(name in _OPTION_WORDS for option in options for name in option):
            continue
        if [option["value"] for option in options] == node["choices"]:
            del node["options"]
    return copied


def _without_unknown_members(received: Any, handler: ValidatorFunctionWrapHandler, *, adapter: TypeAdapter[Any], name: str) -> Any:
    """`received` validated as the standard has it, or without its unknown members when nothing else is wrong with it.

    Raises:
        ValidationError: The standard's own refusal, when it refuses anything but unknown members.
    """
    try:
        return handler(received)
    except ValidationError as refusal:
        if any(error["type"] != "extra_forbidden" for error in refusal.errors(include_url=False, include_input=False)):
            raise
        artifact = adapter.validate_python(_without_wordless_options(received, refusal), extra="ignore")
        logger.warning(
            "The API's answer states members this version of pipelex-sdk does not know, which were ignored (%s). Upgrading pipelex-sdk reads them.",
            describe_refusal(refusal, received=received, under=name),
        )
        return artifact


def _read_contracts(received: Any, handler: ValidatorFunctionWrapHandler) -> Any:
    return _without_unknown_members(convert_older_contracts(received), handler, adapter=_CONTRACTS_ADAPTER, name="pipe_io_contracts")


def _read_input_form(received: Any, handler: ValidatorFunctionWrapHandler) -> Any:
    return _without_unknown_members(received, handler, adapter=_INPUT_FORM_ADAPTER, name="input_form")


def _read_output_form(received: Any, handler: ValidatorFunctionWrapHandler) -> Any:
    return _without_unknown_members(received, handler, adapter=_OUTPUT_FORM_ADAPTER, name="output_form")


#: The standard's `PipeIOContracts` as an answer carries them, those an older runtime wrote included.
AnsweredPipeIOContracts: TypeAlias = Annotated[PipeIOContracts, WrapValidator(_read_contracts)]  # pylint: disable=invalid-name
#: The standard's `InputForm` as an answer carries it.
AnsweredInputForm: TypeAlias = Annotated[InputForm, WrapValidator(_read_input_form)]
#: The standard's `OutputForm` as an answer carries it.
AnsweredOutputForm: TypeAlias = Annotated[OutputForm, WrapValidator(_read_output_form)]
