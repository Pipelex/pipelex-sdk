"""Tests for the secret guard: the files it finds and the ones it lets go, held to the case file `@pipelex/sdk`'s suite
runs too, so the two copies of the rule cannot drift apart.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

import pytest

from pipelex_sdk.secret_guard import SecretFinding, secret_findings

_CASES: list[dict[str, Any]] = json.loads((Path(__file__).parent.parent / "fixtures" / "secret-files.json").read_text(encoding="utf-8"))["cases"]


class TestSecretGuard:
    @pytest.mark.parametrize("case", _CASES, ids=[str(case["path"]) for case in _CASES])
    def test_answers_as_the_javascript_guard_does(self, case: dict[str, Any]) -> None:
        """Each shared case's file is found for its reason, or let go when its reason is null."""
        reason = case["reason"]
        expected = [] if reason is None else [SecretFinding(path=case["path"], reason=reason)]
        data = b"".join(base64.b64decode(part) for part in case["parts"])

        assert secret_findings([(case["path"], data)]) == expected

    def test_lists_the_findings_in_the_order_given(self) -> None:
        """Only the files found are listed, in the order they were given."""
        files = [("z/credentials", b""), ("main.mthds", b""), ("a.ppk", b"")]

        assert [finding.path for finding in secret_findings(files)] == ["z/credentials", "a.ppk"]
