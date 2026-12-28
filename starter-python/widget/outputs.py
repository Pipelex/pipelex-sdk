"""Read a run's main output — shared by every execution mode.

Reading the output is orthogonal to *how* a run is executed, so this lives beside
`widget/inputs.py`, `widget/errors.py` and `widget/usage.py` rather than in one of the mode
packages, which never share lifecycle code with each other.

`list_items` exists for one reason: a **plural** output
(a pipe whose output multiplicity is not `single`) arrives in two different shapes
depending on the execution path, not on the method. A one-request run on a self-hosted
runner, which `widget attended` makes there, carries the pydantic dump of the runtime's list content — a `{"items": [...]}` envelope —
and so does a durable run whose element concept the worker can hydrate; a durable run of
a concept the method declares itself falls back to the transport dump, which is a bare
array. A command that declared either shape would work in one mode and fail in another
with a validation error naming the wrong thing.

`list_items` accepts both and hands back the elements, so the generated model owns the
verdict on every element and no output shape is written by hand anywhere in this starter.
It is the Python twin of `pipelex-starter-js`'s `wireListOutput`, and like it, it is a
workaround with an expiry: when the runtime settles on one shape for a plural output, this
function becomes a one-liner or goes away. A **single** output needs nothing from here —
`Model.model_validate(main_stuff)` is the whole story, which is what the demos do.

**A list declared `X?[]` may have gaps.** It holds one entry per item: a value, or a gap, the
absence document that says why the item is missing, as when a batch goes on after one item failed.
`read_entries` reads such a list into the generated model without ever taking a gap for a value,
`dump_entries` turns it back into JSON with each gap in its place, and `print_missing_items` says how
many items are missing. A model whose fields are all optional would accept a gap, so `list_items`,
which is for a list the method declares without gaps, refuses one.
"""

from typing import Any, TypeVar, cast

from mthds.protocol.absence import AbsenceDocument, ListWithGaps, is_absence_document
from pipelex_sdk.absence import absence_reason, read_list_with_gaps
from pydantic import BaseModel
from rich.console import Console
from rich.markup import escape

ModelT = TypeVar("ModelT", bound=BaseModel)

#: The key the runtime's list content dumps its elements under when it dumps as an object.
ITEMS_KEY = "items"


def list_items(main_stuff: object) -> list[Any]:
    """Return the elements of a plural output, whichever of its two wire shapes arrived.

    A bare list is its own element sequence; a mapping carrying `items` is the envelope
    and its `items` are the elements. Anything else is a shape neither path produces, and
    it is raised rather than coerced: the caller is about to validate each element against
    a generated model, and silently wrapping a single object in a list would turn a real
    protocol surprise into a confusing per-field validation error one frame later.

    Raises:
        TypeError: `main_stuff` is neither a list nor an `items`-carrying mapping, or the list has a gap.
    """
    # Read before any narrowing: after the two `isinstance` checks below the type checker holds a
    # union it cannot name, and the message only ever wanted the name of what actually arrived.
    received = type(main_stuff).__name__
    if isinstance(main_stuff, list):
        return _without_a_gap(cast("list[Any]", main_stuff))
    if isinstance(main_stuff, dict):
        items: object = cast("dict[str, Any]", main_stuff).get(ITEMS_KEY)
        if isinstance(items, list):
            return _without_a_gap(cast("list[Any]", items))
    msg = f"a plural output is a list or an {ITEMS_KEY!r} envelope; received {received}"
    raise TypeError(msg)


def _without_a_gap(items: list[Any]) -> list[Any]:
    """The elements themselves, once none of them is found to be a gap."""
    for position, item in enumerate(items, start=1):
        if is_absence_document(item):
            because = f" ({reason})" if (reason := absence_reason(item)) else ""
            msg = f"item {position} of the list is missing{because}: read a list declared `X?[]` with `read_entries`, which keeps its gaps"
            raise TypeError(msg)
    return list(items)


def read_entries(main_stuff: object, model: type[ModelT]) -> ListWithGaps[ModelT]:
    """Read a list declared `X?[]`, whichever of its two wire shapes arrived: one `model` or one gap per item, in order.

    A gap is an `AbsenceDocument`, whose `origin.reason` is the reason to show a person. An entry's
    position is its item's, so `zip(inputs, entries, strict=True)` pairs the entries of a batch that
    gives one item per input with those inputs.

    Raises:
        TypeError: `main_stuff` is no list.
        ValidationError: An entry is neither a `model` nor a gap.
    """
    return read_list_with_gaps(main_stuff, model)


def dump_entries(entries: ListWithGaps[ModelT]) -> list[Any]:
    """The entries as JSON values, each gap as its absence document, in its place."""
    return [entry.as_wire() if isinstance(entry, AbsenceDocument) else entry.model_dump(mode="json") for entry in entries]


def print_missing_items(console: Console, entries: ListWithGaps[ModelT]) -> None:
    """Say how many items a list with gaps is missing, and why the first one is; say nothing when it has none."""
    gaps = [(position, entry) for position, entry in enumerate(entries, start=1) if isinstance(entry, AbsenceDocument)]
    if not gaps:
        return
    position, first = gaps[0]
    console.print(f"The result is missing {len(gaps)} of its {len(entries)} items. First missing: item {position} ({escape(first.origin.reason)}).")
