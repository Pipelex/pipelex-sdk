"""Reading the absence a run delivers in place of its main output.

A run whose output the method declares `?` or `??` can complete without a value: `RunResults.main_stuff` then
holds the standard's absence document, which says why, and which `mthds.protocol.absence` types. A failure the
method accepted with `??` is an absence of the kind `failed`, so its run completed.

`main_stuff` is relayed as the run wrote it, in the form of the runtime that ran it, so tell an absence from a
value with `read_absence`, which reads both forms, rather than with `mthds`' `is_absence_document`, which
reads the present one alone.
"""

from __future__ import annotations

from typing import Any, cast

from mthds.protocol.absence import AbsenceKind, is_absence_document

from pipelex_sdk.older_runtime import convert_older_absence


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
