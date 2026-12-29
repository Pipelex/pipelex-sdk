"""What a runtime from before MTHDS standard 13.0.0 writes, converted to the form the standard has now.

The standard's models in `mthds` read the present form alone, on purpose, while the SDK still meets the
older one, so each older payload is converted here, before it is parsed:

- an output contract of `pipe_io_contracts` that states `optional` and no `presence`;
- an absence document marked `absent`, which holds every one of its keys, `null` included;
- an absence recorded in a run's working memory, which has the same keys and no marker.

Nothing else is converted: a member neither form defines reaches the standard's model, which refuses it. What a
server newer than this package writes is read in `pipelex_sdk.received_artifacts`.

Remove this module, and the calls to it, once every environment runs a runtime of the standard 13.0.0 and
nobody needs the results of the runs made before it: the hosted API hands a stored run's artifacts and a
showcase back as they were written, so an environment's promotion does not convert the ones it already holds.
"""

from __future__ import annotations

from typing import Annotated, Any, TypeAlias, cast

from mthds.protocol.absence import ABSENCE_KEY, AbsenceKind
from mthds.protocol.pipe_io_contracts import OutputPresenceMarker, PipeIOContracts
from pydantic import BeforeValidator

#: The keys of the older absence document, and no other: it writes each of them, `null` included.
_OLDER_ABSENCE_KEYS = frozenset({"absent", "variable_name", "kind", "reason", "producing_pipe", "upstream"})
#: The kinds the older document takes.
_OLDER_ABSENCE_KINDS = frozenset({AbsenceKind.DECLARED_ABSENT, AbsenceKind.SKIPPED, AbsenceKind.NOT_PROVIDED})


def convert_older_contracts(contracts: object) -> object:
    """The pipe I/O contracts with `presence` stated on each output that states only `optional`.

    The value received is never modified, and one that is no map of contracts is handed back for the
    standard's model to refuse.
    """
    if not isinstance(contracts, dict):
        return contracts
    return {pipe_ref: _convert_older_contract(contract) for pipe_ref, contract in cast("dict[Any, object]", contracts).items()}


def _convert_older_contract(contract: object) -> object:
    if not isinstance(contract, dict):
        return contract
    members = cast("dict[str, object]", contract)
    output = members.get("output")
    if not isinstance(output, dict):
        return members
    output_members = cast("dict[str, object]", output)
    is_optional = output_members.get("optional")
    if "presence" in output_members or not isinstance(is_optional, bool):
        return members
    presence = OutputPresenceMarker.OPTIONAL if is_optional else OutputPresenceMarker.PLAIN
    converted: dict[str, object] = {}
    for key, value in output_members.items():
        # Where the present form writes it, so that a contract written back out reads the same from either runtime.
        if key == "optional":
            converted["presence"] = presence
        converted[key] = value
    return {**members, "output": converted}


#: The standard's `PipeIOContracts`, read from either form and otherwise strictly: for contracts a program holds as its own, such as a
#: committed file. The SDK's models of an answer declare `pipelex_sdk.received_artifacts.AnsweredPipeIOContracts`.
ReceivedPipeIOContracts: TypeAlias = Annotated[PipeIOContracts, BeforeValidator(convert_older_contracts)]  # pylint: disable=invalid-name


def convert_older_absence(value: object) -> object:
    """An older absence document in the present form, and any other value as it is.

    The older document is matched by its whole shape, exactly its keys, each of the type the older
    runtime writes, and never by its `absent` key alone: a method's own output may have a field of that name.
    """
    if not isinstance(value, dict):
        return value
    document = cast("dict[str, Any]", value)
    if frozenset(document) != _OLDER_ABSENCE_KEYS:
        return document
    kind = document["kind"]
    producing_pipe = document["producing_pipe"]
    upstream = document["upstream"]
    is_absence = (
        document["absent"] is True
        and isinstance(document["variable_name"], str)
        and isinstance(kind, str)
        and kind in _OLDER_ABSENCE_KINDS
        and isinstance(document["reason"], str)
        and (producing_pipe is None or isinstance(producing_pipe, str))
        and (upstream is None or isinstance(upstream, dict))
    )
    if not is_absence:
        return document
    return {ABSENCE_KEY: True, **_without_null_members({key: member for key, member in document.items() if key != "absent"})}


def mark_older_absence_record(record: object) -> object:
    """An absence as an older working memory records it, with the marker that makes it the document the same
    runtime delivers as a run's output, and any other value as it is.
    """
    if not isinstance(record, dict):
        return record
    members = cast("dict[str, Any]", record)
    document = {"absent": True, **members}
    return members if convert_older_absence(document) is document else document


def _without_null_members(absence: dict[str, Any]) -> dict[str, Any]:
    """An older absence without its members that hold no value, down its chain of `upstream`."""
    stated = {key: member for key, member in absence.items() if member is not None}
    upstream = stated.get("upstream")
    if isinstance(upstream, dict):
        stated["upstream"] = _without_null_members(cast("dict[str, Any]", upstream))
    return stated
