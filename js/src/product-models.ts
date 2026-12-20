/**
 * Pipelex-product wire models — the snake_case JSON shapes the hosted-product
 * routes (`/v1/me`, `/v1/methods` and its examples, `/v1/method-templates`, `/v1/organizations`, `/v1/branding`, `/v1/billing/*`,
 * `/v1/pipelex-api-keys`, `/v1/onboarding/submit`,
 * `/v1/resolve-storage-url`, `/v1/upload/grant`, `/v1/files`, `/v1/runs`) speak.
 *
 * These are the management surface a consumer (today the Pipelex Studio, `pipelex-studio`) hand-rolls.
 * The wire is snake_case; any camelCase remap is a consumer's UI concern and
 * stays in the consumer. Each model holds only the fields the product actually
 * consumes — not a speculative mirror of every server field.
 */

import type { Problem } from "mthds/protocol";
import type { MethodTreeForms } from "./method-trees.js";
import type { PipelexValidationResult } from "./models.js";
import type { RunStatus } from "./runs.js";

// ── User profile (`/v1/me`) ─────────────────────────────────────────────

export interface UserProfile {
  email: string;
  user_id: string;
  full_name: string;
  /** ISO timestamp the user completed onboarding; absent/null until they do. */
  onboarding_completed_at?: string | null;
}

// ── Methods catalog (`/v1/methods`) ──────────────────────────────────────
//
// A saved method has a draft and published versions. Its DRAFT is a method tree, the same
// files a run takes, with the editor's `input_data`: written freely by `writeDraft`, never
// validated on write. A VERSION is an immutable copy of the draft's tree, numbered from 1
// and never reused, written only by `publishMethod` and only when the draft validates and
// runs. Each names its tree by its digest, and a read lists the tree's files with a link to
// each one's bytes (see `docs/method-trees.md`). A bare `method_id` runs the latest
// published version, `mt_…@<n>` a fixed version and `mt_…@draft` the draft; the method
// routes themselves take a bare id (`parseMethodSelector` strips a suffix).

/**
 * One file of a saved method's tree, as `getMethod` and `getMethodVersion` list it, in tree path
 * order. `writeMethodTree` downloads and writes a listing.
 */
export interface SavedMethodFile {
  /** Its tree path. */
  path: string;
  /** The SHA-256 of its bytes, 64 lowercase hex characters. */
  sha256: string;
  /** Its size in bytes. */
  size: number;
  /**
   * A link to its bytes, signed by storage, which any HTTP client reads with no credential. It is
   * a bearer credential until it expires: keep it out of logs, messages and stored records.
   */
  url: string;
  /** ISO-8601 UTC instant the link stops working, about fifteen minutes after the read. */
  expires_at: string;
}

/**
 * One image directly under a method tree's `thumbnails/` folder, as the publish that recorded it on
 * a version measured it from its bytes. Its aspect ratio is never declared: read it from `width`
 * and `height`, and draw the thumbnail closest to the shape you draw. A version records only the
 * valid ones (a PNG, JPEG or WebP of at least 800×400 pixels), so an image the platform refused is
 * simply absent.
 */
export interface MethodThumbnail {
  /** The image's tree path, `thumbnails/` and its file name. */
  path: string;
  /** The media type sniffed from its bytes: `image/png`, `image/jpeg` or `image/webp`. */
  media_type: string;
  /** Its width in pixels, as a browser draws it. */
  width: number;
  /** Its height in pixels, as a browser draws it. */
  height: number;
  /** The SHA-256 of its bytes, 64 lowercase hex characters: its hash in the tree. */
  sha256: string;
}

/**
 * One published version without its files — what `listMethodVersions` lists, what a
 * method read carries as `latest_published`, and what a publish answers as `version`.
 *
 * Read from another organization's public method, it carries no `published_by`, since the
 * publisher's user id does not cross organizations, and no `note`.
 */
export interface MethodVersionSummary {
  /** The version number, from 1, never reused and never renumbered. */
  version: number;
  /**
   * The digest of the version's tree, `sha256:` and 64 lowercase hex characters — the same
   * function as the method's `draft_digest`, so equal digests mean the same files would run.
   * `null` for a version stored before methods were trees and never rewritten as one.
   */
  tree_digest: string | null;
  /**
   * The runner's `crate.fingerprint` for the bundle (`POST /v1/resolve`), which covers its
   * meaning rather than its bytes and is what generated client code is checked against.
   * `null` when the runner validated the bundle but could not resolve it in memory, as for a
   * bundle that depends on another method by address.
   */
  crate_fingerprint: string | null;
  /** The version of the runner that validated the bundle and computed the fingerprint. */
  runner_version: string | null;
  /** The method's description at publish time, as the draft held it (see `MethodData.description`). */
  description: string | null;
  /**
   * The method's categories at publish time, as its manifest declared them (see
   * `MethodData.categories`); absent from a platform that predates them.
   */
  categories?: string[];
  /**
   * The valid images directly under the version's `thumbnails/` folder, in tree path order, as
   * the publish measured them; empty when the version records none, and absent from a platform
   * that predates them.
   */
  thumbnails?: MethodThumbnail[];
  /** ISO-8601 UTC instant of the publish. */
  published_at: string;
  /**
   * The publisher's canonical user id, or `system:publish-initial` for a version the one-time
   * migration wrote for a method saved before versions existed. Absent when another organization
   * reads a public method.
   */
  published_by?: string;
  /**
   * Where the version came from when the platform published it itself, such as
   * "Copied from the template Invoices" on version 1 of a copy made from a template; `null` on a
   * version a person published. Absent when another organization reads a public method, and from a
   * platform that predates it.
   */
  note?: string | null;
}

/**
 * One published version with its files — `getMethodVersion`. It carries no `name`, which
 * belongs to the method and changes without a publish, and no `input_data`, which is the
 * editor's form state and not part of what a caller runs. Read from another organization's public
 * method, it carries no `published_by` and no `note`, and its files are linked in the organization
 * that holds it.
 */
export interface MethodVersion extends MethodVersionSummary {
  method_id: string;
  /** The version's tree, one entry per file in tree path order, each with a link to its bytes. */
  files: SavedMethodFile[];
}

/**
 * A saved method — `createMethod`, `writeDraft`, `renameMethod`, and the `method` of every
 * publish outcome; `getMethod` answers it with the draft's files (`MethodDetail`) for the caller's
 * own method, and another organization's public one as a `PublicMethodDetail`. Its draft is
 * named by `draft_digest`; the latest published version is summarized in `latest_published`.
 *
 * The publish state a client shows is derived, never stored: never published
 * (`latest_version` is `null`), published with the draft unchanged (`draft_digest` is not
 * `null` and equals `latest_published.tree_digest`), or published with the draft ahead (they
 * differ).
 */
export interface MethodData {
  method_id: string;
  org_id: string;
  created_by_user_id: string;
  name: string;
  /** The editor's form inputs, saved with the draft and outside its digest. */
  input_data?: Record<string, unknown> | null;
  /** Legacy persisted output spec; optional. */
  pipe_output?: Record<string, unknown> | null;
  /**
   * The draft's description, read from its files: the `description` of its `METHODS.toml`
   * manifest, else the top-level `description` of its primary bundle, else its main pipe's, a
   * blank one counting as none at each step. Read-side only: the server recomputes it from the
   * draft on every draft write, so it never appears on the write contract.
   */
  description?: string | null;
  /**
   * The draft's categories, read from its manifest's `categories` under `[package]`: each
   * well-formed slug, such as `human-resources`, once, in its declared order, whether or not it is
   * on the catalog's list; empty for a draft with no manifest or none well-formed, and absent from
   * a platform that predates them. The catalog shows a template under those on its list alone,
   * which `listMethodCategories` reads, each category with its labels.
   */
  categories?: string[];
  created_at: string;
  /**
   * **The draft's token.** It moves on every draft write and on nothing else: creation sets
   * it, and neither a rename nor a publish moves it. Echo it verbatim — the platform compares
   * the strings — as `expected_updated_at` on the next `writeDraft`, or as
   * `expected_draft_updated_at` on `publishMethod`, so neither ever overwrites or publishes a
   * draft the caller has not seen.
   */
  updated_at: string;
  /**
   * The draft's tree digest, `sha256:` and 64 lowercase hex characters; `null` for an empty
   * draft. `input_data` is outside it, so saving only the form inputs moves the token and leaves
   * the digest as it was.
   */
  draft_digest: string | null;
  /** The number of the latest published version; `null` when the method was never published. */
  latest_version: number | null;
  /** The latest published version's summary; `null` when the method was never published. */
  latest_published: MethodVersionSummary | null;
  /**
   * Where the method is in the erasure cascade; absent or `null` on a normal method. Every
   * method route refuses a method whose erasure has started with a `409`
   * `pipelex.catalog.being_deleted`, so a method read seldom carries it; `MethodSummary` carries the
   * same field on the list, where a method mid-erasure stays listed.
   */
  deletion_state?: MethodDeletionState | null;
  /**
   * The method this one was copied from, on a method `copyMethod` made; `null` on a method
   * created afresh, and absent from a platform that predates copies. Written once, when the copy
   * is made, and never rewritten. The list rows (`MethodSummary`) do not carry it.
   */
  copied_from?: MethodCopiedFrom | null;
  /**
   * Who may see the method: `internal`, the members of the organization that holds it, or
   * `public`, every organization, which reads, runs and copies its published versions. Only an
   * admin of the platform sets it, and no route of this client writes it. Absent from a platform
   * that predates it, which means `internal`, and read open, so a value a later platform adds
   * arrives as its raw string. The list rows (`MethodSummary`) do not carry it.
   */
  visibility?: MethodVisibility | (string & {});
  /**
   * The ids of the catalogs whose layouts a builder switched off, which no host draws: it draws the
   * plain page instead, and the layouts are kept. Written whole by `setMethodLayoutsOff`, it acts at
   * once and holds across every publish. Absent from a platform that predates it, which means none.
   * The list rows (`MethodSummary`) do not carry it.
   */
  layouts_off?: string[];
}

/** Who may see a method — `MethodData.visibility`. */
export type MethodVisibility = "internal" | "public";

/**
 * The method a copy was made from, as it stood at the copy — `MethodData.copied_from`. Opaque ids
 * only, never a name: the original may have changed or been erased since, and its organization
 * may be one the reader does not belong to, so nothing here is a link the reader can follow
 * unless they belong to that organization.
 */
export interface MethodCopiedFrom {
  /** The canonical id of the organization that holds the original. */
  org_id: string;
  /** The original's method id. */
  method_id: string;
  /**
   * The digest of the original's draft the copy took; `null` for an empty draft, and for a copy of
   * another organization's public method, which takes a published version rather than the draft.
   */
  draft_digest: string | null;
  /**
   * The published version the copy took, on a copy of another organization's public method;
   * `null` or absent on a copy of a draft.
   */
  version?: number | null;
}

/**
 * A saved method of the caller's organization with its draft's files — what `getMethod` answers
 * for one of the caller's own methods. `files` lists the draft's tree in tree path order, each
 * file with its SHA-256, its size and a link to its bytes valid for about fifteen minutes, and is
 * empty for an empty draft; `writeMethodTree` brings it to disk.
 */
export interface MethodDetail extends MethodData {
  files: SavedMethodFile[];
}

/**
 * Another organization's public method, as a reader outside that organization sees it — what
 * `getMethod` answers for a method of another organization that is public. It is the latest
 * published version, never the draft: `description` and `categories` are that version's, and
 * `files` is its tree, linked in the organization that holds it, which `writeMethodTree` writes
 * as it writes any listing.
 *
 * It carries nothing of the draft and nothing of the owner's people: no `updated_at` (the draft's
 * token), `draft_digest`, `input_data`, `pipe_output`, `created_by_user_id`, `copied_from` or
 * `deletion_state`, and its `latest_published` no `published_by` or `note`. So `"updated_at" in method`
 * tells a `MethodDetail` from it. Every write of it is the owner's alone: from another
 * organization, a write answers `404` `pipelex.catalog.not_found`, while `copyMethod` copies it and
 * the run routes run it by its bare id or `mt_…@<n>`, never `@draft`.
 */
export interface PublicMethodDetail {
  method_id: string;
  /** The canonical id of the organization that holds the method. */
  org_id: string;
  name: string;
  /** The latest published version's description. */
  description: string | null;
  /** The latest published version's categories, as its manifest declared them. */
  categories: string[];
  created_at: string;
  /** The number of the latest published version, the one a reader reads, runs and copies. */
  latest_version: number;
  /** The latest published version's summary, without its publisher. */
  latest_published: MethodVersionSummary;
  /** `public`: another organization reads a method only while it is public. */
  visibility: MethodVisibility | (string & {});
  /**
   * The ids of the catalogs whose layouts no host draws, as on `MethodData.layouts_off`: a reader
   * of the method draws the plain page for those. Absent from a platform that predates it.
   */
  layouts_off?: string[];
  /** The latest published version's tree, one entry per file in tree path order. */
  files: SavedMethodFile[];
}

/** Where a method is in the erasure cascade; absent on a normal method. */
export type MethodDeletionState = "pending" | "in_progress" | "failed";

/**
 * The `202` acceptance of `DELETE /v1/methods/{id}` — returned the moment the
 * erasure is CLAIMED and handed off, not when it completes.
 *
 * Nothing in this body means "done": completion is the method's row
 * disappearing from `listMethods`. What the body buys you is a claim you can
 * log and correlate (`deletion_job_id`) and the state the cascade started in.
 */
export interface MethodDeletionAccepted {
  method_id: string;
  deletion_state: MethodDeletionState;
  deletion_job_id: string;
}

/**
 * One row of the method LIST — deliberately much smaller than `MethodData`.
 *
 * The list is served from a narrow DynamoDB index projection, so a method's files
 * are **not here and never will be**. That is the whole point: a list that returned
 * every method's full bundle hit DynamoDB's 1 MB page cap at a couple hundred methods
 * and silently returned a SHORT ARRAY — methods vanished from the UI with no error at
 * all. Use `getMethod(id)` when you need the files.
 *
 * `updated_at` is absent by design too. The catalog is ordered by `created_at`
 * (immutable — over a mutable sort key a cursor duplicates and skips rows), and
 * displaying a different timestamp from the one it sorts by makes "newest
 * first" unreadable.
 *
 * The row carries the method's publish state, so a list tells its methods apart without
 * reading each one: never published (`latest_version` is `null`), published with the draft
 * unchanged (`draft_digest` is not `null` and equals `latest_published.tree_digest`), or
 * published with the draft ahead (they differ). The three fields are absent from a platform that
 * does not serve them.
 *
 * It also names who created the method (`created_by_user_id`), so a list can show each row's
 * author from the organization's members, absent from a platform that does not serve it.
 */
export interface MethodSummary {
  method_id: string;
  name: string;
  description?: string | null;
  created_at: string;
  /** The canonical user id of the member who created the method; absent from an older platform. */
  created_by_user_id?: string;
  /**
   * Set while an erasure cascade is running. A method mid-deletion stays IN the
   * list — so the UI can render it as "Deleting…" — while `getMethod` refuses
   * it with a 409.
   */
  deletion_state?: MethodDeletionState | null;
  /** The number of the latest published version; `null` when the method was never published. */
  latest_version?: number | null;
  /** The latest published version's summary; `null` when the method was never published. */
  latest_published?: MethodVersionSummary | null;
  /** The draft's tree digest, as `MethodData.draft_digest`; `null` for an empty draft. */
  draft_digest?: string | null;
}

export interface ListMethodsQuery {
  /**
   * Case-insensitive substring match over a method's name and description,
   * applied SERVER-side across the whole catalog. Filtering one page
   * client-side would be searching 50 of 10,000 and calling it a search.
   */
  q?: string;
  /**
   * `true` lists only the methods with a published version, `false` only those never
   * published; omitted, both. It combines with `q`, and like `q` it filters after the index
   * read, so a page can come back empty and still carry a `nextCursor`.
   */
  published?: boolean;
  /**
   * Only the methods one member created: `"me"` for the caller's own, resolved by the platform
   * from the authenticated identity, or that member's user id; omitted, every member's. Sent as
   * `created_by`. It combines with `q` and `published`, and like them it filters after the index
   * read, so a page can come back empty and still carry a `nextCursor`. A user id naming nobody
   * lists nothing.
   */
  createdBy?: string;
  /** Page size. The API defaults to 50 and caps at 200. */
  limit?: number;
  /** Opaque `nextCursor` from the previous page. */
  cursor?: string;
}

/**
 * One page of the method catalog, newest first.
 *
 * `nextCursor` is opaque — pass it straight back to `listMethods` to continue;
 * `null` means this was the last page. There is deliberately no total:
 * counting would mean reading the whole catalog, which is the cost paging
 * exists to avoid.
 *
 * Under `q`, `published` or `createdBy` a page can hold fewer rows than `limit`, or none, and still carry
 * a `nextCursor`: the filters run after the index read, so an empty page is not the end of
 * the list, and only a `null` cursor is. `iterateMethods` keeps following the cursor through
 * such a page.
 */
export interface MethodPage {
  items: MethodSummary[];
  nextCursor: string | null;
}

/**
 * A method's tree in the four forms a save takes, of which a save gives at most one (see
 * `MethodTreeForms`):
 *
 * - `directory`, a method directory on disk, listed by the `mthds` package's lister under the
 *   standard's membership rule and the deployment's limits (Node only);
 * - `contents`, each file's bytes or text by tree path;
 * - `tree`, a tree whose files the client reads, such as the `MethodTree` the `mthds` package's
 *   `listMethodTree` lists from a directory;
 * - `files`, the MTHDS standard's map of file entries, the same `files` a run takes, sent as
 *   given: a file's text, `{ base64 }`, or `{ sha256, size }` for bytes the organization holds.
 *
 * A `directory`, `contents` or `tree` travels inline when its inline map weighs 256 KiB or less
 * and no more than the inline limit the platform announces, or when the platform keeps no blob
 * store, and otherwise by hash, after the client uploads the files the organization lacks (see
 * `docs/method-trees.md`). On a save, `files: null` empties the draft.
 */
export type MethodTreeInput = MethodTreeForms;

/**
 * The create payload — `createMethod`. A new method holds its tree as its draft and has no
 * version yet; with no tree, the draft is empty. Its draft is then written with `writeDraft`
 * and its name changed with `renameMethod`.
 */
export interface MethodWriteInput extends MethodTreeInput {
  name: string;
  input_data?: Record<string, unknown> | null;
}

/**
 * The draft write — `writeDraft`, `PUT /v1/methods/{id}/draft`. It never validates: a draft
 * may be invalid, and an autosave of work in progress often is.
 *
 * The write replaces the draft's whole tree, given in exactly one form (see `MethodTreeInput`):
 * `files: null` empties the draft, and a draft giving no tree is refused, so keeping the stored
 * files means sending them again.
 */
export interface MethodDraftInput extends MethodTreeInput {
  /**
   * The editor's form inputs. Three-way too: **omit** keeps the stored inputs, an explicit
   * `null` clears them, and any other value replaces them.
   */
  input_data?: Record<string, unknown> | null;
  /**
   * The draft token the caller last saw — the `updated_at` of the method it last read or
   * wrote, echoed verbatim. With it the write is a compare-and-swap: a draft that moved since
   * is refused with a `409` whose `code` is `pipelex.catalog.update_conflict`, and nothing is written.
   * Omitted, the write is last-writer-wins.
   */
  expected_updated_at?: string;
}

/** The rename — `renameMethod`, `PATCH /v1/methods/{id}`. It moves no token. */
export interface MethodRenameInput {
  /** The method's new name, non-empty. */
  name: string;
  /**
   * The name this rename expects to replace. Given, the rename lands only while the method still
   * holds it, and is otherwise a `409` `pipelex.catalog.update_conflict` naming `expected_name`
   * with nothing written. Omitted, the rename is unconditional.
   */
  expected_name?: string;
}

/** The publish — `publishMethod`, `POST /v1/methods/{id}/publish`. */
export interface MethodPublishInput {
  /**
   * The draft token the caller last saw (`MethodData.updated_at`), echoed verbatim. Required: a
   * publish never takes a draft its caller has not seen, so a draft that moved since is
   * refused with a `409` whose `code` is `pipelex.catalog.update_conflict`, and nothing is published.
   */
  expected_draft_updated_at: string;
}

/** What a publish did with the draft — the discriminant of `MethodPublishResult`. */
export type MethodPublishOutcome = "published" | "unchanged" | "refused";

/**
 * Why a draft was not published:
 *
 * - `invalid`: it does not validate;
 * - `not_runnable`: it validates with pending signatures, so it is valid but does not run yet;
 * - `thumbnail_missing`: the method is public, and the draft's tree holds no file directly under
 *   `thumbnails/`, or none was read in time;
 * - `thumbnail_invalid`: the method is public, and no file directly under the draft's
 *   `thumbnails/` is a valid thumbnail (a PNG, JPEG or WebP of at least 800×400 pixels);
 * - `storage_reference`: the method is public, and a `.mthds` file of the draft names a
 *   `pipelex-storage://` file, which other organizations cannot read;
 * - `showcase_missing`: the method is public, and the draft's tree holds no showcase for other
 *   organizations to look at. Reserved: the platform states it and does not raise it yet.
 *
 * `thumbnail_missing`, `thumbnail_invalid`, `storage_reference` and `showcase_missing` refuse only
 * a public method's publish, so that the card of a template never loses its picture, every
 * organization can run what it reads, and a template never appears with nothing to show.
 */
export type MethodPublishRefusalReason =
  | "invalid"
  | "not_runnable"
  | "thumbnail_missing"
  | "thumbnail_invalid"
  | "storage_reference"
  | "showcase_missing";

/** A publish that wrote a new version. */
export interface MethodPublished {
  outcome: "published";
  /** The new version's summary. */
  version: MethodVersionSummary;
  method: MethodData;
}

/**
 * A publish with nothing to publish: the draft's digest equals the latest version's, so no
 * runner was asked. Also the answer to the loser of two concurrent publishes of the same draft.
 */
export interface MethodPublishUnchanged {
  outcome: "unchanged";
  /** The existing latest version's summary. */
  version: MethodVersionSummary;
  method: MethodData;
}

/** A publish the draft's content refused: nothing was published. */
export interface MethodPublishRefused {
  outcome: "refused";
  /**
   * Why: a `MethodPublishRefusalReason`, or the raw string of one this SDK does not know, which a
   * later platform may add. A refusal is a verdict whatever its reason, so show its `message`
   * when the reason is one you do not handle.
   */
  reason: MethodPublishRefusalReason | (string & {});
  /**
   * Says why, for a person; for `not_runnable`, that the draft "is valid but does not run yet",
   * and for the thumbnail refusals, what the image must be.
   */
  message: string;
  /**
   * The runner's `POST /v1/validate` answer for the draft, read member by member as `validate`
   * reads it: an invalid arm whose `errors`, problem items, say what to fix, or, for
   * `not_runnable` and the refusals of a public method, the valid arm. An entry that names no
   * fault is left out, and a member the standard declares is kept only when it is well-formed.
   */
  validation: PipelexValidationResult;
  method: MethodData;
}

/**
 * The answer of `publishMethod`, a `200` discriminated on `outcome` because each arm is a
 * verdict about the draft's content. Branch on `outcome`, never on the status: a stale token,
 * a method being deleted, a draft with no `.mthds` file or an unreachable runner are thrown as
 * `ApiResponseError` instead, since they produce no verdict about the content.
 */
export type MethodPublishResult = MethodPublished | MethodPublishUnchanged | MethodPublishRefused;

/** Query for one page of a method's versions. */
export interface ListMethodVersionsQuery {
  /**
   * Page size, from 1 to 100; the API defaults to 20 and refuses a `limit` outside that range
   * with a `422`.
   */
  limit?: number;
  /** Opaque `nextCursor` from the previous page. */
  cursor?: string;
}

/**
 * One page of a method's published versions, newest first, without their sources.
 *
 * `nextCursor` is opaque — pass it straight back to `listMethodVersions` to continue; `null`
 * means this was the last page. Versions are read whole on the server, so a page may be short
 * while `nextCursor` is set. A method never published answers an empty page.
 */
export interface MethodVersionPage {
  items: MethodVersionSummary[];
  nextCursor: string | null;
}

/**
 * Where a prepared method snapshot is read, until when, and which revision of the method it holds
 * — `createMethodSnapshot`.
 */
export interface MethodSnapshotLink {
  /**
   * The link, on the API's own address. Any HTTP client reads the snapshot there with no API key, as
   * often as needed until `expires_at`. It is a bearer credential until then, and the snapshot holds
   * the method's `.mthds` files: keep it out of logs, messages and stored records.
   */
  url: string;
  /** When the link stops being served, an hour after it was prepared, ISO 8601 in UTC. */
  expires_at: string;
  /**
   * The revision the snapshot holds, `mt_…@<version>` or `mt_…@draft`, never a bare id: a bare id
   * asked for is pinned to the version it named.
   */
  method_id: string;
}

// ── The template catalog (`/v1/method-templates`, `/v1/method-categories`) ─
//
// A template is a public method held by the organization the deployment names as its templates
// organization, with a published version. Every organization reads the same catalog: the templates
// a named ordering lists lead, in its order, and the others follow by name. A template reads, runs
// and copies by its `method_id` as any public method does. The catalog's categories are a list an
// admin of the platform keeps, in its order, each with its labels in the languages it has been
// given; a template shows under the categories its manifest declares that are on the list.

/**
 * One category of the catalog's list: the slug a manifest declares, and the labels a person reads.
 */
export interface MethodCategory {
  /** The stable slug, such as `human-resources`, which a method's `categories` hold. */
  slug: string;
  /**
   * The English label, such as `Human resources`: what a client that does not translate shows, and
   * what one that does falls back on for a language `labels` lacks.
   */
  label: string;
  /**
   * The label in each language the platform holds one for, by language tag, such as
   * `{ en: "Human resources", fr: "Ressources humaines" }`; `labels.en` equals `label`. A category
   * stored before the platform spoke a language lacks a label in it, so read `labels[locale] ??
   * label`.
   */
  labels: Partial<Record<string, string>>;
}

/** One thumbnail of a template's latest published version, with a link to its bytes. */
export interface MethodTemplateThumbnail extends MethodThumbnail {
  /**
   * A link to the image's bytes, signed by storage, which a browser loads with no credential. It is
   * a bearer credential until it expires: keep it out of logs, messages and stored records.
   */
  url: string;
  /** ISO-8601 UTC instant the link stops working, about fifteen minutes after the read. */
  expires_at: string;
}

/** One card of the template catalog: a template as its latest published version shows it. */
export interface MethodTemplate {
  /** The template's catalog id, which `getMethod`, the run routes and `copyMethod` take. */
  method_id: string;
  /** The method's name. */
  name: string;
  /** The latest published version's description; `null` when it has none. */
  description: string | null;
  /** The number of the latest published version, the one a reader reads, runs and copies. */
  latest_version: number;
  /** The latest published version's categories, as slugs of the catalog's list. */
  categories: string[];
  /** The display name of the organization that holds the template. */
  organization_name: string;
  /**
   * The latest published version's thumbnails, each with its size and a link; draw the one whose
   * `width` and `height` come closest to the shape you draw.
   */
  thumbnails: MethodTemplateThumbnail[];
}

/** Query for one page of the template catalog — `listMethodTemplates`. */
export interface ListMethodTemplatesQuery {
  /**
   * The ordering to serve, such as `default` or an arm of a test; an absent, unknown or malformed
   * name serves `default`. The answer's `ordering` names the one served.
   */
  ordering?: string;
  /**
   * Keep the templates of this category, by its slug, in the same order; a slug no template shows
   * keeps none.
   */
  category?: string;
  /** Page size, from 1 to 200; the API defaults to 50 and refuses one outside that range with a `422`. */
  limit?: number;
  /** Opaque `nextCursor` from the previous page, sent with the same `ordering` and `category`. */
  cursor?: string;
}

/**
 * One page of the template catalog, in the order served, kept to the category asked for.
 *
 * `nextCursor` is opaque — pass it back to `listMethodTemplates` with the same `ordering` and
 * `category`, which the cursor does not hold; `null` means this was the last page. A page resumes
 * after the last template the page before served, wherever the catalog now places it, so a template
 * added or removed elsewhere between two pages neither repeats nor skips the ones around that point.
 * `ordering` and `categories` describe the whole catalog on every page.
 */
export interface MethodTemplatePage {
  /** The page's templates: those the ordering lists first, in its order, then the others by name. */
  items: MethodTemplate[];
  nextCursor: string | null;
  /** The name of the ordering served; `null` when there is none, the templates then listed by name. */
  ordering: string | null;
  /**
   * Every category at least one template shows, whatever the filter, in the catalog's order, each
   * with its labels: the tabs a client draws, none of them ever empty.
   */
  categories: MethodCategory[];
}

/**
 * The catalog's whole list of categories — `listMethodCategories`: every category on it, in the
 * catalog's order, each with its labels, whether or not a template shows it.
 */
export interface MethodCategoryList {
  categories: MethodCategory[];
}

// ── Method copies (`/v1/methods/{id}/copy`) ──────────────────────────────
//
// A copy is a new, unpublished method in a destination organization holding the original's draft,
// its form inputs and its saved examples, each stored file they name copied into the destination.
// The original stays as it was.

/**
 * The copy — `copyMethod`, `POST /v1/methods/{id}/copy`. Its wire body is closed: the client
 * sends these members and nothing else, a `null` reading as not given.
 */
export interface MethodCopyInput {
  /**
   * The canonical id of the organization the copy is made in, where the caller is an admin or a
   * member: the method's own organization for a duplicate, another team, or the caller's
   * personal workspace.
   */
  destination_org_id: string;
  /** The copy's name, under the creation's rules; the original's when omitted or `null`. */
  name?: string | null;
  /**
   * The original's draft token (`MethodData.updated_at`) the caller last saw, echoed verbatim: a
   * draft that moved since is refused with a `409` `pipelex.catalog.update_conflict`, and nothing
   * is copied. Omitted or `null`, the copy takes the draft as it stands when the request is served.
   * Leave it out when copying another organization's public method: that copy takes the latest
   * published version, never the draft, and the field sent with it is refused with a `422`
   * `request.invalid` naming it.
   */
  expected_draft_updated_at?: string | null;
}

/** What a copy did — the discriminant of `MethodCopyResult`. */
export type MethodCopyOutcome = "copied" | "refused";

/**
 * Why a copy was refused: `bundle_names_other_storage`, a `.mthds` file of the draft holds a
 * `pipelex-storage://` reference the copy cannot rely on: one the destination cannot read, which
 * every run there would refuse, or, in a duplicate, one of the original method's own run files,
 * which erasing the original would remove, failing every run of the duplicate.
 */
export type MethodCopyRefusalReason = "bundle_names_other_storage";

/**
 * One stored file a bundle of the draft names that keeps it from being copied: a file the
 * destination cannot read, or, in a duplicate, a file under the original's run files, which
 * erasing the original would remove.
 */
export interface BundleStorageReference {
  /** The tree path of the `.mthds` file that holds the reference. */
  path: string;
  /** The `pipelex-storage://` reference as the file writes it, a malformed one included. */
  uri: string;
}

/** A copy that was made: `method` is the copy, in the destination, `copied_from` included. */
export interface MethodCopied {
  outcome: "copied";
  method: MethodData;
  /** How many saved examples the copy holds, each a new example at `input_revision` 1. */
  examples_copied: number;
  /** How many distinct stored files were copied into the destination for the copy's inputs. */
  stored_files_copied: number;
  /**
   * How many showcases of the tree taken the copy holds, each copied with its files. Reserved: the
   * platform answers `0` until copies carry showcases, and a platform that predates it leaves it
   * out, which means none.
   */
  showcases_copied?: number;
  /**
   * How many layouts of the tree taken the copy holds. Reserved: the platform answers `0` until
   * copies carry layouts, and a platform that predates it leaves it out, which means none.
   */
  layouts_copied?: number;
}

/**
 * A copy refused before anything was written: a bundle of the draft names stored files the copy
 * cannot rely on, files the destination cannot read, which every run there would refuse, and, in a
 * duplicate, files under the original method's own run files, which erasing the original would
 * remove. The person removes or replaces each reference in the original and copies again, since
 * rewriting the bundle would change the author's code without asking them.
 */
export interface MethodCopyRefused {
  outcome: "refused";
  reason: MethodCopyRefusalReason;
  /** What was refused and what to do, for a person. */
  message: string;
  /**
   * Every reference the destination cannot read and, in a duplicate, every reference under the
   * original's run files, ordered by bundle path, then by reference.
   */
  references: BundleStorageReference[];
}

/**
 * The answer of `copyMethod`, a `200` discriminated on `outcome`, because a bundle the copy cannot
 * rely on is a verdict about the method, not a failure of the request. Branch on `outcome`,
 * never on the status: a destination the caller may not write to, a stale token, a method being
 * deleted or a copy past its bounds are thrown as `ApiResponseError` instead, since they produce
 * no verdict.
 */
export type MethodCopyResult = MethodCopied | MethodCopyRefused;

/**
 * The bound a `422` `pipelex.catalog.copy_too_large` names, read from the refusal's problem
 * (`ApiResponseError.problem`) as its `limit` member: `max_stored_files`, the most distinct stored files one
 * copy copies, or `max_stored_bytes`, the most bytes they add up to, each set per deployment; its
 * `value`, and what the copy `reached`. Removing examples, or the files they hold, brings the copy
 * under it.
 */
export interface MethodCopyLimit {
  name: "max_stored_files" | "max_stored_bytes";
  value: number;
  reached: number;
}

// ── Method examples (`/v1/methods/{id}/examples`) ────────────────────────
//
// An example is a named set of inputs saved on a method, so the method can be run on them
// again in one gesture, with the latest run of exactly those inputs. Like the method, it is
// shared across the organization: any member reads, edits, runs and deletes any example.
// `input_revision` starts at 1 and rises each time the inputs change, which clears
// `latest_run_id`; a run is recorded as the latest only against the revision whose inputs it
// used (`recordMethodExampleLatestRun`).

/**
 * One saved example of a method — what `createMethodExample`, `getMethodExample`,
 * `updateMethodExample` and both arms of `recordMethodExampleLatestRun` and
 * `saveAssistantMethodExample` answer, and a row of `listMethodExamples`.
 */
export interface MethodExample {
  /** The example's id, `ex_…`, minted by the platform. */
  example_id: string;
  /** The bare id of the method the example belongs to. */
  method_id: string;
  /** The example's name, 1 to 200 characters and not blank. */
  name: string;
  /**
   * The inputs a run of the example sends, a JSON object, which the platform stores and answers
   * exactly as they were saved. **An integer past `Number.MAX_SAFE_INTEGER`, in either
   * direction and at any depth, reads as a `bigint`** holding its exact digits, since a double
   * would round it; the client sends a `bigint` back as those digits, to `updateMethodExample` or
   * as a run's inputs, so such inputs go back unchanged. `JSON.stringify` throws on a `bigint`:
   * show the inputs as JSON text with `stringifyExactJson`, and read edited text back with
   * `parseExactJson`. Every other number reads as a double, so a float with no fractional part,
   * `3.0`, reads as `3` and goes back as `3`; the platform compares inputs as canonical JSON, so
   * inputs holding one, sent back unchanged to `updateMethodExample`, raise `input_revision` and
   * clear `latest_run_id`. Inputs saved from JavaScript never hold one, since JavaScript cannot
   * write it; inputs another client saved can.
   */
  inputs: Record<string, unknown>;
  /**
   * Starts at 1 and rises by one each time the inputs change. Send it, as read when the run
   * was started, to `recordMethodExampleLatestRun`.
   */
  input_revision: number;
  /**
   * The latest run of the current inputs, `null` when none was recorded since they last
   * changed. It may name a run deleted since, which then reads as not found.
   */
  latest_run_id: string | null;
  /**
   * The showcase frozen from the example's latest run, the output a person may look at without
   * running the method; `null` when none was, and cleared when the inputs change. Reserved: the
   * platform answers `null` until copies born from a showcase fill it, and a platform that predates
   * it leaves it out, which means none.
   */
  showcase_id?: string | null;
  /** The canonical id of the member who saved the example; it confers nothing. */
  created_by_user_id: string;
  /** ISO-8601 UTC instant of the example's creation. */
  created_at: string;
  /** ISO-8601 UTC instant of its last change: its name, its inputs or its latest run. */
  updated_at: string;
  /**
   * Whether the build assistant keeps this example's inputs current with its test inputs: `true`
   * on an example the assistant's save created (`saveAssistantMethodExample`), `false` on every
   * other, and `false` from the first inputs change that is not the assistant's own. A rename
   * leaves it as it is.
   */
  kept_by_assistant: boolean;
}

/** The create — `createMethodExample`, `POST /v1/methods/{id}/examples`. */
export interface MethodExampleCreateInput {
  /** The example's name, 1 to 200 characters and not blank. */
  name: string;
  /**
   * The inputs a run of the example sends, a JSON object; a `bigint` in them is sent as its
   * exact digits.
   */
  inputs: Record<string, unknown>;
  /**
   * A run of this method that used exactly these inputs, recorded as the example's latest run
   * at revision 1 — the run a person saves as an example. Omitted, or `null`, the example has no
   * latest run; an empty string is refused before anything is sent.
   */
  run_id?: string | null;
}

/**
 * The edit — `updateMethodExample`, `PATCH /v1/methods/{id}/examples/{example_id}`: a new name,
 * new inputs, or both, and at least one of them. An omitted field keeps the stored value.
 */
export interface MethodExampleUpdateInput {
  /** The example's new name, 1 to 200 characters and not blank. */
  name?: string;
  /**
   * The example's new inputs. Inputs that differ from the stored ones raise `input_revision`
   * by one and clear `latest_run_id`; the same inputs, their keys in another order included,
   * change nothing. A `bigint` in them is sent as its exact digits. Send them only when they
   * changed: inputs read back that held `3.0` differ once JavaScript has read them, as `3` (see
   * `MethodExample.inputs`).
   */
  inputs?: Record<string, unknown>;
}

/** The latest-run write — `recordMethodExampleLatestRun`. */
export interface MethodExampleLatestRunInput {
  /** A run of this method that used the example's inputs. */
  run_id: string;
  /**
   * The example's `input_revision` whose inputs the run used, as the caller read it when it
   * started the run. The run is recorded only while the example still holds that revision.
   */
  input_revision: number;
}

/** What a latest-run write did — the discriminant of `MethodExampleLatestRunResult`. */
export type MethodExampleLatestRunOutcome = "recorded" | "stale";

/** The run is now the example's latest; `example` is the example as it now stands. */
export interface MethodExampleLatestRunRecorded {
  outcome: "recorded";
  example: MethodExample;
}

/**
 * The run used inputs the example no longer holds, and nothing was written; `example` is the
 * example as it stands, with its current revision and latest run.
 */
export interface MethodExampleLatestRunStale {
  outcome: "stale";
  example: MethodExample;
}

/**
 * The answer of `recordMethodExampleLatestRun`, a `200` discriminated on `outcome`. A stale run
 * is the expected end of a run that outlasted an edit of the example's inputs, a verdict about
 * the run rather than a failed request, so it is answered rather than thrown. Branch on
 * `outcome`, never on the status: an unknown example, a run that is not the method's or a
 * method being deleted are thrown as `ApiResponseError` instead.
 */
export type MethodExampleLatestRunResult =
  MethodExampleLatestRunRecorded | MethodExampleLatestRunStale;

/**
 * The build assistant's save — `saveAssistantMethodExample`,
 * `POST /v1/methods/{id}/examples/assistant-save`: its new test inputs, and the example it read as
 * its own with the revision it read it at, both or neither.
 */
export interface MethodExampleAssistantSaveInput {
  /** The name a new example takes, 1 to 200 characters and not blank; an example kept current keeps its own. */
  name: string;
  /** The assistant's test inputs, a JSON object; a `bigint` in them is sent as its exact digits. */
  inputs: Record<string, unknown>;
  /**
   * The assistant's example the caller read, the method's newest with `kept_by_assistant` true,
   * to keep current. Omitted, or `null`, the save creates a new example.
   */
  example_id?: string | null;
  /** The `input_revision` the caller read that example at; given with `example_id` and only with it. */
  input_revision?: number | null;
}

/** What an assistant save did — the discriminant of `MethodExampleAssistantSaveResult`. */
export type MethodExampleAssistantSaveOutcome = "kept" | "created";

/**
 * The named example was still the assistant's at the revision read, and now holds the inputs;
 * `example` is it as it now stands, its name untouched.
 */
export interface MethodExampleAssistantKept {
  outcome: "kept";
  example: MethodExample;
}

/**
 * A new example, flagged as the assistant's, holds the inputs under the save's `name`: none was
 * named, or a person's edit, another save or a deletion took the named one first.
 */
export interface MethodExampleAssistantCreated {
  outcome: "created";
  example: MethodExample;
}

/**
 * The answer of `saveAssistantMethodExample`, a `200` discriminated on `outcome`. Finding that a
 * person has taken the example is the expected course of events whenever a person edits the
 * assistant's inputs while it works, so it is answered rather than thrown: remember the answer's
 * `example` as the assistant's from then on.
 */
export type MethodExampleAssistantSaveResult =
  MethodExampleAssistantKept | MethodExampleAssistantCreated;

/** Query for one page of a method's examples. */
export interface ListMethodExamplesQuery {
  /**
   * Page size, from 1 to 100; the API defaults to 50 and refuses a `limit` outside that range
   * with a `422`.
   */
  limit?: number;
  /** Opaque `nextCursor` from the previous page. */
  cursor?: string;
}

/**
 * One page of a method's examples, oldest first, inputs included.
 *
 * `nextCursor` is opaque — pass it straight back to `listMethodExamples` to continue; `null`
 * means this was the last page. Examples are read whole on the server, and a read stops at
 * 1 MB, so a page may be short while `nextCursor` is set; `iterateMethodExamples` follows it.
 */
export interface MethodExamplePage {
  items: MethodExample[];
  nextCursor: string | null;
}

// ── Organizations (`/v1/organizations`) ──────────────────────────────────

/**
 * A member's role within an organization — `Membership.role_in_org`.
 *
 * - `admin` does what a member does, and manages the organization's members, their roles and
 *   its invitations.
 * - `member` builds, publishes and runs the organization's methods.
 * - `runner` runs the versions the organization published, and changes no method.
 *
 * Read open, as `Membership.role_in_org` types it: a role a later platform adds arrives as its
 * raw string, so a `switch` over a membership's role has to say what an unknown one does. What
 * a role may do is the platform's to decide: a call it refuses to the caller's role throws
 * `ApiResponseError`, whatever this type says.
 */
export type OrgRole = "admin" | "member" | "runner";

export interface Membership {
  org_id: string;
  /** Null for the implicit personal org (no backing WorkOS organization). */
  workos_organization_id: string | null;
  name: string;
  is_personal: boolean;
  /** The caller's role in the organization: an `OrgRole`, or the raw string of one this SDK does not know. */
  role_in_org: OrgRole | (string & {});
}

export interface MembershipsResponse {
  memberships: Membership[];
  active_org_feature_flags: string[];
}

// ── Organization branding (`/v1/branding`, `/v1/organizations/{id}/branding`, `/v1/methods/{id}/branding/kit`) ──
//
// An organization may keep several branding kits, one of them the default: each a name, a square
// and a wide logo, each with an optional dark-mode variant, two colour sets of three colours, a
// preset, a page shell, a typeface and a design system, which its shared method apps and the apps
// scaffolded from the method-app template wear. Its apps wear the default unless an app is given
// another kit. Every member and every API key reads the default with `getBranding` and the kits
// with `listBrandingKits` and `getBrandingKit`; a caller with the `admin` or the `member` role,
// never a `runner`, writes the default with `updateOrganizationBranding` and the kits with
// `createBrandingKit`, `updateBrandingKit`, `setDefaultBrandingKit` and `deleteBrandingKit`;
// `getMethodBrandingKit` answers the kit a method's app wears. Every answer also says whether the
// organization holds the white-label entitlement, and carries the kit's `revision`, which a write
// sends back as `expected_revision` so it lands only over the kit its caller read. See
// `docs/organization-branding.md`.

/**
 * One colour set: the button, accent and header colours, each `#rrggbb` in lower case, or `null`
 * when not set. The platform always sends all three keys.
 */
export interface BrandingColors {
  /** The button colour. */
  action: string | null;
  /** The accent colour: links, the active tab, the brand ink. */
  accent: string | null;
  /** The header band's colour. */
  header: string | null;
}

/**
 * What the platform recorded about a logo when it accepted it.
 *
 * `content_type` is the type the platform read from the file's own bytes, never the type the
 * upload declared: `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml`. `width` and
 * `height` are the image's size in pixels for a raster, oriented as a browser draws it, and for an
 * SVG its `width` and `height` in pixels when both are in absolute units, which is the size a
 * browser draws it at, else the width and height of its `viewBox`; an SVG's may be fractional.
 * Their ratio is the logo's shape, which sizes its box before the image loads.
 */
export interface LogoDescriptor {
  /**
   * The `pipelex-storage://` address of the platform's own copy of the logo, never the upload URI
   * the write sent: the platform copies a logo it accepts, under a new address each time, so the
   * same bytes attached again get a new URI. The address is opaque: pass it on as it is, and read
   * nothing from its path. Sending it back unchanged in its slot keeps the logo. `resolveStorageUrl` turns it into a short-lived link to its bytes.
   */
  uri: string;
  /** The SHA-256 of the logo's bytes, 64 lower-case hexadecimal digits: a cache key for them. */
  sha256: string;
  content_type: string;
  width: number;
  height: number;
}

/**
 * An organization's design system: a DTCG token document (the Design Tokens Community Group
 * format) holding the palette in both themes, typography, shape, depth, spacing, motion and the
 * component treatments. The application that writes it owns its format; the platform stores it as
 * it was written and checks only its shape: a JSON object of at most 64 KiB of compact JSON, nested
 * at most 32 objects deep, in which every member whose name does not start with `$` is a token or
 * a group, so an object; an object holding `$value` is a token and holds no token or group of its
 * own; a name holds no `{`, `}` or `.`; and `$type` and `$description` are strings and
 * `$extensions` an object wherever they appear.
 */
export type BrandingDesignSystem = Record<string, unknown>;

/**
 * What every branding answer holds, the default kit's (`OrganizationBranding`) and each kit's
 * (`BrandingKit`) alike.
 *
 * `colors` is the light set and `dark_colors` the dark one, used in dark mode only: a dark colour
 * that is `null` falls back to the light colour of the same role, and a light one that is `null`
 * to Pipelex's own palette. A logo is `null` when its slot is empty, and a dark logo that is
 * `null` falls back to the light logo of its slot. A personal workspace, or a team that set
 * nothing, answers every colour and logo `null`, no preset, shell or typeface, and no design
 * system.
 *
 * `preset`, `shell` and `typeface` are ids the platform holds to a shape and never to a list, so a
 * client reads an id it does not know as unset. The client reads each as `null`, the dark logos and
 * `design_system` as `null`, and `white_label` as `false`, when the answer leaves them out, as a
 * platform that predates them does; it reads the three ids and `design_system` the same way when
 * the answer sends a value of another type, and `white_label` as `false` unless it is `true`.
 */
export interface BrandingFields {
  org_id: string;
  /**
   * The kit's revision, fresh on every write of it, which a write sends back as
   * `expected_revision` so it lands only over the kit as it was read (`OrganizationBrandingUpdate`,
   * `BrandingKitUpdate`). `null` for an organization with no kit, and read as `null` when the
   * answer leaves it out or sends a value that is not a string, as a platform that predates write
   * preconditions does.
   */
  revision: string | null;
  /** The organization's display name, the wordmark a client shows when it has no logo. */
  org_name: string;
  colors: BrandingColors;
  dark_colors: BrandingColors;
  /** The square logo, for the organization menu and small headers. */
  square_logo: LogoDescriptor | null;
  /** The wide logo, at least one and a half times as wide as it is tall, for an app's header. */
  wide_logo: LogoDescriptor | null;
  /** The square logo for dark mode; `null` falls back to `square_logo`. */
  dark_square_logo: LogoDescriptor | null;
  /** The wide logo for dark mode; `null` falls back to `wide_logo`. */
  dark_wide_logo: LogoDescriptor | null;
  /**
   * The id of the preset the team started its design system from, such as `corporate`; `null`
   * when not set. Both themes share it, and it does not count towards whether an app is branded.
   */
  preset: string | null;
  /**
   * The id of the page shell the team's method apps wear, such as `masthead`; `null` when not set.
   * Both themes share it, and it does not count towards whether an app is branded.
   */
  shell: string | null;
  /** The id of the typeface the team sets its apps' text in, such as `manrope`; `null` when not set. */
  typeface: string | null;
  /** The team's design system, a DTCG token document; `null` when there is none. */
  design_system: BrandingDesignSystem | null;
  /**
   * Whether the organization holds the white-label entitlement: its method apps show no Pipelex
   * mark anywhere a runner looks, branded or not. `false` for every other organization, a personal
   * workspace included. It belongs to the organization, never to a kit, so every kit answers the
   * same. Pipelex staff grant it; no branding write changes it, and `OrganizationBrandingUpdate`
   * has no such key.
   */
  white_label: boolean;
}

/**
 * An organization's branding — what `getBranding` and `updateOrganizationBranding` answer: its
 * default kit, which its apps wear unless an app is given another through its design draft.
 *
 * `kit_id` and `kit_name` name the kit answered, both `null` for an organization with no kit yet,
 * which answers as no branding at all; the client reads either as `null` when the answer leaves it
 * out, as a platform that predates several kits does, or sends a value that is not a string.
 */
export interface OrganizationBranding extends BrandingFields {
  /** The default kit's id, `kit_<uuid4>`, or `null` when the organization has no kit. */
  kit_id: string | null;
  /** The default kit's name, or `null` when the organization has no kit. */
  kit_name: string | null;
}

/**
 * One of an organization's branding kits, with its design system — what `getBrandingKit`,
 * `createBrandingKit`, `updateBrandingKit` and `setDefaultBrandingKit` answer, and the `kit` of a
 * `MethodBrandingKit`. Its branding members are read as `OrganizationBranding`'s are.
 */
export interface BrandingKit extends BrandingFields {
  /** The kit's id, `kit_<uuid4>`. */
  kit_id: string;
  /** The kit's name, one to 60 characters, unique among its owner's kits without case or width. */
  kit_name: string;
  /**
   * Whether the kit is its owner's default: the organization's, or its workspace's (a project's kit
   * never is). A project's list can hold two such kits; the default of what was read is the list's
   * `default_kit_id`.
   */
  is_default: boolean;
  /** When the kit was created, ISO 8601 UTC. */
  created_at: string;
  /** When the kit was last written, ISO 8601 UTC. */
  updated_at: string;
}

/**
 * One kit in `BrandingKitList`: everything but its design system, which `getBrandingKit` answers,
 * and without the organization's members, which the list carries once. It names its kit `name`,
 * where a `BrandingKit` says `kit_name`, as the platform sends it. Its dark logos, preset, shell
 * and typeface are read as `OrganizationBranding`'s are.
 */
export interface BrandingKitSummary {
  /** The kit's id, `kit_<uuid4>`. */
  kit_id: string;
  /** The kit's name. */
  name: string;
  /** The kit's revision, read as `BrandingFields.revision` is. */
  revision: string | null;
  /**
   * Whether the kit is its owner's default: the organization's, or its workspace's (a project's kit
   * never is). A project's list can hold two such kits; the default of what was read is the list's
   * `default_kit_id`.
   */
  is_default: boolean;
  colors: BrandingColors;
  dark_colors: BrandingColors;
  square_logo: LogoDescriptor | null;
  wide_logo: LogoDescriptor | null;
  dark_square_logo: LogoDescriptor | null;
  dark_wide_logo: LogoDescriptor | null;
  preset: string | null;
  shell: string | null;
  typeface: string | null;
  /** When the kit was created, ISO 8601 UTC. */
  created_at: string;
  /** When the kit was last written, ISO 8601 UTC. */
  updated_at: string;
}

/** The kits read for the organization, a workspace or a project — what `listBrandingKits` answers. */
export interface BrandingKitList {
  /** The organization the kits belong to. */
  org_id: string;
  /**
   * The default of what was read: the organization's when no owner is named, the workspace's own
   * with a workspace, or with a project the kit its app wears when it was given none (its
   * workspace's default, else the organization's); `null` when there is no such default, for an
   * organization or a workspace with no kit, or a project whose workspace and organization have
   * none.
   */
  default_kit_id: string | null;
  /**
   * Every kit read, oldest first within each owner (the organization's, a workspace's, then a
   * project's); empty when there is none, for an organization or a workspace with no kit, or a
   * project with none of its own whose workspace and organization have none.
   */
  kits: BrandingKitSummary[];
}

/** What `deleteBrandingKit` answers: the kit deleted, and the methods moved to the default. */
export interface BrandingKitDeletion {
  /** The organization the kit belonged to. */
  org_id: string;
  /** The id of the kit deleted. */
  deleted_kit_id: string;
  /** The organization's default kit, which the moved methods' apps now wear. */
  default_kit_id: string | null;
  /**
   * The methods whose app wore the kit and now wears the default, by id. A move that a failure
   * interrupted lists the methods moved before it; a method still naming the deleted kit wears the
   * default all the same.
   */
  moved_method_ids: string[];
}

/** The kit a method's app wears — what `getMethodBrandingKit` answers. */
export interface MethodBrandingKit {
  /** The method. */
  method_id: string;
  /**
   * The kit a method's own branding still names, or `null` when it names none or one deleted
   * since. The platform retires it with per-method branding: do not rely on it, and read the kit
   * the app wears from `kit.kit_id`.
   */
  kit_id: string | null;
  /**
   * The kit the method's surfaces wear: the kit its app was given through its design draft, else
   * the kit the method's own branding still names (`kit_id`), else its workspace's default kit,
   * else the organization's default; `null` when none exists. The step through the method's own
   * branding goes away when the platform retires per-method branding.
   */
  kit: BrandingKit | null;
}

/**
 * Changes to one colour set. A key set to a colour sets it, a key set to `null` clears it, and a
 * key left out keeps its value. A colour is `#rrggbb` in either case, stored in lower case; the
 * platform refuses anything else with a `422` `request.invalid` naming the key, such as
 * `colors.action`, in `location.field` (see `OrganizationBrandingUpdate`).
 */
export interface BrandingColorsUpdate {
  action?: string | null;
  accent?: string | null;
  header?: string | null;
}

/**
 * The branding keys of every branding write, `updateOrganizationBranding`'s
 * (`OrganizationBrandingUpdate`), `createBrandingKit`'s (`BrandingKitCreate`) and
 * `updateBrandingKit`'s (`BrandingKitUpdate`) alike: every key optional, a value sets it, `null`
 * clears it, and a key left out keeps its value, so `{}` writes nothing and answers the branding
 * as it stands.
 *
 * - `colors` and `dark_colors` take a `BrandingColorsUpdate`, or `null` to clear all three
 *   colours of that set.
 * - `square_logo`, `wide_logo`, `dark_square_logo` and `dark_wide_logo` take the
 *   `pipelex-storage://` URI of a file the organization uploaded on its own (`requestUploadGrant`
 *   or `uploadFile`) or of a logo of one of its kits, such as the other slot's or another kit's, to set
 *   a new logo, the `uri` the branding answers for that slot to keep it, or `null` to remove it; a
 *   dark logo is held to its slot's rules, as the light one is. Any other URI, a run's or a
 *   method's file, is refused as `logo_not_an_upload`, and a `branding/` object no kit names any
 *   more as `logo_not_found`. The platform reads and measures a new logo before it accepts it,
 *   keeps its own copy under `branding/`, whose URI it answers, and erases the copy a write
 *   replaces or clears; the file copied from is left as it is.
 * - `preset`, `shell` and `typeface` take an id of one to 32 lower-case letters, digits and
 *   hyphens (`^[a-z0-9-]{1,32}$`), stored as it is whether or not such a preset, shell or typeface
 *   exists, or `null` to clear it. Writing one leaves the colours, the logos and the others as they
 *   are.
 * - `design_system` takes a DTCG token document (`BrandingDesignSystem`), which replaces the stored
 *   one whole, or `null` to remove it. One the platform refuses for its shape writes nothing at all.
 *
 * A field the platform refuses is named in `location.field`: a colour by its dotted key, such as
 * `colors.action`, a preset, a shell, a typeface or the design system by its key. When it refuses
 * one field alone, the problem itself names it, in `params.field` too; when it refuses several,
 * each item of its `errors` names one. There is no `white_label` key: the entitlement is Pipelex
 * staff's to grant, and the platform refuses a body naming it as it refuses any key it does not
 * know, `style`, the retired app style, included.
 */
export interface BrandingFieldsUpdate {
  colors?: BrandingColorsUpdate | null;
  dark_colors?: BrandingColorsUpdate | null;
  square_logo?: string | null;
  wide_logo?: string | null;
  dark_square_logo?: string | null;
  dark_wide_logo?: string | null;
  preset?: string | null;
  shell?: string | null;
  typeface?: string | null;
  design_system?: BrandingDesignSystem | null;
}

/**
 * The body of `updateOrganizationBranding`: the branding keys (`BrandingFieldsUpdate`) plus an
 * optional `expected_revision`, the write's precondition.
 *
 * `expected_revision` is the `revision` of the default kit the caller read (`getBranding`), at
 * most 64 characters. Sent, the write lands only while the kit still holds that revision, and a
 * kit written since is refused `409` `pipelex.org.not_manageable` with the reason
 * `branding_kit_changed` (`BrandingKitRefusalReason`) and `expected_revision` in `location.field`,
 * nothing written: read the branding again and send the change anew. `null` says the caller read
 * no kit, the `revision` an organization with no kit answers: the write then lands only on the
 * first kit it creates, or on a default kit still empty and never written since, and is the `409`
 * when the organization's kit has been written. A revision sent to an organization with no kit is
 * the `409` too, and creates no kit. Left out, the write lands over whatever the kit holds. The
 * field is part of the body, so an idempotency key's fingerprint covers it.
 */
export interface OrganizationBrandingUpdate extends BrandingFieldsUpdate {
  expected_revision?: string | null;
}

/**
 * The body of `createBrandingKit`: the branding keys (`BrandingFieldsUpdate`) plus the kit's
 * required `name`. It takes no `expected_revision`, since a creation reads no kit: the platform
 * refuses one `422` `request.invalid` naming it.
 * Every branding key is optional and a key left out starts unset.
 *
 * `name` is one to 60 characters once its surrounding blanks are trimmed, none of them a control or
 * invisible formatting character, or the platform refuses it `422` `request.invalid` naming `name`.
 * Another kit of the organization carrying the same name, compared without case or width, is
 * refused `409` `pipelex.org.not_manageable` with the reason `branding_kit_name_taken`.
 *
 * A logo key also takes the `uri` of a logo of another of the organization's kits, which the
 * platform copies into an object of the new kit's own: a kit is duplicated by creating one with
 * another kit's values, and deleting either never takes the other's logo.
 */
export interface BrandingKitCreate extends BrandingFieldsUpdate {
  name: string;
}

/**
 * The body of `updateBrandingKit`: the branding keys (`BrandingFieldsUpdate`) plus an optional
 * `name`, held to `BrandingKitCreate.name`'s rules, and an optional `expected_revision`. A rename
 * is a body with `name` alone. There is no `null` name, since a kit always has one: leave the key
 * out to keep it.
 *
 * `expected_revision` is the `revision` of the kit the caller read (`getBrandingKit`,
 * `listBrandingKits`), and the write lands only while the kit still holds it, as
 * `OrganizationBrandingUpdate.expected_revision` describes, a kit written since being the `409`
 * `branding_kit_changed`. The kit is named, so there is no `null` revision: the platform refuses
 * one `422` `request.invalid` naming `expected_revision`. Leave the key out for a write that lands
 * over whatever the kit holds.
 */
export interface BrandingKitUpdate extends BrandingFieldsUpdate {
  name?: string;
  expected_revision?: string;
}

// ── The design export of a method's app (`/v1/methods/{id}/app/design-export`) ──
//
// The design a method app was last published with, as data: its compiled stylesheet, its page shell
// as trees of elements and named slots, its name, logos and fonts, and its designed pages.
// `getMethodAppDesignExport` reads it. See `docs/method-app-design-export.md`.

/** What the read of a method app's design export found — the discriminant of `MethodAppDesignExport`. */
export type MethodAppDesignExportStatus = "available" | "no_app" | "not_exported";

/** The elements a shell of schema version 1 is made of. */
export type DesignExportTag = "div" | "h1" | "p";

/** The places of a shell of schema version 1: the page's parts and, in the form's card alone, `composer`. */
export type DesignExportSlotName =
  "header" | "title" | "description" | "cover" | "content" | "composer";

/** A place of a shell that the page fills. */
export interface DesignExportSlot {
  /** Which part of the page goes there, a `DesignExportSlotName` in schema version 1. */
  slot: DesignExportSlotName | (string & {});
}

/** An element of a shell, with its classes and what it holds. */
export interface DesignExportElement {
  /** The element's name, a `DesignExportTag` in schema version 1. */
  tag: DesignExportTag | (string & {});
  /** Its attributes: `data-app-shell`, whose value is the shell's id, and the shell's markers, each `true`. */
  attrs: Record<string, string | true>;
  /** Its classes, separated by spaces: Tailwind's, and those the export's stylesheet defines. */
  class_name: string;
  /** What it holds, in order. */
  children: DesignExportNode[];
}

/**
 * A node of a shell's tree: an element, which has a `tag`, a place the page fills, which has a
 * `slot`, or `null`, an empty place kept so that its neighbours never change position.
 */
export type DesignExportNode = DesignExportElement | DesignExportSlot | null;

/** The one page shell the method app wears. */
export interface DesignExportShell {
  /**
   * The shell's id: `desk`, `masthead`, `split`, `spotlight`, `letterhead`, `console` or `embed`
   * in schema version 1.
   */
  id: string;
  /** The page while the person fills in the form. */
  compose: DesignExportElement;
  /** The page from the moment a run starts: while it runs, then its result or its failure. */
  run: DesignExportElement;
  /** The card the shell draws around the form; `null` when it draws none. */
  composer: DesignExportElement | null;
}

/** A logo of a design export: the export's own copy, described from its bytes. */
export interface DesignExportLogo {
  /**
   * The copy's `pipelex-storage://` address, which is opaque. `fetchArtifact` reads its bytes, and
   * `resolveStorageUrl` turns it into a short-lived link to them. The next publish erases the copy.
   */
  uri: string;
  /** The SHA-256 of its bytes, 64 lower-case hexadecimal digits. */
  sha256: string;
  /** The type read from its bytes: `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml`. */
  content_type: string;
  /** Its width in pixels, which may be fractional for an SVG. */
  width: number;
  /** Its height in pixels, which may be fractional for an SVG. */
  height: number;
}

/** The logos of a design export. */
export interface DesignExportLogos {
  /** The logo of the light theme. */
  light: DesignExportLogo;
  /** The logo of the dark theme; `null` when the light one serves both. */
  dark: DesignExportLogo | null;
  /** Whether the logo stands on a white tile in the dark theme. */
  tile_in_dark: boolean;
}

/**
 * A designed page, as the specification the public form renderer reads. The platform checks only
 * its shape, so check it against the method it is drawn for.
 */
export interface DesignExportLayout {
  /** The key, in `elements`, of the element the page starts from. */
  root: string;
  /** The page's elements by key, as the renderer's catalog defines them. */
  elements: Record<string, Record<string, unknown>>;
}

/** The designed pages of a method app. */
export interface DesignExportLayouts {
  /** The designed form; `null` for the plain one. */
  composer: DesignExportLayout | null;
  /** The designed result; `null` for the plain one. */
  result: DesignExportLayout | null;
}

/**
 * The design a method app was last published with, as data and never as code.
 *
 * The platform serves the document as it was stored, whatever its version, and the SDK checks only
 * that it is an object with an integer `schema_version`. **These members describe schema version 1:
 * check that `schema_version` is `1` before reading any other.**
 */
export interface DesignExport {
  /** The version of the schema the document follows. */
  schema_version: number;
  /** What the header band shows without a logo, and a logo's alternative text. */
  brand_name: string;
  /** The page shell the method app wears. */
  shell: DesignExportShell;
  /** The design compiled to CSS for both themes, with the classes of its shell. */
  stylesheet: string;
  /** The Google Fonts stylesheets the page links to. */
  fonts: string[];
  /** The logos; `null` when the header band shows the name. */
  logos: DesignExportLogos | null;
  /** The designed pages; `null` when there are none. */
  layouts: DesignExportLayouts | null;
}

/** The method's app was published with its design exported, and `design_export` is that export. */
export interface MethodAppDesignExportAvailable {
  status: "available";
  /** The method. */
  method_id: string;
  /** The method's app. */
  app_id: string;
  /** The version of the method the export was published with. */
  method_version: number;
  /** When it was published, ISO 8601 in UTC. */
  published_at: string;
  design_export: DesignExport;
}

/** The method has no app, so there is no design to read. */
export interface MethodAppDesignExportNoApp {
  status: "no_app";
  /** The method. */
  method_id: string;
  app_id: null;
  method_version: null;
  published_at: null;
  design_export: null;
}

/**
 * The method's app was last published without its design, or was created and never published since:
 * publishing it again from the Studio exports its design.
 */
export interface MethodAppDesignExportNotExported {
  status: "not_exported";
  /** The method. */
  method_id: string;
  /** The method's app. */
  app_id: string;
  method_version: null;
  published_at: null;
  design_export: null;
}

/**
 * The answer of `getMethodAppDesignExport`, a `200` discriminated on `status`. A method with no app,
 * or an app published without its design, is an answer and not an error: branch on `status`, never
 * on the HTTP status.
 */
export type MethodAppDesignExport =
  MethodAppDesignExportAvailable | MethodAppDesignExportNoApp | MethodAppDesignExportNotExported;

// ── A kit's document templates (`/v1/branding/templates`, `/v1/organizations/{id}/branding/templates`) ──
//
// A kit holds the team's document templates beside its logos: Word documents, Excel workbooks,
// PowerPoint presentations and HTML templates, the formats a `PipeDocGen` step takes a template in,
// each under a role. Every member and every API key lists a kit's templates with
// `listBrandingTemplates`; the `admin` or the `member` role, never a `runner`, adds, replaces and
// deletes them with `addBrandingTemplate`, `updateBrandingTemplate` and `deleteBrandingTemplate`.
// See `docs/organization-branding.md`, "A kit's document templates".

/** A document template's format, which the platform reads from the file's bytes. */
export type DocumentTemplateFormat = "docx" | "xlsx" | "pptx" | "html";

/**
 * The roles the platform knows by name, which it stores in lower case whatever case they were
 * typed in. Any other role of one to 40 characters, with no control or invisible formatting
 * character, is stored as the team wrote it.
 */
export type DocumentTemplateRole = "letterhead" | "report" | "invoice";

/**
 * One document template of a kit — what `addBrandingTemplate` and `updateBrandingTemplate` answer,
 * and each entry of a `DocumentTemplateList`.
 */
export interface DocumentTemplate {
  /** The template's id, `doctpl_<uuid4>`. */
  template_id: string;
  /** The kit it belongs to. */
  kit_id: string;
  /**
   * Its role: a `DocumentTemplateRole`, or the name the team gave it. A role is unique within its
   * kit for each format, compared without case or width.
   */
  role: DocumentTemplateRole | (string & {});
  /**
   * Its format, read from its bytes: a `DocumentTemplateFormat`, or the raw string of one this SDK
   * does not know, as a later platform may add.
   */
  format: DocumentTemplateFormat | (string & {});
  /** The name shown for it, `<role>.<format>` when none was given. */
  filename: string;
  /**
   * The `pipelex-storage://` URI of its file, an object the branding owns, which
   * `resolveStorageUrl` turns into a short-lived link to its bytes.
   */
  uri: string;
  /** Its file's SHA-256, in hex. */
  sha256: string;
  /** The media type its file is stored under. */
  content_type: string;
  /** Its file's size in bytes. */
  size: number;
  /** When it was added, ISO 8601 UTC. */
  created_at: string;
  /** When it was last written, ISO 8601 UTC. */
  updated_at: string;
}

/** The templates of one kit — what `listBrandingTemplates` answers. */
export interface DocumentTemplateList {
  /** The organization the kit belongs to. */
  org_id: string;
  /**
   * The kit listed: the one `kitId` named, else the default of what was read; `null` when there
   * is no such default, for an organization or a workspace with no kit, or a project whose
   * workspace and organization have none, and so no template.
   */
  kit_id: string | null;
  /** Its templates, oldest first. */
  templates: DocumentTemplate[];
}

/** What `deleteBrandingTemplate` answers. */
export interface DocumentTemplateDeletion {
  /** The organization the template belonged to. */
  org_id: string;
  /** The kit it belonged to. */
  kit_id: string;
  /** The id of the template deleted. */
  deleted_template_id: string;
}

/**
 * The body of `addBrandingTemplate`.
 *
 * `file` is the `pipelex-storage://` URI of an upload of the organization, or of a template of one
 * of its kits, which copies that template into another kit. The platform reads its bytes: a Word
 * document, an Excel workbook, a PowerPoint presentation or an HTML template, at most 10 MiB (an
 * HTML template at most 2 MiB), with no macros. It copies an accepted file into an object the
 * branding owns, which the answer's `uri` names, and leaves the upload as it is.
 */
export interface DocumentTemplateCreate {
  /** The `pipelex-storage://` URI of the file. */
  file: string;
  /**
   * The template's role: a `DocumentTemplateRole` or a name of one to 40 characters once trimmed.
   */
  role: DocumentTemplateRole | (string & {});
  /**
   * The name shown for it, display only: its directories are dropped, it is held to 120
   * characters, and one made of dots alone is refused. `<role>.<format>` when left out.
   */
  filename?: string;
  /** The kit it goes on; the organization's default kit when left out. */
  kit_id?: string;
}

/**
 * The body of `updateBrandingTemplate`: a new file, role or name, each left out to keep it, so `{}`
 * writes nothing and answers the template as it stands. Each is held to `DocumentTemplateCreate`'s
 * rules. A new file of another format, sent without a `filename`, keeps the name it had under the
 * new format's extension, and the previous file is erased once the template names the new one.
 */
export interface DocumentTemplateUpdate {
  file?: string;
  role?: DocumentTemplateRole | (string & {});
  filename?: string;
}

// ── Billing (`/v1/billing/*`) ────────────────────────────────────────────

export interface SubscriptionResponse {
  plan: string | null;
  status: string | null;
  can_use_service: boolean;
  renews_at?: string | null;
  ends_at?: string | null;
}

export interface PlanView {
  slug: string;
  name: string;
  price_display: string;
  monthly_price_cents: number;
  period: string;
  features: string[];
  highlight: boolean;
  is_current: boolean;
}

export interface InvoiceView {
  id: string;
  created_at: string;
  status: string;
  amount_cents: number;
  currency: string;
  card_brand: string | null;
  card_last_four: string | null;
  refunded: boolean;
  download_url: string | null;
}

export interface CheckoutResponse {
  checkout_url?: string;
}

/**
 * A run's model calls, as the inference ledger charged them; zeros for a run of one of Pipelex's
 * own methods, charged in usage credits.
 */
export interface InferenceCharges {
  /** The charges added up, in US dollars, unrounded. */
  amount: number;
  /** How many charges the gateway wrote for the run, aborted calls included. */
  calls: number;
  /** How many of those no price applied to; each charged nothing, so `amount` is then a lower bound. */
  unpriced_calls: number;
}

/** A run's operator pipes, and a Pipelex method's model calls, as the usage ledger charged them. */
export interface UsageCharges {
  /** The charges added up, in usage credits, unrounded. */
  amount: number;
  /** How many pipe charges the run has. */
  pipes: number;
  /**
   * How many model-call charges it has: the model calls of a run of one of Pipelex's own methods,
   * converted into usage credits; zero on any other run, whose calls are on the inference ledger.
   */
  calls: number;
  /**
   * How many of those calls no price applied to, each charged nothing, so `amount` is then a lower
   * bound; zero on any other run.
   */
  unpriced_calls: number;
  /** `amount` in US dollars, at the environment's usage credits per US dollar, unrounded. */
  amount_usd: number;
}

/**
 * What one run was charged on both credit ledgers, and whether its grace has passed — an item
 * of `POST /v1/billing/run-charges`.
 */
export interface RunCharges {
  pipeline_run_id: string;
  /** Its model calls, on the inference ledger (inference credits count US dollars). */
  inference: InferenceCharges;
  /** Its operator pipes, and a Pipelex method's model calls, on the usage ledger (usage credits). */
  usage: UsageCharges;
  /** `inference.amount` plus `usage.amount_usd`, in US dollars, unrounded. */
  total_usd: number;
  /**
   * Whether the run has ended and the platform's grace for late inference charges has passed. The
   * figures are then expected to be complete, but a charge written later, such as a gateway write
   * retried after a failure, still raises them, so a settled figure is a lower bound that can only
   * grow.
   */
  settled: boolean;
  /** When the grace ends and the figures read as settled; `null` exactly when `ended_at` is. */
  settles_at: string | null;
  /** When the run ended; `null` while it has not. */
  ended_at: string | null;
}

/**
 * One item per run found, in the request's order — `POST /v1/billing/run-charges`. A run id with
 * no item is unknown, erased, another organization's or out of the caller's reach.
 */
export interface RunChargesResponse {
  items: RunCharges[];
}

export interface ChangePlanResponse {
  plan?: string;
  status?: string;
  charged_immediately?: boolean;
  resumed?: boolean;
}

export interface BillingPortalResponse {
  portal_url?: string;
}

// ── Pipelex API keys (`/v1/pipelex-api-keys`, `plx_sk_…`) ────────────────

export interface PipelexApiKey {
  id: string;
  label: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
}

/** The create/rotate response — the plaintext `api_key` is returned ONCE. */
export interface PipelexApiKeyCreated {
  api_key: string;
  id: string;
  label: string;
  prefix: string;
  created_at: string;
}

export interface PipelexApiKeyList {
  keys: PipelexApiKey[];
}

// ── Onboarding (`/v1/onboarding/submit`) ─────────────────────────────────

export type OnboardingRole = "developer" | "founder" | "data_scientist" | "researcher" | "other";
export type OnboardingCurrentTool =
  "langchain" | "crewai" | "llamaindex" | "custom" | "none" | "other";
export type OnboardingInputType =
  "documents" | "images" | "videos" | "audio" | "structured_data" | "text";
export type OnboardingHeardFrom =
  "twitter" | "youtube" | "hackernews" | "discord" | "friend" | "google" | "conference" | "other";

export interface OnboardingSubmission {
  role: OnboardingRole;
  company?: string;
  use_case: string;
  process_to_transform: string;
  input_types: OnboardingInputType[];
  material_domain: string;
  current_tool: OnboardingCurrentTool;
  current_tool_other?: string;
  heard_from: OnboardingHeardFrom;
}

// ── Storage (`/v1/resolve-storage-url`, `/v1/upload/grant`) ──

export interface ResolvedStorageUrl {
  url: string;
  expires_at: string;
  content_type: string | null;
}

/**
 * What an upload is recorded as: `uploaded`, a person's file; `attachment`, a file attached to a
 * conversation, such as a build assistant's chat, which becomes `uploaded` once a run or a
 * method's example uses it as an input; or `test`, a test input made for one method, which names
 * that method in `method_id`.
 */
export type UploadKind = "uploaded" | "attachment" | "test";

/**
 * What an upload grant is requested for — `POST /v1/upload/grant`. The file is
 * described, never sent: its bytes go to storage with the grant, from wherever
 * they are held. `describeUpload` reads this description off a `File` or a `Blob`,
 * its SHA-256 included.
 */
export interface UploadGrantInput {
  /** The original filename with its extension; the stored object keeps the extension. */
  filename: string;
  /**
   * The MIME type the file is declared as. The platform types the stored object by
   * the name's extension and never stores this one, which serves only a name with no
   * extension. Omitted, `null` or empty, none is declared — a browser's `File.type` is
   * empty for a type it does not know, and means the same.
   */
  content_type?: string | null;
  /** The file's exact size in bytes. The grant accepts a body of this size and no other. */
  size: number;
  /**
   * The SHA-256 of the file's bytes, as 64 lowercase hexadecimal digits. With it, the
   * object is named after its bytes, so a file the organization already holds is not
   * sent again: the grant answers `stored: true`. Without it, the grant always names a
   * new object and asks for the bytes. Any other string is a `422`, and so is a `size`
   * other than the one the organization holds those bytes at (`request.invalid`).
   */
  sha256?: string;
  /** What the upload is recorded as; `uploaded` when omitted. */
  kind?: UploadKind;
  /**
   * The bare catalog id of the method a `test` file is for, required with `kind: "test"`
   * and refused without it.
   */
  method_id?: string;
  /**
   * The id of the workspace the file is uploaded to (`ws_…`), which is the one whose runs can
   * read it. The organization's Default workspace when omitted; a workspace the caller is not in
   * is refused. It needs a release of the hosted platform that takes it: an earlier one refuses
   * the request as carrying an unknown field (a `422` `request.invalid`), so leave it out unless
   * the platform you call takes it.
   */
  workspace_id?: string;
}

/**
 * The answer to an upload grant request: the file's record and `pipelex-storage://`
 * URI, and either the news that the organization already holds the bytes
 * (`stored: true`) or a presigned, create-only `PUT` to send them with. **Branch on
 * `stored`, never on whether `url` is present.** A grant with a target is a bearer
 * capability until `expires_at`: whoever holds it can write that one object, so it is
 * never logged. `uploadWithGrant` (also on the browser-safe `@pipelex/sdk/upload`
 * entry) is the sender, and sends nothing for a stored grant.
 */
export interface UploadGrant {
  /**
   * The file's record, `fl_<uuid7>`, `stored` once the bytes are and `pending` before.
   * Absent from a deployment that predates file records, which answers none.
   */
  file_id?: string;
  /**
   * The reference the file carries. With `stored: false`, it names nothing until the
   * `PUT` has succeeded.
   */
  uri: string;
  /**
   * `true` when the organization already holds these bytes: nothing is to be sent, and
   * `uri` and `file_id` name the file now. `false` when the bytes go to `url`. Absent from
   * a deployment that predates hashed uploads, whose grant is always a target, so an
   * absent `stored` reads as `false`, as `uploadWithGrant` reads it.
   */
  stored?: boolean;
  /** Where to `PUT` the file, as the raw request body; `null` when `stored`. */
  url: string | null;
  /**
   * The signed headers to send unchanged, `null` when `stored`: `If-None-Match: *`,
   * the `Content-Type` the name's extension implies, the provenance `x-amz-meta-*`
   * values and, when the grant was asked for with a `sha256`, the checksum
   * `x-amz-checksum-sha256`, which storage holds the body to. `Content-Length` is
   * signed too but is not listed — the body sets it, so the body must be exactly the
   * declared size.
   */
  headers: Record<string, string> | null;
  /** ISO-8601 UTC instant after which storage refuses the `PUT`; `null` when `stored`. */
  expires_at: string | null;
  /** The largest file any grant allows, in bytes (the service's upload cap). */
  max_bytes: number;
}

// ── An organization's files (`/v1/files`) ────────────────────────────────
//
// A file is the record the platform keeps of a stored object: a member's upload, a test file
// made for a method, or a file a run made that reached its result, each with the name a person
// sees, its type, its size and where it came from. A run, a form or an example still points at
// the bytes by their `pipelex-storage://` address, the record's `uri`, which a run's inputs take
// as they take any address (see `docs/files.md`).

/**
 * What made a file: `uploaded`, a person's upload or a run's inline input; `attachment`, a file
 * attached to a conversation and not yet used as an input (the platform records it as `uploaded`
 * once a run or a method's example uses it); `generated`, a file a run made whose result reaches
 * it; `test`, a test input made for one method, which its `origin.method_id` names.
 */
export type FileKind = "uploaded" | "attachment" | "generated" | "test";

/**
 * Who or what made a file, as far as the platform knows it. Each kind fills a different part, and
 * the rest is `null`: an upload names the surface it came through; a generated file or a run's
 * inline input names the run, its method and the version or draft that ran; a test file names the
 * surface it came through and the method it was made for. The member a file is attributed to is
 * the record's `created_by`, never repeated here.
 */
export interface FileOrigin {
  /**
   * The surface an upload came through, as its request's `User-Agent` declared it (`app`, `mcp`,
   * `cli`, `n8n`, `hook`, `sdk`, `raw_http`, and more as surfaces are added); `null` for a run's
   * files. Self-declared, so it is provenance to show, never authority.
   */
  surface: string | null;
  /** The run that made the file; `null` for an upload. */
  run_id: string | null;
  /** The method whose run made the file, or the method a test file was made for; `null` otherwise. */
  method_id: string | null;
  /**
   * The published version number or `"draft"` that ran, for a file made by a saved method's run;
   * `null` otherwise.
   */
  method_version: number | "draft" | null;
}

/**
 * One row of a file list, what a list or a picker shows. A list never holds a file a run made
 * along the way, nor an upload whose bytes have not been seen stored.
 */
export interface FileSummary {
  /** The record's id, `fl_…`. */
  file_id: string;
  /** The `pipelex-storage://` address of the bytes, which a run's inputs take as they take any address. */
  uri: string;
  /** The name shown and used for downloads; it starts as the name the file arrived with and changes with a rename. */
  name: string;
  /** The MIME type the object is stored under. */
  media_type: string;
  /**
   * The format key the list's `format` filter matches: `pdf`, `docx`, `image`, `html` and the rest
   * of the runtime's table. Every image is the one key `image`, while each audio format keeps its
   * own (`wav`, `mp3`, `m4a`, `ogg`, `flac`, …).
   */
  format: string;
  /** The byte size. */
  size: number;
  kind: FileKind;
  origin: FileOrigin;
  /** ISO-8601 instant the record was made. */
  created_at: string;
  /** The member the file is attributed to: the uploader, or the member who started the run that made it. */
  created_by: string;
}

/**
 * Query for one page of an organization's files — `GET /v1/files`. Every member is optional, and
 * each is sent only when given, so an empty string is sent and refused by the API rather than
 * dropped into an unfiltered list.
 *
 * `methodId`, `runId` and `createdBy` choose which list serves the page: a method's list, a
 * run's own list, one member's, or, with none of them, the organization's. The other members
 * filter whichever list serves it, after the index read, so a filtered page can hold fewer rows
 * than `limit`, or none, and still carry a `nextCursor`.
 */
export interface ListFilesQuery {
  /** A case-insensitive search in a file's name and the name it arrived with, applied server-side; at most 200 characters. */
  q?: string;
  /** Only the files of this kind. */
  kind?: FileKind;
  /**
   * Only the files of one of these format keys (`pdf`, `image`, …), sent as one repeated
   * `format=` parameter per value; at most 100. An empty list names no format and is a
   * `RequestArgumentError` before any request, since sent as no parameter it would list every
   * format.
   */
  format?: readonly string[];
  /**
   * Only the files of one of these MIME types (`image/png`, …), sent as one repeated
   * `media_type=` parameter per value; at most 100. An empty list is refused as `format`'s is.
   */
  mediaType?: readonly string[];
  /** The method's list, by its bare catalog id: the files its runs and examples took or made. Sent as `method_id`. */
  methodId?: string;
  /**
   * The run's own list: its final outputs and its inline inputs, in the order of their addresses
   * rather than newest first. Beside `methodId`, the run's list when the method is the run's own,
   * and an empty page otherwise. The files a run took from the organization as inputs are not in
   * it. Sent as `run_id`.
   */
  runId?: string;
  /** One member's files by user id, or `"me"` for the caller's own: their uploads and their runs' outputs. Sent as `created_by`. */
  createdBy?: string;
  /**
   * Only the files created at or after this INSTANT, ISO-8601 with a UTC offset
   * (`2026-10-01T00:00:00Z`), inclusive. A bare date or a naive timestamp is refused by the API
   * with a `400`. Sent as `created_from`.
   */
  createdFrom?: string;
  /** Only the files created at or before this instant. Same rules as `createdFrom`. Sent as `created_to`. */
  createdTo?: string;
  /** Page size, from 1 to 200; the API defaults to 50 and refuses one outside that range with a `422`. */
  limit?: number;
  /** Opaque `nextCursor` from the previous page, bound to the list and the filters that issued it. */
  cursor?: string;
}

/**
 * One page of an organization's files, newest first (in the order of their addresses under
 * `runId`).
 *
 * `nextCursor` is opaque — pass it straight back to `listFiles` with the same filters to
 * continue; `null` means this was the last page. A filtered page can hold fewer rows than
 * `limit`, or none, and still carry a `nextCursor`: only a `null` cursor ends the list, and
 * `iterateFiles` keeps following the cursor through such a page. There is deliberately no total.
 */
export interface FilePage {
  items: FileSummary[];
  nextCursor: string | null;
}

/**
 * For a file a run made, whether the run's result reaches it: `final`, an output of the run, or
 * `intermediate`, a file made along the way, which no list holds.
 */
export type FileRole = "final" | "intermediate";

/** Whether a file's bytes are stored: `stored`, or `pending` while an upload's bytes have not been seen. */
export type FileState = "stored" | "pending";

/**
 * One file's whole record — what `renameFile` answers, each record `getFilesByUri` lists, and the
 * `file` of a run's file entry; `getFile` answers it with its methods and uses (`FileDetail`). It
 * is a `FileSummary` with the members a list leaves out.
 */
export interface FileRecord extends FileSummary {
  /**
   * The address the record was written under, once another run or an example took the file and
   * the platform copied it into the organization's `assets/`; `uri` is then the copy's. `null`
   * until then.
   */
  source_uri: string | null;
  /** The name the file arrived with, never changed: a rename changes `name` alone. */
  original_name: string;
  /**
   * The SHA-256 of the bytes in lowercase hexadecimal, or `null` for a file stored before every
   * writer sent one.
   */
  sha256: string | null;
  /** For a file a run made, `final` or `intermediate`; `null` for the other kinds. */
  role: FileRole | null;
  /** `stored`, or `pending` while an upload's bytes have not been seen. */
  state: FileState;
}

/** What holds an address a use links: a run that took it as an input, or an example that holds it. */
export type FileUseHolderType = "run" | "example";

/**
 * An address taken as an input by a run, or held by an example. A use names an address, not a
 * record, so every record holding the address shows the same uses; a file a run made names that
 * run in its `origin`, never as a use.
 */
export interface FileUse {
  /** The `pipelex-storage://` address used. */
  uri: string;
  holder_type: FileUseHolderType;
  /** The run's id or the example's id. */
  holder_id: string;
  /** The method of the run or of the example; `null` for a run of no saved method. */
  method_id: string | null;
  /** ISO-8601 instant the use was recorded. */
  created_at: string;
  /**
   * The member who started the run, or who saved the example: the holder's own creator, copied
   * onto the use when it was recorded, so a client tells its own runs among a file's uses without
   * reading any run. `null` on a use recorded before uses carried it, until the platform's
   * stored-files migration fills it, and on every use from a platform that predates the member,
   * which leaves it out and `getFile` reads as `null`, as it reads a member that is not a string.
   */
  created_by: string | null;
  /**
   * The method version the use's run ran: the published version's number, or `"draft"` for a run
   * of the method's draft, copied from the run onto the use when it was recorded, so a client tells
   * a run of a published version from a run of the draft without reading any run. `null` on an
   * example's use, on a run of an inline source, and on a run's use recorded before uses carried
   * it, until the platform's stored-files migration fills it; `getFile` reads it as `null` too when
   * the platform leaves it out, as one that predates it does, or sends anything but an integer or
   * `"draft"`.
   */
  method_version: number | "draft" | null;
}

/**
 * One page of a file's uses, the examples that hold its address first, then the runs that took
 * it. It is a member of `FileDetail`, as the platform serializes it: pass `next_cursor` back to
 * `getFile` as `usesCursor` for the next page; `null` means there is none.
 */
export interface FileUsePage {
  items: FileUse[];
  next_cursor: string | null;
}

/** One file with what links it to the organization's methods, runs and examples — `getFile`. */
export interface FileDetail extends FileRecord {
  /** The methods whose list of files holds this one, because one of their runs or examples took or made it. */
  method_ids: string[];
  /** One page of the file's uses. */
  uses: FileUsePage;
}

/** Query of `getFile`, for the page of the file's uses it answers. */
export interface GetFileQuery {
  /** How many uses the page holds, from 1 to 200; the API defaults to 50. Sent as `uses_limit`. */
  usesLimit?: number;
  /** The previous answer's `uses.next_cursor`. Sent as `uses_cursor`. */
  usesCursor?: string;
}

/** Options of `getFilesByUri`. */
export interface GetFilesByUriOptions {
  /**
   * The run whose input the address is: the records of the member who started it come first, so
   * a run's inputs show the name its starter gave the file. Sent as `run_id`.
   */
  runId?: string;
}

/**
 * The records holding one address — `getFilesByUri` — in the order a surface picks the one to
 * show, the first being it. Empty for an address no record holds, such as a file stored before
 * the platform kept records.
 */
export interface FileRecordList {
  items: FileRecord[];
}

/** The rename — `renameFile`, `PATCH /v1/files/{file_id}`. */
export interface FileRenameInput {
  /**
   * The new name, at most 512 characters. The platform removes the characters no list or header
   * can show, trims the ends, refuses a name with nothing left, and adds the file's own extension,
   * the one its `original_name` ends with, when the name does not end with it, case aside.
   */
  name: string;
}

/** One file to link — `linkFiles` — named by exactly one of its record's id and its address. */
export type FileLinkTarget = { file_id: string; uri?: never } | { uri: string; file_id?: never };

/**
 * Why one file got no link — a value, never a thrown error. `code` is the platform's registry code:
 * `request.invalid` naming `file_id` or `uri` (an unknown file, one deleted meanwhile, or one whose
 * upload has not finished), `pipelex.storage.uri_invalid` (a malformed address) or
 * `pipelex.org.mismatch` (another organization's address); `detail` is the sentence a person
 * reads.
 */
export interface FileLinkError {
  code: string;
  detail: string;
}

/**
 * One requested file's link, or why it has none. Either the link members are set and `error` is
 * `null`, or `error` is set and they are `null`. Branch on `error`, never on the HTTP status: the
 * request is a `200` whenever every file got a verdict.
 */
export type FileLink =
  | {
      /**
       * The record linked: the one asked for, or for an address, the record whose name the link
       * carries; `null` for an address no record holds, a file stored before records existed.
       */
      file_id: string | null;
      /** The address the link reads. */
      uri: string;
      /** The name the download saves under, which the link's `Content-Disposition` carries. */
      name: string;
      /** The file's type, which decides whether a browser shows it in place or downloads it. */
      media_type: string;
      /** A presigned `GET` of the file, valid for fifteen minutes; a bearer capability, so keep it out of logs. */
      url: string;
      /** ISO-8601 UTC instant the link stops working. */
      expires_at: string;
      error: null;
    }
  | {
      /** The file id as requested, or `null` when the file was named by its address. */
      file_id: string | null;
      /** The address as requested, or `null` when the file was named by its id. */
      uri: string | null;
      name: null;
      media_type: null;
      url: null;
      expires_at: null;
      error: FileLinkError;
    };

/** The answer of `linkFiles`: exactly one `FileLink` per requested file, in the request's order. */
export interface FileLinksResult {
  items: FileLink[];
}

/**
 * Where an archive stands: `queued` and `building`, read it again shortly; `ready`, its `url`
 * downloads the zip; `failed`, its `failure` says why, and a new request is the remedy.
 */
export type FileArchiveState = "queued" | "building" | "ready" | "failed";

/** How an archive's files were chosen: `files`, by their ids, or `run`, as one run's files. */
export type FileArchiveSource = "files" | "run";

/**
 * Why an archive failed: `file_gone`, a selected file was deleted before the zip was ready;
 * `build_failed`, the build failed or did not finish within the hour. Asking again is the remedy
 * for both.
 */
export type FileArchiveFailureCode = "file_gone" | "build_failed";

/** What a failed archive says about its failure. */
export interface FileArchiveFailure {
  code: FileArchiveFailureCode;
  /** A sentence for a person, naming the file when one was gone. */
  detail: string;
}

/**
 * One zip of an organization's files — what `requestFileArchive` (`queued`) and `getFileArchive`
 * answer. An archive is never a file: no list shows it, and it is gone a day after it was asked
 * for, past `expires_at`, when reading it answers `404`.
 */
export interface FileArchive {
  /** The archive's id, `arc_…`. */
  archive_id: string;
  /** The name the zip downloads under, ending in `.zip`. */
  name: string;
  state: FileArchiveState;
  source: FileArchiveSource;
  /** The run whose files the archive holds, for a `run` archive; `null` otherwise. */
  run_id: string | null;
  /** How many files the zip holds. */
  file_count: number;
  /** The files' total size in bytes, before compression. */
  total_bytes: number;
  /** ISO-8601 instant the archive was asked for. */
  created_at: string;
  /** ISO-8601 instant after which the archive is gone and reads as unknown, a day after `created_at`. */
  expires_at: string;
  /** The zip's own size in bytes, once it is ready; `null` until then. */
  archive_bytes: number | null;
  /** ISO-8601 instant the zip was complete; `null` until then. */
  ready_at: string | null;
  /** Why the archive failed; `null` unless `state` is `failed`. */
  failure: FileArchiveFailure | null;
  /**
   * A presigned `GET` of the zip, valid for fifteen minutes and signed with a `Content-Disposition`
   * naming `name`, set only on a read of a `ready` archive; each read signs a fresh one. A bearer
   * capability, so keep it out of logs.
   */
  url: string | null;
  /** ISO-8601 instant `url` stops working; `null` without a link. */
  url_expires_at: string | null;
}

/**
 * The request — `requestFileArchive`, `POST /v1/files/archives` — naming the files by exactly one
 * of `file_ids` and `run_id`.
 *
 * - `file_ids`: any of the organization's files, in the order the zip holds them, at least one; an
 *   id given twice is zipped once. At most 500 files once duplicates are removed and 1,000 ids
 *   listed.
 * - `run_id`: a run of the organization, whose zip holds what went in and what came out, never a
 *   file it made along the way nor an input given as a web link.
 *
 * `name` is the name the zip downloads under, `.zip` added when it does not end with it; omitted,
 * or with nothing usable left once the platform cleans it, the platform names it
 * `files-<run_id>.zip` or `files-<YYYYMMDD-HHMMSS>.zip`.
 */
export type FileArchiveRequest =
  | { file_ids: readonly string[]; run_id?: never; name?: string }
  | { run_id: string; file_ids?: never; name?: string };

/**
 * The cap a `422` `pipelex.files.archive_too_large` names, read from the refusal's problem
 * (`ApiResponseError.problem`) as its `limit` member: `max_files` (500) or `max_total_bytes`
 * (2,000,000,000), its `value`, and what the selection `reached`. For a run, the count stops as
 * soon as it passes the cap, so `reached` is one more than `max_files` and means "at least".
 */
export interface FileArchiveLimit {
  name: "max_files" | "max_total_bytes";
  value: number;
  reached: number;
}

/** Options of `getFilePreview`. */
export interface GetFilePreviewOptions {
  /**
   * `"mp3"` asks for a recording's copy in MP3 alone, which every browser plays, and never for the
   * copy a run kept in another format. Left out, either is answered. It changes nothing for an
   * Office file.
   */
  format?: "mp3";
}

/**
 * Where a file's preview stands, the PDF of an Office file or the playable copy of a recording —
 * what `getFilePreview` answers, the field a caller branches on: `ready`, its `url` reads the PDF
 * or the copy; `preparing`, a conversion is on its way, so ask again shortly; `failed`, the last
 * conversion failed and `failure` says why; `unavailable`, the file gets no preview (a type that is
 * not converted, an MP3 included, an Office file over 50 MB, a recording over 50 MiB, or an address
 * holding nothing).
 */
export type FilePreviewState = "ready" | "preparing" | "failed" | "unavailable";

/**
 * Why a conversion failed, as the platform names it today:
 *
 * - `file_unreadable`, the converter could not open the file: an Office file is damaged or protected
 *   by a password, which cannot be told apart, and a recording is damaged or holds no sound; the
 *   file will fail the same way.
 * - `file_too_large`, the converter refused the file as over its input cap, or a recording's copy as
 *   over its output cap; it will fail the same way.
 * - `conversion_too_slow`, the conversion ran out of the converter's two minutes, or of the five a
 *   recording has; it will almost certainly fail the same way.
 * - `file_gone`, the bytes were deleted between the request and the conversion.
 * - `conversion_failed`, the cause is not the file's; a later ask tries again once the failure's
 *   day has passed.
 */
export type FilePreviewFailureCode =
  "file_unreadable" | "file_too_large" | "conversion_too_slow" | "file_gone" | "conversion_failed";

/** What a failed preview says about its failure. A failure stands for a day from when it failed. */
export interface FilePreviewFailure {
  /** One of `FilePreviewFailureCode`, typed open so that a code a later platform adds still reads. */
  code: FilePreviewFailureCode | (string & {});
  /** A sentence for a person. */
  detail: string;
}

/**
 * A file's preview, the PDF of an Office file or the playable copy of a recording — what
 * `getFilePreview`, `GET /v1/files/preview`, answers: a `200` discriminated on `state`. Every arm
 * carries all four members, the ones its state does not fill `null`.
 */
export type FilePreview =
  | {
      state: "ready";
      /**
       * A presigned `GET` of the PDF or the copy, signed fresh on each read, valid for fifteen
       * minutes and answered `inline` under the file's name with its extension swapped to the
       * preview's. The `Content-Type` it answers says what a recording's copy is. A bearer
       * capability: keep it out of logs and ask again rather than store it.
       */
      url: string;
      /** ISO-8601 UTC instant `url` stops working. */
      url_expires_at: string;
      failure: null;
    }
  | { state: "preparing"; url: null; url_expires_at: null; failure: null }
  | { state: "failed"; url: null; url_expires_at: null; failure: FilePreviewFailure }
  | { state: "unavailable"; url: null; url_expires_at: null; failure: null };

/**
 * The copy of a file into a method's draft — `copyFileIntoDraft`,
 * `POST /v1/methods/{id}/draft/files/from-file`, "Add to method files".
 */
export interface DraftFileFromFileInput {
  /** The file to copy, one of the organization's, `fl_…`. */
  file_id: string;
  /** The tree path the file takes in the draft, such as `assets/logo.png`; a file already there is replaced. */
  path: string;
  /**
   * The draft token (`MethodData.updated_at`) the caller last read, echoed verbatim: a draft that
   * moved since is refused with a `409` `pipelex.catalog.update_conflict`. Omitted, the file is added to the
   * draft as it stands when the request is served, never erasing another save.
   */
  expected_updated_at?: string;
}

/**
 * What the copy did in the organization's blob store, the field the answer is discriminated on:
 * `copied`, the bytes were copied under their SHA-256, or `already_held`, the store held them and
 * nothing was copied.
 */
export type DraftFileBlob = "copied" | "already_held";

/** The copied file as the draft's tree now names it. */
export interface DraftFileAdded {
  /** Its tree path. */
  path: string;
  /** The SHA-256 of its bytes, in lowercase hexadecimal. */
  sha256: string;
  /** Its size in bytes. */
  size: number;
}

/**
 * The answer of `copyFileIntoDraft`, a `200` discriminated on `blob`; both arms carry the file as
 * the draft names it and the method as the draft write stored it, with its new draft token.
 */
export interface DraftFileFromFileResult {
  blob: DraftFileBlob;
  file: DraftFileAdded;
  method: MethodData;
}

/** Whether a run's records are all written: `listed`, or `listing` while the platform is still recording them. */
export type RunFilesState = "listing" | "listed";

/** Where a file sits in its run: what went in, what came out, or what was made along the way. */
export type RunFileMark = "input" | "final" | "intermediate";

/** One file of a run, with its mark and the record a surface shows for it. */
export interface RunFileEntry {
  mark: RunFileMark;
  /**
   * For an input given by its address, the run's input that held it; `null` for an inline input
   * and for the files the run made.
   */
  input_name: string | null;
  /**
   * The address the run took or wrote; a record a take moved to a copy says where it lives now in
   * its own `uri`.
   */
  uri: string;
  /**
   * The record a surface shows for the file: for an input, the one of the member who started the
   * run first, then the caller's, then the oldest. `null` for an input address no record holds,
   * such as a file stored before records existed.
   */
  file: FileRecord | null;
}

/** A web link the run's inputs held, which gets no record: the platform neither fetched nor kept what it served. */
export interface RunInputLink {
  /** The run's input that held the link. */
  input_name: string;
  /** The link, as the run was given it. */
  url: string;
  /** Why the link matters to a replay of the run: it must still serve the same file. */
  warning: string;
}

/** Query of `listRunFiles`, paging the run's own records. */
export interface ListRunFilesQuery {
  /** How many of the run's own records the page holds at most, from 1 to 200; the API defaults to 50. */
  limit?: number;
  /** Opaque `nextCursor` from the previous page. */
  cursor?: string;
}

/**
 * One page of a run's files, sorted by where they sit in the run — `listRunFiles`.
 *
 * The inputs given by their address and the web links come on the first page only; the run's own
 * records, its inline inputs, its final outputs and the files it made along the way, are paged by
 * address. `nextCursor` is opaque — pass it straight back to `listRunFiles`; `null` is the last
 * page. `state` is `listing` until the platform has recorded every file of the run, a few seconds
 * after it ends, so a client showing a run that just ended reads it again until it is `listed`.
 */
export interface RunFilesPage {
  pipeline_run_id: string;
  state: RunFilesState;
  /** What went in: the inputs by address (first page only), then the inline inputs. */
  inputs: RunFileEntry[];
  /** What came out: the run's final outputs. */
  outputs: RunFileEntry[];
  /** What was made along the way. */
  intermediates: RunFileEntry[];
  /** The web links the inputs held (first page only). */
  links: RunInputLink[];
  nextCursor: string | null;
}

// ── Runs list / update (`/v1/runs`) ──────────────────────────────────────
//
// The run-lifecycle status/results/start routes already live on the client
// (`runs.ts`); these are the remaining catalog-style list + admin-update routes.

/**
 * A run's record — the base of `RunDetail`, which `getRunDetail` returns. The run-history list
 * does not return it: its rows are the slimmer `RunHistoryItem`.
 */
export interface PipelineRun {
  pipeline_run_id: string;
  /** `null` on an ad-hoc run — one started from an inline bundle belongs to no
   *  stored method, and is reachable only by id. The API models this as
   *  `str | None`, so narrow it before using it as a key. */
  method_id: string | null;
  /** `null` when the run named no pipe, and so started at the method's own entry pipe
   *  rather than at one it was told to run. */
  pipe_code: string | null;
  org_id?: string;
  /** Who started it — denormalised so attribution needs no extra lookup. */
  created_by_user_id?: string;
  workflow_id?: string | null;
  status: RunStatus;
  result_url?: string | null;
  created_at: string;
  finished_at?: string | null;
  /** The problem the run ended with, as the platform serves it to its caller (see
   *  `RunPublic.error`): kept only when it is a problem document, `null` otherwise. This is how
   *  a consumer tells the user WHY a run failed rather than showing a generic message. */
  error?: Problem | null;
  /**
   * Which version of its method the run ran: the version number for a run addressed by a
   * bare id (the latest published version) or by `mt_…@<n>`, `"draft"` for one addressed by
   * `mt_…@draft`, and `null` for a run of an inline source. Absent on a run recorded by a
   * platform that did not record it yet.
   */
  method_version?: number | "draft" | null;
  /**
   * The SHA-256 of the sources the run sent as text, 64 lowercase hex characters with no prefix —
   * not a tree digest. `null` for a run whose method was a tree holding a Base64 or a hash entry,
   * a stored method's included, which `RunDetail.tree_digest` names instead, and when the platform
   * never held the files, as on a `method_ref` run; absent on a run recorded by a platform that
   * did not record it yet.
   */
  source_digest?: string | null;
}

/**
 * One row of the run history — an item of `listRuns`' page and of `iterateRuns`.
 *
 * Exactly what a history row shows, and nothing more: the run's id, which method it ran and
 * which version of it, who started it, when it started and finished, whether it succeeded,
 * which pipe it ran, for a failed run why, and whether its results can be read. A list across
 * methods names each row's method and author by id, so a client names them from the catalog and
 * the organization's members. The rest of the run's record — its organization, its workflow id,
 * where its results are stored — is not sent on the list; read it with `getRunDetail` (or
 * `getRunStatus`) once a run is opened.
 */
export interface RunHistoryItem {
  pipeline_run_id: string;
  /** The bare catalog id of the method the run ran, whichever version or draft it was. */
  method_id: string;
  /** The canonical user id of the member who started the run. */
  created_by_user_id: string;
  status: RunStatus;
  /** ISO-8601 instant the run was created. */
  created_at: string;
  /** ISO-8601 instant the run reached a terminal status; `null` or absent while it runs. */
  finished_at?: string | null;
  /** `null` when the run named no pipe, and so started at the method's own entry pipe. */
  pipe_code?: string | null;
  /** The problem the run ended with, served as on the run detail — present only on a run
   *  that ended without completing and holds one, so opening it from history shows why
   *  without another read. */
  error?: Problem | null;
  /**
   * Which version of the method the run ran — a number, `"draft"`, or `null` for an inline
   * source (see `PipelineRun.method_version`). The history lists the runs of every version
   * and of the draft together, so this is how a row says which one it was.
   */
  method_version?: number | "draft" | null;
  /** The SHA-256 of the sources the run sent as text (see `PipelineRun.source_digest`). */
  source_digest?: string | null;
  /**
   * Whether the platform stored the run's results, so `getRunResult` can read them: `true`
   * exactly when the run is `COMPLETED` with its results stored, `false` on every other row. Only
   * while the run is still queued or running (`PENDING`, `STARTED`, `RUNNING`) does `false` mean
   * "not yet". On a run that ended any other way than `COMPLETED` it is `false` for good, there
   * being no results to read, and on a `COMPLETED` run it is `false` for good when the result went
   * inline to the caller that started it, as a blocking `execute` run's does, and the results read
   * of such a run answers `404 run.results_not_stored`, so a history asks for no results on that
   * row. Where the results are stored stays off the list. Absent from a platform that predates the
   * field, which says nothing either way: an absent field does not mean `false`.
   */
  results_stored?: boolean;
}

/**
 * A single run, whole — `GET /v1/runs/{id}`.
 *
 * `mthds_contents` is what the run ACTUALLY executed, and it is the only record
 * of that: a caller may run an editor buffer that was never saved, so the stored
 * method can have moved on since — or never existed, for an ad-hoc run.
 *
 * Both fields are deliberately absent from the list and from the polled status
 * read: together they are the run's whole source, tens of KB, which would be
 * multiplied by the page size on one and by the poll rate on the other.
 */
export interface RunDetail extends PipelineRun {
  /** One entry PER `.mthds` FILE, not one bundle string. A single-file method
   *  is an array of one. */
  mthds_contents?: string[] | null;
  /**
   * The inputs the run was started with, as sent, an integer past `Number.MAX_SAFE_INTEGER` read
   * as a `bigint` holding its exact digits, so the inputs passed back to `start` run what the run
   * ran. Show them as JSON text with `stringifyExactJson`, since `JSON.stringify` throws on a
   * `bigint`.
   */
  inputs?: Record<string, unknown> | null;
  /**
   * The id of the request that started the run — the one to quote to support, and the one the
   * platform and the runner logged it under. `null` for a run saved before the platform recorded
   * it; absent on a server that does not serve it. The run history does not carry it; the status
   * read does, as `RunRead.request_id`.
   */
  request_id?: string | null;
  /**
   * The digest of the method tree the run sent as `files`, `sha256:` and 64 lowercase hex
   * characters, a stored method's run included; `null` for a run that recorded none.
   */
  tree_digest?: string | null;
  /** The runner's fingerprint of the crate it loaded the tree into; `null` when it reported none. */
  crate_fingerprint?: string | null;
  /**
   * The webhook URLs the run registered in `callback_urls`, each redacted to its scheme, its host
   * and a port other than the scheme's default, with `/***` in place of a path or query string.
   * `null` for a run that registered none; absent on a server that does not serve it. Its
   * deliveries are read with `listRunWebhookDeliveries`.
   */
  callback_urls?: string[] | null;
}

/** What a run list adds to its page on request: `facets`, the counts of the filters (`RunListFacets`). */
export type RunListInclude = "facets";

/**
 * Query for one page of run history.
 *
 * `methodId`, `createdBy`, `methodVersion` and `status` each take one value or several, and keep the
 * runs that match any of them; a run is listed when every filter given keeps it. Several values are
 * sent as one repeated parameter per value. An empty list of any of the four names nothing to keep
 * and is a `RequestArgumentError` before any request, since sent as no parameter it would list
 * everything.
 */
export interface ListRunsQuery {
  /**
   * Only the runs of this method, or of these, by bare catalog id, sent as `method_id`; omitted, the
   * organization's runs of every method. The history files the runs of every version and of the
   * draft together under the bare id, so `mt_…@3` names no history of its own and the platform
   * refuses it as `request.invalid`: filter on `methodVersion` instead. An empty string is sent, and
   * refused, rather than dropped into the list of every method.
   */
  methodId?: string | readonly string[];
  /**
   * Only runs created at or after this INSTANT — ISO-8601 with a UTC offset
   * (`2026-06-02T00:00:00+09:00`). Inclusive. A bare `YYYY-MM-DD` or a naive
   * timestamp is rejected by the API: only the caller knows which timezone's
   * day it means, so convert your own day boundaries to instants.
   */
  createdFrom?: string;
  /** Only runs created at or before this instant. Same rules as `createdFrom`. */
  createdTo?: string;
  /**
   * Only the runs this member started, or any of these, by user id, as a row's `created_by_user_id`
   * names them, or `"me"` for the caller, whom the platform resolves from the authenticated
   * identity; omitted, every run the caller may see. Naming another member never widens that: a
   * caller who sees only their own runs lists nothing under somebody else's id, and an id that names
   * nobody matches no run. Sent as `created_by`.
   */
  createdBy?: string | readonly string[];
  /**
   * Only the runs of this version of their method, or of any of these: a version's number, from 1,
   * or `"draft"`, as a row's `method_version` says it. Sent as `method_version`. Any other value is
   * a `RequestArgumentError` before any request. A facet's `value` is the text of one:
   * `value === "draft" ? "draft" : Number(value)`.
   */
  methodVersion?: number | "draft" | readonly (number | "draft")[];
  /**
   * Only runs in this status, or in one of these, sent as one repeated `status=` parameter per
   * status; omitted, every status. The caller's own latest unfinished run is
   * `{ createdBy: "me", status: ["PENDING", "STARTED", "RUNNING"], limit: 1 }`. A name that is no
   * `RunStatus` is a `RequestArgumentError` before any request.
   */
  status?: RunStatus | readonly RunStatus[];
  /**
   * Only the runs whose run id contains this text, without regard to case, applied server-side; at
   * most 200 characters. A blank one searches nothing.
   */
  q?: string;
  /**
   * What to add to the page: `"facets"`, the counts of the filters, which the page then carries as
   * `facets`. They count one method's runs, so the platform refuses them without exactly one
   * `methodId`, as `request.invalid` naming `include`. They are the same on every page of a list and
   * cost a read of the method's runs, so ask for them when the filters change, not with every page.
   * An empty list asks for nothing.
   */
  include?: RunListInclude | readonly RunListInclude[];
  /**
   * The date choices the facets count, each an INSTANT as `createdFrom` is one, at most 10: how many
   * runs were created at or after it. Send the instants of your own presets, such as today or the
   * last 7 days, since only the caller knows whose day they mean; `RunListFacets.created_from`
   * answers one count per instant, in the order given. Sent as `facet_created_from`, which the
   * platform refuses without `include: "facets"`. An empty list asks for none.
   */
  facetCreatedFrom?: string | readonly string[];
  /** Page size. The API defaults to 50 and caps at 200. */
  limit?: number;
  /**
   * Opaque `nextCursor` from the previous page, bound to the list that issued it: a cursor of
   * one method's runs is refused on the organization's, and the other way round.
   */
  cursor?: string;
}

/** How many runs a count found, and whether it read them all: when `is_exact` is `false`, at least `count`. */
export interface RunCount {
  count: number;
  is_exact: boolean;
}

/** How many runs one choice of a filter would show. */
export interface RunChoiceCount {
  /**
   * The choice, as its filter's query parameter takes it: a version's number or `draft`, a member's
   * user id, a status, or a date choice's instant exactly as it was sent.
   */
  value: string;
  /** The runs ticking it alone would list, over every page; `0` for a choice the other filters empty. */
  count: number;
}

/**
 * What a filter bar shows beside one method's run list — `RunPage.facets`, when
 * `include: "facets"` asked for it.
 *
 * **Each choice is counted with the search and every other filter, never its own**, so its count is
 * what ticking that choice alone would show. The period is the date filter: `created_from` ignores
 * `createdFrom` and `createdTo`, and every other count applies them but `total`, which applies no
 * filter at all. The counts are of the whole list, whatever the page's `limit` and `cursor`, and
 * only of the runs the caller may see.
 */
export interface RunListFacets {
  /** The method's runs, with no search and no filter. */
  total: RunCount;
  /** The runs the search and every filter keep. */
  matched: RunCount;
  /** Every version the method's runs used, newest first and `draft` last, the ones at `0` included. */
  versions: RunChoiceCount[];
  /** Every member who started one of the method's runs, largest count first, the ones at `0` included. */
  created_by: RunChoiceCount[];
  /** Every run status, in the platform's order, the ones at `0` included. */
  statuses: RunChoiceCount[];
  /** One count per `facetCreatedFrom` sent, in the order sent; empty when none was. */
  created_from: RunChoiceCount[];
  /**
   * Whether the platform read every run of the method. When `false`, it read the newest ones alone:
   * every count is a lower bound, and a version or a member found only in older runs is missing from
   * `versions` or `created_by`, even while its own filter is set. Keep showing a choice that is
   * ticked, with no number when the facets hold none.
   */
  is_exact: boolean;
}

/**
 * One page of run history, newest first.
 *
 * `nextCursor` is opaque — pass it straight back to `listRuns`, with the same filters, to
 * continue; `null` means this was the last page. The page says nothing of how many runs the list
 * holds, since counting reads far more than a page does: ask for the counts of one method's list
 * with `include: "facets"`.
 *
 * Under any filter but the dates a page can hold fewer rows than `limit`, or none, and still
 * carry a `nextCursor`: the platform may apply them after its index read, so an empty page is
 * not the end of the history, and only a `null` cursor is. `iterateRuns` keeps following the
 * cursor through such a page.
 */
export interface RunPage {
  items: RunHistoryItem[];
  nextCursor: string | null;
  /**
   * The counts of the filters, when `include: "facets"` asked for them; absent otherwise, and from a
   * platform that does not serve them.
   */
  facets?: RunListFacets;
}

/** The admin/manual run-status patch — `status` is a free string here. */
export interface UpdateRunInput {
  status: string;
  result_url?: string;
  finished_at?: string;
}
