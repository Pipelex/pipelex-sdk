"""The one wording of what pydantic refused: the path and the kind of each refused member, a few at most, never a value."""

from __future__ import annotations

from typing import Annotated, Any, Literal

import pytest
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from pipelex_sdk._refused_members import describe_refusal

_VALUE = "CONFIDENTIAL"


class _Circle(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["circle"]
    radius: int


class _Square(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["square"]
    side: int


class _Drawing(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = ""
    shapes: list[Annotated[_Circle | _Square, Field(discriminator="kind")]] = []
    sizes: dict[str, int] = {}
    either: int | Literal["auto"] = 0

    @field_validator("title")
    @classmethod
    def _refuse_the_value_by_quoting_it(cls, title: str) -> str:
        if title == _VALUE:
            msg = f"not a title: {title}"
            raise ValueError(msg)
        return title


def _describe(received: Any, *, under: str | None = None, with_received: bool = True) -> str:
    with pytest.raises(ValidationError) as exc_info:
        _Drawing.model_validate(received)
    return describe_refusal(exc_info.value, received=received if with_received else None, under=under)


class TestRefusedMembers:
    @pytest.mark.parametrize(
        ("received", "expected"),
        [
            pytest.param({"novel": _VALUE}, "novel: unknown member", id="unknown-member"),
            pytest.param({"shapes": [{"kind": "circle"}]}, "shapes.0.radius: missing", id="missing-inside-a-union-arm"),
            pytest.param({"shapes": [{"kind": "circle", "radius": _VALUE}]}, "shapes.0.radius: wrong type", id="wrong-type-inside-a-union-arm"),
            pytest.param({"shapes": [{"kind": _VALUE}]}, "shapes.0.kind: unknown value", id="unknown-kind"),
            pytest.param({"shapes": [{"radius": 1}]}, "shapes.0.kind: missing", id="no-kind"),
            pytest.param({"title": _VALUE}, "title: refused", id="a-validator-whose-message-quotes-the-value"),
            pytest.param({"either": _VALUE}, "either: wrong type; either: unknown value", id="every-arm-of-a-plain-union"),
        ],
    )
    def test_names_the_path_and_the_kind_and_no_value(self, received: dict[str, Any], expected: str) -> None:
        assert _describe(received) == expected

    def test_names_a_few_members_and_counts_the_others(self) -> None:
        received = {f"novel_{index_member}": _VALUE for index_member in range(5)}
        assert _describe(received) == "novel_0: unknown member; novel_1: unknown member; novel_2: unknown member; and 2 more"

    def test_starts_every_path_under_the_member_the_payload_is_the_value_of(self) -> None:
        assert _describe({"novel": 1}, under="drawing") == "drawing.novel: unknown member"
        assert _describe([_VALUE], under="drawing") == "drawing: wrong type"

    def test_shows_the_location_as_given_when_the_payload_is_not_at_hand(self) -> None:
        assert _describe({"shapes": [{"kind": "circle"}]}, with_received=False) == "shapes.0.circle.radius: missing"

    def test_says_nothing_when_only_the_payload_itself_is_refused(self) -> None:
        assert _describe([_VALUE]) == ""

    def test_a_key_stays_on_one_short_line(self) -> None:
        described = _describe({"sizes": {"a\nWARNING forged\x1b[31m": _VALUE}})
        assert described == "sizes.a\\nWARNING forged\\x1b[31m: wrong type"

        long_key = "k" * 5_000
        assert _describe({"sizes": {long_key: _VALUE}}) == f"sizes.{'k' * 80}…: wrong type"

    def test_a_long_path_keeps_its_end(self) -> None:
        described = _describe({"novel": 1}, under="u" * 80 + "." + "v" * 300)
        assert described.endswith(".novel: unknown member")
        assert len(described) < 300
