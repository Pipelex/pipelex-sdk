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

import logging
from typing import TYPE_CHECKING, Annotated, Any, Final, TypeAlias, cast, get_args

from mthds.protocol.input_form import ChoiceOption, InputForm, InputFormField
from mthds.protocol.output_form import OutputForm
from mthds.protocol.pipe_io_contracts import PipeIOContracts
from pydantic import BaseModel, TypeAdapter, ValidationError, WrapValidator

from pipelex_sdk._refused_members import describe_refusal
from pipelex_sdk.older_runtime import convert_older_contracts

if TYPE_CHECKING:
    from pydantic import ValidatorFunctionWrapHandler

#: The SDK's one logger. It has no handler of its own, so a program that configured no logging still sees its warnings.
logger = logging.getLogger("pipelex_sdk")

_CONTRACTS_ADAPTER: Final[TypeAdapter[PipeIOContracts]] = TypeAdapter(PipeIOContracts)
_INPUT_FORM_ADAPTER: Final[TypeAdapter[InputForm]] = TypeAdapter(InputForm)
_OUTPUT_FORM_ADAPTER: Final[TypeAdapter[OutputForm]] = TypeAdapter(OutputForm)


def _members_of_every_node() -> frozenset[str]:
    """Every member some kind of form node declares, read off the standard's own union of them."""
    union: Any = get_args(InputFormField)[0]
    models = cast("tuple[type[BaseModel], ...]", get_args(union))
    return frozenset(member for model in models for member in model.model_fields)


_NODE_MEMBERS: Final[frozenset[str]] = _members_of_every_node()
_OPTION_MEMBERS: Final[frozenset[str]] = frozenset(ChoiceOption.model_fields)


def _with_unknown_nulls_stated(form: Any) -> Any:
    """`form` with each `null` under a member no form node declares replaced by `False`.

    The standard refuses a `null` on a node before it looks at whether the node declares the member, so an unknown
    member that holds one would be refused as a null rather than as unknown. Restated, it is refused as what it is, an
    unknown member at its own path, which is then ignored. A `null` under a member the standard does declare is left,
    and stays refused. The value given is never changed.
    """

    def restated(members: dict[str, Any], known: frozenset[str]) -> dict[str, Any]:
        return {name: False if value is None and name not in known else value for name, value in members.items()}

    def restated_nodes(nodes: Any) -> Any:
        return [restated_node(node) for node in cast("list[Any]", nodes)] if isinstance(nodes, list) else nodes

    def restated_node(node: Any) -> Any:
        if not isinstance(node, dict):
            return node
        members = restated(cast("dict[str, Any]", node), _NODE_MEMBERS)
        if "fields" in members:
            members["fields"] = restated_nodes(members["fields"])
        if "item" in members:
            members["item"] = restated_node(members["item"])
        options = members.get("options")
        if isinstance(options, list):
            members["options"] = [
                restated(cast("dict[str, Any]", option), _OPTION_MEMBERS) if isinstance(option, dict) else option
                for option in cast("list[Any]", options)
            ]
        return members

    if not isinstance(form, dict):
        return form
    entries: dict[str, Any] = {}
    for pipe_ref, entry in cast("dict[str, Any]", form).items():
        if isinstance(entry, dict):
            slots = dict(cast("dict[str, Any]", entry))
            if "fields" in slots:
                slots["fields"] = restated_nodes(slots["fields"])
            if "field" in slots:
                slots["field"] = restated_node(slots["field"])
            entries[pipe_ref] = slots
        else:
            entries[pipe_ref] = entry
    return entries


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
        artifact = adapter.validate_python(received, extra="ignore")
        logger.warning(
            "The API's answer states members this version of pipelex-sdk does not know, which were ignored (%s). Upgrading pipelex-sdk reads them.",
            describe_refusal(refusal, received=received, under=name),
        )
        return artifact


def _read_contracts(received: Any, handler: ValidatorFunctionWrapHandler) -> Any:
    return _without_unknown_members(convert_older_contracts(received), handler, adapter=_CONTRACTS_ADAPTER, name="pipe_io_contracts")


def _read_input_form(received: Any, handler: ValidatorFunctionWrapHandler) -> Any:
    return _without_unknown_members(_with_unknown_nulls_stated(received), handler, adapter=_INPUT_FORM_ADAPTER, name="input_form")


def _read_output_form(received: Any, handler: ValidatorFunctionWrapHandler) -> Any:
    return _without_unknown_members(_with_unknown_nulls_stated(received), handler, adapter=_OUTPUT_FORM_ADAPTER, name="output_form")


#: The standard's `PipeIOContracts` as an answer carries them, those an older runtime wrote included.
AnsweredPipeIOContracts: TypeAlias = Annotated[PipeIOContracts, WrapValidator(_read_contracts)]  # pylint: disable=invalid-name
#: The standard's `InputForm` as an answer carries it.
AnsweredInputForm: TypeAlias = Annotated[InputForm, WrapValidator(_read_input_form)]
#: The standard's `OutputForm` as an answer carries it.
AnsweredOutputForm: TypeAlias = Annotated[OutputForm, WrapValidator(_read_output_form)]
