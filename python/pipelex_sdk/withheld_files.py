"""The files of a method's tree the client left home, as a call's answer names them (`docs/method-trees.md`,
"Secret files stay home").
"""

from __future__ import annotations

from typing import TypeVar

from pydantic import BaseModel, PrivateAttr

from pipelex_sdk.secret_guard import SecretFinding


class NamesWithheldFiles(BaseModel):
    """An answer of a call that sends a method's tree, naming the files of the tree that stayed home.

    The names are the client's, never the API's, so they are no field of the answer: `model_dump` leaves them out,
    and a member of the same name an API answered stays in `model_extra`.
    """

    _withheld_files: tuple[SecretFinding, ...] = PrivateAttr(default=())

    @property
    def withheld_files(self) -> tuple[SecretFinding, ...]:
        """The files of the method's tree the client did not send, since each looks like a secret, in the tree's
        order: its tree path, and why, in words that quote nothing of the file. Empty when every file was sent.
        """
        return self._withheld_files

    def set_withheld_files(self, withheld: tuple[SecretFinding, ...]) -> None:
        """Name the files the call that answered this left home; the client's own, for its answers."""
        self._withheld_files = withheld


AnswerT = TypeVar("AnswerT", bound=NamesWithheldFiles)


def name_withheld(answer: AnswerT, withheld: tuple[SecretFinding, ...]) -> AnswerT:
    """`answer`, naming the files left home, if any; an answer already naming some keeps them when there is none."""
    if withheld:
        answer.set_withheld_files(withheld)
    return answer
