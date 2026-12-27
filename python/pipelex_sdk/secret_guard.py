"""The secret guard: before a method's tree is sent, by the client (`tree_screen.py`) or by the `pipelex-sdk`
command, it finds each file whose name is a known secret file's, or whose bytes hold a well-known key format, in
whatever encoding the file is written, so that file never leaves the machine.

The rule is `@pipelex/sdk`'s, `js/src/secret-guard.ts`, which says why each part is written as it is; the two copies
change together, held to the same answers by the case file both suites run (`tests/fixtures/secret-files.json`). It
is a tripwire for the well-known shapes, never a promise that a tree holds no secret: a password in prose, a scanned
contract or a payslip goes through it.

A finding names the file and what matched, and **never the matched text**, since a finding is shown to a person or to
a model and may be logged.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Iterable


@dataclass(frozen=True)
class SecretFinding:
    """One file the guard finds, and why, in words that quote nothing of the file."""

    path: str
    """The file's path as it was given, its tree path for a file of a method's tree."""

    reason: str
    """What it is, or what it holds: `it holds a private key block (PEM)`."""


@dataclass(frozen=True)
class _SecretName:
    """A secret file's name, matched on the last segment of a path, ignoring case.

    `unless_zip` lets a file of that name go when its bytes are a zip archive's.
    """

    pattern: re.Pattern[str]
    reason: str
    unless_zip: bool = False


@dataclass(frozen=True)
class _KeyFormat:
    """A well-known key format: every match of `pattern` starts with one of `prefixes`, which are looked for first,
    since finding a plain text is many times faster than searching a large file for a pattern.
    """

    prefixes: tuple[bytes, ...]
    pattern: re.Pattern[bytes]
    reason: str


_ZIP_HEADER = b"PK\x03\x04"


def _name(pattern: str) -> re.Pattern[str]:
    # ASCII, so that ignoring case folds no other letter onto an ASCII one, as JavaScript's `i` folds none.
    return re.compile(pattern, re.IGNORECASE | re.ASCII)


_SECRET_NAMES: tuple[_SecretName, ...] = (
    _SecretName(_name(r"\.key\Z"), "a key file (.key), and is no zip archive as a Keynote deck is", unless_zip=True),
    _SecretName(_name(r"\.(?:p12|pfx|jks|keystore)\Z"), "a certificate or key store"),
    _SecretName(_name(r"\.ppk\Z"), "a PuTTY private key"),
    _SecretName(_name(r"\.kdbx\Z"), "a KeePass password database"),
    _SecretName(_name(r"\Aid_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?\Z"), "an SSH key under its default name"),
    _SecretName(_name(r"\Acredentials(?:\.json)?\Z"), "a credentials file"),
    _SecretName(_name(r"\Aclient_secret.*\.json\Z"), "an OAuth client secret export"),
    _SecretName(_name(r"\A\.env(?:\.|(?:rc)?\Z)"), "an environment file (.env)"),
)

_KEY_FORMATS: tuple[_KeyFormat, ...] = (
    _KeyFormat(
        (b"-----BEGIN ",),
        re.compile(
            rb"-----BEGIN (?:[A-Z0-9]{1,32} ){0,8}PRIVATE KEY(?: BLOCK)?-----(?:[ \t]*|[\s\S]{0,200}?(?:\n|\\n)[ \t]*)[A-Za-z0-9+/]{40}",
        ),
        "a private key block (PEM)",
    ),
    _KeyFormat((b"AKIA", b"ASIA"), re.compile(rb"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), "an AWS access key id"),
    _KeyFormat((b"ghp_", b"gho_", b"ghu_", b"ghs_", b"ghr_"), re.compile(rb"\bgh[pousr]_[A-Za-z0-9]{36,1024}\b"), "a GitHub token"),
    _KeyFormat((b"github_pat_",), re.compile(rb"\bgithub_pat_[A-Za-z0-9_]{22}"), "a GitHub fine-grained token"),
    _KeyFormat((b"glpat-",), re.compile(rb"\bglpat-[A-Za-z0-9_-]{20}"), "a GitLab token"),
    _KeyFormat((b"xox",), re.compile(rb"\bxox[abprs]-[A-Za-z0-9-]{10}"), "a Slack token"),
    _KeyFormat((b"sk_live_", b"rk_live_"), re.compile(rb"\b(?:sk|rk)_live_[A-Za-z0-9]{16}"), "a Stripe live key"),
    _KeyFormat((b"AIza",), re.compile(rb"\bAIza[0-9A-Za-z_-]{35}"), "a Google API key"),
    _KeyFormat((b"sk-ant-",), re.compile(rb"\bsk-ant-[A-Za-z0-9_-]{20}"), "an Anthropic API key"),
    _KeyFormat((b"sk-",), re.compile(rb"\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20}"), "an OpenAI API key"),
    _KeyFormat((b"sk-",), re.compile(rb"\bsk-[A-Za-z0-9]{32,1024}\b"), "an OpenAI-style secret key"),
    _KeyFormat((b"hf_",), re.compile(rb"\bhf_[A-Za-z0-9]{30,1024}\b"), "a Hugging Face token"),
    _KeyFormat((b"npm_",), re.compile(rb"\bnpm_[A-Za-z0-9]{36}\b"), "an npm token"),
    _KeyFormat((b"plx_sk_",), re.compile(rb"\bplx_sk_[A-Za-z0-9_-]{16}"), "a Pipelex API key"),
)


def secret_finding(path: str, data: bytes) -> SecretFinding | None:
    """What the guard finds in one file, its `path` and its bytes, or `None` when it lets the file go.

    A file whose name is a secret file's is found on the name alone, a zip archive named `.key` aside; every other
    file, text in any encoding or binary, is searched for every key format in the texts `_searchable_texts` reads.
    """
    name = path.rsplit("/", maxsplit=1)[-1]
    for secret_name in _SECRET_NAMES:
        if secret_name.pattern.search(name) and not (secret_name.unless_zip and data.startswith(_ZIP_HEADER)):
            return SecretFinding(path=path, reason=f"it is named like {secret_name.reason}")
    texts = _searchable_texts(data)
    held = [key_format.reason for key_format in _KEY_FORMATS if any(_holds(text, key_format) for text in texts)]
    if not held:
        return None
    return SecretFinding(path=path, reason=f"it holds {' and '.join(held)}")


def secret_findings(files: Iterable[tuple[str, bytes]]) -> list[SecretFinding]:
    """The files the guard finds among `files`, each a path and its bytes, in the order given."""
    findings: list[SecretFinding] = []
    for path, data in files:
        finding = secret_finding(path, data)
        if finding is not None:
            findings.append(finding)
    return findings


def _searchable_texts(data: bytes) -> list[bytes]:
    """The texts a file's bytes are searched in.

    Every key format is ASCII, so the bytes are searched as they are whatever the file's encoding: UTF-8, Latin-1,
    or a binary file with a key inside it. A file holding NUL bytes is searched once more with them removed, which is
    how an ASCII key reads in UTF-16, with or without its byte order mark, and in UTF-32.
    """
    return [data, data.replace(b"\0", b"")] if b"\0" in data else [data]


def _holds(text: bytes, key_format: _KeyFormat) -> bool:
    return any(_matches_after(text, prefix=prefix, pattern=key_format.pattern) for prefix in key_format.prefixes)


def _matches_after(text: bytes, *, prefix: bytes, pattern: re.Pattern[bytes]) -> bool:
    """Whether `pattern` matches at one of the places `prefix` stands; its word boundary reads the byte before that place."""
    position = text.find(prefix)
    while position != -1:
        if pattern.match(text, position):
            return True
        position = text.find(prefix, position + 1)
    return False
