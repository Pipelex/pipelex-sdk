"""What of a method's tree stays on the caller's machine (`docs/method-trees.md`, "Secret files stay home"): every
file of a tree given as `tree` or `contents` is held to the secret guard (`secret_guard.py`) before anything of the
tree is sent, and one that looks like a secret is left out of the tree sent and named to the caller, with why and
never the matched text.

A file every validation reads, a `.mthds` bundle or the manifest at the root, is not left out: the tree without it
would be another method, so the whole tree is refused.
"""

from __future__ import annotations

from contextlib import contextmanager
from typing import TYPE_CHECKING

from mthds.method_tree.digest import sha256_hex, tree_digest
from mthds.method_tree.exceptions import TreeSourceError
from mthds.method_tree.models import MethodTree, TreeFile

from pipelex_sdk.errors import PipelexRequestError, SecretFileRefusedError
from pipelex_sdk.secret_guard import SecretFinding, secret_finding, secret_findings

if TYPE_CHECKING:
    from collections.abc import Generator, Mapping

    from mthds.method_tree.file_entry import FileEntry

    PreparedFilesBase = dict[str, FileEntry]
else:
    PreparedFilesBase = dict

_BUNDLE_SUFFIX = ".mthds"
_ROOT_MANIFEST = "METHODS.toml"


class PreparedFiles(PreparedFilesBase):
    """The `files` map `prepare_files` and `prepare_files_from_contents` answer: the map to send, and the files of the
    tree that stayed home.
    """

    def __init__(self, files: Mapping[str, FileEntry], *, withheld_files: tuple[SecretFinding, ...] = ()) -> None:
        super().__init__(files)
        self.withheld_files = withheld_files
        """The files left out of the map, since each looks like a secret: its tree path, and why."""


def screen_tree(tree: MethodTree, *, call: str, unsent: str) -> tuple[MethodTree, tuple[SecretFinding, ...]]:
    """`tree`, listed from a directory, without its files that look like secrets, and those files.

    Each file is read and checked against its listing, and its bytes let go before the next is read. What is sent is
    read again and checked against the same hash (`mthds`'s `prepare_files`), so the bytes sent are the bytes
    searched. The digest is that of the files kept. A tree not listed from a directory is answered as given, since it
    has no file to read and `prepare_files` refuses it.

    Raises:
        SecretFileRefusedError: A file every validation reads looks like a secret, or every file does.
        TreeSourceError: A file cannot be read, or changed since the tree was listed.
    """
    if tree.directory is None:
        return tree, ()
    findings: list[SecretFinding] = []
    for tree_file in tree.files:
        finding = secret_finding(tree_file.path, _read_listed_file(tree, tree_file=tree_file))
        if finding is not None:
            findings.append(finding)
    if not findings:
        return tree, ()
    withheld_paths = {finding.path for finding in findings}
    kept = [tree_file for tree_file in tree.files if tree_file.path not in withheld_paths]
    _refuse_unsendable(findings, kept_count=len(kept), call=call, form="tree", unsent=unsent)
    kept_tree = MethodTree(
        files=kept,
        digest=tree_digest(kept),
        directory=tree.directory,
        is_one_file=tree.is_one_file,
        entry=tree.entry,
        excluded_files=tree.excluded_files,
        excluded_directories=tree.excluded_directories,
        raw_paths=tree.raw_paths,
    )
    return kept_tree, tuple(findings)


def screen_contents(contents: Mapping[str, bytes], *, call: str, unsent: str) -> tuple[dict[str, bytes], tuple[SecretFinding, ...]]:
    """`contents` without its files that look like secrets, and those files, in the tree's order whatever the order given:
    by the UTF-8 bytes of their paths.

    Raises:
        SecretFileRefusedError: A file every validation reads looks like a secret, or every file does.
    """
    findings = sorted(secret_findings(contents.items()), key=lambda finding: finding.path.encode("utf-8", "surrogatepass"))
    withheld_paths = {finding.path for finding in findings}
    kept = {tree_path: data for tree_path, data in contents.items() if tree_path not in withheld_paths}
    _refuse_unsendable(findings, kept_count=len(kept), call=call, form="contents", unsent=unsent)
    return kept, tuple(findings)


@contextmanager
def naming_withheld(withheld: tuple[SecretFinding, ...]) -> Generator[None]:
    """Name the files left home on the SDK's error the block raises, since a file left out may be why the call failed."""
    try:
        yield
    except PipelexRequestError as exc:
        if withheld:
            exc.withheld_files = withheld
        raise


def _read_listed_file(tree: MethodTree, *, tree_file: TreeFile) -> bytes:
    """A listed file's bytes, checked against its listing, refused in the words `mthds`'s own preparation uses."""
    try:
        data = tree.file_location(tree_file.path).read_bytes()
    except OSError as exc:
        msg = f"The file {tree_file.path!r} of the tree rooted at {tree.directory} cannot be read: {exc}"
        raise TreeSourceError(msg) from exc
    if len(data) != tree_file.size or sha256_hex(data) != tree_file.sha256:
        msg = f"The file {tree_file.path!r} of the tree rooted at {tree.directory} changed after the tree was listed: list the tree again."
        raise TreeSourceError(msg)
    return data


def _is_read_by_every_validation(tree_path: str) -> bool:
    """Whether every validation reads the file whole: a bundle, or the manifest at the root."""
    return tree_path.endswith(_BUNDLE_SUFFIX) or tree_path == _ROOT_MANIFEST


def _refuse_unsendable(findings: list[SecretFinding], *, kept_count: int, call: str, form: str, unsent: str) -> None:
    """Refuse a tree that cannot be sent without the files found: one every validation reads, or no file left."""
    refusing = [finding for finding in findings if _is_read_by_every_validation(finding.path)]
    if not refusing and (kept_count > 0 or not findings):
        return
    named = ", ".join(f"'{finding.path}' ({finding.reason})" for finding in refusing or findings)
    why: str
    if refusing:
        why = f"the method's tree holds what looks like a secret in {named}, which every validation reads, so the method cannot be sent without it"
    else:
        why = f"every file of the method's tree looks like a secret, {named}"
    msg = f"{call}(): {why}. {unsent[0].upper()}{unsent[1:]}. Move the secret out of the file: a key belongs in the environment, never in a method."
    others = [finding for finding in findings if not _is_read_by_every_validation(finding.path)]
    raise SecretFileRefusedError(msg, form=form, files=(*refusing, *others))
