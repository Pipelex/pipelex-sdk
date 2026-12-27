"""Pipelex-product wire models — the snake_case JSON shapes the hosted-product routes speak.

These mirror `pipelex-sdk-js/src/product-models.ts`. They are the management surface
the hosted product (`/v1/me`, `/v1/methods` and its examples, `/v1/method-templates`, `/v1/organizations`, `/v1/branding`, `/v1/billing/*`,
`/v1/pipelex-api-keys`, `/v1/onboarding/submit`,
`/v1/resolve-storage-url`, `/v1/upload/grant`, `/v1/files`, `/v1/runs`) drives.

The wire is snake_case. Each model holds only the fields the product actually
consumes — not a speculative mirror of every server field. Response models are
extension-open (`extra="allow"`): an unknown server field is preserved, not
rejected — the SDK never has to ship just to read a newly-added field. Input
models name exactly what the routes accept.

These are Pipelex-branded (the hosted product surface), so they live in this SDK,
not in `mthds`. `RunHistoryItem.status` and `PipelineRun.status` reuse the run-lifecycle `RunStatus`.

A saved method has a draft and published versions. Its DRAFT is a tree of files, the MTHDS
standard's method tree, which the platform holds in the organization's blob store and the method
names by digest (`draft_digest`), with the editor's form inputs (`input_data`); it is written freely
by `write_draft` and never validated on write. A VERSION is an immutable copy of the draft, numbered
from 1 and never reused, written only by `publish_method` and only when the draft validates and runs.
A read of a method or of a version lists its tree's files, each with a short-lived link to its bytes
(`SavedMethodFile`). A bare `method_id` runs
the latest published version, `mt_…@<n>` a fixed version and `mt_…@draft` the draft; the
method routes themselves take a bare id (`pipelex_sdk.method_selector.parse_method_selector`
strips a suffix).
"""

from __future__ import annotations

from enum import StrEnum
from pathlib import Path
from typing import Annotated, Any, Literal, Self, TypeAlias, cast

from mthds.method_tree.file_entry import FileEntry
from mthds.method_tree.models import MethodTree
from pydantic import (
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    Tag,
    TypeAdapter,
    ValidationInfo,
    WrapValidator,
    field_validator,
    model_validator,
)

from pipelex_sdk._pydantic_utils import empty_list_factory_of, false_when_it_does_not_fit, none_when_it_does_not_fit
from pipelex_sdk.answer_reading import LenientProblem
from pipelex_sdk.runs import RunStatus
from pipelex_sdk.validation_models import PipelexValidationResult
from pipelex_sdk.withheld_files import NamesWithheldFiles

# ── User profile (`/v1/me`) ─────────────────────────────────────────────


class UserProfile(BaseModel):
    """The authenticated user's profile — `GET /v1/me`."""

    model_config = ConfigDict(extra="allow")

    email: str
    user_id: str
    full_name: str
    #: ISO timestamp the user completed onboarding; absent/None until they do.
    onboarding_completed_at: str | None = None


# ── Methods catalog (`/v1/methods`) ──────────────────────────────────────


class MethodDeletionState(StrEnum):
    """Where a method is in the erasure cascade; absent on a normal method."""

    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    FAILED = "failed"


class SavedMethodFile(BaseModel):
    """One file of a saved method's tree, as `get_method` and `get_method_version` serve it.

    The platform holds a saved tree's files in the organization's blob store, and a read lists them,
    in tree path order, each with a short-lived link to its bytes. A client holding a file whose
    `sha256` matches already holds those bytes, and `PipelexAPIClient.write_method_tree` brings the
    whole tree back to disk.
    """

    model_config = ConfigDict(extra="allow")

    path: str
    """The file's tree path, relative to the method's root, `/`-separated."""

    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    """The SHA-256 of the file's bytes, 64 lowercase hexadecimal characters; a listing naming anything else is an answer the SDK cannot read."""

    size: int = Field(ge=0)
    """The file's length in bytes."""

    url: str = Field(repr=False)
    """A presigned `GET` of the file's bytes, valid until `expires_at`. It is a bearer credential: it
    needs no API key, and anyone holding it can read the file until it expires, so it is never logged,
    and a file's `repr` leaves it out."""

    expires_at: str
    """When `url` stops working, an ISO-8601 UTC instant about fifteen minutes after the read. Read the
    method again for fresh links."""


class MethodVisibility(StrEnum):
    """Who may see a method — `MethodData.visibility`.

    - `INTERNAL`: the members of the organization that holds it, every method's default.
    - `PUBLIC`: every organization, which reads, runs and copies its published versions.

    Only an admin of the platform sets it; no route of this client writes it. Read open, as
    `MethodData.visibility` types it: a value a later platform adds arrives as its raw string rather
    than failing the read.
    """

    INTERNAL = "internal"
    PUBLIC = "public"


class MethodThumbnail(BaseModel):
    """One image directly under a method tree's `thumbnails/` folder, as the publish that recorded it on a version measured it.

    Its aspect ratio is never declared: read it from `width` and `height`, and draw the thumbnail
    closest to the shape you draw. A version records only the valid ones (a PNG, JPEG or WebP of
    at least 800 by 400 pixels), so an image the platform refused is simply absent.
    """

    model_config = ConfigDict(extra="allow")

    path: str
    """The image's tree path, `thumbnails/` and its file name."""

    media_type: str
    """The media type sniffed from its bytes: `image/png`, `image/jpeg` or `image/webp`."""

    width: StrictInt
    """Its width in pixels, as a browser draws it."""

    height: StrictInt
    """Its height in pixels, as a browser draws it."""

    sha256: str
    """The SHA-256 of its bytes, 64 lowercase hexadecimal characters: its hash in the tree."""


class MethodVersionSummary(BaseModel):
    """One published version without its files.

    What `list_method_versions` lists, what a method read carries as `latest_published`, and
    what a publish answers as `version`. Read from another organization's public method, it carries
    no `published_by`, since the publisher's user id does not cross organizations, and no `note`.
    """

    model_config = ConfigDict(extra="allow")

    version: StrictInt
    """The version number, from 1, never reused and never renumbered. Read strictly: a boolean, a
    numeric string or a float is never coerced into a version number."""

    tree_digest: str | None = None
    """The digest of the version's method tree, `sha256:` and 64 lowercase hexadecimal characters: the
    SHA-256 of the tree's listing, the same function as the method's `draft_digest`, so equal digests
    mean the same files. `None` for a version stored before methods were trees and not yet rewritten as
    one, which the platform can neither serve nor run."""

    crate_fingerprint: str | None = None
    """The runner's `crate.fingerprint` for the bundle (`POST /v1/resolve`), which covers its
    meaning rather than its bytes. `None` when the runner validated the bundle but could not
    resolve it in memory, as for a bundle that depends on another method by address."""

    runner_version: str | None = None
    """The version of the runner that validated the bundle and computed the fingerprint."""

    description: str | None = None
    """The method's description at publish time, as the draft held it (see `MethodData.description`)."""

    categories: list[str] = Field(default_factory=list)
    """The method's categories at publish time, as its manifest declared them (see `MethodData.categories`);
    empty from a platform that predates them."""

    thumbnails: list[MethodThumbnail] = Field(default_factory=empty_list_factory_of(MethodThumbnail))
    """The valid images directly under the version's `thumbnails/` folder, in tree path order, as the
    publish measured them; empty when the version records none, and from a platform that predates them."""

    published_at: str
    """ISO-8601 UTC instant of the publish."""

    published_by: str | None = None
    """The publisher's canonical user id, or `system:publish-initial` for a version the one-time
    migration wrote for a method saved before versions existed. `None` when another organization reads
    a public method."""

    note: str | None = None
    """Where the version came from when the platform published it itself, such as "Copied from the
    template Invoices" on version 1 of a copy made from a template. `None` on a version a person
    published, when another organization reads a public method, and from a platform that predates it."""


class MethodVersion(MethodVersionSummary):
    """One published version with its files — `get_method_version`.

    It carries no `name`, which belongs to the method and changes without a publish, and no
    `input_data`, which is the editor's form state and not part of what a caller runs. Read from
    another organization's public method, it carries no `published_by` and no `note`, and its files are
    linked in the organization that holds it.
    """

    method_id: str

    files: list[SavedMethodFile]
    """The version's tree, one file per entry in tree path order, each with a link to its bytes.
    `PipelexAPIClient.write_method_tree` writes it to disk."""


class MethodVersionPage(BaseModel):
    """One page of a method's published versions, newest first, without their files — `{items, next_cursor}`.

    Same opaque-cursor contract as `MethodPage`: pass `next_cursor` straight back, and a `None`
    means the last page. Versions are read whole on the server, so a page may be short while
    `next_cursor` is set. A method never published answers an empty page.
    """

    model_config = ConfigDict(extra="allow")

    items: list[MethodVersionSummary]
    next_cursor: str | None


class MethodCopiedFrom(BaseModel):
    """The method a copy was made from, as it stood at the copy — `MethodData.copied_from`.

    Opaque ids only, never a name: the original may have changed or been erased since, and its organization
    may be one the reader does not belong to, so nothing here is a link the reader can follow unless they
    belong to that organization.
    """

    model_config = ConfigDict(extra="allow")

    org_id: str
    """The canonical id of the organization that holds the original."""

    method_id: str
    """The original's method id."""

    draft_digest: str | None = None
    """The digest of the original's draft the copy took; `None` for an empty draft, and for a copy of another
    organization's public method, which takes a published version rather than the draft."""

    version: StrictInt | None = None
    """The published version the copy took, on a copy of another organization's public method; `None` on a copy
    of a draft."""


class MethodData(NamesWithheldFiles):
    """One saved method — `create_method`, `write_draft`, `rename_method`, and the `method` of every
    publish outcome. `get_method` answers a `MethodDetail` for the caller's own method, which adds the
    draft's files, or a `PublicMethodDetail` for another organization's public one.

    Its draft is a tree of files, named here by its digest alone (`draft_digest`), with the form
    inputs (`input_data`); the latest published version is summarized in `latest_published`. The
    publish state a client shows is derived, never stored: never published (`latest_version` is
    `None`), published with the draft unchanged (`draft_digest` is not `None` and equals
    `latest_published.tree_digest`), or published with the draft ahead.
    """

    model_config = ConfigDict(extra="allow")

    method_id: str
    name: str
    org_id: str
    created_by_user_id: str
    description: str | None = None
    """The draft's description, which the platform reads from its files on every draft write: the
    `description` of its `METHODS.toml` manifest, else the top-level `description` of its primary
    bundle, else its main pipe's, a blank one counting as none at each step."""

    categories: list[str] = Field(default_factory=list)
    """The draft's categories, read from its manifest's `categories` under `[package]`: each well-formed slug, such
    as `human-resources`, once, in its declared order, whether or not it is on the catalog's list; empty for a
    draft with no manifest or none well-formed, and from a platform that predates them. The catalog shows a
    template under those on its list alone, which `list_method_categories` reads, each category with its labels."""

    deletion_state: MethodDeletionState | None = None
    #: The editor's form inputs, saved with the draft and outside its digest.
    input_data: dict[str, Any] | None = None
    #: Legacy persisted output spec; optional.
    pipe_output: dict[str, Any] | None = None

    created_at: str
    updated_at: str
    """**The draft's token.** It moves on every draft write and on nothing else: creation sets it,
    and neither a rename nor a publish moves it. Echo it verbatim — the platform compares the
    strings — as `expected_updated_at` on the next `write_draft`, or as `expected_draft_updated_at`
    on `publish_method`, so neither ever overwrites or publishes a draft the caller has not seen."""

    draft_digest: str | None = None
    """The digest of the draft's method tree, `sha256:` and 64 lowercase hexadecimal characters: the
    SHA-256 of the tree's listing. `None` for an empty draft. `input_data` is outside it, so saving
    only the form inputs moves the token and leaves the digest as it was."""

    latest_version: StrictInt | None = None
    """The number of the latest published version; `None` when the method was never published. Read
    strictly, as `MethodVersionSummary.version` is."""

    latest_published: MethodVersionSummary | None = None
    """The latest published version's summary; `None` when the method was never published."""

    copied_from: MethodCopiedFrom | None = None
    """The method this one was copied from, on a method `copy_method` made; `None` on a method created afresh,
    and from a platform that predates copies. Written once, when the copy is made, and never rewritten. The
    list rows (`MethodSummary`) do not carry it."""

    visibility: Annotated[MethodVisibility | str, Field(union_mode="left_to_right")] = MethodVisibility.INTERNAL
    """Who may see the method: `internal`, the members of the organization that holds it, or `public`, every
    organization, which reads, runs and copies its published versions (see `MethodVisibility`). `internal`
    from a platform that predates it, and a value a later platform adds keeps its raw string. The list rows
    (`MethodSummary`) do not carry it."""

    layouts_off: list[str] = Field(default_factory=list)
    """The ids of the catalogs whose layouts a builder switched off, which no host draws: it draws the plain page
    instead, and the layouts are kept. Written whole by `set_method_layouts_off`, it acts at once and holds across every
    publish. Empty from a platform that predates it. The list rows (`MethodSummary`) do not carry it."""


class MethodDetail(MethodData):
    """One saved method of the caller's organization with its draft's files — what `get_method` answers for one of the caller's own methods."""

    files: list[SavedMethodFile]
    """The draft's tree, the one `draft_digest` names, one file per entry in tree path order, each with
    a link to its bytes; an empty list for an empty draft. `PipelexAPIClient.write_method_tree` writes it
    to disk."""


class PublicMethodDetail(BaseModel):
    """Another organization's public method, as a reader outside that organization sees it — what `get_method` answers for it.

    It is the latest published version, never the draft: `description` and `categories` are that
    version's, and `files` is its tree, linked in the organization that holds it, which
    `PipelexAPIClient.write_method_tree` writes as it writes any listing. It carries nothing of the
    draft and nothing of the owner's people: no `updated_at` (the draft's token), `draft_digest`,
    `input_data`, `pipe_output`, `created_by_user_id`, `copied_from` or `deletion_state`, and its
    `latest_published` no `published_by` or `note`. Every write of it is the owner's alone: from another
    organization a write answers `404` `pipelex.catalog.not_found`, while `copy_method` copies it and the
    run routes run it by its bare id or `mt_…@<n>`, never `@draft`.
    """

    model_config = ConfigDict(extra="allow")

    method_id: str
    org_id: str
    """The canonical id of the organization that holds the method."""

    name: str
    description: str | None = None
    """The latest published version's description."""

    categories: list[str] = Field(default_factory=list)
    """The latest published version's categories, as its manifest declared them."""

    created_at: str
    latest_version: StrictInt
    """The number of the latest published version, the one a reader reads, runs and copies. Read strictly, as
    `MethodVersionSummary.version` is."""

    latest_published: MethodVersionSummary
    """The latest published version's summary, without its publisher."""

    visibility: Annotated[MethodVisibility | str, Field(union_mode="left_to_right")]
    """`public`: another organization reads a method only while it is public."""

    layouts_off: list[str] = Field(default_factory=list)
    """The ids of the catalogs whose layouts no host draws, as on `MethodData.layouts_off`: a reader of the method
    draws the plain page for those. Empty from a platform that predates it."""

    files: list[SavedMethodFile]
    """The latest published version's tree, one file per entry in tree path order, each with a link to its bytes."""


#: The members only the owner's read of a method carries, never another organization's.
_OWNER_ONLY_METHOD_MEMBERS: frozenset[str] = frozenset(
    {"draft_digest", "created_by_user_id", "input_data", "pipe_output", "copied_from", "deletion_state"}
)


def read_method(value: Any) -> MethodDetail | PublicMethodDetail:
    """Read the answer of `get_method`: the caller's own method whole, or another organization's public method in its narrower shape.

    The owner's read carries the draft's token, `updated_at`, and members another organization never
    reads (`draft_digest`, `created_by_user_id`, `input_data`, `pipe_output`, `copied_from`,
    `deletion_state`). An answer carrying any of them is the owner's, so one that lost its token is
    refused as a `MethodDetail` missing `updated_at` rather than passed off as a public read; only an
    answer carrying none of them is read as a `PublicMethodDetail`. Each is validated as its own model,
    so a refusal names its fields as that model's (`("files", 1, "sha256")`), and an answer that is no
    object is refused as `MethodDetail` refuses one.

    Raises:
        ValidationError: The answer is neither shape.
    """
    if isinstance(value, dict) and "updated_at" not in value and _OWNER_ONLY_METHOD_MEMBERS.isdisjoint(cast("dict[str, Any]", value)):
        return PublicMethodDetail.model_validate(value)
    return MethodDetail.model_validate(value)


class MethodWriteInput(BaseModel):
    """The create payload — `create_method`, `POST /v1/methods`.

    A new method holds its tree as its draft and has no version yet. Its draft is then written with
    `write_draft` (`MethodDraftInput`) and its name changed with `rename_method`.

    The tree is given in one of three forms, or in none for an empty draft, and the client refuses two
    together before anything is sent:

    - `files`, the MTHDS standard's map of file entries, the same `files` a run takes, sent as given,
      its inline entries by hash once they pass 256 KiB;
    - `tree`, a tree listed from a directory (`PipelexAPIClient.list_method_tree`), or the `Path` of
      a directory or of a `.mthds` file, which the client lists the same way, or
    - `contents`, each file's bytes or text by tree path,

    the last two sent inline when the tree is small and by hash otherwise, after uploading the files
    the platform lacks (`mthds`'s `prepare_files`). Closed: the retired `mthds` and `python` fields are
    refused rather than dropped.
    """

    model_config = ConfigDict(extra="forbid")

    name: str
    files: dict[str, FileEntry] | None = None
    tree: MethodTree | Path | None = None
    contents: dict[str, bytes | str] | None = None
    input_data: dict[str, Any] | None = None


class MethodDraftInput(BaseModel):
    """The draft write — `write_draft`, `PUT /v1/methods/{id}/draft`.

    It never validates: a draft may be invalid, and an autosave of work in progress often is. The
    write replaces the draft's whole tree, given in exactly one of the forms `MethodWriteInput`
    takes: `files` (where an explicit `None` empties the draft), `tree` or `contents`. Closed: the
    retired `mthds` and `python` fields are refused rather than dropped.
    """

    model_config = ConfigDict(extra="forbid")

    files: dict[str, FileEntry] | None = None
    """The draft's tree as a map of file entries, sent as given, its inline entries by hash once they pass 256 KiB.
    Set to `None`, the draft is emptied."""

    tree: MethodTree | Path | None = None
    """The draft's tree, listed from a directory, or the `Path` of a directory or of a `.mthds` file, which the client lists."""

    contents: dict[str, bytes | str] | None = None
    """The draft's files, each one's bytes or text by tree path."""

    input_data: dict[str, Any] | None = None
    """The editor's form inputs. Left unset, the stored inputs are **kept**; set to `None`, they
    are **cleared**; any other value **replaces** them."""

    expected_updated_at: str | None = None
    """The draft token the caller last saw — the `updated_at` of the method it last read or wrote,
    echoed verbatim. With it the write is a compare-and-swap: a draft that moved since is refused
    with a `409` whose `code` is `pipelex.catalog.update_conflict`, and nothing is written. Unset or `None`,
    the write is last-writer-wins."""


class MethodPublishOutcome(StrEnum):
    """What a publish did with the draft — the discriminant of `MethodPublishResult`."""

    PUBLISHED = "published"
    UNCHANGED = "unchanged"
    REFUSED = "refused"


class MethodPublishRefusalReason(StrEnum):
    """Why a draft was not published.

    `THUMBNAIL_MISSING`, `THUMBNAIL_INVALID`, `STORAGE_REFERENCE` and `SHOWCASE_MISSING` refuse only a public
    method's publish, so that the card of a template never loses its picture, every organization can run what it
    reads, and a template never appears with nothing to show.
    """

    INVALID = "invalid"
    """The draft does not validate."""

    NOT_RUNNABLE = "not_runnable"
    """The draft validates with pending signatures: valid, but it does not run yet."""

    THUMBNAIL_MISSING = "thumbnail_missing"
    """The method is public, and the draft's tree holds no file directly under `thumbnails/`, or none was read in time."""

    THUMBNAIL_INVALID = "thumbnail_invalid"
    """The method is public, and no file directly under the draft's `thumbnails/` is a valid thumbnail (a PNG, JPEG or
    WebP of at least 800 by 400 pixels)."""

    STORAGE_REFERENCE = "storage_reference"
    """The method is public, and a `.mthds` file of the draft names a `pipelex-storage://` file, which other
    organizations cannot read."""

    SHOWCASE_MISSING = "showcase_missing"
    """The method is public, and the draft's tree holds no showcase for other organizations to look at. Reserved: the
    platform states it and does not raise it yet."""


class MethodPublished(BaseModel):
    """A publish that wrote a new version; `version` is its summary."""

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodPublishOutcome.PUBLISHED]
    version: MethodVersionSummary
    method: MethodData


class MethodPublishUnchanged(BaseModel):
    """A publish with nothing to publish: the draft's digest equals the latest version's, so no runner was asked.

    `version` is that existing latest version. Also the answer to the loser of two concurrent
    publishes of the same draft.
    """

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodPublishOutcome.UNCHANGED]
    version: MethodVersionSummary
    method: MethodData


class MethodPublishRefused(BaseModel):
    """A publish the draft's content refused: nothing was published.

    `message` says why, for a person — for `not_runnable`, that the draft "is valid but does not run
    yet", and for the thumbnail refusals, what the image must be — and `validation` is the runner's
    `POST /v1/validate` answer for the draft, read member by member as `validate` reads it
    (`pipelex_sdk.problem_items.ProblemItems`): an invalid arm whose `errors`, problem items, say what to
    fix, or, for `not_runnable` and the refusals of a public method, the valid arm. An entry that names no
    fault is left out, and a member the standard declares is kept only when it is well-formed.
    """

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodPublishOutcome.REFUSED]

    reason: Annotated[MethodPublishRefusalReason | str, Field(union_mode="left_to_right")]
    """Why: the `MethodPublishRefusalReason` member when this SDK knows the reason, its raw string for one a later
    platform adds. A refusal is a verdict whatever its reason, so show its `message` when the reason is one you do
    not handle."""

    message: str
    validation: PipelexValidationResult
    method: MethodData


MethodPublishResult: TypeAlias = Annotated[
    MethodPublished | MethodPublishUnchanged | MethodPublishRefused,
    Field(discriminator="outcome"),
]
"""The answer of `publish_method`, a `200` discriminated on `outcome`, because each arm is a verdict
about the draft's content. Branch on `outcome` (`match result:` over its classes), never on
the status: a stale token, a method being deleted, a draft with no `.mthds` file or an unreachable
runner raise `ApiResponseError` instead, since they produce no verdict about the content."""

MethodPublishResultAdapter: TypeAdapter[MethodPublishResult] = TypeAdapter(MethodPublishResult)  # pylint: disable=invalid-name
"""The single parse path for a publish answer — built once at import (TypeAdapter construction is expensive)."""


class MethodSummary(BaseModel):
    """One row of the paged method index — `GET /v1/methods`.

    Deliberately **not** a `MethodData`: no `updated_at`, because the index projection orders
    by the immutable `created_at`, and no files, which `get_method` lists. A method mid-deletion
    still appears here — so a UI can render "Deleting…" — while `get_method` refuses it with a `409`.

    The row carries the method's publish state, so a list tells its methods apart without
    reading each one: never published (`latest_version` is `None`), published with the draft
    unchanged (`draft_digest` is not `None` and equals `latest_published.tree_digest`), or
    published with the draft ahead. The three fields read as `None` from a platform that does not
    serve them.

    It also names who created the method (`created_by_user_id`), so a list can show each row's author
    from the organization's members; `None` from a platform that does not serve it.
    """

    model_config = ConfigDict(extra="allow")

    method_id: str
    name: str
    description: str | None = None
    created_at: str
    created_by_user_id: str | None = None
    """The canonical user id of the member who created the method; `None` from an older platform."""

    deletion_state: MethodDeletionState | None = None

    latest_version: StrictInt | None = None
    """The number of the latest published version; `None` when the method was never published. Read
    strictly, as `MethodVersionSummary.version` is."""

    latest_published: MethodVersionSummary | None = None
    """The latest published version's summary; `None` when the method was never published."""

    draft_digest: str | None = None
    """The digest of the draft's method tree, as on `MethodData.draft_digest`; `None` for an empty
    draft. Compare it with `latest_published.tree_digest` only when both are strings."""


class MethodPage(BaseModel):
    """One page of the method index — `{items, next_cursor}`.

    The cursor is opaque: pass it straight back as `cursor` to get the next page, and treat
    a `None` as the last page. There is no total by design — counting a catalog costs a full
    scan, and no caller needs one. `next_cursor` is required, as on every page model: the platform
    always sends it, so a page without it is an answer the SDK cannot read, never the last page,
    which would end an iterator early without a word.

    Under `q` or `published` a page can hold fewer rows than `limit`, or none, and still carry a
    `next_cursor`: the filters run after the index read, so an empty page is not the end of the
    list, and only a `None` cursor is. `iterate_methods` keeps following the cursor through such
    a page.
    """

    model_config = ConfigDict(extra="allow")

    items: list[MethodSummary]
    next_cursor: str | None


# ── The template catalog (`/v1/method-templates`, `/v1/method-categories`) ─
#
# A template is a public method held by the organization the deployment names as its templates
# organization, with a published version. Every organization reads the same catalog: the templates a
# named ordering lists lead, in its order, and the others follow by name. A template reads, runs and
# copies by its `method_id` as any public method does. The catalog's categories are a list an admin of
# the platform keeps, in its order, each with its labels in the languages it has been given; a template
# shows under the categories its manifest declares that are on the list.


class MethodCategory(BaseModel):
    """One category of the catalog's list: the slug a manifest declares, and the labels a person reads."""

    model_config = ConfigDict(extra="allow")

    slug: str
    """The stable slug, such as `human-resources`, which a method's `categories` hold."""

    label: str
    """The English label, such as `Human resources`: what a client that does not translate shows, and what one
    that does falls back on for a language `labels` lacks."""

    labels: dict[str, str]
    """The label in each language the platform holds one for, by language tag, such as
    `{"en": "Human resources", "fr": "Ressources humaines"}`; `labels["en"]` equals `label`. A category stored
    before the platform spoke a language lacks a label in it, so read `labels.get(locale, label)`."""


class MethodTemplateThumbnail(MethodThumbnail):
    """One thumbnail of a template's latest published version, with a link to its bytes."""

    url: str = Field(repr=False)
    """A presigned `GET` of the image's bytes, valid until `expires_at`, which a browser loads with no
    credential. It is a bearer credential until it expires, so it is never logged, and a thumbnail's
    `repr` leaves it out."""

    expires_at: str
    """When `url` stops working, an ISO-8601 UTC instant about fifteen minutes after the read."""


class MethodTemplate(BaseModel):
    """One card of the template catalog: a template as its latest published version shows it."""

    model_config = ConfigDict(extra="allow")

    method_id: str
    """The template's catalog id, which `get_method`, the run routes and `copy_method` take."""

    name: str
    """The method's name."""

    description: str | None = None
    """The latest published version's description; `None` when it has none."""

    latest_version: StrictInt
    """The number of the latest published version, the one a reader reads, runs and copies."""

    categories: list[str]
    """The latest published version's categories, as slugs of the catalog's list."""

    organization_name: str
    """The display name of the organization that holds the template."""

    thumbnails: list[MethodTemplateThumbnail]
    """The latest published version's thumbnails, each with its size and a link; draw the one whose `width` and
    `height` come closest to the shape you draw."""


class MethodTemplatePage(BaseModel):
    """One page of the template catalog, in the order served, kept to the category asked for — `list_method_templates`.

    `next_cursor` is opaque: pass it back as `cursor` with the same `ordering` and `category`, which the cursor
    does not hold, and treat a `None` as the last page. A page resumes after the last template the page before
    served, wherever the catalog now places it, so a template added or removed elsewhere between two pages
    neither repeats nor skips the ones around that point. `ordering` and `categories` describe the whole catalog
    on every page. Every field is required, as on every page model: the platform always sends them.
    """

    model_config = ConfigDict(extra="allow")

    items: list[MethodTemplate]
    """The page's templates: those the ordering lists first, in its order, then the others by name."""

    next_cursor: str | None

    ordering: str | None
    """The name of the ordering served; `None` when there is none, the templates then listed by name."""

    categories: list[MethodCategory]
    """Every category at least one template shows, whatever the filter, in the catalog's order, each with its
    labels: the tabs a client draws, none of them ever empty."""


class MethodCategoryList(BaseModel):
    """The catalog's whole list of categories — `list_method_categories`: every category on it, in the catalog's
    order, each with its labels, whether or not a template shows it.
    """

    model_config = ConfigDict(extra="allow")

    categories: list[MethodCategory]


class MethodDeletionAccepted(BaseModel):
    """The `202` acceptance of `DELETE /v1/methods/{id}`.

    Returned the moment the erasure is CLAIMED and handed off, not when it completes.
    Nothing in this body means "done": completion is the method's row disappearing from
    `list_methods`. What the body buys a caller is a claim it can log and correlate
    (`deletion_job_id`) plus the state the cascade started in.
    """

    model_config = ConfigDict(extra="allow")

    method_id: str
    deletion_state: MethodDeletionState
    deletion_job_id: str


# ── Method copies (`/v1/methods/{id}/copy`) ──────────────────────────────
#
# A copy is a new, unpublished method in a destination organization holding the original's draft, its form
# inputs and its saved examples, each stored file they name copied into the destination. The original stays as
# it was.


class MethodCopyOutcome(StrEnum):
    """What a copy did — the discriminant of `MethodCopyResult`."""

    COPIED = "copied"
    """The copy exists in the destination."""

    REFUSED = "refused"
    """A bundle of the draft names stored files the copy cannot rely on, and nothing was written: files the
    destination cannot read, or, in a duplicate, files under the original's run files, which erasing the original
    would remove."""


class MethodCopyRefusalReason(StrEnum):
    """Why a copy was refused, the `reason` of `MethodCopyRefused`."""

    BUNDLE_NAMES_OTHER_STORAGE = "bundle_names_other_storage"
    """A `.mthds` file of the draft holds a `pipelex-storage://` reference the copy cannot rely on: one the
    destination cannot read, which every run there would refuse, or, in a duplicate, one of the original method's
    own run files, which erasing the original would remove, failing every run of the duplicate."""


class BundleStorageReference(BaseModel):
    """One stored file a bundle of the draft names that keeps it from being copied: a file the destination cannot
    read, or, in a duplicate, a file under the original's run files, which erasing the original would remove.
    """

    model_config = ConfigDict(extra="allow")

    path: str
    """The tree path of the `.mthds` file that holds the reference."""

    uri: str
    """The `pipelex-storage://` reference as the file writes it, a malformed one included."""


class MethodCopied(BaseModel):
    """A copy that was made: `method` is the copy, in the destination, `copied_from` included."""

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodCopyOutcome.COPIED]
    method: MethodData

    examples_copied: int
    """How many saved examples the copy holds, each a new example at `input_revision` 1."""

    stored_files_copied: int
    """How many distinct stored files were copied into the destination for the copy's inputs."""

    showcases_copied: int = 0
    """How many showcases of the tree taken the copy holds, each copied with its files. Reserved: the platform answers
    `0` until copies carry showcases, and a platform that predates it leaves it out, read as `0`."""

    layouts_copied: int = 0
    """How many layouts of the tree taken the copy holds. Reserved: the platform answers `0` until copies carry layouts,
    and a platform that predates it leaves it out, read as `0`."""


class MethodCopyRefused(BaseModel):
    """A copy refused before anything was written: a bundle of the draft names stored files the copy cannot rely on.

    Those are files the destination cannot read, which every run there would refuse, and, in a duplicate, files
    under the original method's own run files, which erasing the original would remove. The person removes or
    replaces each reference in the original and copies again, since rewriting the bundle would change the
    author's code without asking them.
    """

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodCopyOutcome.REFUSED]
    reason: MethodCopyRefusalReason

    message: str
    """What was refused and what to do, for a person."""

    references: list[BundleStorageReference]
    """Every reference the destination cannot read and, in a duplicate, every reference under the original's run
    files, ordered by bundle path, then by reference."""


MethodCopyResult: TypeAlias = Annotated[
    MethodCopied | MethodCopyRefused,
    Field(discriminator="outcome"),
]
"""The answer of `copy_method`, a `200` discriminated on `outcome`, because a bundle the copy cannot rely on
is a verdict about the method, not a failure of the request. Branch on `outcome` (`match result:` over its
classes), never on the status: a destination the caller may not write to, a stale token, a method being deleted
or a copy past its bounds raise `ApiResponseError` instead, since they produce no verdict."""

MethodCopyResultAdapter: TypeAdapter[MethodCopyResult] = TypeAdapter(MethodCopyResult)  # pylint: disable=invalid-name
"""The single parse path for a copy's answer — built once at import (TypeAdapter construction is expensive)."""


class MethodCopyLimit(BaseModel):
    """The bound a `422` `pipelex.catalog.copy_too_large` names, in its problem's `limit` member.

    Read it with `MethodCopyLimit.model_validate((error.problem.model_extra or {})["limit"])`: `max_stored_files`, the most
    distinct stored files one copy copies, or `max_stored_bytes`, the most bytes they add up to, each set per
    deployment; its `value`, and what the copy `reached`. Removing examples, or the files they hold, brings the
    copy under it.
    """

    model_config = ConfigDict(extra="allow")

    name: Literal["max_stored_files", "max_stored_bytes"]
    value: int
    reached: int


# ── Method examples (`/v1/methods/{id}/examples`) ────────────────────────
#
# An example is a named set of inputs saved on a method, so the method can be run on them again in
# one gesture, with the latest run of exactly those inputs. Like the method, it is shared across the
# organization: every role reads and runs any example, and every role that may change methods
# (`admin` and `member`) saves, edits and deletes any of them. `input_revision` starts at 1
# and rises each time the inputs change, which clears `latest_run_id`; a run is recorded as the
# latest only against the revision whose inputs it used (`record_method_example_latest_run`). The
# build assistant keeps one example current with its test inputs, `kept_by_assistant`, through its
# own save (`save_assistant_method_example`), which never writes over a person's edit.

#: The largest integer a JavaScript number holds exactly, `Number.MAX_SAFE_INTEGER`: `@pipelex/sdk` refuses an
#: example whose `input_revision` lies past it in either direction, and so does `MethodExample`.
_LARGEST_EXACT_REVISION = 2**53 - 1


class MethodExample(BaseModel):
    """One saved example of a method.

    What `create_method_example`, `get_method_example`, `update_method_example`, both arms of
    `record_method_example_latest_run` and of `save_assistant_method_example` answer, and a row of
    `list_method_examples`.

    Its fields are read strictly, as `@pipelex/sdk` reads them, so both SDKs refuse the same answers: a
    field of another type is never coerced, so a revision of `"2"`, `True` or `2.0` is no revision, and
    an example breaking a field raises the `ApiResponseError` of an answer the SDK cannot read. The one
    answer the two read apart is a revision spelled `2.0`, which JavaScript reads as the number `2` and
    cannot tell from it.
    """

    model_config = ConfigDict(extra="allow")

    example_id: StrictStr
    """The example's id, `ex_…`, minted by the platform."""

    method_id: StrictStr
    """The bare id of the method the example belongs to."""

    name: StrictStr
    """The example's name, 1 to 200 characters and not blank."""

    inputs: dict[str, Any] = Field(strict=True)
    """The inputs a run of the example sends, a JSON object returned exactly as it was saved: an integer
    stays an `int` and `3.0` a `float`."""

    input_revision: StrictInt = Field(ge=-_LARGEST_EXACT_REVISION, le=_LARGEST_EXACT_REVISION)
    """Starts at 1 and rises by one each time the inputs change. Send it, as read when the run was
    started, to `record_method_example_latest_run`. An integer a JavaScript number holds exactly, as
    `@pipelex/sdk` requires."""

    latest_run_id: StrictStr | None
    """The latest run of the current inputs, `None` when none was recorded since they last changed. It
    may name a run deleted since, which then reads as not found. Required, as on every example the
    platform answers: an example without it is an answer the SDK cannot read, never one with no latest
    run."""

    showcase_id: StrictStr | None = None
    """The showcase frozen from the example's latest run, the output a person may look at without running the method;
    `None` when none was, and cleared when the inputs change. Reserved: the platform answers `None` until copies born
    from a showcase fill it, and a platform that predates it leaves it out, read as `None`. Held to its type when it is
    there, as `@pipelex/sdk` holds it: a value of another type is an answer the SDK cannot read."""

    created_by_user_id: StrictStr
    """The canonical id of the member who saved the example; it confers nothing."""

    created_at: StrictStr
    """ISO-8601 UTC instant of the example's creation."""

    updated_at: StrictStr
    """ISO-8601 UTC instant of its last change: its name, its inputs or its latest run."""

    kept_by_assistant: StrictBool
    """Whether the build assistant keeps this example's inputs current with its test inputs: `True` on an
    example the assistant's save created, `False` on every other, and `False` from the first inputs change a
    person makes (`update_method_example` with new inputs). A rename leaves it as it is. Required, as
    `@pipelex/sdk` requires it: an example without it is an answer the SDK cannot read."""


class MethodExamplePage(BaseModel):
    """One page of a method's examples, oldest first, inputs included — `{items, next_cursor}`.

    Same opaque-cursor contract as `MethodPage`: pass `next_cursor` straight back, and a `None` means
    the last page. Examples are read whole on the server, and a read stops at 1 MB, so a page may be
    short while `next_cursor` is set; `iterate_method_examples` follows it.
    """

    model_config = ConfigDict(extra="allow")

    items: list[MethodExample]
    next_cursor: str | None


class MethodExampleLatestRunOutcome(StrEnum):
    """What a latest-run write did — the discriminant of `MethodExampleLatestRunResult`."""

    RECORDED = "recorded"
    """The run is now the example's latest."""

    STALE = "stale"
    """The example's inputs are no longer the ones the run used, and nothing was written."""


class MethodExampleLatestRunRecorded(BaseModel):
    """The run is now the example's latest; `example` is the example as it now stands."""

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodExampleLatestRunOutcome.RECORDED]
    example: MethodExample


class MethodExampleLatestRunStale(BaseModel):
    """The run used inputs the example no longer holds, and nothing was written.

    `example` is the example as it stands, with its current revision and latest run.
    """

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodExampleLatestRunOutcome.STALE]
    example: MethodExample


MethodExampleLatestRunResult: TypeAlias = Annotated[
    MethodExampleLatestRunRecorded | MethodExampleLatestRunStale,
    Field(discriminator="outcome"),
]
"""The answer of `record_method_example_latest_run`, a `200` discriminated on `outcome`. A stale run is the
expected end of a run that outlasted an edit of the example's inputs, a verdict about the run rather than
a failed request, so it is answered rather than raised. Branch on `outcome` (`match result:` over its
classes), never on the status: an unknown example, a run that is not the method's or a method being
deleted raise `ApiResponseError` instead."""

MethodExampleLatestRunResultAdapter: TypeAdapter[MethodExampleLatestRunResult] = TypeAdapter(MethodExampleLatestRunResult)  # pylint: disable=invalid-name
"""The single parse path for a latest-run answer — built once at import (TypeAdapter construction is expensive)."""


class MethodExampleAssistantSaveOutcome(StrEnum):
    """What the build assistant's save did — the discriminant of `MethodExampleAssistantSaveResult`."""

    KEPT = "kept"
    """The named example was still the assistant's at the revision read, and now holds the inputs, its name untouched."""

    CREATED = "created"
    """No example was named, or a person's edit, another save or a deletion landed first: a new example
    flagged as the assistant's holds the inputs, under the save's `name`."""


class MethodExampleAssistantKept(BaseModel):
    """The named example now holds the assistant's inputs; `example` is the example as it now stands."""

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodExampleAssistantSaveOutcome.KEPT]
    example: MethodExample


class MethodExampleAssistantCreated(BaseModel):
    """A new example, flagged as the assistant's, holds the inputs; `example` is it, at revision 1."""

    model_config = ConfigDict(extra="allow")

    outcome: Literal[MethodExampleAssistantSaveOutcome.CREATED]
    example: MethodExample


MethodExampleAssistantSaveResult: TypeAlias = Annotated[
    MethodExampleAssistantKept | MethodExampleAssistantCreated,
    Field(discriminator="outcome"),
]
"""The answer of `save_assistant_method_example`, a `200` discriminated on `outcome`. Finding that a person took
the assistant's example is the expected course of events whenever a person edits its inputs while it works, so it
is answered rather than raised. Branch on `outcome` (`match result:` over its classes); the `example` of either
arm is the assistant's from then on."""

MethodExampleAssistantSaveResultAdapter: TypeAdapter[MethodExampleAssistantSaveResult] = TypeAdapter(MethodExampleAssistantSaveResult)  # pylint: disable=invalid-name
"""The single parse path for an assistant save's answer — built once at import (TypeAdapter construction is expensive)."""


# ── Organizations (`/v1/organizations`) ──────────────────────────────────


class OrgRole(StrEnum):
    """A member's role within an organization — `Membership.role_in_org`.

    - `ADMIN`: does what a member does, and manages the organization's members, their roles and its
      invitations.
    - `MEMBER`: builds, publishes and runs the organization's methods.
    - `RUNNER`: runs the versions the organization published, and changes no method.

    Read open, as `Membership.role_in_org` types it: a role a later platform adds arrives as its raw
    string rather than failing the whole response, so a `match` over a membership's role needs a branch
    for a string this enum does not name. What a role may do is the platform's to decide: a call it
    refuses to the caller's role raises `ApiResponseError`, whatever this enum says.
    """

    ADMIN = "admin"
    MEMBER = "member"
    RUNNER = "runner"


class Membership(BaseModel):
    """One organization membership."""

    model_config = ConfigDict(extra="allow")

    org_id: str
    #: None for the implicit personal org (no backing WorkOS organization).
    workos_organization_id: str | None
    name: str
    is_personal: bool
    #: The caller's role in the organization: the `OrgRole` member when this SDK knows the role, its raw
    #: string otherwise.
    role_in_org: Annotated[OrgRole | str, Field(union_mode="left_to_right")]


class MembershipsResponse(BaseModel):
    """The caller's memberships + the active org's feature flags — `GET /v1/organizations/memberships`."""

    model_config = ConfigDict(extra="allow")

    memberships: list[Membership]
    active_org_feature_flags: list[str]


# ── Organization branding (`/v1/branding`, `/v1/organizations/{id}/branding`, `/v1/methods/{id}/branding/kit`) ──
#
# An organization may keep several branding kits, one of them the default: each a name, a square and a wide
# logo, each with an optional dark-mode variant, two colour sets of three colours, a preset, a page shell, a
# typeface and a design system, which its shared method apps and the apps scaffolded from the method-app
# template wear. Its apps wear the default unless an app is given another kit. Every member and every API key
# reads the default with `get_branding` and the kits with `list_branding_kits` and `get_branding_kit`; a caller
# with the `admin` or the `member` role, never a `runner`, writes the default with `update_organization_branding`
# and the kits with `create_branding_kit`, `update_branding_kit`, `set_default_branding_kit` and
# `delete_branding_kit`; `get_method_branding_kit` answers the kit a method's app wears. Every answer also says
# whether the organization holds the white-label entitlement. See `docs/organization-branding.md`.


class BrandingColors(BaseModel):
    """One colour set: the button, accent and header colours, each `#rrggbb` in lower case, or `None` when not set.

    The platform always sends all three colours.
    """

    model_config = ConfigDict(extra="allow")

    action: str | None
    """The button colour."""

    accent: str | None
    """The accent colour: links, the active tab, the brand ink."""

    header: str | None
    """The header band's colour."""


class LogoDescriptor(BaseModel):
    """What the platform recorded about a logo when it accepted it.

    `content_type` is the type the platform read from the file's own bytes, never the type the upload
    declared: `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml`. `width` and `height` are the
    image's size in pixels for a raster, oriented as a browser draws it, and for an SVG its `width` and
    `height` in pixels when both are in absolute units, which is the size a browser draws it at, else the
    width and height of its `viewBox`; an SVG's may be fractional. Their ratio is the logo's shape, which
    sizes its box before the image loads.
    """

    model_config = ConfigDict(extra="allow")

    uri: str
    """The `pipelex-storage://` address of the platform's own copy of the logo, never the upload URI the write
    sent: the platform copies a logo it accepts, under a new address each time, so the same bytes attached again
    get a new URI. The address is opaque: pass it on as it is, and read nothing from its path. Sending it back
    unchanged in its slot keeps the logo. `resolve_storage_url` turns it into a short-lived link to its bytes."""

    sha256: str
    """The SHA-256 of the logo's bytes, 64 lower-case hexadecimal digits: a cache key for them."""

    content_type: str
    width: float
    height: float


BrandingDesignSystem: TypeAlias = dict[str, Any]
"""An organization's design system: a DTCG token document (the Design Tokens Community Group format).

It holds the palette in both themes, typography, shape, depth, spacing, motion and the component treatments.
The application that writes it owns its format; the platform stores it as it was written and checks only its
shape: a JSON object of at most 64 KiB of compact JSON, nested at most 32 objects deep, in which every member
whose name does not start with `$` is a token or a group, so an object; an object holding `$value` is a token
and holds no token or group of its own; a name holds no `{`, `}` or `.`; and `$type` and `$description` are
strings and `$extensions` an object wherever they appear.
"""


class BrandingFields(BaseModel):
    """What every branding answer holds, the default kit's (`OrganizationBranding`) and each kit's (`BrandingKit`) alike.

    `colors` is the light set and `dark_colors` the dark one, used in dark mode only: a dark colour that
    is `None` falls back to the light colour of the same role, and a light one that is `None` to
    Pipelex's own palette. A logo is `None` when its slot is empty, and a dark logo that is `None` falls
    back to the light logo of its slot. A personal workspace, or a team that set nothing, answers every
    colour and logo `None`, no preset, shell or typeface, and no design system.

    `preset`, `shell` and `typeface` are ids the platform holds to a shape and never to a list, so a client
    reads an id it does not know as unset. Read as `@pipelex/sdk` reads them: the three ids and
    `design_system` read as `None`, and `white_label` as `False`, when the answer leaves them out, as a
    platform that predates them does, or sends a value of another type, and the dark logos read as `None`
    when the answer leaves them out, and the branding still validates.
    """

    model_config = ConfigDict(extra="allow")

    org_id: str
    org_name: str
    """The organization's display name, the wordmark a client shows when it has no logo."""

    revision: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The kit's revision, fresh on every write of it, which a write sends back as `expected_revision` so it lands
    only over the kit as it was read (`OrganizationBrandingUpdate`, `BrandingKitUpdate`). `None` for an organization
    with no kit, and read as `None` when the answer leaves it out or sends a value that is not a string, as a
    platform that predates write preconditions does."""

    colors: BrandingColors
    dark_colors: BrandingColors
    square_logo: LogoDescriptor | None
    """The square logo, for the organization menu and small headers."""

    wide_logo: LogoDescriptor | None
    """The wide logo, at least one and a half times as wide as it is tall, for an app's header."""

    dark_square_logo: LogoDescriptor | None = None
    """The square logo for dark mode; `None` falls back to `square_logo`."""

    dark_wide_logo: LogoDescriptor | None = None
    """The wide logo for dark mode; `None` falls back to `wide_logo`."""

    preset: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The id of the preset the team started its design system from, such as `corporate`; `None` when not set.
    Both themes share it, and it does not count towards whether an app is branded."""

    shell: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The id of the page shell the team's method apps wear, such as `masthead`; `None` when not set. Both themes
    share it, and it does not count towards whether an app is branded."""

    typeface: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The id of the typeface the team sets its apps' text in, such as `manrope`; `None` when not set."""

    design_system: Annotated[BrandingDesignSystem | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The team's design system, a DTCG token document (`BrandingDesignSystem`); `None` when there is none."""

    white_label: Annotated[StrictBool, WrapValidator(false_when_it_does_not_fit)] = False
    """Whether the organization holds the white-label entitlement: its method apps show no Pipelex mark anywhere
    a runner looks, branded or not. `False` for every other organization, a personal workspace included. It
    belongs to the organization, never to a kit, so every kit answers the same. Pipelex staff grant it; no
    branding write changes it, and `OrganizationBrandingUpdate` has no such field."""


class OrganizationBranding(BrandingFields):
    """An organization's branding — what `get_branding` and `update_organization_branding` answer.

    It is the organization's default kit, which its apps wear unless an app is given another
    (`get_method_branding_kit`). `kit_id` and `kit_name` name the kit answered, both `None` for an
    organization with no kit yet, which answers as no branding at all; either reads as `None` when the answer
    leaves it out, as a platform that predates several kits does, or sends a value that is not a string.
    """

    kit_id: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The default kit's id, `kit_<uuid4>`, or `None` when the organization has no kit."""

    kit_name: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The default kit's name, or `None` when the organization has no kit."""


class BrandingKit(BrandingFields):
    """One of an organization's branding kits, with its design system.

    What `get_branding_kit`, `create_branding_kit`, `update_branding_kit` and `set_default_branding_kit`
    answer, and the `kit` of a `MethodBrandingKit`. Its branding fields are read as `OrganizationBranding`'s are.
    """

    kit_id: str
    """The kit's id, `kit_<uuid4>`."""

    kit_name: str
    """The kit's name, one to 60 characters, unique among its owner's kits without case or width."""

    is_default: bool
    """Whether the kit is its owner's default: the organization's, or its workspace's (a project's kit never is).

    A project's list can hold two such kits; the default of what was read is the list's `default_kit_id`.
    """

    created_at: str
    """When the kit was created, ISO 8601 UTC."""

    updated_at: str
    """When the kit was last written, ISO 8601 UTC."""


class BrandingKitSummary(BaseModel):
    """One kit in a `BrandingKitList`: everything but its design system, which `get_branding_kit` answers.

    It carries none of the organization's fields, which the list carries once, and names its kit `name`, where a
    `BrandingKit` says `kit_name`, as the platform sends it. Its dark logos, preset, shell and typeface are read
    as `OrganizationBranding`'s are.
    """

    model_config = ConfigDict(extra="allow")

    kit_id: str
    """The kit's id, `kit_<uuid4>`."""

    name: str
    """The kit's name."""

    revision: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The kit's revision, read as `BrandingFields.revision` is."""

    is_default: bool
    """Whether the kit is its owner's default: the organization's, or its workspace's (a project's kit never is).

    A project's list can hold two such kits; the default of what was read is the list's `default_kit_id`.
    """

    colors: BrandingColors
    dark_colors: BrandingColors
    square_logo: LogoDescriptor | None
    wide_logo: LogoDescriptor | None
    dark_square_logo: LogoDescriptor | None = None
    dark_wide_logo: LogoDescriptor | None = None
    preset: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    shell: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    typeface: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    created_at: str
    """When the kit was created, ISO 8601 UTC."""

    updated_at: str
    """When the kit was last written, ISO 8601 UTC."""


class BrandingKitList(BaseModel):
    """The kits read for the organization, a workspace or a project — what `list_branding_kits` answers."""

    model_config = ConfigDict(extra="allow")

    org_id: str
    """The organization the kits belong to."""

    default_kit_id: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The default of what was read, `None` when there is no such default.

    The organization's when no owner is named, the workspace's own with a workspace, or with a project the kit its app wears
    when it was given none (its workspace's default, else the organization's). There is none for an organization or a
    workspace with no kit, or for a project whose workspace and organization have none.
    """

    kits: list[BrandingKitSummary]
    """Every kit read, oldest first within each owner (the organization's, a workspace's, then a project's).

    Empty when there is none, for an organization or a workspace with no kit, or a project with none of its own whose workspace
    and organization have none.
    """


class BrandingKitDeletion(BaseModel):
    """What `delete_branding_kit` answers: the kit deleted, and the methods moved to the default."""

    model_config = ConfigDict(extra="allow")

    org_id: str
    """The organization the kit belonged to."""

    deleted_kit_id: str
    """The id of the kit deleted."""

    default_kit_id: str | None
    """The organization's default kit, which the moved methods' apps now wear."""

    moved_method_ids: list[str]
    """The methods whose app wore the kit and now wears the default, by id. A move that a failure interrupted lists
    the methods moved before it; a method still naming the deleted kit wears the default all the same."""


class MethodBrandingKit(BaseModel):
    """The kit a method's app wears — what `get_method_branding_kit` answers."""

    model_config = ConfigDict(extra="allow")

    method_id: str
    """The method."""

    kit_id: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The kit a method's own branding still names, or `None` when it names none or one deleted since.

    The platform retires it with per-method branding: do not rely on it, and read the kit the app wears from
    `kit.kit_id`.
    """

    kit: BrandingKit | None
    """The kit the method's surfaces wear.

    The kit its app was given through its design draft, else the kit the method's own branding still names
    (`kit_id`), else its workspace's default kit, else the organization's default; `None` when none exists. The step
    through the method's own branding goes away when the platform retires per-method branding.
    """


class BrandingColorsUpdate(BaseModel):
    """Changes to one colour set — part of a branding write (`BrandingFieldsUpdate`).

    A field set to a colour sets it, a field set to `None` clears it, and a field left unset keeps its value.
    A colour is `#rrggbb` in either case, stored in lower case; the platform refuses anything else with
    a `422` `request.invalid` naming the field, such as `colors.action`, in `location.field` (see
    `BrandingFieldsUpdate`).
    """

    model_config = ConfigDict(extra="forbid")

    action: str | None = None
    accent: str | None = None
    header: str | None = None


class BrandingFieldsUpdate(BaseModel):
    """The branding fields of every branding write: `OrganizationBrandingUpdate`, `BrandingKitCreate` and `BrandingKitUpdate`.

    Every field is optional, and only the fields set are sent: a value sets it, an explicit `None`
    clears it, and a field left unset keeps its value, so an update that sets nothing writes nothing
    and answers the branding as it stands.

    - `colors` and `dark_colors` take a `BrandingColorsUpdate`, or `None` to clear all three colours of
      that set.
    - `square_logo`, `wide_logo`, `dark_square_logo` and `dark_wide_logo` take the `pipelex-storage://` URI
      of a file the organization uploaded on its own (`upload_file`) or of a logo of one of its kits, such as the
      other slot's or another kit's, to set a new logo, the `uri` the branding answers for that slot to keep
      it, or `None` to remove it; a dark logo is held to its slot's rules, as the light one is. Any other URI,
      a run's or a method's file, is refused as `logo_not_an_upload`, and a `branding/` object no kit names any
      more as `logo_not_found`. The platform reads and measures a new logo before it accepts it, keeps its own
      copy under `branding/`, whose URI it answers, and erases the copy a write replaces or clears; the file
      copied from is left as it is.
    - `preset`, `shell` and `typeface` take an id of one to 32 lower-case letters, digits and hyphens
      (`^[a-z0-9-]{1,32}$`), stored as it is whether or not such a preset, shell or typeface exists, or
      `None` to clear it. Writing one leaves the colours, the logos and the others as they are.
    - `design_system` takes a DTCG token document (`BrandingDesignSystem`), which replaces the stored one
      whole, or `None` to remove it. One the platform refuses for its shape writes nothing at all.

    A field the platform refuses is named in `location.field`: a colour by its dotted key, such as
    `colors.action`, a preset, a shell, a typeface or the design system by its name. When it refuses one
    field alone, the problem itself names it, in `params.field` too; when it refuses several, each item of
    its `errors` names one. There is no `white_label` field: the entitlement is Pipelex staff's to grant, so
    the model refuses it at construction, as the platform refuses a body naming it, and so it refuses
    `style`, the retired app style.
    """

    model_config = ConfigDict(extra="forbid")

    colors: BrandingColorsUpdate | None = None
    dark_colors: BrandingColorsUpdate | None = None
    square_logo: str | None = None
    wide_logo: str | None = None
    dark_square_logo: str | None = None
    dark_wide_logo: str | None = None
    preset: str | None = None
    shell: str | None = None
    typeface: str | None = None
    design_system: BrandingDesignSystem | None = None


class OrganizationBrandingUpdate(BrandingFieldsUpdate):
    """The write of `update_organization_branding` — `PATCH /v1/organizations/{org_id}/branding`.

    The branding fields (`BrandingFieldsUpdate`) plus an optional `expected_revision`, the write's precondition, so
    `OrganizationBrandingUpdate()` writes nothing and answers the branding as it stands.

    `expected_revision` is the `revision` of the default kit the caller read (`get_branding`), at most 64
    characters. Set, the write lands only while the kit still holds that revision, and a kit written since is refused
    `409` `pipelex.org.not_manageable` with the reason `branding_kit_changed` (`BrandingKitRefusalReason`) and
    `expected_revision` in `location.field`, nothing written: read the branding again and send the change anew. An
    explicit `None` says the caller read no kit, the `revision` an organization with no kit answers: the write then
    lands only on the first kit it creates, or on a default kit still empty and never written since, and is the
    `409` when the organization's kit has been written. A revision sent to an organization with no kit is the `409`
    too, and creates no kit. Left unset, the write lands over whatever the kit holds. The field is part of the body,
    so an idempotency key's fingerprint covers it.
    """

    expected_revision: str | None = None


class BrandingKitCreate(BrandingFieldsUpdate):
    """The write of `create_branding_kit` — `POST /v1/organizations/{org_id}/branding/kits`.

    The branding fields (`BrandingFieldsUpdate`) plus the kit's required `name`; a branding field left unset starts
    unset. It has no `expected_revision`, since a creation reads no kit, so the model refuses one at construction, as
    the platform refuses a body naming it.
    `name` is one to 60 characters once its surrounding blanks are trimmed, none of them a control or invisible
    formatting character, or the platform refuses it `422` `request.invalid` naming `name`. Another kit of the
    organization carrying the same name, compared without case or width, is refused `409`
    `pipelex.org.not_manageable` with the reason `branding_kit_name_taken`.

    A logo field also takes the `uri` of a logo of another of the organization's kits, which the platform copies
    into an object of the new kit's own: a kit is duplicated by creating one with another kit's values, and
    deleting either never takes the other's logo.
    """

    name: str


class BrandingKitUpdate(BrandingFieldsUpdate):
    """The write of `update_branding_kit` — `PATCH /v1/organizations/{org_id}/branding/kits/{kit_id}`.

    The branding fields (`BrandingFieldsUpdate`) plus an optional `name`, held to `BrandingKitCreate.name`'s rules,
    and an optional `expected_revision`; a rename is an update setting `name` alone. A kit always has a name, so an
    explicit `None` is refused at construction: leave `name` unset to keep it.

    `expected_revision` is the `revision` of the kit the caller read (`get_branding_kit`, `list_branding_kits`), and
    the write lands only while the kit still holds it, as `OrganizationBrandingUpdate.expected_revision` describes, a
    kit written since being the `409` `branding_kit_changed`. The kit is named, so an explicit `None` is refused at
    construction, as the platform refuses it `422` `request.invalid`: leave it unset for a write that lands over
    whatever the kit holds.
    """

    name: str | None = None
    expected_revision: str | None = None

    @field_validator("name")
    @classmethod
    def _refuse_a_null_name(cls, value: str | None) -> str | None:
        if value is None:
            msg = "A kit always has a name: set a new one, or leave `name` unset to keep it."
            raise ValueError(msg)
        return value

    @field_validator("expected_revision")
    @classmethod
    def _refuse_a_null_revision(cls, value: str | None) -> str | None:
        if value is None:
            msg = "A kit's write names its kit, so it expects a revision: set the one read, or leave `expected_revision` unset."
            raise ValueError(msg)
        return value


# ── The design export of a method's app (`/v1/methods/{id}/app/design-export`) ──
#
# The design a method app was last published with, as data: its compiled stylesheet, its page shell as trees of
# elements and named slots, its name, logos and fonts, and its designed pages. `get_method_app_design_export` reads
# it. See `docs/method-app-design-export.md`.


class MethodAppDesignExportStatus(StrEnum):
    """What the read of a method app's design export found — the discriminant of `MethodAppDesignExport`."""

    AVAILABLE = "available"
    """The app was published with its design exported."""

    NO_APP = "no_app"
    """The method has no app."""

    NOT_EXPORTED = "not_exported"
    """The app was last published without its design, or was created and never published since."""


class DesignExportTag(StrEnum):
    """The elements a shell is made of."""

    DIV = "div"
    HEADING = "h1"
    PARAGRAPH = "p"


class DesignExportSlotName(StrEnum):
    """The places of a shell the page fills: the page's parts and, in the form's card alone, `COMPOSER`."""

    HEADER = "header"
    TITLE = "title"
    DESCRIPTION = "description"
    COVER = "cover"
    CONTENT = "content"
    COMPOSER = "composer"


class DesignExportSlot(BaseModel):
    """A place of a shell that the page fills."""

    model_config = ConfigDict(extra="allow")

    slot: Annotated[DesignExportSlotName | str, Field(union_mode="left_to_right")]
    """Which part of the page goes there: the `DesignExportSlotName` member when this SDK knows it, else its raw string."""


class DesignExportElement(BaseModel):
    """An element of a shell, with its classes and what it holds."""

    model_config = ConfigDict(extra="allow")

    tag: Annotated[DesignExportTag | str, Field(union_mode="left_to_right")]
    """The element's name: the `DesignExportTag` member when this SDK knows it, else its raw string."""

    attrs: dict[str, str | Literal[True]]
    """Its attributes: `data-app-shell`, whose value is the shell's id, and the shell's markers, each `True`."""

    class_name: str
    """Its classes, separated by spaces: Tailwind's, and those the export's stylesheet defines."""

    children: list[DesignExportElement | DesignExportSlot | None]
    """What it holds, in order; `None` is an empty place, kept so that its neighbours never change position."""


DesignExportNode: TypeAlias = DesignExportElement | DesignExportSlot | None
"""A node of a shell's tree: an element, a place the page fills, or `None`, an empty place kept so that its neighbours
never change position."""


class DesignExportShell(BaseModel):
    """The one page shell the method app wears."""

    model_config = ConfigDict(extra="allow")

    id: str
    """The shell's id: `desk`, `masthead`, `split`, `spotlight`, `letterhead`, `console` or `embed`."""

    compose: DesignExportElement
    """The page while the person fills in the form."""

    run: DesignExportElement
    """The page from the moment a run starts: while it runs, then its result or its failure."""

    composer: DesignExportElement | None
    """The card the shell draws around the form; `None` when it draws none."""


class DesignExportLogo(BaseModel):
    """A logo of a design export: the export's own copy, described from its bytes."""

    model_config = ConfigDict(extra="allow")

    uri: str
    """The copy's `pipelex-storage://` address, which is opaque. `fetch_artifact` reads its bytes, and
    `resolve_storage_url` turns it into a short-lived link to them. The next publish erases the copy."""

    sha256: str
    """The SHA-256 of its bytes, 64 lower-case hexadecimal digits."""

    content_type: str
    """The type read from its bytes: `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml`."""

    width: float
    """Its width in pixels, which may be fractional for an SVG."""

    height: float
    """Its height in pixels, which may be fractional for an SVG."""


class DesignExportLogos(BaseModel):
    """The logos of a design export."""

    model_config = ConfigDict(extra="allow")

    light: DesignExportLogo
    """The logo of the light theme."""

    dark: DesignExportLogo | None
    """The logo of the dark theme; `None` when the light one serves both."""

    tile_in_dark: bool
    """Whether the logo stands on a white tile in the dark theme."""


class DesignExportLayout(BaseModel):
    """A designed page, as the specification the public form renderer reads.

    The platform checks only its shape, so check it against the method it is drawn for.
    """

    model_config = ConfigDict(extra="allow")

    root: str
    """The key, in `elements`, of the element the page starts from."""

    elements: dict[str, dict[str, Any]]
    """The page's elements by key, as the renderer's catalog defines them."""


class DesignExportLayouts(BaseModel):
    """The designed pages of a method app."""

    model_config = ConfigDict(extra="allow")

    composer: DesignExportLayout | None
    """The designed form; `None` for the plain one."""

    result: DesignExportLayout | None
    """The designed result; `None` for the plain one."""


class DesignExport(BaseModel):
    """The design a method app was last published with, as data and never as code, in schema version 1."""

    model_config = ConfigDict(extra="allow")

    schema_version: Literal[1]
    """The version of the schema the document follows."""

    brand_name: str
    """What the header band shows without a logo, and a logo's alternative text."""

    shell: DesignExportShell
    """The page shell the method app wears."""

    stylesheet: str
    """The design compiled to CSS for both themes, with the classes of its shell."""

    fonts: list[str]
    """The Google Fonts stylesheets the page links to."""

    logos: DesignExportLogos | None
    """The logos; `None` when the header band shows the name."""

    layouts: DesignExportLayouts | None
    """The designed pages; `None` when there are none."""


class UnknownDesignExport(BaseModel):
    """A design export in a schema version this SDK does not type, every other member riding `model_extra`.

    The platform serves a document as it was stored, whatever its version, so a newer schema is an answer to read and
    not a failure: say that a newer release is needed, or read the members yourself.
    """

    model_config = ConfigDict(extra="allow")

    schema_version: StrictInt
    """The version of the schema the document follows, never `1`."""


def _design_export_kind(value: Any) -> str:
    """Which model reads a design export, so a malformed document of schema version 1 is refused and never read as unknown."""
    version = cast("dict[str, Any]", value).get("schema_version") if isinstance(value, dict) else getattr(value, "schema_version", None)
    return "known" if type(version) is int and version == 1 else "unknown"


class MethodAppDesignExportAvailable(BaseModel):
    """The method's app was published with its design exported, and `design_export` is that export."""

    model_config = ConfigDict(extra="allow")

    status: Literal[MethodAppDesignExportStatus.AVAILABLE]

    method_id: str
    """The method."""

    app_id: str
    """The method's app."""

    method_version: StrictInt
    """The version of the method the export was published with."""

    published_at: str
    """When it was published, ISO 8601 in UTC."""

    design_export: Annotated[
        Annotated[DesignExport, Tag("known")] | Annotated[UnknownDesignExport, Tag("unknown")],
        Discriminator(_design_export_kind),
    ]
    """The export: a `DesignExport` in schema version 1, an `UnknownDesignExport` in any other."""


class MethodAppDesignExportNoApp(BaseModel):
    """The method has no app, so there is no design to read."""

    model_config = ConfigDict(extra="allow")

    status: Literal[MethodAppDesignExportStatus.NO_APP]

    method_id: str
    """The method."""

    app_id: Annotated[None, WrapValidator(none_when_it_does_not_fit)] = None
    method_version: Annotated[None, WrapValidator(none_when_it_does_not_fit)] = None
    published_at: Annotated[None, WrapValidator(none_when_it_does_not_fit)] = None
    design_export: Annotated[None, WrapValidator(none_when_it_does_not_fit)] = None


class MethodAppDesignExportNotExported(BaseModel):
    """The method's app was last published without its design, or was created and never published since.

    Publishing it again from the Studio exports its design.
    """

    model_config = ConfigDict(extra="allow")

    status: Literal[MethodAppDesignExportStatus.NOT_EXPORTED]

    method_id: str
    """The method."""

    app_id: str
    """The method's app."""

    method_version: Annotated[None, WrapValidator(none_when_it_does_not_fit)] = None
    published_at: Annotated[None, WrapValidator(none_when_it_does_not_fit)] = None
    design_export: Annotated[None, WrapValidator(none_when_it_does_not_fit)] = None


MethodAppDesignExport: TypeAlias = Annotated[
    MethodAppDesignExportAvailable | MethodAppDesignExportNoApp | MethodAppDesignExportNotExported,
    Field(discriminator="status"),
]
"""The answer of `get_method_app_design_export`, a `200` discriminated on `status`. A method with no app, or an app
published without its design, is an answer and not an error. Branch on `status` (`match answer:` over its classes),
never on the HTTP status."""

MethodAppDesignExportAdapter: TypeAdapter[MethodAppDesignExport] = TypeAdapter(MethodAppDesignExport)  # pylint: disable=invalid-name
"""The single parse path for a design export's answer — built once at import (TypeAdapter construction is expensive)."""


# ── A kit's document templates (`/v1/branding/templates`, `/v1/organizations/{id}/branding/templates`) ──
#
# A kit holds the team's document templates beside its logos: Word documents, Excel workbooks, PowerPoint
# presentations and HTML templates, the formats a `PipeDocGen` step takes a template in, each under a role. Every
# member and every API key lists a kit's templates with `list_branding_templates`; the `admin` or the `member`
# role, never a `runner`, adds, replaces and deletes them with `add_branding_template`, `update_branding_template`
# and `delete_branding_template`. See `docs/organization-branding.md`, "A kit's document templates".


class DocumentTemplateFormat(StrEnum):
    """A document template's format, which the platform reads from the file's bytes — `DocumentTemplate.format`.

    Read open, as `DocumentTemplate.format` types it: a format a later platform adds arrives as its raw string, so
    a `match` over a template's format needs a branch for a string this enum does not name.
    """

    DOCX = "docx"
    XLSX = "xlsx"
    PPTX = "pptx"
    HTML = "html"


class DocumentTemplateRole(StrEnum):
    """The roles the platform knows by name, which it stores in lower case whatever case they were typed in.

    Any other role of one to 40 characters once trimmed, with no control or invisible formatting character, is
    stored as the team wrote it, so `DocumentTemplate.role` is read open.
    """

    LETTERHEAD = "letterhead"
    REPORT = "report"
    INVOICE = "invoice"


class DocumentTemplate(BaseModel):
    """One document template of a kit.

    What `add_branding_template` and `update_branding_template` answer, and each entry of a `DocumentTemplateList`.
    """

    model_config = ConfigDict(extra="allow")

    template_id: str
    """The template's id, `doctpl_<uuid4>`."""

    kit_id: str
    """The kit it belongs to."""

    role: Annotated[DocumentTemplateRole | str, Field(union_mode="left_to_right")]
    """Its role: the `DocumentTemplateRole` member when this SDK knows it, the name the team gave otherwise. A role
    is unique within its kit for each format, compared without case or width."""

    format: Annotated[DocumentTemplateFormat | str, Field(union_mode="left_to_right")]
    """Its format, read from its bytes: the `DocumentTemplateFormat` member when this SDK knows it, its raw string
    otherwise."""

    filename: str
    """The name shown for it, `<role>.<format>` when none was given."""

    uri: str
    """The `pipelex-storage://` URI of its file, an object the branding owns, which `resolve_storage_url` turns into
    a short-lived link to its bytes."""

    sha256: str
    """Its file's SHA-256, in hex."""

    content_type: str
    """The media type its file is stored under."""

    size: int
    """Its file's size in bytes."""

    created_at: str
    """When it was added, ISO 8601 UTC."""

    updated_at: str
    """When it was last written, ISO 8601 UTC."""


class DocumentTemplateList(BaseModel):
    """The templates of one kit — what `list_branding_templates` answers."""

    model_config = ConfigDict(extra="allow")

    org_id: str
    """The organization the kit belongs to."""

    kit_id: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The kit listed: the one `kit_id` named, else the default of what was read; `None` when there is no such default, and so no template.

    There is none for an organization or a workspace with no kit, or for a project whose workspace and organization have none.
    """

    templates: list[DocumentTemplate]
    """Its templates, oldest first."""


class DocumentTemplateDeletion(BaseModel):
    """What `delete_branding_template` answers."""

    model_config = ConfigDict(extra="allow")

    org_id: str
    """The organization the template belonged to."""

    kit_id: str
    """The kit it belonged to."""

    deleted_template_id: str
    """The id of the template deleted."""


class DocumentTemplateCreate(BaseModel):
    """The write of `add_branding_template` — `POST /v1/organizations/{org_id}/branding/templates`.

    `file` is the `pipelex-storage://` URI of an upload of the organization, or of a template of one of its kits,
    which copies that template into another kit. The platform reads its bytes: a Word document, an Excel workbook,
    a PowerPoint presentation or an HTML template, at most 10 MiB (an HTML template at most 2 MiB), with no
    macros. It copies an accepted file into an object the branding owns, which the answer's `uri` names, and
    leaves the upload as it is.

    `role` is a `DocumentTemplateRole` or a name of one to 40 characters once trimmed. `filename` is the name shown
    for it, display only: its directories are dropped, it is held to 120 characters, and one made of dots alone is
    refused; `<role>.<format>` when left unset. `kit_id` names the kit it goes on, the organization's default kit
    when left unset. A field left unset, or set to `None`, is not sent.
    """

    model_config = ConfigDict(extra="forbid")

    file: str
    role: str
    filename: str | None = None
    kit_id: str | None = None


class DocumentTemplateUpdate(BaseModel):
    """The write of `update_branding_template` — `PATCH /v1/organizations/{org_id}/branding/templates/{template_id}`.

    A new file, role or name, each held to `DocumentTemplateCreate`'s rules. A field left unset, or set to `None`,
    is not sent and keeps its value, since a template always has a file, a role and a name, so
    `DocumentTemplateUpdate()` writes nothing and answers the template as it stands. A new file of another format,
    sent without a `filename`, keeps the name it had under the new format's extension, and the previous file is
    erased once the template names the new one.
    """

    model_config = ConfigDict(extra="forbid")

    file: str | None = None
    role: str | None = None
    filename: str | None = None


# ── Billing (`/v1/billing/*`) ────────────────────────────────────────────


class SubscriptionResponse(BaseModel):
    """The active org's subscription state — `GET /v1/billing/subscription`."""

    model_config = ConfigDict(extra="allow")

    plan: str | None
    status: str | None
    can_use_service: bool
    renews_at: str | None = None
    ends_at: str | None = None


class PlanView(BaseModel):
    """One available plan (with `is_current`) — `GET /v1/billing/plans`."""

    model_config = ConfigDict(extra="allow")

    slug: str
    name: str
    price_display: str
    monthly_price_cents: int
    period: str
    features: list[str]
    highlight: bool
    is_current: bool


class InvoiceView(BaseModel):
    """One past invoice — `GET /v1/billing/invoices`."""

    model_config = ConfigDict(extra="allow")

    id: str
    created_at: str
    status: str
    amount_cents: int
    currency: str
    card_brand: str | None
    card_last_four: str | None
    refunded: bool
    download_url: str | None


class InferenceCharges(BaseModel):
    """A run's model calls, as the inference ledger charged them; zeros for a run of one of Pipelex's own methods, charged in usage credits."""

    model_config = ConfigDict(extra="allow")

    #: The charges added up, in US dollars, unrounded.
    amount: float
    #: How many charges the gateway wrote for the run, aborted calls included.
    calls: int
    #: How many of those no price applied to; each charged nothing, so `amount` is then a lower bound.
    unpriced_calls: int


class UsageCharges(BaseModel):
    """A run's operator pipes, and a Pipelex method's model calls, as the usage ledger charged them."""

    model_config = ConfigDict(extra="allow")

    #: The charges added up, in usage credits, unrounded.
    amount: float
    #: How many pipe charges the run has.
    pipes: int
    #: How many model-call charges it has: the model calls of a run of one of Pipelex's own methods, converted into usage
    #: credits; zero on any other run, whose calls are on the inference ledger.
    calls: int
    #: How many of those calls no price applied to, each charged nothing, so `amount` is then a lower bound; zero on any other run.
    unpriced_calls: int
    #: `amount` in US dollars, at the environment's usage credits per US dollar, unrounded.
    amount_usd: float


class RunCharges(BaseModel):
    """What one run was charged on both credit ledgers, and whether its grace has passed — `POST /v1/billing/run-charges`."""

    model_config = ConfigDict(extra="allow")

    pipeline_run_id: str
    #: Its model calls, on the inference ledger (inference credits count US dollars).
    inference: InferenceCharges
    #: Its operator pipes, and a Pipelex method's model calls, on the usage ledger (usage credits).
    usage: UsageCharges
    #: `inference.amount` plus `usage.amount_usd`, in US dollars, unrounded.
    total_usd: float
    #: Whether the run has ended and the platform's grace for late inference charges has passed. The figures are then
    #: expected to be complete, but a charge written later, such as a gateway write retried after a failure, still
    #: raises them, so a settled figure is a lower bound that can only grow.
    settled: bool
    #: When the grace ends and the figures read as settled; `None` exactly when `ended_at` is.
    settles_at: str | None
    #: When the run ended; `None` while it has not.
    ended_at: str | None


class RunChargesResponse(BaseModel):
    """One item per run found, in the request's order — `POST /v1/billing/run-charges`.

    A run id with no item is unknown, erased, another organization's or out of the caller's reach.
    """

    model_config = ConfigDict(extra="allow")

    items: list[RunCharges]


class CheckoutResponse(BaseModel):
    """A Stripe checkout session URL — `POST /v1/billing/checkout`."""

    model_config = ConfigDict(extra="allow")

    checkout_url: str | None = None


class ChangePlanResponse(BaseModel):
    """The outcome of switching plan — `POST /v1/billing/change-plan`."""

    model_config = ConfigDict(extra="allow")

    plan: str | None = None
    status: str | None = None
    charged_immediately: bool | None = None
    resumed: bool | None = None


class BillingPortalResponse(BaseModel):
    """A Stripe billing-portal session URL — `GET /v1/billing/portal`."""

    model_config = ConfigDict(extra="allow")

    portal_url: str | None = None


# ── Pipelex API keys (`/v1/pipelex-api-keys`, `plx_sk_…`) ────────────────


class PipelexApiKey(BaseModel):
    """One Pipelex API key (metadata only — never the plaintext)."""

    model_config = ConfigDict(extra="allow")

    id: str
    label: str
    prefix: str
    created_at: str
    last_used_at: str | None
    expires_at: str | None


class PipelexApiKeyCreated(BaseModel):
    """The create/rotate response — the plaintext `api_key` is returned ONCE."""

    model_config = ConfigDict(extra="allow")

    api_key: str
    id: str
    label: str
    prefix: str
    created_at: str


class PipelexApiKeyList(BaseModel):
    """The caller's Pipelex API keys — `GET /v1/pipelex-api-keys`."""

    model_config = ConfigDict(extra="allow")

    keys: list[PipelexApiKey]


# ── Onboarding (`/v1/onboarding/submit`) ─────────────────────────────────


class OnboardingRole(StrEnum):
    """The respondent's role."""

    DEVELOPER = "developer"
    FOUNDER = "founder"
    DATA_SCIENTIST = "data_scientist"
    RESEARCHER = "researcher"
    OTHER = "other"


class OnboardingCurrentTool(StrEnum):
    """The respondent's current tool."""

    LANGCHAIN = "langchain"
    CREWAI = "crewai"
    LLAMAINDEX = "llamaindex"
    CUSTOM = "custom"
    NONE = "none"
    OTHER = "other"


class OnboardingInputType(StrEnum):
    """A kind of material the respondent works with."""

    DOCUMENTS = "documents"
    IMAGES = "images"
    VIDEOS = "videos"
    AUDIO = "audio"
    STRUCTURED_DATA = "structured_data"
    TEXT = "text"


class OnboardingHeardFrom(StrEnum):
    """Where the respondent heard about Pipelex."""

    TWITTER = "twitter"
    YOUTUBE = "youtube"
    HACKERNEWS = "hackernews"
    DISCORD = "discord"
    FRIEND = "friend"
    GOOGLE = "google"
    CONFERENCE = "conference"
    OTHER = "other"


class OnboardingSubmission(BaseModel):
    """The onboarding questionnaire payload — `POST /v1/onboarding/submit`."""

    role: OnboardingRole
    company: str | None = None
    use_case: str
    process_to_transform: str
    input_types: list[OnboardingInputType]
    material_domain: str
    current_tool: OnboardingCurrentTool
    current_tool_other: str | None = None
    heard_from: OnboardingHeardFrom


# ── Storage (`/v1/resolve-storage-url`, `/v1/upload/grant`) ──────────────


class ResolvedStorageUrl(BaseModel):
    """A storage URI resolved to a presigned URL — `POST /v1/resolve-storage-url`."""

    model_config = ConfigDict(extra="allow")

    url: str
    expires_at: str
    content_type: str | None


class UploadKind(StrEnum):
    """What an upload is recorded as, sent with it to `POST /v1/upload/grant` — the kinds a caller may claim.

    A subset of `FileKind`: no caller may claim to have generated a file, which only a run does, so
    `generated` is not a kind an upload carries.
    """

    UPLOADED = "uploaded"
    """A person's file, what an upload is recorded as when it names no kind."""

    ATTACHMENT = "attachment"
    """A file attached to a conversation, such as a build assistant's chat. The platform records it as
    `uploaded` once a run or a method's example uses it as an input."""

    TEST = "test"
    """A test input made for one method, such as the inputs a build assistant makes to try it, which
    names that method in `method_id`."""


class UploadGrantInput(BaseModel):
    """A grant request — `POST /v1/upload/grant`: the file described by its name, its exact size and the SHA-256
    of its bytes, and what it is recorded as.

    With `sha256` the object is named after the bytes, so a file the organization already holds is answered
    `stored: true` and never sent again, and storage refuses a body whose bytes differ. Without it, the grant always
    names a new object and asks for the bytes. `kind` and `method_id` say what the upload is recorded as and are sent
    only when given: the route refuses with a `422` a `kind="test"` without a `method_id`, a `method_id` without
    `kind="test"`, and a `method_id` that is not a bare catalog id, and `upload_file` and `prepare_inputs` check them
    first, before any file is read. `content_type` is the type the file is declared as; the platform types the stored object by
    the name's extension and uses the declared type only for a name with none. `workspace_id` says where the file
    goes, and is sent only when given too.
    """

    filename: str
    size: int = Field(ge=0)
    sha256: str | None = None
    content_type: str | None = None
    kind: UploadKind | None = None
    """What the upload is recorded as; the platform records `uploaded` when it is `None`."""
    method_id: str | None = None
    """The bare catalog id of the method a `test` file is for, required with `kind="test"` and refused
    without it."""
    workspace_id: str | None = None
    """The id of the workspace the file is uploaded to (`ws_…`), which is the one whose runs can read it; the
    organization's Default workspace when it is `None`. A workspace the caller is not in is refused. It needs a
    release of the hosted platform that takes it: an earlier one refuses the request as carrying an unknown field (a
    `422` `request.invalid`), so leave it out unless the platform you call takes it."""


class UploadGrant(BaseModel):
    """The answer to a grant request: the file's record and `pipelex-storage://` URI, and either the news that the
    organization already holds the bytes (`stored: true`) or a presigned, create-only `PUT` to send them with.

    **Branch on `stored`, never on whether `url` is present.** A grant with a target is a bearer capability until
    `expires_at`: whoever holds it can write that one object, so it is never logged, and `repr` leaves `url` and
    `headers` out. `upload_with_grant` is the sender, and sends nothing for a stored grant. `stored` is `False` from
    a deployment that predates hashed uploads, whose grant is always a target; `file_id` is `None` from one that
    predates file records.
    """

    model_config = ConfigDict(extra="allow")

    uri: str = Field(min_length=1)
    stored: StrictBool = False
    """Whether the organization already holds the bytes. Strict, so an answer that is no JSON boolean is refused
    rather than read as stored, which would skip the upload."""
    url: str | None = Field(default=None, repr=False)
    """Where to `PUT` the file as the raw request body; `None` when `stored`."""
    headers: dict[str, str] | None = Field(default=None, repr=False)
    """The signed headers to send unchanged; `None` when `stored`. `Content-Length` is signed too but is not
    listed: the body sets it, so the body must be exactly the declared size."""
    expires_at: str | None = None
    """The UTC instant after which storage refuses the `PUT`; `None` when `stored`."""
    max_bytes: int | None = None
    """The largest file any grant allows, in bytes."""
    file_id: str | None = None


class GrantedUpload(BaseModel):
    """What a successful `upload_with_grant` leaves in storage: the grant's `uri`, which now names the stored file,
    and the file's record, `None` when the grant carried none.
    """

    model_config = ConfigDict(frozen=True)

    uri: str
    file_id: str | None = None


# ── An organization's files (`/v1/files`) ────────────────────────────────
#
# A file is the record the platform keeps of a stored object: a member's upload, a test file made
# for a method, or a file a run made that reached its result, each with the name a person sees, its
# type, its size and where it came from. A run, a form or an example still points at the bytes by
# their `pipelex-storage://` address, the record's `uri`, which a run's inputs take as they take any
# address (see `docs/files.md`). The values a later platform may add to (a kind, a role, a mark)
# are read open: the enum member when this SDK knows the value, its raw string otherwise, so a
# `match` on one needs a branch for a string. The fields a caller branches on to act (an archive's
# `state`, a run's files' `state`, a copy's `blob`) are read closed, as `@pipelex/sdk` checks them.


class FileKind(StrEnum):
    """What made a file. Read open on `FileSummary.kind`; also the `kind` filter of `list_files`."""

    UPLOADED = "uploaded"
    """A person's upload, or a run's inline input."""

    ATTACHMENT = "attachment"
    """A file attached to a conversation and not yet used as an input; it becomes `uploaded` once a run
    or a method's example uses it."""

    GENERATED = "generated"
    """A file a run made whose result reaches it."""

    TEST = "test"
    """A test input made for one method, which its `origin.method_id` names."""


class FileOrigin(BaseModel):
    """Who or what made a file, as far as the platform knows it.

    Each kind fills a different part, and the rest is `None`: an upload names the surface it came
    through; a generated file or a run's inline input names the run, its method and the version or draft
    that ran; a test file names the surface it came through and the method it was made for. The member
    a file is attributed to is the record's `created_by`, never repeated here.
    """

    model_config = ConfigDict(extra="allow")

    surface: str | None = None
    """The surface an upload came through, as its request's `User-Agent` declared it (`app`, `mcp`, `cli`,
    `n8n`, `hook`, `sdk`, `raw_http`, and more as surfaces are added); `None` for a run's files.
    Self-declared, so it is provenance to show, never authority."""

    run_id: str | None = None
    """The run that made the file; `None` for an upload."""

    method_id: str | None = None
    """The method whose run made the file, or the method a test file was made for; `None` otherwise."""

    method_version: StrictInt | Literal["draft"] | None = None
    """The published version number or `"draft"` that ran, for a file made by a saved method's run. Read strictly:
    a value that is neither an integer nor `"draft"`, such as a boolean, a numeric string or a float, is never coerced
    into a version, and the record carrying it is an answer the SDK cannot read."""


class FileSummary(BaseModel):
    """One row of a file list, what a list or a picker shows — `list_files`.

    A list never holds a file a run made along the way, nor an upload whose bytes have not been seen stored.
    """

    model_config = ConfigDict(extra="allow")

    file_id: str
    """The record's id, `fl_…`."""

    uri: str
    """The `pipelex-storage://` address of the bytes, which a run's inputs take as they take any address."""

    name: str
    """The name shown and used for downloads; it starts as the name the file arrived with and changes with a rename."""

    media_type: str
    """The MIME type the object is stored under."""

    format: str
    """The format key the list's `formats` filter matches: `pdf`, `docx`, `image`, `html` and the rest of the runtime's table.

    Every image is the one key `image`, while each audio format keeps its own (`wav`, `mp3`, `m4a`, `ogg`, `flac`, …).
    """

    size: int
    """The byte size."""

    kind: Annotated[FileKind | str, Field(union_mode="left_to_right")]
    """What made the file: the `FileKind` member when this SDK knows the kind, its raw string otherwise."""

    origin: FileOrigin

    created_at: str
    """ISO-8601 instant the record was made."""

    created_by: str
    """The member the file is attributed to: the uploader, or the member who started the run that made it."""


class FilePage(BaseModel):
    """One page of an organization's files, newest first (in the order of their addresses under `run_id`).

    `next_cursor` is opaque: pass it straight back to `list_files` with the same filters to continue;
    `None` means this was the last page. A filtered page can hold fewer rows than `limit`, or none, and
    still carry a `next_cursor`: only a `None` cursor ends the list, and `iterate_files` keeps following
    the cursor through such a page.
    """

    model_config = ConfigDict(extra="allow")

    items: list[FileSummary]
    next_cursor: str | None


class FileRole(StrEnum):
    """For a file a run made, whether the run's result reaches it. Read open on `FileRecord.role`."""

    FINAL = "final"
    """An output of the run."""

    INTERMEDIATE = "intermediate"
    """A file made along the way, which no list of the organization's files holds."""


class FileState(StrEnum):
    """Whether a file's bytes are stored. Read open on `FileRecord.state`."""

    STORED = "stored"
    PENDING = "pending"
    """An upload whose bytes have not been seen; only a read by id or by address answers one."""


class FileRecord(FileSummary):
    """One file's whole record — what `rename_file` answers, each record `get_files_by_uri` lists, and the
    `file` of a run's file entry; `get_file` answers it with its methods and uses (`FileDetail`).
    """

    source_uri: str | None = None
    """The address the record was written under, once another run or an example took the file and the
    platform copied it into the organization's `assets/`; `uri` is then the copy's. `None` until then."""

    original_name: str
    """The name the file arrived with, never changed: a rename changes `name` alone."""

    sha256: str | None = None
    """The SHA-256 of the bytes in lowercase hexadecimal, or `None` for a file stored before every writer sent one."""

    role: Annotated[FileRole | str | None, Field(union_mode="left_to_right")] = None
    """For a file a run made, `final` or `intermediate`; `None` for the other kinds."""

    state: Annotated[FileState | str, Field(union_mode="left_to_right")]
    """`stored`, or `pending` while an upload's bytes have not been seen."""


class FileUseHolderType(StrEnum):
    """What holds an address a use links. Read open on `FileUse.holder_type`."""

    RUN = "run"
    """A run that took the address as an input."""

    EXAMPLE = "example"
    """An example whose inputs hold the address."""


class FileUse(BaseModel):
    """An address taken as an input by a run, or held by an example.

    A use names an address, not a record, so every record holding the address shows the same uses; a
    file a run made names that run in its `origin`, never as a use.
    """

    model_config = ConfigDict(extra="allow")

    uri: str
    """The `pipelex-storage://` address used."""

    holder_type: Annotated[FileUseHolderType | str, Field(union_mode="left_to_right")]

    holder_id: str
    """The run's id or the example's id."""

    method_id: str | None = None
    """The method of the run or of the example; `None` for a run of no saved method."""

    created_at: str
    """ISO-8601 instant the use was recorded."""

    created_by: Annotated[StrictStr | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The member who started the run, or who saved the example: the holder's own creator, copied onto the use when it
    was recorded, so a client tells its own runs among a file's uses without reading any run. `None` on a use recorded
    before uses carried it, until the platform's stored-files migration fills it, and on every use from a platform
    that predates the field, which leaves it out. Read as `@pipelex/sdk` reads it: a member that is not a string reads
    as `None` and the use still validates."""

    method_version: Annotated[StrictInt | Literal["draft"] | None, WrapValidator(none_when_it_does_not_fit)] = None
    """The method version the use's run ran: the published version's number, or `"draft"` for a run of the method's
    draft, copied from the run onto the use when it was recorded, so a client tells a run of a published version from a
    run of the draft without reading any run. `None` on an example's use, on a run of an inline source, and on a run's
    use recorded before uses carried it, until the platform's stored-files migration fills it. Read as `@pipelex/sdk`
    reads it, never coerced: a use from a platform that predates the field, which leaves it out, or one carrying
    anything but an integer or `"draft"`, a boolean, a numeric string or a float included, reads as `None` and still
    validates."""


class FileUsePage(BaseModel):
    """One page of a file's uses, the examples that hold its address first, then the runs that took it.

    Pass `next_cursor` back to `get_file` as `uses_cursor` for the next page; `None` means there is none.
    """

    model_config = ConfigDict(extra="allow")

    items: list[FileUse]
    next_cursor: str | None


class FileDetail(FileRecord):
    """One file with what links it to the organization's methods, runs and examples — `get_file`."""

    method_ids: list[str]
    """The methods whose list of files holds this one, because one of their runs or examples took or made it."""

    uses: FileUsePage
    """One page of the file's uses."""


class FileRecordList(BaseModel):
    """The records holding one address — `get_files_by_uri` — in the order a surface picks the one to show, the first being it.

    Empty for an address no record holds, such as a file stored before the platform kept records.
    """

    model_config = ConfigDict(extra="allow")

    items: list[FileRecord]


class FileLinkTarget(BaseModel):
    """One file to link — `link_files` — named by exactly one of its record's id and its address.

    `FileLinkTarget(file_id="fl_…")` or `FileLinkTarget(uri="pipelex-storage://…")`. Both, neither, or an
    empty one raise pydantic's `ValidationError` at construction, as the platform would refuse the whole
    request with a `422`; `None` reads as not given.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    file_id: str | None = Field(default=None, min_length=1)
    uri: str | None = Field(default=None, min_length=1)

    @model_validator(mode="after")
    def _names_exactly_one(self) -> Self:
        if (self.file_id is None) == (self.uri is None):
            msg = "name the file to link by exactly one of `file_id` and `uri`"
            raise ValueError(msg)
        return self


class FileLinkError(BaseModel):
    """Why one file got no link — a value, never a raised error.

    `code` is the platform's registry code: `request.invalid` naming `file_id` or `uri` (an unknown file, one
    deleted meanwhile, or one whose upload has not finished), `pipelex.storage.uri_invalid` (a malformed address)
    or `pipelex.org.mismatch` (another organization's address), and stays a `str` so a code a later platform adds
    still reads; `detail` is the sentence a person reads.
    """

    model_config = ConfigDict(extra="allow")

    code: str
    detail: str


class FileLinked(BaseModel):
    """A requested file's link: a presigned `GET` valid for fifteen minutes, and `error` is `None`."""

    model_config = ConfigDict(extra="allow")

    file_id: str | None
    """The record linked: the one asked for, or for an address, the record whose name the link carries;
    `None` for an address no record holds, a file stored before records existed."""

    uri: str
    """The address the link reads."""

    name: str
    """The name the download saves under, which the link's `Content-Disposition` carries."""

    media_type: str
    """The file's type, which decides whether a browser shows it in place or downloads it."""

    url: str
    """A presigned `GET` of the file, valid for fifteen minutes; a bearer capability, so keep it out of logs."""

    expires_at: str
    """ISO-8601 UTC instant the link stops working."""

    error: None


class FileLinkRefused(BaseModel):
    """A requested file that got no link: `error` says why, and the link fields are `None`."""

    model_config = ConfigDict(extra="allow")

    file_id: str | None
    """The file id as requested, or `None` when the file was named by its address."""

    uri: str | None
    """The address as requested, or `None` when the file was named by its id."""

    name: None
    media_type: None
    url: None
    expires_at: None
    error: FileLinkError


FileLink: TypeAlias = FileLinked | FileLinkRefused
"""One requested file's link, or why it has none. Branch on the class (`match link:`), never on the HTTP status:
the request is a `200` whenever every file got a verdict."""


class FileLinksResult(BaseModel):
    """The answer of `link_files`: exactly one `FileLink` per requested file, in the request's order.

    Read with the count of files requested in its validation context (`requested_files`), so an answer
    holding another count is refused as one the SDK cannot read.
    """

    model_config = ConfigDict(extra="allow")

    items: list[FileLink]

    @model_validator(mode="after")
    def _one_item_per_requested_file(self, info: ValidationInfo) -> Self:
        context = cast("object", info.context)
        requested = cast("dict[str, object]", context).get("requested_files") if isinstance(context, dict) else None
        if isinstance(requested, int) and len(self.items) != requested:
            msg = f"an answer to a request for {requested} file(s) holds {len(self.items)} item(s)"
            raise ValueError(msg)
        return self


class FileArchiveState(StrEnum):
    """Where an archive stands, the field a caller branches on. Read closed, as `@pipelex/sdk` checks it."""

    QUEUED = "queued"
    """Read it again shortly."""

    BUILDING = "building"
    """Read it again shortly."""

    READY = "ready"
    """Its `url` downloads the zip."""

    FAILED = "failed"
    """Its `failure` says why; a new request is the remedy."""


class FileArchiveSource(StrEnum):
    """How an archive's files were chosen. Read open on `FileArchive.source`."""

    FILES = "files"
    """By their ids, `file_ids`."""

    RUN = "run"
    """As one run's files, `run_id`."""


class FileArchiveFailureCode(StrEnum):
    """Why an archive failed. Read open on `FileArchiveFailure.code`; asking again is the remedy for both."""

    FILE_GONE = "file_gone"
    """A selected file was deleted before the zip was ready."""

    BUILD_FAILED = "build_failed"
    """The build failed, or did not finish within the hour, or the archive could not be queued."""


class FileArchiveFailure(BaseModel):
    """What a failed archive says about its failure."""

    model_config = ConfigDict(extra="allow")

    code: Annotated[FileArchiveFailureCode | str, Field(union_mode="left_to_right")]
    detail: str
    """A sentence for a person, naming the file when one was gone."""


class FileArchive(BaseModel):
    """One zip of an organization's files — what `request_file_archive` (`queued`) and `get_file_archive` answer.

    An archive is never a file: no list shows it, and it is gone a day after it was asked for, past
    `expires_at`, when reading it answers `404`.
    """

    model_config = ConfigDict(extra="allow")

    archive_id: str
    """The archive's id, `arc_…`."""

    name: str
    """The name the zip downloads under, ending in `.zip`."""

    state: FileArchiveState

    source: Annotated[FileArchiveSource | str, Field(union_mode="left_to_right")]

    run_id: str | None = None
    """The run whose files the archive holds, for a `run` archive; `None` otherwise."""

    file_count: int
    """How many files the zip holds."""

    total_bytes: int
    """The files' total size in bytes, before compression."""

    created_at: str
    """ISO-8601 instant the archive was asked for."""

    expires_at: str
    """ISO-8601 instant after which the archive is gone and reads as unknown, a day after `created_at`."""

    archive_bytes: int | None = None
    """The zip's own size in bytes, once it is ready; `None` until then."""

    ready_at: str | None = None
    """ISO-8601 instant the zip was complete; `None` until then."""

    failure: FileArchiveFailure | None = None
    """Why the archive failed; `None` unless `state` is `failed`."""

    url: str | None = None
    """A presigned `GET` of the zip, valid for fifteen minutes and signed with a `Content-Disposition` naming
    `name`, set only on a read of a `ready` archive; each read signs a fresh one. A bearer capability, so keep
    it out of logs."""

    url_expires_at: str | None = None
    """ISO-8601 instant `url` stops working; `None` without a link."""


class FileArchiveLimit(BaseModel):
    """The cap a `422` `pipelex.files.archive_too_large` names, in its problem's `limit` member.

    Read it with `FileArchiveLimit.model_validate((error.problem.model_extra or {})["limit"])`: `max_files` (500) or
    `max_total_bytes` (2,000,000,000), its `value`, and what the selection `reached`. For a run, the count
    stops as soon as it passes the cap, so `reached` is one more than `max_files` and means "at least".
    """

    model_config = ConfigDict(extra="allow")

    name: Literal["max_files", "max_total_bytes"]
    value: int
    reached: int


class DraftFileBlob(StrEnum):
    """What the copy into a draft did in the organization's blob store, the field its answer is discriminated on."""

    COPIED = "copied"
    """The bytes were copied under their SHA-256."""

    ALREADY_HELD = "already_held"
    """The store held the bytes, and nothing was copied."""


class DraftFileAdded(BaseModel):
    """The copied file as the draft's tree now names it."""

    model_config = ConfigDict(extra="allow")

    path: str
    """Its tree path."""

    sha256: str
    """The SHA-256 of its bytes, in lowercase hexadecimal."""

    size: int
    """Its size in bytes."""


class DraftFileFromFileResult(BaseModel):
    """The answer of `copy_file_into_draft`, a `200` discriminated on `blob`.

    Both values carry the file as the draft names it and the method as the draft write stored it, whose
    `updated_at` is the new draft token.
    """

    model_config = ConfigDict(extra="allow")

    blob: DraftFileBlob
    file: DraftFileAdded
    method: MethodData


class RunFilesState(StrEnum):
    """Whether a run's records are all written, the field a reader of its files branches on. Read closed."""

    LISTING = "listing"
    """The platform is still recording the run's files: read the page again before taking it as whole."""

    LISTED = "listed"
    """Every file of the run is recorded."""


class RunFileMark(StrEnum):
    """Where a file sits in its run. Read open on `RunFileEntry.mark`."""

    INPUT = "input"
    """What went in."""

    FINAL = "final"
    """What came out."""

    INTERMEDIATE = "intermediate"
    """What was made along the way."""


class RunFileEntry(BaseModel):
    """One file of a run, with its mark and the record a surface shows for it."""

    model_config = ConfigDict(extra="allow")

    mark: Annotated[RunFileMark | str, Field(union_mode="left_to_right")]

    input_name: str | None = None
    """For an input given by its address, the run's input that held it; `None` for an inline input and for
    the files the run made."""

    uri: str
    """The address the run took or wrote; a record a take moved to a copy says where it lives now in its own `uri`."""

    file: FileRecord | None = None
    """The record a surface shows for the file: for an input, the one of the member who started the run first,
    then the caller's, then the oldest. `None` for an input address no record holds."""


class RunInputLink(BaseModel):
    """A web link the run's inputs held, which gets no record: the platform neither fetched nor kept what it served."""

    model_config = ConfigDict(extra="allow")

    input_name: str
    """The run's input that held the link."""

    url: str
    """The link, as the run was given it."""

    warning: str
    """Why the link matters to a replay of the run: it must still serve the same file."""


class RunFilesPage(BaseModel):
    """One page of a run's files, sorted by where they sit in the run — `list_run_files`.

    The inputs given by their address and the web links come on the first page only; the run's own records,
    its inline inputs, its final outputs and the files it made along the way, are paged by address.
    `next_cursor` is opaque: pass it straight back to `list_run_files`; `None` is the last page. `state` is
    `listing` until the platform has recorded every file of the run, a few seconds after it ends, so a client
    showing a run that just ended reads it again until it is `listed`.
    """

    model_config = ConfigDict(extra="allow")

    pipeline_run_id: str
    state: RunFilesState
    inputs: list[RunFileEntry]
    """What went in: the inputs by address (first page only), then the inline inputs."""

    outputs: list[RunFileEntry]
    """What came out: the run's final outputs."""

    intermediates: list[RunFileEntry]
    """What was made along the way."""

    links: list[RunInputLink]
    """The web links the inputs held (first page only)."""

    next_cursor: str | None


# ── Run records (`/v1/runs`) ─────────────────────────────────────────────
#
# The run-lifecycle status/results/start routes already live on the client
# (`runs.py`); these are the remaining catalog-style paged list, the single-run
# detail read, and the admin-update route.


class RunHistoryItem(BaseModel):
    """One row of the run list — `GET /v1/runs`, of one method or of every method.

    What a run-history row shows, and nothing else: which run, which method it ran and which
    version of it, who started it, its status, when it started and finished, which pipe it ran, for
    a failed run why, and whether its results can be read. A list across methods names each row's
    method and author by id, so a client names them from the catalog and the organization's members.
    The rest of a run record — its organization, its workflow id, its result prefix — is only
    meaningful once a run is opened, which `get_run_detail` serves.
    """

    model_config = ConfigDict(extra="allow")

    pipeline_run_id: str
    method_id: str
    """The bare catalog id of the method the run ran, whichever version or draft it was."""

    created_by_user_id: str
    """The canonical user id of the member who started the run."""

    status: RunStatus
    created_at: str
    finished_at: str | None = None
    pipe_code: str | None = None
    """The pipe that ran, when it was named. A run that named none, and so started at the
    method's own entry pipe, has none to report, so the platform serves this as null."""

    error: LenientProblem = None
    """The problem the run ended with, served as on the run detail, so opening a failed run from history
    shows why without another read. `None` on a completed run, on one that ended without a problem stored,
    and when what the platform served is no problem document (see `RunRead.error`)."""

    method_version: StrictInt | Literal["draft"] | None = None
    """Which version of the method the run ran — a number, `"draft"`, or `None` for an inline
    source (see `PipelineRun.method_version`). The history lists the runs of every version and of
    the draft together, so this is how a row says which one it was. Read strictly, as
    `PipelineRun.method_version` is."""

    source_digest: str | None = None
    """The digest of the files the run ran (see `PipelineRun.source_digest`)."""

    results_stored: StrictBool | None = None
    """Whether the platform stored the run's results, so `get_run_result` can read them: `True` exactly
    when the run is `COMPLETED` with its results stored, `False` on every other row. Only while the run is
    still queued or running (`PENDING`, `STARTED`, `RUNNING`) does `False` mean "not yet". On a run that
    ended any other way than `COMPLETED` it is `False` for good, there being no results to read, and on a
    `COMPLETED` run it is `False` for good when the result went inline to the caller that started it, as a
    blocking `execute` run's does, and the results read of such a run answers `404 run.results_not_stored`,
    so a history asks for no results on that row. Where the results are stored stays off the list. `None` on
    a row from a platform that predates the field, which says nothing either way: it does not mean `False`.
    Read strictly, since a caller branches on it: a value that is not a boolean, such as
    the string `"true"` or the number `1`, is never coerced, and the row carrying it is an answer the SDK
    cannot read."""


class PipelineRun(BaseModel):
    """A whole run record — the base of `RunDetail`, the shape `GET /v1/runs/{id}` serves."""

    model_config = ConfigDict(extra="allow")

    pipeline_run_id: str
    method_id: str | None = None
    """The stored method this run is linked to, when there is one. An ad-hoc run from an
    inline bundle belongs to no stored method, so the platform serves this as null."""

    pipe_code: str | None = None
    """The pipe that ran, when it was named. A run that named none, and so started at the
    method's own entry pipe, has none to report, so the platform serves this as null."""

    org_id: str | None = None
    created_by_user_id: str | None = None
    workflow_id: str | None = None
    status: RunStatus
    result_url: str | None = None
    error: LenientProblem = None
    """The problem the run ended with (see `RunRead.error`), `None` when there is none or what the platform
    served is no problem document."""
    created_at: str
    finished_at: str | None = None
    method_version: StrictInt | Literal["draft"] | None = None
    """Which version of its method the run ran: the version number for a run addressed by a bare
    id (the latest published version) or by `mt_…@<n>`, `"draft"` for one addressed by
    `mt_…@draft`, and `None` for a run of an inline source — or a run a platform recorded before
    it recorded versions. Read strictly: a value that is neither an integer nor `"draft"`, such as
    a boolean, a numeric string or a float, is never coerced into a version, and the record
    carrying it is an answer the SDK cannot read."""

    source_digest: str | None = None
    """The digest of the sources a run sent as text, `mthds_contents` or a `files` map of text
    entries, as 64 lowercase hexadecimal characters. Not a tree digest: a run's method tree is named
    by `RunDetail.tree_digest`. `None` when the platform never held the sources as text: a run of a
    saved method, a `method_ref` run, a map with a Base64 or hash entry, or a run recorded before it."""


class RunDetail(PipelineRun):
    """One run read on its own — `GET /v1/runs/{id}`.

    Adds the two heavy fields the list and the polled status deliberately leave out (their
    cost scales with page size and poll rate respectively). `mthds_contents` is what the run
    actually executed, and the only record of it: a method edited since the run no longer
    describes what happened.
    """

    mthds_contents: list[str] | None = None
    inputs: dict[str, Any] | None = None
    request_id: str | None = None
    """The id of the request that started the run — the one to quote to support, and the one the
    platform and the runner logged it under. `None` for a run saved before the platform recorded it,
    and on a server that does not serve it. The run list does not carry it; the status read does, as
    `RunRead.request_id`."""

    tree_digest: str | None = None
    """The tree digest (`sha256:` and 64 lowercase hexadecimal characters) of the method tree the run
    sent as `files`, the files it sent in `resources` joined to it: the run's method by content, in the
    form of `MethodData.draft_digest`, so a run of a tree identical to a version's records that
    version's `tree_digest`. `None` for a run that sent no tree, and on a run recorded before it."""

    crate_fingerprint: str | None = None
    """The fingerprint of the crate the runner loaded the run's method into, when the runner reported it."""

    callback_urls: list[str] | None = None
    """The webhook URLs the run registered in `callback_urls`, each redacted to its scheme, its host and a port
    other than the scheme's default, with `/***` in place of a path or query string. `None` for a run that
    registered none, and on a server that does not serve it. Its deliveries are read with
    `list_run_webhook_deliveries`."""


class RunListInclude(StrEnum):
    """What the run list adds to its page on request — the `include` of `list_runs`."""

    FACETS = "facets"
    """The page's `facets`, the counts of the filters (`RunListFacets`)."""


class RunCount(BaseModel):
    """How many runs a count found, and whether it read them all: when `is_exact` is `False`, at least `count`."""

    model_config = ConfigDict(extra="allow")

    count: StrictInt
    is_exact: StrictBool


class RunChoiceCount(BaseModel):
    """How many runs one choice of a filter would show."""

    model_config = ConfigDict(extra="allow")

    value: str
    """The choice, as its filter's query parameter takes it: a version's number or `draft`, a member's
    user id, a status, or a date choice's instant exactly as it was sent."""

    count: StrictInt
    """The runs ticking it alone would list, over every page; `0` for a choice the other filters empty."""


class RunListFacets(BaseModel):
    """What a filter bar shows beside one method's run list — `RunPage.facets`, when
    `include=RunListInclude.FACETS` asked for it.

    **Each choice is counted with the search and every other filter, never its own**, so its count is
    what ticking that choice alone would show. The period is the date filter: the `created_from`
    counts ignore the list's `created_from` and `created_to`, and every other count applies them but
    `total`, which applies no filter at all. The counts are of the whole list, whatever the page's
    `limit` and `cursor`, and only of the runs the caller may see.
    """

    model_config = ConfigDict(extra="allow")

    total: RunCount
    """The method's runs, with no search and no filter."""

    matched: RunCount
    """The runs the search and every filter keep."""

    versions: list[RunChoiceCount]
    """Every version the method's runs used, newest first and `draft` last, the ones at `0` included."""

    created_by: list[RunChoiceCount]
    """Every member who started one of the method's runs, largest count first, the ones at `0` included."""

    statuses: list[RunChoiceCount]
    """Every run status, in the platform's order, the ones at `0` included."""

    created_from: list[RunChoiceCount]
    """One count per `facet_created_from` sent, in the order sent; empty when none was."""

    is_exact: StrictBool
    """Whether the platform read every run of the method. When `False`, it read the newest ones alone:
    every count is a lower bound, and a version or a member found only in older runs is missing from
    `versions` or `created_by`, even while its own filter is set. Keep showing a choice that is ticked,
    with no number when the facets hold none."""


class RunPage(BaseModel):
    """One page of the run list — `{items, next_cursor}`, and `facets` when asked for.

    Same opaque-cursor contract as `MethodPage`: pass `next_cursor` straight back, with the same
    filters, since the cursor of one list is refused on another, and a `None` means the last
    page.

    Under any filter but the dates a page can hold fewer rows than `limit`, or none, and still
    carry a `next_cursor`: the platform may apply them after its index read, so an empty page is
    not the end of the history, and only a `None` cursor is. `iterate_runs` keeps following the
    cursor through such a page.
    """

    model_config = ConfigDict(extra="allow")

    items: list[RunHistoryItem]
    next_cursor: str | None

    facets: RunListFacets | None = None
    """The counts of the filters, when `include=RunListInclude.FACETS` asked for them; `None` otherwise,
    and from a platform that does not serve them."""


class UpdateRunInput(BaseModel):
    """The admin/manual run-status patch — `status` is a free string here."""

    status: str
    result_url: str | None = None
    finished_at: str | None = None
