"""How the SDK words what pydantic refused in a payload it received: where each refused member sits and what is wrong
with it, never its value, which may be the customer's data.

One wording serves the message of an answer the SDK cannot read (`pipelex_sdk.client`), the reason of a run's artifact
it could not read (`RunResults.unread_artifacts`) and the warnings it logs (`pipelex_sdk.received_artifacts`):
`pipe_io_contracts.my_domain.summarize.output.presence: unknown member`.
"""

from __future__ import annotations

from enum import StrEnum
from typing import TYPE_CHECKING, Any, Final, cast

if TYPE_CHECKING:
    from pydantic import ValidationError
    from pydantic_core import ErrorDetails

#: How many refused members a description names before it only counts the others.
_NAMED_MEMBERS_LIMIT: Final[int] = 3
#: The most characters of one key a path shows, and of a whole path: a key is the server's, of any length.
_KEY_LIMIT: Final[int] = 80
_PATH_LIMIT: Final[int] = 240


class _RefusalKind(StrEnum):
    """What is wrong with a refused member, in the only words a description uses for it.

    Pydantic's own message is never used: it may quote the value, a validator's above all.
    """

    UNKNOWN_MEMBER = "unknown member"
    MISSING = "missing"
    UNKNOWN_VALUE = "unknown value"
    WRONG_TYPE = "wrong type"
    REFUSED = "refused"


def _kind_of(error_type: str) -> _RefusalKind:
    """The kind of a pydantic error type."""
    if error_type == "extra_forbidden":
        return _RefusalKind.UNKNOWN_MEMBER
    if error_type in {"missing", "union_tag_not_found"}:
        return _RefusalKind.MISSING
    if error_type in {"enum", "literal_error", "union_tag_invalid"}:
        return _RefusalKind.UNKNOWN_VALUE
    if error_type.endswith(("_type", "_parsing")):
        return _RefusalKind.WRONG_TYPE
    return _RefusalKind.REFUSED


def _discriminator_of(error: ErrorDetails) -> str | None:
    """The member a discriminated union is told apart by, when `error` refuses it: pydantic locates such an error at
    the object holding the member, and names the member in quotes in its context.
    """
    if error["type"] not in {"union_tag_invalid", "union_tag_not_found"}:
        return None
    discriminator: object = error.get("ctx", {}).get("discriminator")
    if not isinstance(discriminator, str) or not (discriminator.startswith("'") and discriminator.endswith("'")):
        return None
    return discriminator.strip("'")


def _keys_in(received: object, location: tuple[int | str, ...], *, is_missing: bool) -> tuple[int | str, ...]:
    """The parts of a pydantic location that are keys of `received`.

    A location also holds the tag of each union arm it went through, which is no key of the payload, so a part that is
    no key where the walk stands is skipped. The last part of a missing member is kept, since it is the key that is not there.
    """
    keys: list[int | str] = []
    current = received
    last_index = len(location) - 1
    for index_part, part in enumerate(location):
        if isinstance(current, dict) and part in current:
            current = cast("dict[int | str, object]", current)[part]
        elif isinstance(current, list) and isinstance(part, int) and 0 <= part < len(cast("list[object]", current)):
            current = cast("list[object]", current)[part]
        elif not (is_missing and index_part == last_index):
            continue
        keys.append(part)
    return tuple(keys)


def _shown_key(key: int | str) -> str:
    """A key as a one-line message may show it: cut when long, every character that does not print escaped."""
    text = str(key)
    if len(text) > _KEY_LIMIT:
        text = f"{text[:_KEY_LIMIT]}…"
    return "".join(char if char.isprintable() else char.encode("unicode_escape", "backslashreplace").decode("ascii") for char in text)


def _shown_path(keys: tuple[int | str, ...]) -> str:
    """The keys as one dotted path, cut at its start when long: its end names the member."""
    path = ".".join(_shown_key(key) for key in keys)
    return path if len(path) <= _PATH_LIMIT else f"…{path[-_PATH_LIMIT:]}"


def describe_refusal(failure: ValidationError, *, received: Any = None, under: str | None = None) -> str:
    """What pydantic refused, a few members at most: `<path>: <kind>`, joined by `; `, then a count of the others.

    Args:
        failure: Pydantic's refusal.
        received: The payload it refused, which tells a location's keys from the tags of the unions it went through.
            Without it, each location is shown as pydantic gives it.
        under: The member the payload is the value of, which starts every path.

    Returns:
        The description, which holds no value of the payload, or an empty string when nothing but the payload itself
        can be named.
    """
    # A dict rather than a list: it keeps the order and finds a repeat at once, however many members a payload was refused for.
    named: dict[str, None] = {}
    for error in failure.errors(include_url=False, include_input=False):
        kind = _kind_of(error["type"])
        location = error["loc"]
        keys = location if received is None else _keys_in(received, location, is_missing=error["type"] == "missing") or location
        discriminator = _discriminator_of(error)
        if discriminator is not None:
            keys = (*keys, discriminator)
        if under is not None:
            keys = (under, *keys)
        description = f"{_shown_path(keys)}: {kind}"
        if keys:
            named[description] = None
    others = len(named) - _NAMED_MEMBERS_LIMIT
    shown = "; ".join(list(named)[:_NAMED_MEMBERS_LIMIT])
    return f"{shown}; and {others} more" if others > 0 else shown
