"""Reading what a run says is missing from its main output: the whole of it, or an item of a list.

A run whose output the method declares `?` or `??` can complete without a value: `RunResults.main_stuff` then
holds the standard's absence document, which says why, and which `mthds.protocol.absence` types. A failure the
method accepted with `??` is an absence of the kind `failed`, so its run completed.

`main_stuff` is relayed as the run wrote it, in the form of the runtime that ran it, so tell an absence from a
value with `read_absence`, which reads both forms, rather than with `mthds`' `is_absence_document`, which
reads the present one alone.

A list output declared `X?[]` keeps one entry per slot, and a **gap**, the absence document of a missing item,
stands in the item's slot. Read one with `read_list_with_gaps`. Every runtime that writes a gap writes it in the
present form, so `is_absence_document` tells the gaps from the values.
"""

from __future__ import annotations

from typing import Any, TypeVar, cast

from mthds.protocol.absence import AbsenceDocument, AbsenceKind, ListWithGaps, is_absence_document
from pydantic import TypeAdapter

from pipelex_sdk.older_runtime import convert_older_absence

ItemT = TypeVar("ItemT")


def read_absence(value: object) -> dict[str, Any] | None:
    """The absence document `value` is, in the standard's present form, or `None` when it is a value.

    The marker `_absent: true` decides alone, so an absence of a kind this SDK does not know is one too. A
    document an older runtime wrote is converted. `AbsenceDocument.model_validate` types the answer, and
    refuses one that breaks the standard's rules on its members.
    """
    document = convert_older_absence(value)
    return document if is_absence_document(document) else None


def absence_reason(absence: dict[str, Any]) -> str | None:
    """The reason to show a person for an absence `read_absence` answered, or `None` when it gives none.

    A `skipped` absence only says that a step was skipped, so its reason is that of the absence it comes
    from, its `upstream`, down to the first one that was not skipped.
    """
    origin = absence
    while origin.get("kind") == AbsenceKind.SKIPPED:
        upstream = origin.get("upstream")
        if not isinstance(upstream, dict):
            break
        origin = cast("dict[str, Any]", upstream)
    reason = origin.get("reason")
    return reason if isinstance(reason, str) else None


def list_entries(content: object) -> list[Any] | None:
    """The entries of a list content as the run wrote them, or `None` when `content` is no list.

    A run renders a list as `{"items": [...]}` or as a bare list.
    """
    entries = cast("dict[str, Any]", content).get("items") if isinstance(content, dict) else content
    return cast("list[Any]", entries) if isinstance(entries, list) else None


def read_list_with_gaps(content: object, item_type: type[ItemT]) -> ListWithGaps[ItemT]:
    """The content of a list output declared `X?[]`, one entry per slot: an `item_type`, or the gap that says why the item is missing.

    `item_type` is the generated model of the item's concept. Every entry is told apart by the marker
    `_absent` alone, so a gap is never validated as a value, which a model of optional fields alone would
    accept. A gap is an `AbsenceDocument`, and its `origin.reason` the reason to show a person. A list
    without gaps reads the same way.

    Raises:
        TypeError: `content` is no list.
        ValidationError: An entry is neither an `item_type` nor a gap, or is a gap whose members break the standard, which no
            conforming runtime writes. Its location starts with the entry's index, and `list_entries` still gives the raw entries.
    """
    entries = list_entries(content)
    if entries is None:
        msg = "The content is not a list: expected a list, or a dict holding one as 'items'."
        raise TypeError(msg)
    # The alias subscripted at run time, which a type checker reads as an annotation unless it is `Any`.
    alias: Any = ListWithGaps
    adapter: TypeAdapter[ListWithGaps[ItemT]] = TypeAdapter(alias[item_type])
    return adapter.validate_python(entries)


def without_gaps(entries: ListWithGaps[ItemT]) -> list[ItemT]:
    """The values of a list that may have gaps, in order. Their indexes are no longer the items' positions.

    A gap is left out as an `AbsenceDocument` and as the raw document `list_entries` gives.
    """
    values: list[ItemT] = []
    for entry in entries:
        if isinstance(entry, AbsenceDocument) or is_absence_document(entry):
            continue
        values.append(entry)
    return values
