import type {
  MTHDSProtocol,
  MethodFiles,
  ModelCategory,
  ModelDeck,
  RunOptions,
  RunRequest,
  StartOptions,
  VersionInfo,
} from "mthds/protocol";
// Method-source predicates come from the standard, not a local restatement: which
// source combinations are legal is an invariant of `RunRequest` itself, so this
// client and the MTHDS runners cannot disagree about what they reject.
import {
  assertOneMethodSource,
  buildProblem,
  isProblem,
  parseJsonBody,
  readProblemBody,
} from "mthds/protocol";
import type {
  CodegenRequest,
  CodegenResponse,
  CrateRequestBase,
  CrateRouteOptions,
  DictPipeOutput,
  DictRunResultExecute,
  FormatResponse,
  LintResponse,
  ModelCheckCategory,
  ModelReferenceVerdict,
  PipeIORequest,
  PipeIOResponse,
  PipelexRunResultStart,
  PipelexValidateSource,
  PipelexValidationResult,
  ResolveRequest,
  ResolveResponse,
  ValidateMethodSelector,
  ValidateView,
} from "./models.js";
import {
  LAYOUT_INPUT_MEMBERS,
  PROVENANCE_INPUT_MEMBERS,
  methodLayoutFault,
  readMethodLayout,
  readMethodLayouts,
} from "./method-layouts.js";
import type { MethodLayout, MethodLayoutInput, MethodLayoutList } from "./method-layouts.js";
import {
  methodShowcaseDetailFault,
  methodShowcaseFreezeFault,
  readMethodShowcaseSummaries,
} from "./method-showcases.js";
import type {
  MethodShowcaseDetail,
  MethodShowcaseFreezeResult,
  MethodShowcaseInput,
  MethodShowcaseList,
} from "./method-showcases.js";
import { methodAppDesignExportFault } from "./method-app-design-export.js";
import type {
  MethodAppDesignExport,
  MethodAppDesignExportAvailable,
  MethodAppDesignExportNoApp,
  MethodAppDesignExportNotExported,
  MethodAppDesignExportStatus,
} from "./method-app-design-export.js";
import { methodFixedInputsFault, readMethodFixedInputs } from "./method-fixed-inputs.js";
import type { FixedInputValue, MethodFixedInputs } from "./method-fixed-inputs.js";
import {
  assertArtifactSelection,
  assertWaitOptions,
  pollUntilResult,
  readRunDegradation,
  RUN_STATUSES,
  runProgressFault,
  runStatusFilter,
  selectionIncludesMainStuff,
  throwIfAborted,
  withCheckedProgressHealth,
  type GetRunResultOptions,
  type RunArtifactLink,
  type RunProgress,
  type RunRead,
  type RunResultArtifact,
  type RunResults,
  type RunResultState,
  type RunStatus,
  type StartAndWaitForResultOptions,
  type WaitForResultOptions,
} from "./runs.js";
import type {
  BillingPortalResponse,
  ChangePlanResponse,
  CheckoutResponse,
  DraftFileBlob,
  DraftFileFromFileInput,
  DraftFileFromFileResult,
  FileArchive,
  FileArchiveRequest,
  FileArchiveState,
  FileDetail,
  FileLinkTarget,
  FileLinksResult,
  FilePage,
  FilePreview,
  FilePreviewState,
  FileRecord,
  FileRecordList,
  FileRenameInput,
  FileSummary,
  GetFileQuery,
  GetFilePreviewOptions,
  GetFilesByUriOptions,
  InvoiceView,
  RunCharges,
  Membership,
  MembershipsResponse,
  OrganizationBranding,
  OrganizationBrandingUpdate,
  BrandingKit,
  BrandingKitCreate,
  BrandingKitDeletion,
  BrandingKitList,
  BrandingKitSummary,
  BrandingKitUpdate,
  DocumentTemplate,
  DocumentTemplateCreate,
  DocumentTemplateDeletion,
  DocumentTemplateList,
  DocumentTemplateUpdate,
  MethodBrandingKit,
  ListFilesQuery,
  ListMethodExamplesQuery,
  ListMethodsQuery,
  ListMethodTemplatesQuery,
  ListMethodVersionsQuery,
  ListRunFilesQuery,
  MethodCategoryList,
  MethodCopyInput,
  MethodCopyOutcome,
  MethodCopyResult,
  MethodData,
  MethodDeletionAccepted,
  MethodDetail,
  MethodDraftInput,
  MethodExample,
  MethodExampleAssistantSaveInput,
  MethodExampleAssistantSaveResult,
  MethodExampleCreateInput,
  MethodExampleLatestRunInput,
  MethodExampleLatestRunResult,
  MethodExamplePage,
  MethodExampleUpdateInput,
  MethodPage,
  MethodPublishInput,
  MethodPublishResult,
  MethodRenameInput,
  MethodSnapshotLink,
  MistralBuild,
  MistralBuildState,
  MistralBuildTarget,
  MethodSummary,
  MethodTemplate,
  MethodTemplatePage,
  MethodVersion,
  MethodVersionPage,
  MethodVersionSummary,
  MethodWriteInput,
  OnboardingSubmission,
  PublicMethodDetail,
  PipelexApiKeyCreated,
  PipelexApiKeyList,
  ListRunsQuery,
  RunHistoryItem,
  RunDetail,
  RunFilesPage,
  RunFilesState,
  RunListFacets,
  RunPage,
  PlanView,
  ResolvedStorageUrl,
  SavedMethodFile,
  SubscriptionResponse,
  UpdateRunInput,
  UploadGrant,
  UploadGrantInput,
  UserProfile,
} from "./product-models.js";
import {
  ABORT_TIMEOUT,
  ApiResponseError,
  argumentInvalidProblem,
  ApiUnreachableError,
  ExecuteUnsupportedError,
  MissingMainStuffError,
  PagingNotTerminatingError,
  ProblemError,
  RequestArgumentError,
  RunLifecycleUnavailableError,
  RunStillRunningError,
  StoredTextLoadError,
} from "./errors.js";
import { isPlainObject } from "./records.js";
import { withPresentContracts } from "./older-runtime.js";
import { readProblemItems } from "./problem-items.js";
import { outcomeUnknownProblem, readHostedAnswer, runIdNamedBy } from "./answer-reading.js";
import {
  HANDSHAKE_TTL_MS,
  INLINE_TREE_MAX_BYTES,
  MAX_CONCURRENT_TRANSFERS,
  REQUEST_SENDING,
  SAVE_SENDING,
  announcedTreeLimits,
  carriesInlineEntry,
  contentsTreeSource,
  declaresBlobStore,
  emptyTreeRefusal,
  fileByBlob,
  forEachConcurrently,
  hashMethodFiles,
  inlineEntriesBytes,
  inlineEntriesTree,
  inlineFilesOf,
  inlineMapBytes,
  inlineThreshold,
  isMethodTreeTooLarge,
  listDirectoryTree,
  listerLimitsOf,
  missingBlobsOf,
  presentMap,
  readTreeBytesInto,
  redactSignedLinks,
  sha256Hex,
  treeShapeFault,
  treeListerFor,
  treeTotalSize,
  uniqueBlobs,
  uploadBlob,
  withEntriesByHash,
  writeMethodTreeTo,
} from "./method-trees.js";
import type {
  MethodSaveOptions,
  MethodTreeForms,
  MethodTreeLimits,
  TreeSending,
  TreeSendOptions,
} from "./method-trees.js";
import type {
  MethodTreeSource,
  MethodTreeSourceFile,
  MissingBlob,
  MissingBlobsRequest,
  MissingBlobsResult,
} from "mthds/protocol";
import { namingWithheld, screenTree, secretRefusal, withheldFilesOf } from "./tree-screen.js";
import type { WithheldFiles } from "./tree-screen.js";
import type { SecretFinding } from "./secret-guard.js";
import { buildUserAgent } from "./user-agent.js";
import type { AppInfo } from "./user-agent.js";
import type {
  WebhookDeliveryDetail,
  WebhookDeliveryList,
  WebhookReplayAccepted,
  WebhookReplayOptions,
  WebhookSecret,
  WebhookSecretRotateOptions,
} from "./webhooks.js";
import { uploadFile as uploadFileImpl, workspaceIdFault } from "./upload.js";
import type { UploadableAsset, UploadFileOptions, UploadRecord } from "./upload.js";
import { prepareInputs as prepareInputsImpl } from "./prepare-inputs.js";
import type { PrepareInputsRequest, PreparedInputs } from "./prepare-inputs.js";
import {
  carriesConceptArtifacts,
  CONCEPT_ARTIFACTS,
  downloadArtifacts as downloadArtifactsImpl,
  fetchArtifact as fetchArtifactImpl,
  loadStoredTexts as loadStoredTextsImpl,
  mayHoldStoredTexts,
  resolveArtifacts as resolveArtifactsImpl,
  withConceptArtifacts,
} from "./artifacts.js";
import {
  fetchRunArtifact as fetchRunArtifactImpl,
  followArtifactLinks as followArtifactLinksImpl,
  holdsArtifactLinks,
} from "./run-artifact-links.js";
import type { FollowArtifactLinksOptions } from "./run-artifact-links.js";
import type {
  BulkResolveStorageUrlsInput,
  BulkResolvedStorageUrls,
  DownloadArtifactsRequest,
  DownloadArtifactsResult,
  FetchArtifactOptions,
  ResolvedArtifact,
} from "./artifacts.js";
import { PipelexExecuteResult, resultsFromExecute } from "./execute-result.js";
import { ExactJsonUnsupportedError, parseExactJson, stringifyExactJson } from "./exact-json.js";
import { eitherSignal } from "./signals.js";
import { MAX_TIMER_DELAY_MS, isTimerDelay } from "./timers.js";

// A pure RUNAWAY guard on the paged-list iterators (`iterateMethods`,
// `iterateRuns`, `iterateMethodExamples`, `iterateFiles`), deliberately not a coverage limit.
//
// It counts TOTAL pages, not empty ones. An earlier version capped consecutive
// empty pages, which is the wrong axis: an empty page whose cursor ADVANCED is
// real progress through the index — the platform applies the list filters
// (`q`, `published` and `createdBy` on methods, all but the dates on runs) after a
// bounded read per request, so a sparse match legitimately yields runs of
// empty pages — and capping them turns a valid sparse search into a thrown
// error. The stuck case is already caught by the no-progress check (the
// server handing back the cursor we sent).
//
// At the platform's 200-row maximum page size this is 2,000,000 rows, so it
// cannot fire on real data; it exists only so a server minting fresh cursors
// forever cannot hang a caller indefinitely.
const MAX_PAGES = 10_000;

/**
 * Follow a paged list's cursor until the server says there is no more, yielding every row —
 * the one loop behind `iterateMethods`, `iterateRuns`, `iterateMethodExamples` and
 * `iterateFiles`, so they cannot drift apart.
 *
 * It yields lazily: a caller that breaks early stops the requests. It stops when `nextCursor`
 * is `null`, the normal end, and when the server hands back the cursor it was just sent, which
 * is no progress and would repeat rows already yielded. It keeps going through an EMPTY page
 * that carries a cursor, since a filtered page can hold no row and still not be the end; past
 * `MAX_PAGES` pages it throws `PagingNotTerminatingError` rather than return a truncated list.
 */
async function* followCursor<T>(
  route: string,
  readPage: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>,
): AsyncGenerator<T, void, undefined> {
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const page = await readPage(cursor);

    // Checked BEFORE yielding: a server handing back the very cursor we sent
    // has not advanced, so this page repeats rows already emitted — yielding
    // first and stopping after would silently double-count them for anyone
    // aggregating the stream (summing cost, counting runs). Cannot fire on the
    // first request, where `cursor` is undefined.
    if (cursor !== undefined && page.nextCursor === cursor) return;

    for (const item of page.items) yield item;

    // `nextCursor === null` is the NORMAL end of the list, and that page is
    // real data, so it has to be emitted before this fires.
    if (page.nextCursor === null) return;

    // An EMPTY page is NOT the end, and treating it as one was a bug. The
    // platform filters after a bounded index read per request, so a sparse
    // match legitimately returns `{items: [], nextCursor: "…"}` — "nothing
    // matched in the slice I just read, keep going". Returning here dropped
    // every later match silently, which is the exact truncation this
    // pagination work exists to remove.
    pages += 1;
    if (pages >= MAX_PAGES) {
      // THROW, do not return. A caller that asked for every row and got a
      // partial answer with no error is back to the original bug one layer
      // up; an error is the only honest response to a server that will not
      // finish. Unreachable on real data — see MAX_PAGES. It also bounds a
      // cursor that CYCLES (`c1 → c2 → c1`), which the adjacent check misses.
      throw new PagingNotTerminatingError(
        `${route} did not terminate after ${MAX_PAGES} pages; refusing to keep paging. ` +
          `This is a server-side fault, not a coverage limit.`,
        MAX_PAGES,
      );
    }
    cursor = page.nextCursor;
  }
}

/**
 * The Pipelex API's own run argument — the layer-2 argument the RUNNER itself
 * reads, beside the protocol's `files` map: the `method_ref` run source, served by
 * any pipelex-api >= 0.21.0 deployment, bare or hosted.
 *
 * A named option rather than an `extra` entry, for the same reason as the hosted
 * extensions below: `extra` remains the escape hatch for an extension this
 * client does not know about, never the way to pass one it does.
 */
export interface PipelexApiRunExtensions {
  /**
   * A published method's address — `github.com/<owner>/<repo>[/<selector>][@<tag>]`
   * (e.g. `github.com/Pipelex/methods/documents@v0.1.0`). Resolved by the
   * server: the repository is fetched at the tag (a bare address means the
   * default branch at HEAD), the package is located by manifest identity, and
   * the resolved commit SHA comes back as `method_provenance` on the response.
   *
   * A complete run source of its own — the fetched package carries its whole
   * tree and its entry pipe — so it pairs with NOTHING: exclusive with the
   * method's tree in any of its forms (`directory`, `contents`, `tree`, `files`)
   * and with the hosted `method_id` (an address run has its own provenance and
   * needs no linkage id). `pipe_code` beside it is fine — it overrides the
   * manifest's `main_pipe` to pick which pipe in the fetched package to run. This
   * client rejects the illegal pairings before anything hits the wire, mirroring
   * the server's own 422s.
   *
   * An empty string is treated as absent and is not sent.
   */
  method_ref?: string | null;
  /**
   * Webhook URLs to call once the run has ended, each with a signed `run.finished` event whose
   * `data` is the run's status read, so a caller learns of the end without polling. Read the call
   * with `verifyWebhook`, then fetch the results with the event's `pipeline_run_id`; see
   * `docs/webhooks.md`.
   *
   * A layer-2 extension: the hosted API and a self-hosted runner both take it on `start` and
   * `execute`, and each holds the URLs to its own rules, which this client does not restate. The
   * hosted API takes at most 5 HTTPS URLs of at most 2,048 characters, none repeated, and refuses a
   * URL whose host resolves to a private, loopback, link-local or metadata address with a `422`
   * `request.invalid` naming it as `callback_urls.<index>`; a deployment that does not deliver
   * caller webhooks refuses the list with a `422` `request.unsupported`. A self-hosted runner
   * whose operator configured no signing secret refuses it with a `422`
   * `pipelex.webhook.secret_not_configured`. The start's acknowledgement and every read of the run
   * list the URLs redacted, as `callback_urls`.
   *
   * Not a run source: a run still needs something to run. A value that is not an array of strings
   * is a `RequestArgumentError` before anything is sent, and an empty array is treated as absent
   * and is not sent.
   */
  callback_urls?: readonly string[] | null;
}

/**
 * The hosted API's own run arguments — the layer-3 extensions this client adds
 * on top of the MTHDS Protocol's run-argument surface (`RunOptions` /
 * `StartOptions`, which stay pure).
 *
 * They are named options rather than `extra` entries because that is the one
 * job a hosted client exists to do: `extra` remains the escape hatch for an
 * extension this client does not know about, never the way to pass one it does.
 * That split is normative for every client in the layered stack — it is not a
 * preference of this one.
 */
export interface PipelexHostedRunExtensions {
  /**
   * A stored method's catalog id (`mt_…`), optionally naming a version — a
   * **pass-through to the hosted API**, resolved server-side against the org's
   * catalog. Nothing is expanded client-side, and it is meaningless off-platform:
   * an open-source runner has no catalog, so it answers a `422` naming the key.
   *
   * Its meaning depends on what else the request carries:
   *
   * - **Alone** — the platform resolves the version the id names and runs its
   *   files, with the method's Python files beside them. A bare `mt_…` runs the
   *   latest published version, a `409` `pipelex.catalog.not_published` for a method never
   *   published; `mt_…@<n>` runs version `n`, a `404` `pipelex.catalog.not_found`
   *   for a version never published; `mt_…@draft` runs the draft. The suffix
   *   rides the string untouched, any other suffix is a `422`, and the answer's
   *   `method_version` says which version runs.
   * - **Alongside the method's tree** (`directory`, `contents`, `tree` or `files`)
   *   — the tree is what RUNS (precedence), and the id is recorded as
   *   **run-history linkage** on the Run row. That linkage is what writes the
   *   index key `GET /v1/runs?method_id=` queries, so a run started without it
   *   is absent from its method's history permanently. The id must be bare
   *   there: the tree is what runs, so a suffix would claim a version that did
   *   not, and a suffixed id is rejected client-side (a `422` on the hosted
   *   API).
   * - **Alongside `method_ref`** — rejected client-side (and a 422 on the
   *   hosted API): an address run carries its own provenance, so it takes no
   *   linkage id.
   *
   * An empty string is treated as absent and is not sent.
   */
  method_id?: string | null;
  /**
   * The id of the workspace a run that names no saved method lives in (`ws_…`): a run of the
   * method's tree, or of a published address (`method_ref`). The organization's Default workspace
   * when absent. The run reads that workspace's files and no other's, so upload its inputs there
   * too (`UploadKindOptions.workspace_id`). The platform refuses a workspace the caller may not
   * build in, and one other than its method's for a run naming a saved method (`method_id`),
   * which already lives in that method's workspace.
   *
   * It needs a release of the hosted platform that takes it: an earlier one refuses the start as
   * carrying an unknown field (a `422` `request.invalid`), so leave it out unless the platform you
   * call takes it.
   *
   * Not a run source: a run still needs something to run. A value that is not a string, and an
   * empty one, are a `RequestArgumentError` before anything is sent, since a run sent without the
   * workspace its caller meant would land in the Default one without a word.
   */
  workspace_id?: string | null;
}

/**
 * `execute()` options — the protocol's run arguments, the method's tree in any of the four forms
 * of `MethodTreeForms` (the protocol's `files` and `tree`, and this client's `directory` and
 * `contents`), and the Pipelex API and hosted extensions.
 *
 * The tree is given in at most one form. `files` is sent as given while its inline entries weigh
 * 256 KiB or less, and otherwise with its inline entries by hash, after uploading the ones the API
 * lacks, its hash entries never read (`prepareFilesMap`); a `directory`, `contents` or
 * `tree` is sent as the `files` map, inline when its inline map weighs 256 KiB or less and no more
 * than the inline limit the API announces, or whatever its weight when the API keeps no blob store,
 * and otherwise every file by hash, after uploading the files the API lacks (see
 * `docs/method-trees.md`). A `directory` is listed by the `mthds` package's lister under the
 * MTHDS standard's membership rule, so a run's inputs file (`inputs.json`, `inputs.toml`) never
 * travels with the method. A `files` map, a `tree` or `contents` holding no file is refused, as
 * the standard refuses a tree holding no file; an empty `directory` is absent.
 */
export type PipelexRunOptions = RunOptions &
  MethodTreeForms &
  PipelexApiRunExtensions &
  PipelexHostedRunExtensions;

/**
 * What a run start sends beside its body: the request's own headers, which no run argument
 * reaches. Each is camelCase, since none of them is a wire field of the run request.
 */
export interface PipelexStartRequestOptions {
  /**
   * The start's idempotency key, sent as the `Idempotency-Key` header of `POST /v1/start`, and
   * not sent at all when absent or `null`. Generate one per run the caller means to start (a
   * `crypto.randomUUID()` is a good key), and keep it, with every other option unchanged, across
   * that start's retries.
   *
   * The hosted API binds the key to the run the first request starts, before it dispatches it, so
   * the same start sent again under the same key is answered with that run's acknowledgement and
   * starts nothing, whatever became of the first attempt, for 24 hours. A failed start whose
   * problem's `retry` is `outcome_unknown` can therefore be sent again unchanged, and recovers the
   * run instead of paying for a second one. The same key with a different body is refused (`409`
   * `request.idempotency_conflict`), as is a key whose earlier request is still being handled
   * (`409` `request.idempotency_key_in_use`, whose `retry` is `yes`: send it again under the same
   * key after its `retry_after`); see `docs/errors.md`. A bare runner ignores the header.
   *
   * A key is 1 to 255 visible ASCII characters (`!` to `~`, so no space); anything else, an empty
   * string included, is a `RequestArgumentError` before any request is sent, since a start sent
   * without the key the caller asked for would lose the protection silently.
   */
  idempotencyKey?: string | null;
}

/**
 * What a method copy sends beside its body: the request's own header, which no copy argument
 * reaches, camelCase since it is no wire field of the copy.
 */
export interface MethodCopyRequestOptions {
  /**
   * The copy's idempotency key, sent as the `Idempotency-Key` header of
   * `POST /v1/methods/{id}/copy`, and not sent at all when absent or `null`. Generate one per copy
   * the caller means to make (a `crypto.randomUUID()` is a good key), and keep it, with the
   * arguments unchanged, across that copy's retries.
   *
   * The hosted API stores the copy's answer under the key for 24 hours, scoped to the caller and
   * the method's organization, so the same copy sent again under the same key is answered with the
   * stored answer and copies nothing more: a copy whose answer was lost, as on a client timeout,
   * can be sent again unchanged and makes one copy, not two. A verdict and a `4xx` refusal of the
   * copy are stored alike, so the same copy under the same key is answered the same again; a `5xx`
   * and a refusal for its timing (a `408`, `425` or `429`) are not stored, and a copy that failed
   * with one left nothing visible, but for the `503` whose `detail` names the copy (see
   * `copyMethod`), so the same key sends it afresh. The same key with a different body is refused
   * (`409` `request.idempotency_conflict`, whose `retry` is `no`), as is a key whose earlier
   * request is still being handled (`409` `request.idempotency_key_in_use`, whose `retry` is
   * `yes`: send it again under the same key in a few seconds); a changed copy, such as one with a
   * fresh draft token, goes under a new key. See `docs/method-copy.md`.
   *
   * A key is held to the rule a start's is (`PipelexStartRequestOptions.idempotencyKey`): 1 to
   * 255 visible ASCII characters, anything else a `RequestArgumentError` before any request.
   */
  idempotencyKey?: string | null;
}

/** Options for `listMethodLayouts`. */
export interface MethodLayoutListOptions {
  /**
   * Caller-driven cancellation, such as an `AbortSignal.timeout(…)` for a page that can do without
   * the layouts; the abort reason propagates untouched.
   */
  signal?: AbortSignal;
}

/** Options for `createMethodSnapshot`. */
export interface MethodSnapshotOptions {
  /**
   * Caller-driven cancellation; the abort reason propagates untouched. The platform may still
   * finish the snapshot, whose link nobody then holds.
   */
  signal?: AbortSignal;
}

/** Options for `startMistralBuild`. */
export interface MistralBuildStartOptions {
  /** The name the workflow takes on Mistral. Left out, it is derived from the method. */
  workflowName?: string;
  /** What to build. Left out, the platform's default. */
  target?: MistralBuildTarget;
  /**
   * Caller-driven cancellation; the abort reason propagates untouched. It ends the request and not
   * the build, which the platform may have started.
   */
  signal?: AbortSignal;
}

/** Options for `getMistralBuild`. */
export interface MistralBuildReadOptions {
  /**
   * How long the platform holds the read while the build's state has not changed, a whole number
   * of seconds from 0 to 15. Left out, no wait is asked for.
   */
  waitSeconds?: number;
  /**
   * Caller-driven cancellation of the read and its wait; the abort reason propagates untouched. The
   * build goes on, and can be read again.
   */
  signal?: AbortSignal;
}

/** Options for the reads of a method's showcases. */
export interface MethodShowcaseReadOptions {
  /**
   * Caller-driven cancellation, such as an `AbortSignal.timeout(…)` for a page that can do without
   * the showcases; the abort reason propagates untouched.
   */
  signal?: AbortSignal;
}

/** Options for `freezeMethodShowcase` and `withdrawMethodShowcase`. */
export interface MethodShowcaseWriteOptions {
  /**
   * The write's idempotency key, sent as the `Idempotency-Key` header, and not sent at all when
   * absent or `null`. Generate one per write the caller means to make (a `crypto.randomUUID()` is a
   * good key), and keep it, with the arguments unchanged, across that write's retries.
   *
   * A freeze sent again without a key is safe in itself, since freezing a run already frozen
   * answers `unchanged`. A withdrawal sent again without one answers a `404`, so a withdrawal whose
   * answer was lost, as on a client timeout, reads as a failure: under the same key the hosted API
   * answers the retry with the first write's stored answer and runs nothing. The rest of the rule,
   * a key's form and its `409`s included, is `MethodLayoutWriteOptions.idempotencyKey`'s.
   */
  idempotencyKey?: string | null;
}

/** Options for `createBrandingKit` and `deleteBrandingKit`. */
export interface BrandingKitWriteOptions {
  /**
   * The write's idempotency key, sent as the `Idempotency-Key` header, and not sent at all when
   * absent or `null`. Generate one per write the caller means to make (a `crypto.randomUUID()` is a
   * good key), and keep it, with the arguments unchanged, across that write's retries.
   *
   * A creation sent again without a key is refused `409` `pipelex.org.not_manageable`
   * (`branding_kit_name_taken`) when the first landed, and a deletion sent again without one `422`
   * `request.invalid` naming `kit_id`, so a write whose answer was lost, as on a client timeout,
   * reads as a failure: under the same key the hosted API answers the retry with the first write's
   * stored answer and runs nothing. The rest of the rule, a key's form and its `409`s included, is
   * `MethodLayoutWriteOptions.idempotencyKey`'s.
   */
  idempotencyKey?: string | null;
}

/**
 * Options for `listBrandingKits` and `getBrandingKit`, and the owner half of
 * `ListBrandingTemplatesOptions`: at most one owner whose kits are read, `workspaceId` or
 * `projectId`; the organization's kits when neither is given. Options naming both are a
 * `RequestArgumentError` before any request.
 */
export interface BrandingKitOwnerOptions {
  /**
   * The workspace whose own kits are read, sent as the `workspace_id` query parameter; read by a
   * Builder or a workspace admin of it. Never given beside `projectId`.
   */
  workspaceId?: string;
  /**
   * The project whose app's kits are read, sent as the `project_id` query parameter: the
   * organization's, its workspace's, then its own, oldest first within each owner, the default
   * being the kit its app wears when it was given none: its workspace's default, else the
   * organization's. Read by a Builder or a workspace admin of its workspace. Never given beside
   * `workspaceId`.
   */
  projectId?: string;
}

/**
 * Options for `listBrandingTemplates`: the kit, and at most one owner whose kits it is read among,
 * `workspaceId` or `projectId`; the organization's kits when neither is given.
 */
export interface ListBrandingTemplatesOptions extends BrandingKitOwnerOptions {
  /**
   * The kit whose templates to list, sent as the `kit_id` query parameter; the default kit of what
   * was named when left out.
   */
  kitId?: string;
}

/** Options for `addBrandingTemplate` and `deleteBrandingTemplate`. */
export interface DocumentTemplateWriteOptions {
  /**
   * The write's idempotency key, sent as the `Idempotency-Key` header, and not sent at all when
   * absent or `null`. Generate one per write the caller means to make (a `crypto.randomUUID()` is a
   * good key), and keep it, with the arguments unchanged, across that write's retries.
   *
   * An addition sent again without a key is refused `409` `pipelex.org.not_manageable`
   * (`branding_template_role_taken`) when the first landed, and a deletion sent again without one
   * `422` `request.invalid` naming `template_id`, so a write whose answer was lost, as on a client
   * timeout, reads as a failure: under the same key the hosted API answers the retry with the first
   * write's stored answer and runs nothing. The rest of the rule, a key's form and its
   * `409`s included, is `MethodLayoutWriteOptions.idempotencyKey`'s.
   */
  idempotencyKey?: string | null;
}

/** Options for `getMethodFixedInputs`. */
export interface MethodFixedInputsReadOptions {
  /**
   * Caller-driven cancellation, such as an `AbortSignal.timeout(…)` for a page that would rather
   * show every input than wait; the abort reason propagates untouched.
   */
  signal?: AbortSignal;
}

/** Options for `fixMethodInput` and `unfixMethodInput`. */
export interface MethodFixedInputWriteOptions {
  /**
   * The write's idempotency key, sent as the `Idempotency-Key` header of
   * `PUT` or `DELETE /v1/methods/{id}/fixed-inputs/{input_name}`, and not sent at all when absent or
   * `null`. Generate one per write the caller means to make (a `crypto.randomUUID()` is a good key),
   * and keep it, with the arguments unchanged, across that write's retries.
   *
   * Either write sent again without a key is safe in itself: a fix writes the same value again,
   * stamping it with a new `fixed_at`, and an unfix of an input no longer fixed answers the map
   * unchanged. But a write sent again without one lands over any write made in between, so a fix
   * whose answer was lost, retried after another builder fixed the same input, puts the older value
   * back. Under the same key the hosted API answers the retry with the first write's stored answer
   * and runs nothing. The rest of the rule, a key's form and its `409`s included, is
   * `MethodLayoutWriteOptions.idempotencyKey`'s.
   */
  idempotencyKey?: string | null;
}

/** Options for `setMethodLayoutsOff`. */
export interface MethodLayoutsOffOptions {
  /**
   * The write's idempotency key, sent as the `Idempotency-Key` header of
   * `PUT /v1/methods/{id}/layouts-off`, and not sent at all when absent or `null`. Generate one per
   * switch the caller means to make (a `crypto.randomUUID()` is a good key), and keep it, with the
   * arguments unchanged, across that write's retries.
   *
   * The write is the whole list, so a write sent again without a key writes that list again, and
   * undoes a switch that landed in between. Under the same key the hosted API answers the retry
   * with the first write's stored answer and runs nothing. The rest of the rule, a key's form and
   * its `409`s included, is `MethodLayoutWriteOptions.idempotencyKey`'s.
   */
  idempotencyKey?: string | null;
}

/** Options for `storeMethodLayout`. */
export interface MethodLayoutWriteOptions {
  /**
   * The write's idempotency key, sent as the `Idempotency-Key` header of
   * `POST /v1/methods/{id}/versions/{n}/layouts`, and not sent at all when absent or `null`.
   * Generate one per layout the caller means to store (a `crypto.randomUUID()` is a good key), and
   * keep it, with the arguments unchanged, across that write's retries.
   *
   * A write sent again without a key runs again: it stamps the layout with a new `stored_at`, which
   * moves it ahead of every layout stored since in the newest-first order, and applies the bound
   * again, so a layout another producer stored meanwhile, a newer prompt of the same pipe, catalog
   * and shell included, can be the one removed. Under the same key the hosted API answers the retry
   * with the first write's stored answer and runs nothing, so a write whose answer was lost, as on
   * a client timeout, can be sent again unchanged. The write's `200` and its `4xx` refusals are
   * stored alike; a `5xx` and a refusal for its timing (a `408`, `425` or `429`) are not, so the
   * same key sends the write afresh. The same key with a different body is refused (`409`
   * `request.idempotency_conflict`, whose `retry` is `no`), as is a key whose earlier request is
   * still being handled (`409` `request.idempotency_key_in_use`, whose `retry` is `yes`); these
   * two are the key's own answers and are never stored, so a retry after the second runs as the
   * key's first request would.
   *
   * A key is held to the rule a start's is (`PipelexStartRequestOptions.idempotencyKey`): 1 to
   * 255 visible ASCII characters, anything else a `RequestArgumentError` before any request.
   */
  idempotencyKey?: string | null;
}

/**
 * `start()` / `startAndWaitForResult()` options — the same, for the durable path, plus the start
 * request's own `idempotencyKey`.
 */
export type PipelexStartOptions = StartOptions &
  MethodTreeForms &
  PipelexApiRunExtensions &
  PipelexHostedRunExtensions &
  PipelexStartRequestOptions;

/**
 * The method selector `validate()` takes in place of the method's tree, and the whole of what it
 * takes — declared beside the other wire shapes in `./models.js` and re-exported here, the import
 * path consumers have always used.
 */
export type { PipelexValidateSource, ValidateMethodSelector };

/** `validate()`'s last argument: the presentation it asks for, and the call's own transport. */
export interface ValidateOptions {
  /**
   * Validate presentation hints, a list of view-format tokens. The client always adds
   * `"markdown"`, so both arms carry `rendered_markdown`.
   */
  render?: string[];
  /**
   * Structured-view opt-in tokens, e.g. `["input_form", "output_form"]`, or
   * `["input_form", "layouts"]` for a stored method's descriptor and the layouts over it; sent
   * verbatim, and only when given. A token this SDK does not know (`ValidateView`) is sent as its
   * raw string.
   */
  views?: (ValidateView | (string & {}))[];
  /**
   * Per-call request ceiling; defaults to the 20-min execute ceiling. A positive number
   * no larger than 2147483647, the longest delay a timer honours, else a `RangeError`.
   */
  timeoutMs?: number;
  /**
   * Caller-driven cancellation; the abort reason propagates untouched. It is also read between
   * the steps a `directory`, `contents` or `tree` costs before the request (the listing, each
   * read, the version handshake, the blob route and each upload).
   */
  signal?: AbortSignal;
}

export interface PipelexApiClientOptions {
  /** API key (Bearer). Falls back to `PIPELEX_API_KEY`. Optional for anonymous bare runners. */
  apiKey?: string;
  /**
   * API base URL — host only, NO version prefix (e.g. `https://api.pipelex.com`
   * or `http://localhost:8081`). Every endpoint composes as
   * `{baseUrl}/v1/{endpoint}`. Falls back to `PIPELEX_BASE_URL`, then the hosted
   * default.
   */
  baseUrl?: string;
  /**
   * The integrator's identity, placed before the SDK's own token in the
   * `User-Agent` every request to the API carries (Stripe-style), e.g.
   * `{ name: "acme-invoicer", version: "1.4.0" }` →
   * `acme-invoicer/1.4.0 pipelex-sdk-js/<v> node/<v> (<os>; <arch>)`. Validated at
   * construction: a field that is not an RFC 9110 token throws a `TypeError`. See
   * the spec `conformance/specs/client-identification.md`, in the `conformance` repository
   * beside the specs' tests.
   */
  appInfo?: AppInfo;
  /**
   * The client's request ceiling, in milliseconds: the time limit of a request given no
   * `timeoutMs` of its own, the blocking `execute`, a `start` carrying its method and a save
   * carrying a method's tree (`createMethod`, `writeDraft`) among them, and of each transfer of a method's file to or from storage, an upload before a save or a
   * download by `writeMethodTree`. Defaults to 20 minutes, the runner's blocking execute ceiling.
   * A positive number no larger than 2147483647, the longest delay a timer honours, else a
   * `RangeError` at construction.
   */
  requestTimeoutMs?: number;
}

/** Decoders of an answer's bytes: the strict one tells a body that is not UTF-8. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });
const LENIENT_UTF8 = new TextDecoder("utf-8");

/** Low-level transport over a generic fetch, before status interpretation. */
interface RawResponse {
  status: number;
  statusText: string;
  headers: Headers;
  /** The body as text, a byte that is not UTF-8 read as U+FFFD, as `Response.text()` reads it. */
  body: string;
  /** Whether the body's bytes are UTF-8, which a JSON answer must be (RFC 8259). */
  utf8: boolean;
  /**
   * Whether the body carries signed links, each a bearer credential: an error built from such an
   * answer holds its body with every link hidden (`redactSignedLinks`) and no `cause`, since a
   * parse failure can quote the text it failed on.
   */
  carriesLinks?: boolean;
}

/**
 * How a 2xx answer's JSON text becomes a value: `readJson` for every answer but one carrying a
 * person's data, which is read with `parseExactJson`, since an integer in it may be one a double
 * cannot hold: a saved method (its `input_data` and `pipe_output`), a method example (its inputs),
 * a run's record (its inputs), a run's results and the blocking execute's answer (its outputs and
 * working memory).
 */
type JsonReader = (text: string) => unknown;

/**
 * `JSON.parse`, the `JsonReader` an answer is read with unless its route names another; the
 * answer's text is held to the protocol's rules first (`readAnswerAt`), so `parseJsonBody`'s
 * reading is the one returned.
 */
const readJson: JsonReader = (text) => JSON.parse(text) as unknown;

/**
 * What `JSON.parse` throws for a text, `undefined` when it reads it: the `cause` of an answer
 * whose body is not JSON the protocol reads, which is `JSON.parse`'s own `SyntaxError` for a body
 * that is not JSON at all, and none for JSON the protocol refuses, nested too deeply or holding a
 * number past the range of a double.
 */
function jsonParseFailure(text: string): unknown {
  try {
    JSON.parse(text);
  } catch (err) {
    return err;
  }
  return undefined;
}

/** HTTP methods the client issues — the product routes add PUT/PATCH/DELETE. */
type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Whether a request may create a run, which the transport hands to the errors it builds so that
 * their problem says whether the run may exist: `client.outcome_unknown`, whose `retry` is
 * `outcome_unknown`, where it may. Only `start` and `execute` set it, with `STARTS_RUN`; every
 * other request leaves it unset.
 */
interface RunCreation {
  mayStartRun?: boolean;
}

const STARTS_RUN: RunCreation = Object.freeze({ mayStartRun: true });

/** Hosted default — the client composes every endpoint as `{base}/v1/{endpoint}`. */
export const DEFAULT_API_BASE_URL = "https://api.pipelex.com";

// The client composes every endpoint from one origin (PIPELEX_BASE_URL): `{base}/v1/{endpoint}`.
// The same paths are served by the Pipelex Hosted API (api.pipelex.com) and by a bare
// OSS pipelex-api runner (localhost:8081) — the protocol surface is identical; only
// the hosted extensions (e.g. run polling) differ, detectable via GET /v1/version.
const API_PREFIX = "v1";
const RUNS = "runs";

const DEFAULT_REQUEST_TIMEOUT_MS = 1_200_000; // 20 min — matches the runner's blocking execute ceiling.
const POLL_REQUEST_TIMEOUT_MS = 30_000; // single status/result GETs; the hosted gateway caps responses at ~30s.
/** The most runs `POST /v1/billing/run-charges` reads in one request; `readRunCharges` sends larger sets in batches. */
export const RUN_CHARGES_BATCH_SIZE = 100;
const DEFAULT_DEGRADED_RETRY_SECONDS = 5; // matches the platform's `_DEGRADE_RETRY_AFTER_SECONDS`.
const VALIDATE_MARKDOWN_RENDER_FORMAT = "markdown";
/** What the stored-text load reads: the main stuff, and the artifacts telling its texts by concept. */
const LOAD_ARTIFACTS: readonly RunResultArtifact[] = ["main_stuff", ...CONCEPT_ARTIFACTS];

/**
 * `VersionInfo.implementation` of the bare open-source runner, which runs a method through the
 * blocking `execute`. `startAndWaitForResult` sends it there without trying the durable start.
 */
const BARE_RUNNER_IMPLEMENTATION = "pipelex-api";

/**
 * `VersionInfo.implementation` of the Pipelex Hosted API, which runs a method only through the
 * durable run lifecycle. Only a handshake naming it confirms a hosted target: `execute` refuses
 * there, and `startAndWaitForResult` never falls back to the blocking execute there.
 */
const HOSTED_IMPLEMENTATION = "pipelex-hosted";

/**
 * What a readable `/v1/version` handshake says the target is: the Pipelex Hosted API, a bare
 * `pipelex-api` runner, or another runner, one naming another implementation or none, which
 * `startAndWaitForResult` tries the durable start on first.
 */
type RunTarget = "hosted" | "bare_runner" | "other";

/** Who sends the blocking execute, which decides what its refusal tells the caller (`executeRefusal`). */
type ExecuteCaller = "execute" | "fallback" | "bare_runner";

/** The capability the hosted API names when it declines the blocking `POST /v1/execute` with a `501`. */
const SYNCHRONOUS_EXECUTION_CAPABILITY = "synchronous execution";

/**
 * The capability an open-source runner names when it declines `POST /v1/start` with a `501`: its
 * orchestration runs a method only while the caller waits, through the blocking execute.
 */
const ASYNCHRONOUS_EXECUTION_CAPABILITY = "asynchronous execution";

/** Whether `err` is a `501` `runtime.unsupported` naming `capability`. */
function declinesCapability(err: unknown, capability: string): err is ApiResponseError {
  return (
    err instanceof ApiResponseError &&
    err.status === 501 &&
    err.code === "runtime.unsupported" &&
    err.problem?.params?.capability === capability
  );
}

/**
 * Client for the Pipelex hosted API — and any MTHDS-compliant runner.
 *
 * One base URL (`PIPELEX_BASE_URL`); every endpoint is `<base>/v1/<endpoint>`:
 * - **protocol** (`execute` / `start` / `validate` / `models` / `version`) — works
 *   against any MTHDS-compliant runner, hosted or bare.
 * - **crate extensions** (`/v1/resolve`, `/v1/codegen`, `/v1/pipe-io`) — the normalized
 *   library crate, the stamped typed artifacts projected from it, and a method's three
 *   I/O artifacts derived with no dry run.
 * - **tools extensions** (`lint` / `format`) — single-file static diagnostics and
 *   canonical formatting, served by any pipelex-api runner.
 * - **run lifecycle** (`getRunStatus` / `getRunProgress` / `getRunResult` /
 *   `waitForResult`) — the durable polling extension that survives long runs and
 *   lets a caller resume by id. Served only by a deployment that includes the
 *   platform block (the Pipelex Hosted API); a bare `pipelex-api` runner 404s those
 *   routes, which the lifecycle methods translate into a clear
 *   `RunLifecycleUnavailableError`.
 *
 * Implements `MTHDSProtocol<DictPipeOutput>` so the protocol-execution methods
 * stay shaped like the standard's wire surface (`mthds/protocol`), all but
 * `validate`, whose verdict is the one the hosted plane answers: the protocol's problem items
 * beside members of the hosted plane's own (see `PipelexValidationResult`). The Pipelex
 * extensions (the crate and tools routes, the run lifecycle) ride on top.
 */

/**
 * A request's body as the JSON text it is sent as, written by `stringifyExactJson` in one pass,
 * so a `bigint` read from an answer carrying a person's data goes back as its exact digits, and
 * every getter and `toJSON` in the body runs once. A body JSON cannot carry, one holding a cycle
 * or whose own `toJSON` throws for instance, is the caller's argument: it is refused with
 * `RequestArgumentError`, the failure as its `cause`, before anything is sent, and `method` and
 * `url` name the request in the message.
 */
function requestBodyText(method: HttpMethod, url: string, body: unknown): string {
  try {
    return stringifyExactJson(body);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new RequestArgumentError(
      `The body of ${method} ${new URL(url).pathname} cannot be written as JSON, so nothing was ` +
        `sent: ${reason}`,
      { problem: argumentInvalidProblem("body", "not_json"), cause: err },
    );
  }
}

/** A query parameter of a product list route; an array is sent as one repeated parameter per value. */
type ProductQueryValue = string | number | boolean | readonly string[] | undefined;

/**
 * The query string of a product list route, `?` and its parameters in the order given, or `""`
 * when none is kept, as the Python SDK's `_product_query` builds it. Each entry is kept on
 * presence (`!== undefined`), never truthiness: omission means the caller did not ask, while an
 * explicit empty `q`, cursor or date is bad input the API should refuse, not something to drop
 * into an unfiltered query that returns everything and reads as working. `false` is a filter of
 * its own, sent as `false`, and an array is sent as one repeated parameter per value.
 */
function productQuery(params: Readonly<Record<string, ProductQueryValue>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (typeof value === "object") for (const item of value) search.append(key, item);
    else search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/**
 * The query parameters naming the owner whose branding kits a read is among, `workspace_id` or
 * `project_id`, each left out when not given, so a read naming neither reads the organization's.
 * The platform reads the kits of at most one owner, a project's already including its workspace's,
 * so options naming both are a `RequestArgumentError` (`client.argument_invalid`, naming
 * `project_id` with the reason `mutually_exclusive`) before any request, as the platform's own
 * `422` names `project_id`.
 */
function brandingKitOwnerQuery(
  call: string,
  options: BrandingKitOwnerOptions,
): { workspace_id: string | undefined; project_id: string | undefined } {
  if (options.workspaceId !== undefined && options.projectId !== undefined) {
    throw new RequestArgumentError(
      `${call}() reads the kits of at most one owner, workspaceId or projectId; ` +
        "got both. A project's kits already include its workspace's.",
      { problem: argumentInvalidProblem("project_id", "mutually_exclusive") },
    );
  }
  return { workspace_id: options.workspaceId, project_id: options.projectId };
}

/**
 * A list filter sent as one repeated query parameter per value, such as `listFiles`' `format`:
 * `undefined` when omitted, the values as given otherwise. An empty list names no value, and sent
 * as no parameter at all it would read as no filter and list everything, so it is a
 * `RequestArgumentError` before any request; a value that is not a list of strings is a
 * `TypeError`, a bug in the calling code.
 */
function repeatedFilter(
  call: string,
  name: string,
  values: readonly string[] | undefined,
): readonly string[] | undefined {
  if (values === undefined) return undefined;
  if (!Array.isArray(values) || values.some((value) => typeof value !== "string")) {
    throw new TypeError(`${call}() takes "${name}" as a list of strings.`);
  }
  if (values.length === 0) {
    throw new RequestArgumentError(
      `${call}() takes "${name}" as one or more values; omit it to list every ${name}.`,
      { problem: argumentInvalidProblem(name, "empty") },
    );
  }
  return values;
}

/**
 * One of `listRuns`' filters given as one string or a list of them, as the list `productQuery` sends
 * as one repeated parameter per value: a single string is a list of that one, an empty string
 * included, which the API refuses, and a list is checked as `repeatedFilter` checks one.
 */
function oneOrMoreFilter(
  call: string,
  name: string,
  values: string | readonly string[] | undefined,
): readonly string[] | undefined {
  return repeatedFilter(call, name, typeof values === "string" ? [values] : values);
}

/**
 * What a list is asked to add or to count (`listRuns`' `include` and `facetCreatedFrom`), given as
 * one string or a list of them. Unlike a filter's, an empty list says what it means when it is sent
 * as no parameter, nothing asked, so it reads as not given.
 */
function askedValues(
  call: string,
  name: string,
  values: string | readonly string[] | undefined,
): readonly string[] | undefined {
  if (Array.isArray(values) && values.length === 0) return undefined;
  return oneOrMoreFilter(call, name, values);
}

/**
 * A filter's value with a list copied, so that the caller changing their own list between two pages
 * does not send the next page's cursor with other filters. Anything else is given back as it is, for
 * `listRuns` to check.
 */
function ownList<T>(value: T): T {
  return Array.isArray(value) ? ([...value] as T) : value;
}

/**
 * `listRuns`' `methodVersion` filter, one version or a list of them, as the texts sent. Each is a
 * positive integer or `"draft"`; anything else is a `RequestArgumentError` before any request, as
 * `getMethodVersion` refuses a version that is none, and so is an empty list.
 */
function methodVersionFilter(
  call: string,
  given: number | "draft" | readonly (number | "draft")[] | undefined,
): readonly string[] | undefined {
  if (given === undefined) return undefined;
  const versions: readonly unknown[] = Array.isArray(given) ? given : [given];
  const texts = versions.map((version) => {
    if (version === "draft" || isPositiveInteger(version)) return String(version);
    throw argumentRefusal(
      call,
      {
        name: "methodVersion",
        what: '"methodVersion" as version numbers, positive integers, or "draft"',
      },
      typeof version === "string" ? JSON.stringify(version) : describeNumberArgument(version),
      "not_a_method_version",
    );
  });
  return repeatedFilter(call, "methodVersion", texts);
}

/** `items` joined as a sentence names them, the last after `conjunction`: `a`, `a or b`, `a, b or c`. */
function inWords(items: readonly string[], conjunction: "and" | "or"): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
}

/**
 * An argument a call refuses: its parameter's name, which the refusal's problem names, and what it
 * is, as its message says.
 */
interface CallArgument {
  name: string;
  what: string;
}

/** What each id a route puts in its path is, as a refusal of it names it. */
const METHOD_ID_ARGUMENT: CallArgument = {
  name: "method_id",
  what: "a method id, the method's non-empty bare catalog id",
};
const METHOD_SELECTOR_ARGUMENT: CallArgument = {
  name: "method_id",
  what: "a method id, the method's non-empty catalog id, bare or with `@<version>` or `@draft`",
};
const BUILD_ID_ARGUMENT: CallArgument = {
  name: "build_id",
  what: "a build id, the Mistral build's non-empty `build_id`",
};
const EXAMPLE_ID_ARGUMENT: CallArgument = {
  name: "example_id",
  what: "an example id, the example's non-empty `example_id`",
};
const RUN_ID_ARGUMENT: CallArgument = {
  name: "run_id",
  what: "a run id, the run's non-empty `pipeline_run_id`",
};
const ORG_ID_ARGUMENT: CallArgument = {
  name: "org_id",
  what: "an organization id, the organization's non-empty `org_id`",
};
const API_KEY_ID_ARGUMENT: CallArgument = {
  name: "key_id",
  what: "an API key id, the key's non-empty `id`",
};
const FILE_ID_ARGUMENT: CallArgument = {
  name: "file_id",
  what: "a file id, the file's non-empty `file_id`",
};
const ARCHIVE_ID_ARGUMENT: CallArgument = {
  name: "archive_id",
  what: "an archive id, the archive's non-empty `archive_id`",
};
const DELIVERY_ID_ARGUMENT: CallArgument = {
  name: "delivery_id",
  what: "a delivery id, the delivery's non-empty `delivery_id`",
};
const KIT_ID_ARGUMENT: CallArgument = {
  name: "kit_id",
  what: "a branding kit id, the kit's non-empty `kit_id`",
};
const TEMPLATE_ID_ARGUMENT: CallArgument = {
  name: "template_id",
  what: "a document template id, the template's non-empty `template_id`",
};

/** What the run id of each example write is, as a refusal of it names it. */
const CREATE_RUN_ID_ARGUMENT: CallArgument = {
  name: "run_id",
  what: "a run_id naming a run of this method that used these inputs, a non-empty string, or none",
};
const RECORD_RUN_ID_ARGUMENT: CallArgument = {
  name: "run_id",
  what: "a run_id naming a run of this method that used the example's inputs, a non-empty string",
};

/** What the example an assistant save keeps current is, as a refusal of it names it. */
const ASSISTANT_EXAMPLE_ID_ARGUMENT: CallArgument = {
  name: "example_id",
  what: "an example_id naming the assistant's example the caller read, a non-empty string, or none",
};
const ASSISTANT_REVISION_ARGUMENT: CallArgument = {
  name: "input_revision",
  what: "an input_revision, the revision the caller read the assistant's example at, a positive integer",
};

/** What each member of the files routes' bodies is, as a refusal of it names it. */
const STORAGE_URI_ARGUMENT: CallArgument = {
  name: "uri",
  what: "a `pipelex-storage://` address, a non-empty string",
};
const RENAME_NAME_ARGUMENT: CallArgument = {
  name: "name",
  what: "the file's new name, a string",
};
const LINK_TARGET_ARGUMENT: CallArgument = {
  name: "files",
  what: "a file to link, an object naming exactly one of `file_id` and `uri`, each a non-empty string",
};
const ARCHIVE_FILE_ID_ARGUMENT: CallArgument = {
  name: "file_ids",
  what: "a file id to zip, a non-empty string",
};
const ARCHIVE_RUN_ID_ARGUMENT: CallArgument = {
  name: "run_id",
  what: "a run_id naming the run whose files to zip, a non-empty string",
};
const ARCHIVE_NAME_ARGUMENT: CallArgument = {
  name: "name",
  what: "a name for the zip, a string, or none",
};
const DRAFT_PATH_ARGUMENT: CallArgument = {
  name: "path",
  what: "the tree path the file takes in the draft, a non-empty string",
};
const DRAFT_TOKEN_ARGUMENT: CallArgument = {
  name: "expected_updated_at",
  what: "the draft token the caller last read, the method's `updated_at`, a string, or none",
};

/** What the run history's query is, as a refusal of it names it. */
const RUN_LIST_QUERY_ARGUMENT: CallArgument = {
  name: "query",
  what: "its query as an object, naming the method as `{ methodId }` or leaving it out for every method",
};

/**
 * Refuse a run-history query that is not an object, with `RequestArgumentError`, before any
 * request. The method was once the first argument of `listRuns` and `iterateRuns`, so a call still
 * written that way, `listRuns("mt_x")`, hands its method id over as the query: read as one, a
 * string names no filter and would list the organization's runs of every method as though it
 * worked, and spread into a page's query it becomes an object of its characters.
 */
function checkRunListQuery(call: string, query: unknown): void {
  if (isPlainObject(query)) return;
  throw argumentRefusal(
    call,
    RUN_LIST_QUERY_ARGUMENT,
    describeNumberArgument(query),
    "not_an_object",
  );
}

/** What each argument of a showcase call is, as a refusal of it names it. */
const SHOWCASE_ID_ARGUMENT: CallArgument = {
  name: "showcase_id",
  what: "a showcase id, the showcase's non-empty `showcase_id`",
};
const SHOWCASE_VERSION_ARGUMENT: CallArgument = {
  name: "version",
  what: "a version number, the published version whose showcases to read, a positive integer",
};
const SHOWCASE_RUN_ID_ARGUMENT: CallArgument = {
  name: "run_id",
  what: "a run id, the non-empty `pipeline_run_id` of the completed run to freeze",
};
const SHOWCASE_NAME_ARGUMENT: CallArgument = {
  name: "name",
  what: "a name for the showcase, a non-empty string",
};

/** What each argument of a method copy is, as a refusal of it names it. */
const COPY_DESTINATION_ARGUMENT: CallArgument = {
  name: "destination_org_id",
  what: "a destination_org_id, the canonical id of the organization to copy into, a non-empty string",
};
const COPY_NAME_ARGUMENT: CallArgument = {
  name: "name",
  what: "a name for the copy, a string, or none",
};
const COPY_DRAFT_TOKEN_ARGUMENT: CallArgument = {
  name: "expected_draft_updated_at",
  what:
    "an expected_draft_updated_at, the draft token the caller last read, the method's " +
    "`updated_at`, a string, or none",
};

/** What each argument of a layout write is, as a refusal of it names it. */
const LAYOUT_VERSION_ARGUMENT: CallArgument = {
  name: "version",
  what: "a version number, the published version the layout was designed for, a positive integer",
};
const LAYOUT_LIST_VERSION_ARGUMENT: CallArgument = {
  name: "version",
  what: "a version number, the published version whose layouts to read, a positive integer",
};
const LAYOUTS_OFF_CATALOGS_ARGUMENT: CallArgument = {
  name: "catalogs",
  what: "the ids of the catalogs to switch off as an array, the whole list, empty for none",
};
const LAYOUT_ARGUMENT: CallArgument = {
  name: "layout",
  what: "the layout to store as an object, a MethodLayoutInput",
};
const LAYOUT_PROVENANCE_ARGUMENT: CallArgument = {
  name: "provenance",
  what: "the layout's provenance as an object naming at least its producer and its model",
};

/** What each argument of a fixed-input call is, as a refusal of it names it. */
const INPUT_NAME_ARGUMENT: CallArgument = {
  name: "input_name",
  what: "an input name, the snake_case name the method declares the input under",
};
const FIXED_VALUE_ARGUMENT: CallArgument = {
  name: "value",
  what: "the value to fix as an object, a FixedInputValue `{ concept, content }`",
};
const FIXED_CONCEPT_ARGUMENT: CallArgument = {
  name: "concept",
  what: "a value whose `concept` is a non-empty string, the concept the value is an instance of",
};

/**
 * The refusal of an argument a call cannot take, worded as every such refusal is:
 * `<call>() takes <what>; got <got>.`, with what made it unusable as `cause` when there is one.
 * Its problem is `client.argument_invalid`, naming the argument and `reason`.
 */
function argumentRefusal(
  call: string,
  argument: CallArgument,
  got: string,
  reason: string,
  cause?: unknown,
): RequestArgumentError {
  const message = `${call}() takes ${argument.what}; got ${got}.`;
  return new RequestArgumentError(message, {
    cause,
    problem: argumentInvalidProblem(argument.name, reason),
  });
}

/**
 * A caller's id, checked to be a non-empty string: the one check every id a call takes goes
 * through, whether it enters a path (`idPathSegment`) or a body (a run id an example write
 * records). Anything else is refused with `RequestArgumentError` before anything is sent, `call`
 * naming the method in the message and `what` the id it takes.
 */
function requireNonEmptyId(value: unknown, call: string, what: CallArgument): string {
  if (typeof value === "string" && value !== "") return value;
  let got: string;
  if (typeof value === "string") got = "an empty string";
  else got = value === null ? "null" : typeof value;
  throw argumentRefusal(call, what, got, typeof value === "string" ? "empty" : "not_a_string");
}

/**
 * The check the example writes that take a name and inputs share, the create and the assistant's
 * save: a `name` or `inputs` not given, a `null` counting as not given, is refused with
 * `RequestArgumentError` before anything is sent, `call` naming the method in the message and
 * `needs` what it needs.
 */
function requireNameAndInputs(name: unknown, inputs: unknown, call: string, needs: string): void {
  if (name != null && inputs != null) return;
  let got: string;
  if (name == null && inputs == null) got = "neither";
  else got = name == null ? "no name" : "no inputs";
  throw new RequestArgumentError(`${call}() needs ${needs}; got ${got}.`, {
    problem: argumentInvalidProblem(name == null ? "name" : "inputs", "missing"),
  });
}

/**
 * A caller's value as the refusal of a number argument names it: a number by its value, anything
 * else by its type, as `requireNonEmptyId` names a value, `null` as itself and an array as one, so
 * a refusal of a value that is not an object never answers an array with "got object". Never by
 * `String`, which throws for an object with no prototype and would replace the refusal with a
 * `TypeError`.
 */
function describeNumberArgument(value: unknown): string {
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return "an array";
  return value === null ? "null" : typeof value;
}

/**
 * A caller's id as one segment of a route's path, percent-encoded: the one place an id enters a
 * path. `encodeURIComponent` escapes every character a path gives meaning to but the dot, so an id
 * of `.` or `..` would reach the URL as a dot segment, which the URL resolves before the request
 * leaves: `methods/mt_x/examples/..` is sent as `methods/mt_x/`, and deleting that "example"
 * would erase the method. An empty id addresses the route above it the same way, `runs/` for a
 * run. So a value that is not a non-empty string (`requireNonEmptyId`) and a dot segment are each
 * refused before anything is sent, and so is a string holding a lone surrogate, which has no
 * UTF-8 spelling and so no percent-encoding: `encodeURIComponent` throws a `URIError` for it.
 * `call` names the method in the message and `what` the id it takes. An id spelling a dot in
 * percent-encoding (`%2e`) is no dot segment once its `%` is escaped.
 */
function idPathSegment(value: unknown, call: string, what: CallArgument): string {
  const id = requireNonEmptyId(value, call, what);
  if (id === "." || id === "..") {
    throw argumentRefusal(
      call,
      what,
      `"${id}", a dot segment, which the URL would resolve into another route's path`,
      "dot_segment",
    );
  }
  try {
    return encodeURIComponent(id);
  } catch (err) {
    const got = "a string holding a lone surrogate, which a URL cannot carry";
    throw argumentRefusal(call, what, got, "lone_surrogate", err);
  }
}

/**
 * The path of a method route, `methods/{id}`, for a bare catalog id, its segment refused as
 * `idPathSegment` refuses one; `call` names the method in the message. The method routes address
 * the method itself, never one of its versions, and the platform does not parse a suffix there:
 * `mt_x@3` would be looked up as an id of its own and answer `404` `pipelex.catalog.not_found`,
 * which reads as a method that does not exist. So a suffixed id is refused before anything is sent,
 * saying how to read what it names. Stripping it instead would answer the draft for a caller that
 * named a version.
 */
function methodPath(methodId: string, call: string): string {
  const segment = idPathSegment(methodId, call, METHOD_ID_ARGUMENT);
  if (methodId.includes("@")) {
    throw new RequestArgumentError(
      `"${methodId}" carries a version suffix, and the method routes take a bare catalog id: ` +
        "they address the method itself, never one of its versions. Strip the suffix with " +
        "parseMethodSelector, and read a published version with getMethodVersion.",
      { problem: argumentInvalidProblem("method_id", "version_suffix") },
    );
  }
  return `methods/${segment}`;
}

/**
 * The path of a method route that takes a version selector, the snapshot's or the Mistral build's,
 * its segment refused as `idPathSegment` refuses one. The suffix is the platform's to parse, as on the run and
 * tooling routes, so a malformed one is sent and answered by its `422`. The `@` goes as itself,
 * which a path segment may hold (RFC 3986, `pchar`), so the selector reads the same to a gateway
 * that forwards the path as written and to one that decodes it.
 */
function methodSelectorPath(selector: string, call: string): string {
  const segment = idPathSegment(selector, call, METHOD_SELECTOR_ARGUMENT);
  return `methods/${segment.replaceAll("%40", "@")}`;
}

/**
 * The path of one saved example, `methods/{id}/examples/{example_id}`, for a bare catalog id and
 * an example id, each refused as `methodPath` and `idPathSegment` refuse one: an empty example id
 * would address the examples list rather than an example, and `..` the method itself. `call`
 * names the method in the message.
 */
function methodExamplePath(methodId: string, exampleId: string, call: string): string {
  const path = methodPath(methodId, call);
  return `${path}/examples/${idPathSegment(exampleId, call, EXAMPLE_ID_ARGUMENT)}`;
}

/**
 * The path of one fixed input of a method's app, `methods/{id}/fixed-inputs/{input_name}`, for a
 * bare catalog id and an input name, each refused as `methodPath` and `idPathSegment` refuse one:
 * an empty name would address the map rather than an input, and `..` the method itself. The
 * platform judges the rest of the name, a snake_case identifier of at most 64 characters.
 */
function methodFixedInputPath(methodId: string, inputName: string, call: string): string {
  const path = methodPath(methodId, call);
  return `${path}/fixed-inputs/${idPathSegment(inputName, call, INPUT_NAME_ARGUMENT)}`;
}

/**
 * The closed body of a fix, `{ concept, content }` and nothing else, so a value read back from the
 * map can be passed as it is. A `value` that is not an object, whose `concept` is not a non-empty
 * string or that has no `content` is refused with `RequestArgumentError` before anything is sent:
 * left out, `content` would vanish from the JSON and the write would be refused for want of it.
 * A `content` of `null` is a value and is sent.
 */
function fixedInputBody(value: unknown, call: string): { concept: string; content: unknown } {
  if (!isPlainObject(value)) {
    throw argumentRefusal(
      call,
      FIXED_VALUE_ARGUMENT,
      describeNumberArgument(value),
      "not_an_object",
    );
  }
  const concept = requireNonEmptyId(value.concept, call, FIXED_CONCEPT_ARGUMENT);
  if (value.content === undefined) {
    throw new RequestArgumentError(
      `${call}() needs a value with its \`content\`, the value every run sends for the input; ` +
        "got none. Send null for a content that is null.",
      { problem: argumentInvalidProblem("content", "missing") },
    );
  }
  const nonFinite = nonFiniteNumberAt(value.content, "content");
  if (nonFinite !== null) {
    throw new RequestArgumentError(
      `${call}() takes a content JSON can spell; got a number that is not finite (NaN or an ` +
        `infinity) at \`${nonFinite}\`, which JSON would send as null, so nothing was sent.`,
      { problem: argumentInvalidProblem("content", "not_finite") },
    );
  }
  return { concept, content: value.content };
}

/**
 * Where `value` holds a number that is not finite, `NaN` or an infinity, as a path from `root`
 * (`content.rows[2].total`), or `null` when it holds none. `JSON.stringify` writes such a number as
 * `null`, so a fixed value holding one would be stored as `null` with no refusal, a different value
 * every run of the app would then send; the platform refuses the number itself, but never sees it.
 * Walked with a stack rather than by recursion, so a value of any depth is measured.
 */
function nonFiniteNumberAt(value: unknown, root: string): string | null {
  const pending: [unknown, string][] = [[value, root]];
  while (pending.length > 0) {
    const [current, path] = pending.pop()!;
    if (typeof current === "number") {
      if (!Number.isFinite(current)) return path;
    } else if (Array.isArray(current)) {
      current.forEach((item: unknown, index) => pending.push([item, `${path}[${index}]`]));
    } else if (isPlainObject(current)) {
      for (const [key, item] of Object.entries(current)) pending.push([item, `${path}.${key}`]);
    }
  }
  return null;
}

/**
 * The path of a published version's showcases, `methods/{id}/versions/{n}/showcases`, for a bare
 * catalog id and a positive integer version, each refused before anything is sent.
 */
function methodVersionShowcasesPath(methodId: string, version: number, call: string): string {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw argumentRefusal(
      call,
      SHOWCASE_VERSION_ARGUMENT,
      describeNumberArgument(version),
      "not_a_positive_integer",
    );
  }
  return `${methodPath(methodId, call)}/versions/${version}/showcases`;
}

const isString = (value: unknown): boolean => typeof value === "string";

/** The longest wait `getMistralBuild` asks for, in seconds, well within the client's own timeout. */
const MAX_MISTRAL_BUILD_WAIT_SECONDS = 15;

/** The states a Mistral build is in, in the order a refusal lists them. */
const MISTRAL_BUILD_STATES: readonly MistralBuildState[] = ["building", "ready", "failed"];

/**
 * What makes an answer unreadable as a Mistral build, worded to follow `a Mistral build whose`, or
 * `undefined` for one that reads as a build: the members every state carries, a known `state`, and
 * the members of that state.
 */
function mistralBuildFault(build: Record<string, unknown>): string | undefined {
  for (const member of ["build_id", "method_id", "tree_digest", "target", "created_at"]) {
    if (typeof build[member] !== "string") return `\`${member}\` is not a string`;
  }
  if (!(MISTRAL_BUILD_STATES as readonly unknown[]).includes(build.state)) {
    const known = MISTRAL_BUILD_STATES.map((state) => `\`${state}\``);
    return `\`state\` is not ${inWords(known, "or")}`;
  }
  if (build.state === "failed" && !isProblem(build.error)) {
    return "`error` is not a problem document";
  }
  if (build.state !== "ready") return undefined;

  for (const member of ["workflow_name", "worker_name"]) {
    if (typeof build[member] !== "string") return `\`${member}\` is not a string`;
  }
  if (build.app_name !== null && typeof build.app_name !== "string") {
    return "`app_name` is neither a string nor `null`";
  }
  if (typeof build.storage_required !== "boolean") return "`storage_required` is not a boolean";
  const providers = build.providers;
  if (!Array.isArray(providers) || !providers.every((name) => typeof name === "string")) {
    return "`providers` is not a list of strings";
  }
  const archive = build.archive;
  if (!isPlainObject(archive)) return "`archive` is not an object";
  for (const member of ["url", "expires_at", "sha256"]) {
    if (typeof archive[member] !== "string") return `\`archive.${member}\` is not a string`;
  }
  if (typeof archive.size_bytes !== "number") return "`archive.size_bytes` is not a number";
  return undefined;
}

/** The states an archive is in, the field a caller branches on, in the order a refusal lists them. */
const FILE_ARCHIVE_STATES: readonly FileArchiveState[] = ["queued", "building", "ready", "failed"];

/** The states a file's preview is in, the field a caller branches on, in the order a refusal lists them. */
const FILE_PREVIEW_STATES: readonly FilePreviewState[] = [
  "ready",
  "preparing",
  "failed",
  "unavailable",
];

/** What a copy into a draft did in the blob store, the field its answer is discriminated on. */
const DRAFT_FILE_BLOBS: readonly DraftFileBlob[] = ["copied", "already_held"];

/** What a method copy did, the field its answer is discriminated on. */
const METHOD_COPY_OUTCOMES: readonly MethodCopyOutcome[] = ["copied", "refused"];

/** Whether a run's records are all written, the field a reader of its files branches on. */
const RUN_FILES_STATES: readonly RunFilesState[] = ["listing", "listed"];

/** The lists of a page of a run's files, each an array on every page. */
const RUN_FILES_LISTS = ["inputs", "outputs", "intermediates", "links"] as const;

/**
 * One file `linkFiles` is asked to link, checked and reduced to what the closed body takes:
 * `{ file_id }` or `{ uri }`, exactly one of them a non-empty string. Anything else, an object
 * naming both, neither or an empty one included, is refused with `RequestArgumentError` before
 * anything is sent, as the platform would refuse the whole request with a `422`.
 */
function fileLinkTarget(value: unknown): FileLinkTarget {
  if (!isPlainObject(value)) {
    throw argumentRefusal(
      "linkFiles",
      LINK_TARGET_ARGUMENT,
      describeNumberArgument(value),
      "entry_mistyped",
    );
  }
  const fileId = value.file_id ?? undefined;
  const uri = value.uri ?? undefined;
  if ((fileId === undefined) === (uri === undefined)) {
    const got = fileId === undefined ? "an object naming neither" : "an object naming both";
    throw argumentRefusal("linkFiles", LINK_TARGET_ARGUMENT, got, "not_exactly_one_selector");
  }
  if (fileId !== undefined) {
    return { file_id: requireNonEmptyId(fileId, "linkFiles", LINK_TARGET_ARGUMENT) };
  }
  return { uri: requireNonEmptyId(uri, "linkFiles", LINK_TARGET_ARGUMENT) };
}

/**
 * Each field of a `MethodExample`, what it must be, and the check it must pass: every field the
 * Python SDK's model requires, held to the same strict types it holds them to, so both SDKs refuse
 * the same answers, the ones a caller acts on (`example_id`, `inputs`, `input_revision`,
 * `latest_run_id`) among them. `latest_run_id` must be present, `null` saying there is no latest
 * run; `showcase_id` may be absent, since a platform that predates it does not send it, and is held
 * to its type when it is there; and `input_revision` must be a safe integer, so a string, a boolean, a fraction and an
 * integer past the safe range, which `parseExactJson` reads as a `bigint`, are each refused by
 * both. The one spelling they read apart is a revision of `2.0`: JavaScript reads it as the number
 * `2` and cannot tell it from `2`, while the Python SDK refuses the float.
 *
 * Keyed by the fields of `MethodExample` and checked against them by `satisfies`, so a field
 * added to the interface without its row here, or a row naming no field of it, fails to compile.
 * The rows are checked in the order written.
 */
const METHOD_EXAMPLE_FIELDS = {
  example_id: ["a string", isString],
  method_id: ["a string", isString],
  name: ["a string", isString],
  inputs: ["an object", isPlainObject],
  input_revision: ["an integer", (value) => Number.isSafeInteger(value)],
  latest_run_id: ["a string or null", (value) => value === null || isString(value)],
  showcase_id: [
    "a string or null",
    (value) => value === undefined || value === null || isString(value),
  ],
  created_by_user_id: ["a string", isString],
  created_at: ["a string", isString],
  updated_at: ["a string", isString],
  kept_by_assistant: ["a boolean", (value) => typeof value === "boolean"],
} satisfies Record<
  keyof MethodExample,
  readonly [expected: string, fits: (value: unknown) => boolean]
>;

/**
 * The protocol surface `PipelexApiClient` implements as the standard types it: every route but
 * `validate`, whose verdict is Pipelex's own (`PipelexValidationResult`): the protocol's problem
 * items beside members of the hosted plane's own.
 */
type HostedProtocolSurface = Omit<MTHDSProtocol<DictPipeOutput>, "validate">;

export class PipelexApiClient implements HostedProtocolSurface {
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  /**
   * The origin (`scheme://host[:port]`) of the configured base URL — `/health` lives here, not
   * under `/v1`, and a resolved storage link on it is fetched over plain http without `allowHttp`.
   */
  readonly originUrl: string;
  /**
   * What the last readable `/v1/version` handshake said the target is, kept for the client's
   * lifetime. A handshake that got no answer, or an answer that is no usable version, is not kept,
   * so the next call asks again.
   */
  private runTarget: RunTarget | undefined;
  /**
   * Set once a target not confirmed hosted answered the durable start with a missing-route `404`:
   * `startAndWaitForResult` then goes straight to the blocking execute. A `501` naming
   * `asynchronous execution` does not set it, since an open runner resolves its orchestration per
   * request. It is kept apart from `runTarget`, so it never opens `execute`'s guard.
   */
  private durableStartDeclined = false;
  /**
   * The last `/v1/version` handshake that answered and when it was asked, kept for
   * `HANDSHAKE_TTL_MS` as `mthds`'s `MthdsApiClient` keeps it: what sending a tree reads from it
   * (`blob_store`, the tree limits) changes only with a deploy. A handshake that failed is not
   * kept, so the next call asks again, and a refusal showing it stale drops it sooner
   * (`forgetHandshake`).
   */
  private versionCache: { info: VersionInfo; askedAt: number } | undefined;
  /** The client's request ceiling (`PipelexApiClientOptions.requestTimeoutMs`). */
  private readonly requestTimeoutMs: number;
  /**
   * The `User-Agent` sent on every API request, computed once at construction;
   * `undefined` in a browser, where no header may be set.
   */
  private readonly userAgent: string | undefined;

  constructor(options: PipelexApiClientOptions = {}) {
    // First, so an invalid `appInfo` is refused before anything else is resolved.
    this.userAgent = buildUserAgent(options.appInfo);
    this.apiKey = options.apiKey ?? process.env.PIPELEX_API_KEY;
    const normalizedBaseUrl = (
      options.baseUrl ??
      process.env.PIPELEX_BASE_URL ??
      DEFAULT_API_BASE_URL
    ).replace(/\/+$/, "");
    // The base URL must be host-only: direct SDK usage and PIPELEX_BASE_URL reach
    // this constructor and must be held to that rule, or a path-prefixed value
    // (e.g. `.../v1`) composes as `/v1/v1/...` and fails with a misleading
    // endpoint error instead of a clear base-URL one. Trailing slashes are
    // stripped first; a remaining path/query/fragment/credentials is rejected. The
    // refusal is `client.not_configured`: the value typically comes from PIPELEX_BASE_URL, the
    // environment. It never quotes the value whole: what the rule refuses is where a secret
    // travels (a password, a token in a query), so it names those parts without their text.
    if (!isValidBaseUrl(normalizedBaseUrl)) {
      throw new RequestArgumentError(
        `Invalid API base URL ${describeRefusedBaseUrl(normalizedBaseUrl)}: it must be host-only ` +
          `(http/https, no path, query, fragment, or credentials). Endpoints ` +
          `compose as {base}/v1/{endpoint}.`,
        { problem: buildProblem("client.not_configured", { setting: "base_url" }) },
      );
    }
    this.baseUrl = normalizedBaseUrl;
    this.originUrl = new URL("/", this.baseUrl).origin;
    const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    // A longer delay overflows the timer, which then fires at once as a false timeout.
    if (!isTimerDelay(requestTimeoutMs)) {
      throw new RangeError(
        `"requestTimeoutMs" must be a positive number no larger than ${MAX_TIMER_DELAY_MS}, got ` +
          `${String(requestTimeoutMs)}.`,
      );
    }
    this.requestTimeoutMs = requestTimeoutMs;
  }

  // ── URL resolution ───────────────────────────────────────────────────

  /** Build an API URL: `<base>/v1/<endpoint>`. */
  private url(endpoint: string): string {
    return `${this.baseUrl}/${API_PREFIX}/${endpoint.replace(/^\/+/, "")}`;
  }

  // ── Transport ──────────────────────────────────────────────────────

  /**
   * The headers of every request to the API — the one place they are built, so
   * no request path can miss the `User-Agent` or the bearer. Requests to third
   * parties (presigned object-store URLs) never go through here.
   */
  private requestHeaders(hasBody: boolean, idempotencyKey?: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.userAgent !== undefined) {
      headers["User-Agent"] = this.userAgent;
    }
    if (this.apiKey) {
      headers["Authorization"] = `Bearer ${this.apiKey}`;
    }
    if (hasBody) {
      headers["Content-Type"] = "application/json";
    }
    if (idempotencyKey !== undefined) {
      headers[IDEMPOTENCY_KEY_HEADER] = idempotencyKey;
    }
    return headers;
  }

  /**
   * Issue one HTTP request and return the raw status/headers/body. Wraps
   * DNS/connect/TLS/timeout failures as `ApiUnreachableError`; a caller-driven
   * abort (Ctrl-C / agent walk-away) propagates as-is so the poll loop can stop
   * cleanly. A body that arrived and could not be decoded, such as a `gzip` body that is not
   * gzip, is an answer, so it throws the `ApiResponseError` of that answer, read as an answer
   * with an empty body (see `isUndecodableBody`). Non-2xx interpretation is left to the caller.
   * `url` is a fully resolved absolute URL. `mayStartRun` marks a request that may create a run,
   * whose errors then say whether it may have (see `RunCreation`).
   * `idempotencyKey`, already checked by `idempotencyKeyOf`, is sent as the
   * `Idempotency-Key` header; only `start`, `copyMethod`, `storeMethodLayout`,
   * `setMethodLayoutsOff`, `freezeMethodShowcase`, `withdrawMethodShowcase`, `rotateWebhookSecret`,
   * `replayRunWebhookDelivery`, `createBrandingKit`, `deleteBrandingKit`, `addBrandingTemplate`,
   * `deleteBrandingTemplate`, `fixMethodInput` and `unfixMethodInput` pass one.
   */
  private async requestRaw(
    method: HttpMethod,
    url: string,
    options: {
      body?: unknown;
      timeoutMs?: number;
      signal?: AbortSignal;
      idempotencyKey?: string;
    } & RunCreation = {},
  ): Promise<RawResponse> {
    const hasBody = options.body !== undefined;
    // Written before the request is made, so a body JSON cannot carry is refused as the caller's
    // argument rather than caught below and reported as a network failure.
    const bodyText = hasBody ? requestBodyText(method, url, options.body) : undefined;
    const headers = this.requestHeaders(hasBody, options.idempotencyKey);

    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    // A longer delay overflows the timer, which then fires at once as a false timeout.
    if (!isTimerDelay(timeoutMs)) {
      throw new RangeError(
        `"timeoutMs" must be a positive number no larger than ${MAX_TIMER_DELAY_MS}, got ` +
          `${String(timeoutMs)}.`,
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new DOMException("Request timed out.", "TimeoutError")),
      timeoutMs,
    );
    const userSignal = options.signal;
    const onUserAbort = (): void => controller.abort(userSignal?.reason);
    if (userSignal) {
      if (userSignal.aborted) controller.abort(userSignal.reason);
      else userSignal.addEventListener("abort", onUserAbort, { once: true });
    }

    let response: Response | undefined;
    let bytes: Uint8Array;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: bodyText,
        signal: controller.signal,
      });
      // The body streams after the headers; keep the timer/abort armed until it
      // has fully arrived, or a stalled body would hang past the advertised
      // timeout with no way to cancel.
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (err) {
      // A caller-initiated abort (not our timeout) propagates untouched so
      // `waitForResult` callers can distinguish "I stopped waiting" from a
      // network failure. It is the signal's reason rather than `err`: a browser
      // errors a body stream cut short by an abort with a generic AbortError.
      if (userSignal?.aborted) throw userSignal.reason;
      // undici (Node fetch) wraps DNS/connect/TLS failures as
      // `TypeError("fetch failed")` with the system error attached as `cause`.
      // Our timeout aborts the controller with a "TimeoutError" DOMException, which
      // is classified from the controller rather than from `err`: a browser errors a
      // body stream cut short by that abort with a generic AbortError instead.
      const code = extractNetworkErrorCode(
        controller.signal.aborted ? controller.signal.reason : err,
      );
      // An answer came back, and its body could not be decoded: an answer the SDK cannot read,
      // never an unreachable API.
      if (response !== undefined && isUndecodableBody(code)) {
        throw this.undecodableAnswer(method, url, response, code, err, options);
      }
      throw new ApiUnreachableError(
        `Could not reach Pipelex API at ${this.baseUrl} (${code ?? "network error"})`,
        this.baseUrl,
        code,
        { cause: err, mayStartRun: options.mayStartRun === true, timeoutMs },
      );
    } finally {
      clearTimeout(timer);
      if (userSignal) userSignal.removeEventListener("abort", onUserAbort);
    }

    let body: string;
    let utf8 = true;
    try {
      body = STRICT_UTF8.decode(bytes);
    } catch {
      utf8 = false;
      body = LENIENT_UTF8.decode(bytes);
    }
    return {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body,
      utf8,
    };
  }

  /**
   * The `ApiResponseError` of an answer whose body arrived and could not be decoded: the answer's
   * status and headers, read as an answer with an empty body (`readHostedAnswer`), so a `2xx` is
   * `client.response_unreadable` naming its status, or `client.outcome_unknown` on a request that
   * may create a run, which the server accepted. `code` is the decompressor's, named in the
   * message, and the decoding failure is its `cause`.
   */
  private undecodableAnswer(
    method: HttpMethod,
    url: string,
    response: Response,
    code: string | undefined,
    cause: unknown,
    run: RunCreation,
  ): ApiResponseError {
    const path = new URL(url).pathname;
    return new ApiResponseError(
      `API ${method} ${path} answered ${response.status} with a body that could not be decoded ` +
        `(${code ?? "decoding error"})`,
      this.baseUrl,
      response.status,
      response.statusText,
      "",
      { cause, headers: response.headers, mayStartRun: run.mayStartRun === true },
    );
  }

  /**
   * Issue a Pipelex-product request (`/v1/me`, `/v1/methods`, `/v1/billing/*`,
   * …) and parse its JSON body, mapping a non-2xx response to the typed
   * `ApiResponseError` so callers branch on its problem's `code`, not the
   * HTTP status. Empty-body tolerant — DELETE / onboarding / updateRun
   * answer 2xx with no body, returned as `undefined`. Uses the management-call
   * timeout, not the blocking-execute ceiling.
   */
  private async requestProduct<T>(
    method: HttpMethod,
    endpoint: string,
    body?: unknown,
    options: { signal?: AbortSignal; idempotencyKey?: string } = {},
  ): Promise<T> {
    const res = await this.requestProductAnswer(method, endpoint, body, options);
    return (res.body ? this.readAnswer<T>(method, endpoint, res) : undefined) as T;
  }

  /**
   * A product request whose answer is an object the SDK or its caller reads before anything else
   * — a bulk resolution's `items`, a run record's `error`, an upload grant's `url`. Unlike
   * `requestProduct`, an empty
   * 2xx is no answer here: it and a body that is not a JSON object throw the `ApiResponseError`
   * of an answer the SDK cannot read (see `readObjectAnswerAt`).
   */
  private async requestProductObject<T extends object>(
    method: HttpMethod,
    endpoint: string,
    body?: unknown,
    options: { signal?: AbortSignal } = {},
  ): Promise<T> {
    const res = await this.requestProductAnswer(method, endpoint, body, options);
    return this.readObjectAnswer<T>(method, endpoint, res);
  }

  /**
   * A methods-catalog route answering one stored method (`createMethod`, `writeDraft`,
   * `renameMethod`, `setMethodLayoutsOff`), read by `readMethodData`.
   */
  private async requestMethodData(
    method: HttpMethod,
    endpoint: string,
    body?: unknown,
    options: { timeoutMs?: number; idempotencyKey?: string } = {},
  ): Promise<MethodData> {
    const res = await this.requestProductAnswer(method, endpoint, body, options);
    return this.readMethodData(method, endpoint, res);
  }

  /**
   * One stored method as `res` carried it, read as `readObjectAnswer` reads it and with
   * `parseExactJson`, so an integer past the safe range in its `input_data` or `pipe_output` is a
   * `bigint` holding its exact digits.
   */
  private readMethodData(method: HttpMethod, endpoint: string, res: RawResponse): MethodData {
    return this.readObjectAnswer<MethodData>(method, endpoint, res, {}, parseExactJson);
  }

  /**
   * A route answering a saved tree's listing beside what names it (`getMethod`,
   * `getMethodVersion`), read as `readObjectAnswer` reads it and with `parseExactJson`, since a
   * method carries a person's `input_data`, then its `files` checked: a listing
   * that is not an array of `{ path, sha256, size, url, expires_at }`, each a string but `size`, a
   * non-negative integer, is an answer the SDK cannot read, since `writeMethodTree` would write
   * from it. Throws the `ApiResponseError` `unreadableAnswer` builds, `subject` naming the answer.
   */
  private readSavedTree<T extends { files: SavedMethodFile[] }>(
    method: HttpMethod,
    endpoint: string,
    res: RawResponse,
    subject: string,
  ): T {
    const answer = this.readObjectAnswer<Record<string, unknown>>(
      method,
      endpoint,
      res,
      {},
      parseExactJson,
    );
    const fault = savedFilesFault(answer.files);
    if (fault !== null) {
      throw this.unreadableAnswer(
        method,
        `/${API_PREFIX}/${endpoint}`,
        res,
        `${subject} whose \`files\` ${fault}`,
      );
    }
    return answer as unknown as T;
  }

  /**
   * A verdict, the `200` a route answers discriminated on `outcome` with the object the verdict
   * is about as one `member`: `publishMethod`'s `method`, `recordMethodExampleLatestRun`'s
   * `example`. The answer is read as `readObjectAnswer` reads it, then an `outcome` that is none
   * of `outcomes` is an answer the SDK cannot read, and so is a `member` that is not an object,
   * the check `readObjectAnswerAt` holds a route's whole answer to: each throws the
   * `ApiResponseError` `unreadableAnswer` builds, `verdict` naming the answer in the message.
   * A route whose member has a reader of its own passes it as `readMember`, which then checks the
   * member in place of that object check, so the member is checked once. `parse` reads the
   * answer's text, `readJson` unless the route names another. Returns the answer, its `outcome`
   * and the member as `subject`, for the route to read further.
   */
  private readVerdict<O extends string, S = Record<string, unknown>>(
    method: HttpMethod,
    endpoint: string,
    res: RawResponse,
    shape: {
      verdict: string;
      outcomes: readonly O[];
      member: string;
      parse?: JsonReader;
      readMember?: (value: unknown) => S;
    },
  ): { answer: Record<string, unknown>; outcome: O; subject: S } {
    const answer = this.readObjectAnswer<Record<string, unknown>>(
      method,
      endpoint,
      res,
      {},
      shape.parse,
    );
    const outcome = answer.outcome as O;
    const subject = answer[shape.member];
    if (!shape.outcomes.includes(outcome)) {
      const expected = inWords(
        shape.outcomes.map((name) => `\`${name}\``),
        "or",
      );
      throw this.unreadableAnswer(
        method,
        `/${API_PREFIX}/${endpoint}`,
        res,
        `${shape.verdict} whose \`outcome\` is not ${expected}`,
      );
    }
    if (shape.readMember !== undefined) {
      return { answer, outcome, subject: shape.readMember(subject) };
    }
    if (!isPlainObject(subject)) {
      throw this.unreadableAnswer(
        method,
        `/${API_PREFIX}/${endpoint}`,
        res,
        `${shape.verdict} whose \`${shape.member}\` is not an object`,
      );
    }
    return { answer, outcome, subject: subject as S };
  }

  /**
   * One page of a cursor-paged product route (`listMethods`, `listMethodVersions`,
   * `listMethodExamples`, `listRuns`, `listFiles`), read as the platform always serializes it: `items` an
   * array, `next_cursor` a string or `null`. A page breaking either is an answer the SDK cannot
   * read, so it throws the `ApiResponseError` `unreadableAnswer` builds,
   * `client.response_unreadable`, rather than handing the iterators a page they cannot walk: `items` that is not
   * iterable, or a missing cursor that is neither the end nor a next page, which `iterateRuns`
   * would follow forever. A route reading its rows itself passes `rows`: `parse` reads the page's
   * text, and `item` reads each row, throwing as `unreadableAnswer` does for one it cannot read.
   */
  private async requestPage<T>(
    endpoint: string,
    rows?: { parse: JsonReader; item: (row: unknown, res: RawResponse) => T },
  ): Promise<{ items: T[]; nextCursor: string | null }> {
    const { res, items, nextCursor } = await this.requestPageAnswer(endpoint, rows?.parse);
    if (rows === undefined) return { items: items as T[], nextCursor };
    return { items: items.map((row: unknown) => rows.item(row, res)), nextCursor };
  }

  /**
   * The read behind `requestPage`, which checks the page the same way and also answers the whole
   * `page` and the response it came in, for a route whose page carries more than its rows and its
   * cursor (`listRuns`' `facets`).
   */
  private async requestPageAnswer(
    endpoint: string,
    parse?: JsonReader,
  ): Promise<{
    res: RawResponse;
    page: Record<string, unknown>;
    items: unknown[];
    nextCursor: string | null;
  }> {
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const page = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res, {}, parse);
    const { items, next_cursor: nextCursor } = page;
    if (!Array.isArray(items)) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a page whose `items` is not an array",
      );
    }
    if (nextCursor !== null && typeof nextCursor !== "string") {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a page whose `next_cursor` is neither a string nor null",
      );
    }
    return { res, page, items, nextCursor };
  }

  /**
   * A route answering one method example (`createMethodExample`, `getMethodExample`,
   * `updateMethodExample`), its answer read with `parseExactJson`, so an integer past the safe
   * range in the inputs is a `bigint` holding its exact digits, and checked by
   * `readMethodExample`.
   */
  private async requestMethodExample(
    method: HttpMethod,
    endpoint: string,
    body?: unknown,
  ): Promise<MethodExample> {
    const res = await this.requestProductAnswer(method, endpoint, body);
    const answer = this.readObjectAnswer<Record<string, unknown>>(
      method,
      endpoint,
      res,
      {},
      parseExactJson,
    );
    return this.readMethodExample(method, endpoint, res, answer, "an example");
  }

  /**
   * A method example as `res` carried it, checked against `METHOD_EXAMPLE_FIELDS`: a value that
   * is not an object, or that misses a field the Python SDK's model requires or holds one of
   * another type, is an answer the SDK cannot read, thrown as the `ApiResponseError`
   * `unreadableAnswer` builds, `where` naming the example's place in the answer in the message.
   * Every route answering an example reads it here, the page rows and the latest-run verdict's
   * member included.
   */
  private readMethodExample(
    method: HttpMethod,
    endpoint: string,
    res: RawResponse,
    value: unknown,
    where: string,
  ): MethodExample {
    const path = `/${API_PREFIX}/${endpoint}`;
    if (!isPlainObject(value)) {
      throw this.unreadableAnswer(method, path, res, `${where} that is not an object`);
    }
    for (const [field, [expected, fits]] of Object.entries(METHOD_EXAMPLE_FIELDS)) {
      if (!fits(value[field])) {
        throw this.unreadableAnswer(
          method,
          path,
          res,
          `${where} whose \`${field}\` is not ${expected}`,
        );
      }
    }
    return value as unknown as MethodExample;
  }

  /**
   * Issue a product request and return its 2xx answer, a non-2xx thrown as `ApiResponseError`.
   * The request takes the poll timeout unless `options.timeoutMs` gives another.
   */
  private async requestProductAnswer(
    method: HttpMethod,
    endpoint: string,
    body: unknown,
    options: {
      signal?: AbortSignal;
      timeoutMs?: number;
      idempotencyKey?: string;
    } = {},
  ): Promise<RawResponse> {
    const res = await this.requestRaw(method, this.url(endpoint), {
      body,
      timeoutMs: options.timeoutMs ?? POLL_REQUEST_TIMEOUT_MS,
      signal: options.signal,
      idempotencyKey: options.idempotencyKey,
    });
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError(method, endpoint, res);
    }
    return res;
  }

  private throwApiResponseError(
    method: HttpMethod,
    endpoint: string,
    res: RawResponse,
    run: RunCreation = {},
  ): never {
    this.throwApiResponseErrorAt(method, `/${API_PREFIX}/${endpoint}`, res, run);
  }

  /** The JSON body of a `/v1` route's 2xx answer; see `readAnswerAt`. */
  private readAnswer<T>(method: HttpMethod, endpoint: string, res: RawResponse): T {
    return this.readAnswerAt<T>(method, `/${API_PREFIX}/${endpoint}`, res);
  }

  /** The JSON object body of a `/v1` route's 2xx answer; see `readObjectAnswerAt`. */
  private readObjectAnswer<T extends object>(
    method: HttpMethod,
    endpoint: string,
    res: RawResponse,
    run: RunCreation = {},
    parse: JsonReader = readJson,
  ): T {
    return this.readObjectAnswerAt<T>(method, `/${API_PREFIX}/${endpoint}`, res, run, parse);
  }

  /**
   * The JSON body of a 2xx answer, naming the route by its `path` from the origin as a refusal
   * does, its text read by `parse`: `JSON.parse`, or `parseExactJson` for an answer carrying a
   * person's data. A body that is not UTF-8, or not JSON, an empty one included, is an answer the
   * SDK cannot read, so it throws the `ApiResponseError` `unreadableAnswer` builds, with the parse
   * failure as `cause`; so is a body holding a number `parseExactJson` cannot read exactly on this
   * runtime (`ExactJsonUnsupportedError`), rather than read rounded.
   *
   * Every body is first held to the rules the protocol reads a problem body by (`parseJsonBody`,
   * as `pipelex-sdk` does with `decode_json_as_written`): JSON nested deeper
   * than `MAX_BODY_NESTING`, or holding a number past the range of a double, such as `1e999`, which
   * `JSON.parse` would read as `Infinity`, is not JSON the protocol reads, and is an answer the SDK
   * cannot read too, with `JSON.parse`'s own failure as `cause` when it has one.
   * The one place a success body is parsed.
   */
  private readAnswerAt<T>(
    method: HttpMethod,
    path: string,
    res: RawResponse,
    run: RunCreation = {},
    parse: JsonReader = readJson,
  ): T {
    if (!res.utf8) {
      throw this.unreadableAnswer(method, path, res, "a body that is not UTF-8", undefined, run);
    }
    const reading = parseJsonBody(res.body);
    if (!reading.ok) {
      const what = res.body ? "a body that is not JSON" : "an empty body where JSON was expected";
      throw this.unreadableAnswer(method, path, res, what, jsonParseFailure(res.body), run);
    }
    if (parse === readJson) return reading.value as T;
    try {
      return parse(res.body) as T;
    } catch (err) {
      let what: string;
      if (err instanceof ExactJsonUnsupportedError) {
        what =
          "a body holding a number past Number.MAX_SAFE_INTEGER, which this runtime cannot read " +
          "exactly";
      } else what = res.body ? "a body that is not JSON" : "an empty body where JSON was expected";
      throw this.unreadableAnswer(method, path, res, what, err, run);
    }
  }

  /**
   * The JSON body of a 2xx answer from a route that answers an object, read as `readAnswerAt`
   * reads it. A body that is JSON but not an object — `null`, a number, a string, an array — is
   * an answer the SDK cannot read either, and throws the same `ApiResponseError`, with no `cause`.
   */
  private readObjectAnswerAt<T extends object>(
    method: HttpMethod,
    path: string,
    res: RawResponse,
    run: RunCreation = {},
    parse: JsonReader = readJson,
  ): T {
    const answer = this.readAnswerAt<unknown>(method, path, res, run, parse);
    if (!isPlainObject(answer)) {
      throw this.unreadableAnswer(
        method,
        path,
        res,
        "a body that is not an object",
        undefined,
        run,
      );
    }
    return answer as T;
  }

  /**
   * The `ApiResponseError` of a 2xx answer the SDK cannot read, its message
   * `API <method> <path> answered <status> with <what>`: the answer's status, its raw text as
   * `responseBody`, the failure that made it unreadable as `cause`, and the problem
   * `client.response_unreadable` naming the status. On a request that may create a run, the run
   * may exist, since the server accepted the request, so the problem is `client.outcome_unknown`
   * instead, naming the run when the body names one. An answer that carries signed links
   * (`RawResponse.carriesLinks`) is held with every link hidden, and with no `cause`, which could
   * quote one.
   */
  private unreadableAnswer(
    method: HttpMethod,
    path: string,
    res: RawResponse,
    what: string,
    cause?: unknown,
    run: RunCreation = {},
  ): ApiResponseError {
    const carriesLinks = res.carriesLinks === true;
    return new ApiResponseError(
      `API ${method} ${path} answered ${res.status} with ${what}`,
      this.baseUrl,
      res.status,
      res.statusText,
      carriesLinks ? redactSignedLinks(res.body) : res.body,
      {
        cause: carriesLinks ? undefined : cause,
        problem:
          run.mayStartRun === true
            ? outcomeUnknownProblem(runIdNamedBy(res.body))
            : buildProblem("client.response_unreadable", { status: res.status }),
        headers: res.headers,
      },
    );
  }

  /**
   * Throw the `ApiResponseError` of a non-2xx answer, naming the route by its `path` from the
   * origin (`/v1/...`, or `/health` for the liveness probe). The answer is read as its problem
   * (`readHostedAnswer`): the body as received when it is a problem document, whose `detail` the
   * message quotes, and otherwise the problem the edge's bare answer reads as, the message
   * quoting the body as it came, or the status text for an empty one.
   */
  private throwApiResponseErrorAt(
    method: HttpMethod,
    path: string,
    res: RawResponse,
    run: RunCreation = {},
  ): never {
    const { problem, fromBody } = readHostedAnswer(
      { status: res.status, headers: res.headers, body: res.body },
      { createsRun: run.mayStartRun === true },
    );
    const said = fromBody ? problem.detail : res.body || res.statusText;
    throw new ApiResponseError(
      `API ${method} ${path} failed (${res.status}): ${said}`,
      this.baseUrl,
      res.status,
      res.statusText,
      res.body,
      { problem, headers: res.headers },
    );
  }

  /**
   * Translate a "route absent" 404 (a bare pipelex-api with no platform block)
   * into a clear `RunLifecycleUnavailableError`. A 404 a route answered on purpose (a run
   * not found, cross-org included, or a method that does not exist) names its own `code`
   * and is left for normal handling as `ApiResponseError` (`isMissingRoute404`).
   * `explanation` replaces the sentence saying why the route is missing, for a route a
   * hosted API may also lack.
   */
  private throwIfLifecycleUnavailable(
    res: RawResponse,
    url: string,
    explanation = "PIPELEX_BASE_URL points at a bare runner that does not serve it.",
  ): void {
    if (res.status !== 404) return;
    if (!isMissingRoute404(res.body)) return;
    throw new RunLifecycleUnavailableError(
      `The durable run lifecycle is not available: ${url} returned 404. Run polling is a ` +
        `hosted-API extension (/${API_PREFIX}/${RUNS}/*), not part of the MTHDS Protocol; ` +
        explanation,
      this.baseUrl,
    );
  }

  /**
   * `throwIfLifecycleUnavailable`, except on a target whose handshake names the Pipelex Hosted API,
   * where a missing-route `404` is not a bare runner's and is left for normal handling as the
   * `ApiResponseError` it is. When no handshake has been read yet, it is read now, so the answer
   * does not depend on which call came first; a handshake that cannot be read confirms nothing,
   * and the `404` is then read as a bare runner's.
   */
  private async throwIfLifecycleUnavailableOffHosted(res: RawResponse, url: string): Promise<void> {
    if (res.status !== 404 || !isMissingRoute404(res.body)) return;
    if (await this.isConfirmedHosted()) return;
    this.throwIfLifecycleUnavailable(res, url);
  }

  /** Whether the handshake names the Pipelex Hosted API, read now when it was never read. */
  private async isConfirmedHosted(): Promise<boolean> {
    if (this.runTarget !== undefined) return this.runTarget === "hosted";
    try {
      return (await this.readRunTarget()) === "hosted";
    } catch {
      // No answer to the handshake confirms nothing.
      return false;
    }
  }

  /**
   * Map the protocol's optional 202 execute degrade to a typed
   * error. The protocol permits a runner to answer `/execute` with a 202;
   * raising a typed error (with the `pipeline_run_id` + `Location` + `Retry-After`
   * hints) beats a generic parse failure on an unexpected body shape.
   *
   * The 202 must name the run it accepted, as `start`'s acknowledgement must: one whose body is
   * not JSON, or names no run (an empty id included), leaves the caller a run it cannot follow, so it is an answer the
   * SDK cannot read, which may have started a run, never a `RunStillRunningError` without an id.
   * The Python SDK reads the same answers the same way.
   */
  private throwIfExecuteDegraded(res: RawResponse): void {
    if (res.status !== 202) return;
    const ack = this.readObjectAnswer<{ pipeline_run_id?: unknown }>(
      "POST",
      "execute",
      res,
      STARTS_RUN,
    );
    const runId = ack.pipeline_run_id;
    if (typeof runId !== "string" || runId === "") {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/execute`,
        res,
        "a body that is not the answer the route returns",
        undefined,
        STARTS_RUN,
      );
    }
    throw new RunStillRunningError(
      `execute() was accepted asynchronously (202): run ${runId} is still ` +
        "running server-side. Read it by its id, through its Location when the runner gave one.",
      runId,
      parseRetryAfter(res.headers),
      res.headers.get("location"),
    );
  }

  // ── Health ────────────────────────────────────────────────────────

  /**
   * The origin-level liveness probe — `GET /health`, which sits at the origin, NOT under the
   * `/v1` prefix. A bare runner serves it; a hosted origin answers `/v1/health` instead, so
   * there this throws.
   *
   * It goes through the same transport as every route: an unreachable origin is an
   * `ApiUnreachableError`, and a non-2xx answer an `ApiResponseError` whose problem is read from
   * the status when the probe answers no problem document. So is a 2xx whose body is not a JSON
   * object, such as a gateway's HTML page: `client.response_unreadable`.
   */
  async health(): Promise<Record<string, unknown>> {
    const res = await this.requestRaw("GET", `${this.originUrl}/health`, {
      timeoutMs: POLL_REQUEST_TIMEOUT_MS,
    });
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseErrorAt("GET", "/health", res);
    }
    return this.readObjectAnswerAt<Record<string, unknown>>("GET", "/health", res);
  }

  // ── Protocol surface ─────────────────────────────────────────────────

  /**
   * Execute a method synchronously and wait for its completion —
   * `POST /v1/execute`, on a bare `pipelex-api` runner.
   *
   * Returns a `PipelexExecuteResult` — the protocol's raw execute response enriched with a
   * resolved `.main_stuff` accessor, so a blocking result reads its output the same way as a
   * durable one (`result.main_stuff`) instead of digging through `pipe_output`.
   *
   * **The Pipelex Hosted API does not serve it.** Its gateway cuts off every request it waits on
   * at about 30 seconds, so a hosted run goes through the durable lifecycle: use
   * `startAndWaitForResult`, which starts the run with `POST /v1/start` and waits for its result
   * on a hosted deployment, and runs this same blocking execute on a bare runner. Before sending the
   * run, this method asks the `/v1/version` handshake, as `startAndWaitForResult` does, and throws
   * `ExecuteUnsupportedError` only when the handshake names the Pipelex Hosted API
   * (`implementation` `pipelex-hosted`): nothing is uploaded and no run is started. Any other
   * runner gets the request, one naming another implementation or none and one whose handshake
   * answered no usable version alike, and a deployment that declines it, answering `/v1/execute`
   * with a `501` `runtime.unsupported` naming `synchronous execution`, throws the same error, the
   * answer as its `cause`; any other `501` is the `ApiResponseError` it is. Only a readable
   * handshake is kept, so one that failed is asked again on the next call. A run naming nothing to
   * run, a `method_ref` paired with another source and a suffixed `method_id` beside a tree are
   * refused with a `RequestArgumentError` before the handshake, whatever the target, and a handshake
   * that got no answer throws its `ApiUnreachableError`.
   *
   * Throws `RunStillRunningError` on the protocol's optional 202 degrade.
   *
   * The answer is read with `parseExactJson`, so an integer past `Number.MAX_SAFE_INTEGER` in the
   * working memory, the main output included, is a `bigint` holding its exact digits.
   *
   * The method's tree, given as a `directory`, `contents` or `tree`, is prepared before the
   * request: listed, read, and sent inline or by hash after uploading the files the API lacks (see
   * `PipelexRunOptions`). A tree this client refuses (two forms, no file, a directory it cannot
   * list) is a `RequestArgumentError`, and a file that fails to upload a `MethodFileTransferError`,
   * each before the run is asked.
   */
  async execute(options: PipelexRunOptions): Promise<PipelexExecuteResult & WithheldFiles> {
    // The arguments `runParts` refuses first: a refusal of them is the caller's to fix, whatever the target.
    this.runParts("execute", options);
    if ((await this.readRunTarget()) === "hosted") {
      throw new ExecuteUnsupportedError(
        `execute() runs a method with the blocking POST /${API_PREFIX}/execute, which ${this.baseUrl} ` +
          "does not serve: it is the Pipelex Hosted API, which runs a method only through the " +
          "durable run lifecycle. Nothing was sent. Use startAndWaitForResult(), which starts the " +
          "run with POST /v1/start and waits for its result.",
        this.baseUrl,
      );
    }
    return this.executeRun(options);
  }

  /**
   * `execute`, stopped by `signal` before each step of the tree's preparation and right before the
   * request is sent, never during it, since a request sent may have started a run. `sending` is
   * the tree already prepared, which the blocking fallback of `startAndWaitForResult` sends as the
   * start sent it rather than preparing it again. It asks no handshake: `execute` and
   * `startAndWaitForResult` have each decided the target may serve it before calling it.
   * `caller` says who sends it, so a refusal never points the caller to the method it is in:
   * `execute`, `startAndWaitForResult` after the durable start was declined (`fallback`), or
   * `startAndWaitForResult` on a bare runner (`bare_runner`).
   */
  private async executeRun(
    options: PipelexRunOptions,
    signal?: AbortSignal,
    sending?: PreparedRunTree,
    caller: ExecuteCaller = "execute",
  ): Promise<PipelexExecuteResult & WithheldFiles> {
    const parts = this.runParts("execute", options);
    const source =
      sending?.source ?? (await this.treeToSend("execute", parts.forms, REQUEST_SENDING, signal));
    return namingWithheld(withheldOf(source), async () => {
      const res = await this.postMethodRequest(
        source,
        "execute",
        REQUEST_SENDING,
        { signal },
        async (files) => {
          const request = runRequestBody("execute", options, files, parts);
          throwIfAborted(signal);
          return this.requestRaw("POST", this.url("execute"), {
            body: request,
            ...STARTS_RUN,
          });
        },
        sending?.initial,
      );
      this.throwIfExecuteDegraded(res);
      if (res.status < 200 || res.status >= 300) {
        try {
          this.throwApiResponseError("POST", "execute", res, STARTS_RUN);
        } catch (err) {
          throw this.executeRefusal(err, caller);
        }
      }
      // Wrap the base result in the enriched subtype (adds the `.main_stuff` accessor; the
      // `main_stuff_name` extension + working memory ride `pipe_output`). Read exactly: the working
      // memory holds the run's inputs and outputs.
      const answer = this.readObjectAnswer<DictRunResultExecute>(
        "POST",
        "execute",
        res,
        STARTS_RUN,
        parseExactJson,
      );
      if (!isCompletedRunAnswer(answer)) {
        throw this.unreadableAnswer(
          "POST",
          `/${API_PREFIX}/execute`,
          res,
          "a body that is not the answer the route returns",
          undefined,
          STARTS_RUN,
        );
      }
      return new PipelexExecuteResult(answer);
    });
  }

  /**
   * The error a refused `POST /v1/execute` throws: an `ExecuteUnsupportedError` carrying the
   * server's problem when the deployment declined the route, answering `501` `runtime.unsupported`
   * naming `synchronous execution`, and `err` itself otherwise, any other `501` included, such as a
   * runner missing the orchestration a run needs. The message never points the caller to the
   * method it is in: met in `startAndWaitForResult`'s fallback, it says the target serves neither
   * route. The Python SDK's `execute` reads the same answer the same way.
   */
  private executeRefusal(err: unknown, caller: ExecuteCaller): unknown {
    if (!declinesCapability(err, SYNCHRONOUS_EXECUTION_CAPABILITY)) return err;
    const declined = `${this.baseUrl} does not serve the blocking POST /${API_PREFIX}/execute (501 runtime.unsupported). Nothing was run.`;
    let message: string;
    switch (caller) {
      case "execute":
        message = `${declined} Use startAndWaitForResult(), which starts the run with POST /${API_PREFIX}/start and waits for its result.`;
        break;
      case "fallback":
        message =
          `${this.baseUrl} serves neither the durable run (POST /${API_PREFIX}/start) nor the ` +
          `blocking POST /${API_PREFIX}/execute (501 runtime.unsupported). Nothing was run. Point ` +
          "PIPELEX_BASE_URL at a deployment that serves one of them.";
        break;
      case "bare_runner":
        message = `${declined} Its handshake names a bare pipelex-api runner, which runs a method through it: check the deployment's configuration.`;
        break;
    }
    return new ExecuteUnsupportedError(message, this.baseUrl, { cause: err, problem: err.problem });
  }

  /**
   * Start a method asynchronously — `POST /v1/start` (202, no output yet).
   *
   * The `method_ref` address and the hosted `method_id` are named options (see
   * `PipelexApiRunExtensions` / `PipelexHostedRunExtensions`); `options.extra`
   * stays the generic passthrough for extension args this client does not know
   * about — the server you call defines and handles them (including a
   * client-supplied run id where a server supports one). The returned
   * `pipeline_run_id` is always authoritative; on a hosted deployment it is
   * durable — poll `getRunStatus` / `getRunResult`. A `method_ref` run's ack
   * additionally carries `method_provenance` — the address, the tag, and the
   * commit SHA that was actually fetched.
   *
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header, and nothing
   * is sent without it: the hosted API answers the same start sent again under the
   * same key with the run the first one started, so a failure whose problem's
   * `retry` is `outcome_unknown` can be retried unchanged (see
   * `PipelexStartRequestOptions`). A malformed key is a `RequestArgumentError`
   * before anything is sent.
   *
   * The method's tree is prepared before the request as `execute` prepares it. The prepared body
   * is the same for the same tree, so a start retried under its idempotency key sends the body the
   * key was bound to. A start whose hash entries name a blob the API does not hold yet is refused
   * with a `422` `request.blobs_missing`, which releases its key: send it again unchanged, which asks the
   * blob route and uploads what is missing first.
   */
  async start(options: PipelexStartOptions): Promise<PipelexRunResultStart & WithheldFiles> {
    return this.startRun(options);
  }

  /**
   * `start`, stopped by `signal` as `executeRun` is, `sending` being the tree already prepared.
   */
  private async startRun(
    options: PipelexStartOptions,
    signal?: AbortSignal,
    sending?: PreparedRunTree,
  ): Promise<PipelexRunResultStart & WithheldFiles> {
    const idempotencyKey = idempotencyKeyOf(options);
    const parts = this.runParts("start", options);
    const source =
      sending?.source ?? (await this.treeToSend("start", parts.forms, REQUEST_SENDING, signal));
    return namingWithheld(withheldOf(source), async () => {
      const url = this.url("start");
      const res = await this.postMethodRequest(
        source,
        "start",
        REQUEST_SENDING,
        // A start under a key is bound to the refusal the platform stores, so it is not sent again.
        { signal, retryTooLarge: idempotencyKey === undefined },
        async (files) => {
          const request = runRequestBody("start", options, files, parts);
          // `start` returns a 202 fast, so the poll timeout normally fits — with exceptions that get
          // the blocking-execute ceiling instead. A method's tree sent inline can make the request
          // *body* multi-megabyte when the API keeps no blob store, and so can a bundle riding
          // `extra` as a runner's `mthds_contents` or `bundle_b64`, as the CLI sends one; the whole
          // upload is charged against this budget — the same payload must not time out on the
          // durable path yet succeed on the fallback. And a `method_ref` start makes the server FETCH
          // the package before the ack (provenance rides the 202), whose clone timeout runs well past
          // 30s on a cold cache — aborting it here would surface as `ApiUnreachableError`, blaming
          // the network for a healthy server that is still cloning.
          const needsLongCeiling =
            files !== undefined ||
            parts.api.method_ref !== undefined ||
            carriesExtraBundle(parts.extensions);
          throwIfAborted(signal);
          return this.requestRaw("POST", url, {
            body: request,
            timeoutMs: needsLongCeiling ? this.requestTimeoutMs : POLL_REQUEST_TIMEOUT_MS,
            idempotencyKey,
            ...STARTS_RUN,
          });
        },
        sending?.initial,
      );
      // A bare runner with no run store 404s here just as it does on the result
      // routes — surface the same clear `RunLifecycleUnavailableError` (and let
      // `startAndWaitForResult` fall back to the blocking `execute`). On a target whose handshake
      // names the Pipelex Hosted API, the 404 is not a bare runner's: it is the `ApiResponseError` it is.
      await this.throwIfLifecycleUnavailableOffHosted(res, url);
      if (res.status < 200 || res.status >= 300) {
        this.throwApiResponseError("POST", "start", res, STARTS_RUN);
      }
      const ack = this.readObjectAnswer<PipelexRunResultStart>("POST", "start", res, STARTS_RUN);
      // The acknowledgement's one job is to name the run: without its id, the run the server
      // accepted is lost to the caller, as surely as behind a body that is not JSON, and an empty id
      // names no run either. Worded as the Python SDK words an answer its model refuses.
      if (typeof ack.pipeline_run_id !== "string" || ack.pipeline_run_id === "") {
        throw this.unreadableAnswer(
          "POST",
          `/${API_PREFIX}/start`,
          res,
          "a body that is not the answer the route returns",
          undefined,
          STARTS_RUN,
        );
      }
      return ack;
    });
  }

  /**
   * Parse, validate, and dry-run a method — `POST /v1/validate`.
   *
   * `/validate` is a diagnostic endpoint: every produced verdict rides a **200**,
   * discriminated on `is_valid`. This returns the `PipelexValidationResult` union
   * verbatim — `is_valid: true` ⇒ the typed `PipelexValidationReport` (structural
   * artifacts), `is_valid: false` ⇒ a `PipelexInvalidReport`, whose `errors[]` are problem
   * items. Both arms' items, the invalid arm's `errors[]` and the valid arm's `warnings[]`, are
   * read member by member (`readProblemItems`).
   * An invalid method is NOT thrown — the caller pattern-matches `is_valid`. Only a
   * *no-verdict* condition (a malformed request, a tree the route refuses, auth, a
   * server fault) is non-2xx and surfaces as `ApiResponseError`.
   *
   * `source` names WHAT is validated, in exactly one form — the strict tooling XOR
   * (the routes are stateless, so there is no linkage exception; a second selector
   * is a request-shape `422`, refused here first with a `RequestArgumentError`):
   *
   * - **the method's tree**, in one of the four forms of `MethodTreeForms`: a
   *   `directory` the `mthds` package's lister lists under the standard's
   *   membership rule (Node only), `contents` by tree path, a listed `tree`, or the
   *   protocol's `files` map, its inline entries by hash past 256 KiB
   *   (`prepareFilesMap`). A `directory`, `contents` or `tree` is
   *   sent as the `files` map, inline or by hash, exactly as a run sends it (see
   *   `PipelexRunOptions`). Every `.mthds` file of the tree is judged, named by its
   *   tree path in the diagnostics' `source`, and every other file is one a step may
   *   read, such as a `PipeDocGen` step's template file, whose template check's
   *   findings ride the valid arm's `warnings`;
   * - **`{ method_ref }`** — a published method's address, resolved by the
   *   server (pipelex-api >= 0.21.0) through the same fetch path as a
   *   `method_ref` run, the package's real tree paths feeding the diagnostics'
   *   source labels;
   * - **`{ method_id }`** — a stored method's catalog id, hosted-only: the
   *   platform resolves the version it names and sends that version's tree to the
   *   runner (a bare runner rejects the request as carrying no source it
   *   understands). A bare `mt_…` validates the latest published version,
   *   `mt_…@<n>` version `n` and `mt_…@draft` the draft.
   *
   * A selector-resolution failure (fetch failure, no package at the address, an
   * unknown or foreign-org id, a bare id of a method never published, `409`
   * `pipelex.catalog.not_published`, a version never published, `404`
   * `pipelex.catalog.not_found`, or a malformed suffix, `422`) is a non-2xx
   * `ApiResponseError` — never an `is_valid: false` verdict, which is reserved
   * for actual MTHDS content.
   *
   * `allowSignatures` tolerates unimplemented pipe signatures, as the protocol's
   * `validate(source, allowSignatures)` does: they surface as `pending_signatures`
   * and `is_runnable`, never as an error.
   *
   * `options.render` is the Pipelex-API presentation hint — a list of view-format
   * tokens. This client always asks for Markdown so both valid results and produced
   * validation-error verdicts carry `rendered_markdown`; callers may add more tokens.
   * Unknown tokens are server-side lenient-ignored (never a 422).
   *
   * `options.views` is the sibling opt-in for *structured* views where `render`
   * carries *rendered text*. The two lists are independent, each resolving its own
   * tokens against its own supported set, and each supported token adds a same-named
   * top-level field to the valid arm — `input_form` and `output_form`, and on a hosted
   * validate by `method_id`, `layouts`, the layouts stored for the resolved tree
   * (`PipelexValidationReport.layouts`, absent when there are none), each entry read as
   * `storeMethodLayout`'s answer is and one that does not read as a layout left out. Unlike
   * `render`, this client sends `views` ONLY when the caller asks: the point of an
   * opt-in view is that the default response stays byte-identical, and the
   * highest-frequency consumers (hook pipelines, CI gates, agent loops) never pay for
   * bytes they discard.
   *
   * A `{ method_ref }` source makes the server clone a repository before it
   * validates anything, and it needs no special budget here: this route already
   * defaults to the 20-minute execute ceiling, which clears the internal
   * fetch-sized budget (`METHOD_REF_FETCH_TIMEOUT_MS`, three minutes) that
   * `crateRequestTimeoutMs` gives the crate routes several times over. That budget
   * exists to RAISE routes whose default is the ~30s poll ceiling; applying it here
   * would lower this one.
   */
  async validate(
    source: PipelexValidateSource,
    allowSignatures = false,
    options: ValidateOptions = {},
  ): Promise<PipelexValidationResult & WithheldFiles> {
    // The illegal shapes are partly compile errors for typed callers; the runtime checks back them
    // for untyped (JS) callers — a typed `RequestArgumentError`, never a native TypeError off a
    // null source — mirroring the server's strict tooling XOR instead of silently picking.
    if (source === null || typeof source !== "object" || Array.isArray(source)) {
      throw new RequestArgumentError(
        "validate() takes the method as an object naming exactly one of directory, contents, " +
          "tree, files, method_ref or method_id.",
        { problem: argumentInvalidProblem("source", "not_an_object") },
      );
    }
    const forms = protocolTreeForms("validate", source);
    const methodRef = nonEmptyString(source.method_ref);
    const methodId = nonEmptyString(source.method_id);
    const given: string[] = treeFormsGiven(forms);
    if (methodRef !== undefined) given.push("method_ref");
    if (methodId !== undefined) given.push("method_id");
    if (given.length !== 1) {
      throw new RequestArgumentError(
        "validate() takes exactly one of the method's tree (directory, contents, tree or files), " +
          `method_ref or method_id; got ${given.length === 0 ? "none" : given.join(" and ")}.`,
        { problem: argumentInvalidProblem("files", "not_exactly_one_selector") },
      );
    }
    const signal = options.signal;
    const sent = await this.treeToSend("validate", forms, REQUEST_SENDING, signal);
    return namingWithheld(withheldOf(sent), async () => {
      const res = await this.postMethodRequest(
        sent,
        "validate",
        REQUEST_SENDING,
        { signal },
        (files) => {
          const body: Record<string, unknown> = { allow_signatures: allowSignatures };
          if (files != null) body.files = files;
          if (methodRef !== undefined) body.method_ref = methodRef;
          if (methodId !== undefined) body.method_id = methodId;
          body.render = withValidateMarkdownRender(options.render);
          if (options.views !== undefined) {
            body.views = options.views;
          }
          throwIfAborted(signal);
          return this.requestRaw("POST", this.url("validate"), {
            body,
            timeoutMs: options.timeoutMs,
            signal,
          });
        },
      );
      if (res.status < 200 || res.status >= 300) {
        this.throwApiResponseError("POST", "validate", res);
      }
      return withReadLayouts(
        withReadVerdict(this.readObjectAnswer<PipelexValidationResult>("POST", "validate", res)),
      );
    });
  }

  // ── Tools extensions (Pipelex API — `/v1/lint`, `/v1/format`) ─────────
  //
  // NOT REACHABLE ON ANY HOSTED ENVIRONMENT. Both are served by any `pipelex-api`
  // runner, but neither the gateway's API-key allowlist nor the platform's tooling
  // proxy lists them, so every `*.pipelex.com` origin answers a gateway
  // `403 {"message":"Forbidden"}` — refused before any service sees the request.
  // Measured 2026-08-19 and re-measured 2026-08-23 on prod AND api-dev: on the same
  // origin, with the same key, `validate` succeeds while these two 403.
  //
  // That blocks nothing, because lint and format are toolchain capabilities rather
  // than hosted ones: `plxt` carries both, and the post-edit hook this repo builds
  // (`npm run build:hook`) runs them offline through `@pipelex/tools-wasm` with no
  // credentials (see `src/hooks/claude-mthds-check.ts`), with these two methods as the
  // published package's documented fallback against a runner. The crate
  // routes (`resolve`/`codegen`) shared this gap and are now exposed everywhere;
  // these two were not included, a known non-critical item on the platform's list.
  // Tracked in L-260929-b58f26.

  /**
   * Lint one `.mthds` file against the embedded MTHDS schema — `POST /v1/lint`.
   *
   * A diagnostic endpoint, like `validate`: malformed content is a produced verdict
   * on a 200 carrying `diagnostics[]` (empty when the file is clean), never a thrown
   * error. Only a no-verdict condition (a malformed request, auth, a server fault) is
   * non-2xx and surfaces as `ApiResponseError`.
   *
   * `source` is an optional logical filename accepted for parity with the local
   * tooling; today's diagnostics do not echo it back.
   *
   * Unlike `validate`, this is a static single-file check — no bundle load, no
   * dry-run, no cross-file resolution. Use `validate` for the full verdict.
   */
  async lint(content: string, source?: string): Promise<LintResponse> {
    const body: Record<string, unknown> = { content };
    if (source !== undefined) {
      body.source = source;
    }
    return this.requestExtension("lint", body);
  }

  /**
   * Format one `.mthds` file with the canonical MTHDS formatter — `POST /v1/format`.
   *
   * Returns the formatted content, a `changed` flag, and any `diagnostics[]`. A syntax
   * error is a produced verdict on a 200: the content comes back unchanged
   * (`changed: false`) with the diagnostics that explain why. Malformed formatter
   * `options` (e.g. a non-numeric `column_width`) ARE caller input errors and surface as
   * a 422 `ApiResponseError`.
   *
   * `options` passes formatter settings (e.g. `{ column_width: 100 }`) straight through
   * to the server-side formatter.
   */
  async format(content: string, options?: Record<string, unknown>): Promise<FormatResponse> {
    const body: Record<string, unknown> = { content };
    if (options !== undefined) {
      body.options = options;
    }
    return this.requestExtension("format", body);
  }

  /**
   * POST one of the Pipelex-API extension routes — the tools (`lint`, `format`) and the
   * crate routes (`resolve`, `codegen`, `pipe-io`). Their non-2xx bodies are RFC 7807
   * problems, mapped to the typed `ApiResponseError` like the product routes.
   *
   * The mapping is what makes their no-verdict arms usable: a crate route answers `422`
   * for a request it cannot act on (a pipe selection `pipe-io` refuses; an unknown
   * `kind`/`target`, or a `pipe_ref` on the concept-set-wide `types` kind, on `codegen`;
   * the reserved registry-form `method_ref`, coded `request.unsupported`, on all three, the
   * address form being resolved server-side as of pipelex-api 0.21.0). A caller branches on
   * the problem's `code`, never on a message.
   *
   * All of these are static and inference-free, so they default to the management-call
   * timeout. The internal raise is `crateRequestTimeoutMs`'s: the fetch-sized budget a
   * crate route gets when its closure is a `method_ref`, because the server may clone a
   * repository before it answers. It is matched to what the request costs, not a
   * caller-facing parameter.
   *
   * **These routes deliberately expose no `timeoutMs` / `signal`, and that is not an
   * oversight to be "fixed" per route.** Automated reviewers have proposed adding them
   * to whichever route was newest more than once; the reasons they are absent are:
   *
   * 1. None of them runs a **dry-run sweep**, which is what makes a route legitimately
   *    slow. The sweeping route is `validate`, which already sits on the execute
   *    ceiling and takes caller transport options; every extension route rides the
   *    static core. Giving one static route an override while its siblings lack one is
   *    the inconsistency.
   * 2. The input is **bounded server-side** — the deployment caps a request's tree by its
   *    count of files, a size per file, a total and the bytes it carries inline, all
   *    announced by its `/v1/version` handshake — and none of these routes runs inference.
   *    The upload those limits allow is what `crateRequestTimeoutMs` budgets for, not the
   *    server's work.
   * 3. On the hosted path an override would be **inert**: the gateway caps responses at
   *    ~30s (see `POLL_REQUEST_TIMEOUT_MS` above), so raising `timeoutMs` would still be
   *    cut off upstream, just with a less honest error.
   *
   * If a static route ever genuinely needs longer, give the WHOLE static family one
   * uniform transport-options parameter in a single pass — do not bolt it onto one
   * route.
   *
   * The one exception is the crate family's `signal` (`CrateRouteOptions`), given to all three
   * crate routes at once: a `directory`, `tree` or `contents` can cost the listing, the version
   * handshake, the blob route and uploads before the request, client-side work a caller such as
   * `prepareInputs` must be able to stop. It is read between those steps and stops nothing in flight, so it is no
   * transport option and the reasons above still hold.
   */
  private async requestExtension<T extends object>(
    endpoint: string,
    body: unknown,
    options: { timeoutMs?: number } = {},
  ): Promise<T> {
    const res = await this.requestRaw("POST", this.url(endpoint), {
      body,
      timeoutMs: options.timeoutMs ?? POLL_REQUEST_TIMEOUT_MS,
    });
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError("POST", endpoint, res);
    }
    return this.readObjectAnswer<T>("POST", endpoint, res);
  }

  /** The model deck the runner can route to — `GET /v1/models[?type=]`. */
  async models(category?: ModelCategory): Promise<ModelDeck> {
    const endpoint = category ? `models?type=${encodeURIComponent(category)}` : "models";
    const res = await this.requestRaw("GET", this.url(endpoint), {
      timeoutMs: POLL_REQUEST_TIMEOUT_MS,
    });
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError("GET", endpoint, res);
    }
    return this.readObjectAnswer<ModelDeck>("GET", endpoint, res);
  }

  /**
   * Check one model reference — `GET /v1/models/check?reference=<ref>[&type=<category>]`, a
   * Pipelex API extension served by any `pipelex-api` runner from pipelex 0.78.0 and on the
   * hosted API.
   *
   * Answers whether `reference` resolves on the runner, as what kind and to which model, from
   * the parser and the deck lookups a validation runs. `reference` is written as a method's
   * `model` field writes it — `$preset`, `@alias`, `~waterfall`, a bare handle, or a
   * spelled-out namespace (`handle:gpt-4o`) — and is sent percent-encoded. `category` checks
   * in that category alone; without it, the check covers every one.
   *
   * Returns a **200 verdict** whatever the resolution: a reference that resolves nowhere is
   * `resolution: "not_found"` with the names it may have meant, never a thrown error. Narrow
   * on `kind` to read the shape of `matches`. A request that cannot produce a verdict throws
   * the typed `ApiResponseError`, a `422` problem whose `code` says why: a blank reference, a
   * sigil or a namespace alone, one past the runner's length limit, or an unknown `type`. None of
   * that is checked here, so the runner's rule is the only one.
   */
  async checkModelReference(
    reference: string,
    category?: ModelCheckCategory,
  ): Promise<ModelReferenceVerdict> {
    const query = new URLSearchParams({ reference });
    if (category !== undefined) {
      query.set("type", category);
    }
    const endpoint = `models/check?${query.toString()}`;
    const res = await this.requestRaw("GET", this.url(endpoint), {
      timeoutMs: POLL_REQUEST_TIMEOUT_MS,
    });
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError("GET", endpoint, res);
    }
    return this.readObjectAnswer<ModelReferenceVerdict>("GET", endpoint, res);
  }

  /**
   * Protocol + implementation versions — `GET /v1/version` (always public).
   * The handshake for feature detection (hosted extensions or not).
   */
  async version(): Promise<VersionInfo> {
    return this.requestVersion();
  }

  /** `GET /v1/version`, as `version` asks it, stopped by `signal`. */
  private async requestVersion(signal?: AbortSignal): Promise<VersionInfo> {
    const res = await this.requestRaw("GET", this.url("version"), {
      timeoutMs: POLL_REQUEST_TIMEOUT_MS,
      signal,
    });
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError("GET", "version", res);
    }
    return this.readObjectAnswer<VersionInfo>("GET", "version", res);
  }

  // ── Crate extensions (Pipelex API — `/v1/resolve`, `/v1/codegen`, `/v1/pipe-io`) ──
  //
  // Served by any `pipelex-api` runner AND on every hosted origin. On the hosted
  // plane a route is reachable only when the gateway's API-key allowlist and the
  // platform's tooling proxy both list it — they each enumerate routes explicitly
  // (`validate`, `models`, …), and an unlisted path answers a gateway
  // `403 {"message":"Forbidden"}`, refused before any service sees it, so not even
  // an RFC 7807 problem body. Both list `resolve` and `codegen`.
  //
  // Measured 2026-08-23 with a real key: api.pipelex.com (pipelex-hosted@0.10.1)
  // serves both, verdict discipline intact (200 `is_valid:false`, 501, 422);
  // api-dev.pipelex.com has since 2026-08-13. `lint`/`format` are the two still
  // unexposed — see their section above for why that blocks nothing. `pipe-io` is
  // newer: a runner serves it from `pipelex-api` v0.33.0, and codes its selection
  // refusals `request.pipe_not_found`, `request.pipe_unspecified` and
  // `request.pipe_ambiguous` from v0.90.0; the dev plane serves it too, measured on
  // api-dev.pipelex.com on 2026-10-31 (see `docs/crate-routes.md`).
  //
  // All three are STATIC routes (no dry-run sweep), so like every static sibling they
  // take no `timeoutMs` — see the policy note on `requestExtension` before adding one
  // here. Their `signal` (`CrateRouteOptions`) is that note's one exception: it is read
  // between the steps that prepare a `directory`, `tree` or `contents`, and stops nothing in
  // flight.

  /**
   * Resolve a closure into its normalized library crate — `POST /v1/resolve`.
   *
   * Resolution is a first-class language operation alongside validation: the closure is
   * loaded and statically validated, then emitted as the **normalized library crate**
   * (fully qualified refs, refinement flattened, natives materialized, fingerprint set)
   * — the MTHDS standard's Library Crate Format. It runs NO dry-run sweep, so a valid
   * verdict here says the library resolves, never that it runs; that is `validate`'s
   * vocabulary.
   *
   * Returns a **200 verdict**: pattern-match `is_valid` before reading the arm — a
   * closure that does not parse/load/validate comes back as `is_valid: false` with
   * problem items in `errors[]`, not as a thrown error. Only a no-verdict condition throws
   * `ApiResponseError`: a malformed selector (none, or more than one, of
   * `files` / `method_ref` / `method_id`) is a 422; a selector-resolution failure
   * (fetch failure, no package at the address, an unknown or foreign-org id) is
   * non-2xx too — never an `is_valid: false` verdict.
   *
   * The closure arrives in exactly one of three forms: the method's tree, as the
   * protocol's `files` map or as a `directory`, `tree` or `contents` the client sends
   * inline when small and by hash otherwise (see {@link CrateRequestBase}); an
   * address-form `method_ref` (server-resolved, pipelex-api >= 0.21.0; the registry form
   * is a `422` `request.unsupported`); or a hosted `method_id` (platform-resolved — see
   * {@link PipelexHostedToolingExtensions}). An empty map or string is absent.
   *
   * `options.signal` stops the call between the steps a `directory`, `tree` or `contents`
   * costs before the request — the listing, the version handshake, the blob route, each
   * read and upload of a missing blob — and before the request itself, throwing the
   * abort; a request already sent runs to its end. A blob that fails to upload throws
   * `MethodFileTransferError`, and a tree this client refuses to send (no file, two
   * forms, a directory it cannot list, a `contents` value that is neither text nor
   * bytes) `RequestArgumentError`, each before the route is asked.
   */
  async resolve(
    request: ResolveRequest,
    options: CrateRouteOptions = {},
  ): Promise<ResolveResponse & WithheldFiles> {
    return this.crateRequest<ResolveResponse>("resolve", "resolve", request, options);
  }

  /**
   * Project a closure's crate into stamped typed artifacts — `POST /v1/codegen`.
   *
   * Resolves the closure exactly like {@link resolve}, then projects the crate through
   * the two explicit axes — `kind` (`types` today) × `target` (`ts-zod` for TypeScript
   * consumers, `python-pydantic`, `python-structures`) — and returns the artifact set
   * plus its `codegen.lock`. Write both verbatim and the tree is byte-identical to a
   * local `pipelex codegen types` run, so the offline `pipelex codegen check` passes on
   * it; the SDK deliberately does not write files for you.
   *
   * Same 200-verdict discipline and same three-form closure selector as
   * {@link resolve}. Only a no-verdict condition throws `ApiResponseError`: an
   * unknown `kind`/`target`, a `pipe_ref` on the concept-set-wide `types` kind, or
   * a malformed selector is a 422, and so is a registry-form `method_ref`, coded
   * `request.unsupported`.
   */
  async codegen(
    request: CodegenRequest,
    options: CrateRouteOptions = {},
  ): Promise<CodegenResponse & WithheldFiles> {
    return this.crateRequest<CodegenResponse>("codegen", "codegen", request, options);
  }

  /**
   * Read a method's three I/O artifacts — `POST /v1/pipe-io`.
   *
   * Resolves the closure exactly like {@link resolve}, selects a pipe, and returns its
   * pipe I/O contracts, input form and output form — the MTHDS standard's artifacts,
   * typed from `mthds/protocol` — beside the resolved `pipe_ref`, the method's own
   * `default_pipe_ref`, and the runnability facts (`pending_signatures`, `is_runnable`).
   * It runs NO dry-run sweep, so it costs one load and one derivation where `validate`
   * dry-runs every pipe; a caller that shows a method, prepares its inputs or generates
   * types for it reads this, and one that needs the dry-run verdict stays on `validate`.
   *
   * Selection: the request's qualified `pipe_ref`, else the method's entry pipe, the one a
   * run naming no pipe starts at. That is the `main_pipe` of the `METHODS.toml` at the tree's
   * root, sent in the tree or fetched with a package, in a domain exporting it, or, only in a
   * method with no manifest, the one `main_pipe` its bundles declare. `all_pipes: true`
   * describes every pipe instead, and never refuses for want of an entry pipe.
   * `include_files: true` echoes the method's own `.mthds` bundles as `files`, a map from
   * tree path to each bundle's text, in the shape of the request's `files` map.
   *
   * The files the closure's steps read, such as a `PipeDocGen` step's `template_file`, are
   * files of the method's tree like any other; a step whose template file is not in the tree
   * makes the closure invalid (see {@link CrateRequestBase}).
   *
   * Same 200-verdict discipline, same three-form closure selector and same `options` as
   * {@link resolve} (the request's members are posted as given, its `directory`, `tree` or
   * `contents` as the `files` map, and the selector XOR is the server's to enforce).
   * Only a no-verdict condition throws `ApiResponseError`: a malformed selector and an
   * over-limit file are `422` problems; a selection the route refuses is a `422` whose
   * `code` is `request.pipe_not_found` (an unknown `pipe_ref`), `request.pipe_unspecified`
   * (neither `pipe_ref` nor `all_pipes`, and a manifest declaring no `main_pipe` or, with no
   * manifest, bundles declaring none or several) or `request.pipe_ambiguous` (an ambiguous
   * bare code), the candidates in its `params`; with neither `pipe_ref` nor `all_pipes`, a
   * manifest `main_pipe` that no domain exporting it defines, or that several of them define,
   * is a `422` `method.pipe_unresolved` or `method.ref_ambiguous`; a registry-form
   * `method_ref` is a `422` `request.unsupported`; a pipe whose artifacts cannot be derived is
   * a `500`.
   *
   * A `method_ref` gets the fetch-sized budget, as on the other crate routes. On the
   * hosted API the gateway caps a request at about 30 seconds whatever the client allows,
   * so a cold `method_ref` clone can answer a `502` that a retry clears once the runner
   * has cached the clone.
   */
  async pipeIo(
    request: PipeIORequest,
    options: CrateRouteOptions = {},
  ): Promise<PipeIOResponse & WithheldFiles> {
    return this.crateRequest<PipeIOResponse>("pipe-io", "pipeIo", request, options);
  }

  /**
   * Post a crate request: its members as given, and its tree as the `files` map a save would
   * send, each key left off when there is nothing to send. An empty map or string is absent, as in
   * the Python SDK: `files: {}` or `null`, `contents: {}`, `directory: ""` and `dependencies: {}`
   * are not sent, so an empty one never reaches the wire as a second selector; a `directory` that
   * is not a string is refused, as on a run. A `directory`, `tree` or `contents` is prepared
   * through the path every request and save sends a tree by (`postMethodRequest`), inline when
   * small and by hash otherwise, uploading the files the API lacks first; the blob route is asked
   * under the request's `read_scope`, the scope its hash entries are read in. `signal` is read
   * before each step and right before the request (see `TreeSendOptions`). The request gets the
   * budget `crateRequestTimeoutMs` gives it for the `files` it carries.
   */
  private async crateRequest<T extends object>(
    endpoint: string,
    call: string,
    request: CrateRequestBase,
    options: CrateRouteOptions,
  ): Promise<T & WithheldFiles> {
    const signal = options.signal;
    throwIfAborted(signal);
    if (typeof request !== "object" || request === null) {
      return this.requestExtension<T>(endpoint, request);
    }
    const { directory, contents, tree, files, dependencies, ...rest } = request;
    const source = await this.treeToSend(
      call,
      {
        directory: typeof directory === "string" ? nonEmptyString(directory) : directory,
        contents: presentMap(contents),
        tree: tree ?? undefined,
        files: presentMap(files),
      },
      REQUEST_SENDING,
      signal,
    );
    const packages = presentMap(dependencies);
    return namingWithheld(withheldOf(source), async () => {
      const res = await this.postMethodRequest(
        source,
        call,
        REQUEST_SENDING,
        { signal, readScope: nonEmptyString(request.read_scope) },
        (sent) => {
          const body: Record<string, unknown> = { ...rest };
          if (sent != null) body.files = sent;
          if (packages !== undefined) body.dependencies = packages;
          throwIfAborted(signal);
          return this.requestRaw("POST", this.url(endpoint), {
            body,
            timeoutMs: this.crateRequestTimeoutMs(request, sent),
          });
        },
      );
      if (res.status < 200 || res.status >= 300) {
        this.throwApiResponseError("POST", endpoint, res);
      }
      return withReadVerdict(this.readObjectAnswer<T>("POST", endpoint, res));
    });
  }

  /**
   * The request budget for a crate route's closure (`resolve`, `codegen`, `pipeIo`): the
   * static-route default, unless the closure is a `method_ref`, which may make the server clone a
   * repository first and gets the fetch-sized budget, or its `files` carry more inline than
   * `INLINE_TREE_MAX_BYTES`, which gets the client's request ceiling (`requestTimeoutMs`): a tree
   * sent to an API keeping no blob store travels inline whatever its weight, and so does a `files`
   * map, and the upload of the body is charged against the budget. A tree sent by
   * hash keeps the default, its files uploaded before the request under the client's own ceiling.
   */
  private crateRequestTimeoutMs(
    request: CrateRequestBase,
    files: MethodFiles | null | undefined,
  ): number {
    if (nonEmptyString(request.method_ref) !== undefined) return METHOD_REF_FETCH_TIMEOUT_MS;
    return carriesLargeInlineTree(files) ? this.requestTimeoutMs : POLL_REQUEST_TIMEOUT_MS;
  }

  // ── Hosted extension: durable run lifecycle (NOT part of the protocol) ──

  /**
   * Fetch a run's status by bare id — `GET /v1/runs/{pipeline_run_id}/status`.
   *
   * Self-healing: a finished-but-unrecorded run resolves to its true terminal
   * status on read. `degraded: true` means the read is not a plain fresh reading,
   * and `degradation.reason` says why (see `DegradationReason`):
   * `status_unavailable` when the platform could not reach the workflow engine
   * and `status` is the last one recorded, `workflow_task_failing` when `status`
   * is live and the run is stuck, its workflow task failing until the platform
   * ends it at `degradation.ends_at`. `retry_after_seconds` carries the server's
   * `Retry-After` hint when present, and `request_id` the id to quote to support.
   * A failed run's problem, `error`, is kept when it is a problem document and
   * read as `null` otherwise, and the `degradation` is checked field by field
   * (see `RunDegradation`), so neither ever fails the read. Throws `RunLifecycleUnavailableError` when the
   * lifecycle routes are absent (a bare runner).
   */
  async getRunStatus(runId: string, options: { signal?: AbortSignal } = {}): Promise<RunRead> {
    const endpoint = `${RUNS}/${idPathSegment(runId, "getRunStatus", RUN_ID_ARGUMENT)}/status`;
    const url = this.url(endpoint);
    const res = await this.requestRaw("GET", url, {
      timeoutMs: POLL_REQUEST_TIMEOUT_MS,
      signal: options.signal,
    });
    await this.throwIfLifecycleUnavailableOffHosted(res, url);
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError("GET", endpoint, res);
    }
    const run = withCheckedDegradation(
      withCheckedProblem(this.readObjectAnswer<RunRead>("GET", endpoint, res)),
    );
    const retryAfter = parseRetryAfter(res.headers);
    return retryAfter !== null ? { ...run, retry_after_seconds: retryAfter } : run;
  }

  /**
   * Read a run's progress snapshot by bare id — `GET /v1/runs/{pipeline_run_id}/progress`.
   *
   * The platform projects the snapshot at each read from the run's live progress events, through
   * the status read's self-healing path: which invocations of which pipes have started, ended or
   * been skipped, how far each batch has got, which outcome each condition took, where the run is
   * retrying or stuck, and a one-line `summary`. A pending run, and a run that has written no
   * progress event, answer with no invocation. When the workflow engine cannot be reached the read
   * still answers, its `degradation` reading `status_unavailable` and its `status` the last one
   * recorded. Two reads can answer out of order: keep the fresher by `isFresherRunProgress`, as
   * `waitForResult`'s `onProgress` does.
   *
   * The members the freshness rule and a timeline lean on are checked, and an answer missing one
   * or holding one of another type is an `ApiResponseError` for an answer the SDK cannot read; the
   * snapshot's `degradation` and each invocation's are checked field by field, as the status
   * read's, and dropped when unreadable, so neither fails the read. A run that does not exist or
   * is another organization's is the platform's `404`, an `ApiResponseError`. Throws
   * `RunLifecycleUnavailableError` when the route is absent: a bare runner, or a hosted API older
   * than the route.
   */
  async getRunProgress(
    runId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<RunProgress> {
    const endpoint = `${RUNS}/${idPathSegment(runId, "getRunProgress", RUN_ID_ARGUMENT)}/progress`;
    const url = this.url(endpoint);
    const res = await this.requestRaw("GET", url, {
      timeoutMs: POLL_REQUEST_TIMEOUT_MS,
      signal: options.signal,
    });
    this.throwIfLifecycleUnavailable(
      res,
      url,
      "the server is a bare runner, or a hosted API older than the progress route.",
    );
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError("GET", endpoint, res);
    }
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const fault = runProgressFault(answer);
    if (fault !== undefined) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a snapshot whose ${fault}`,
      );
    }
    return withCheckedProgressHealth(answer as RunProgress);
  }

  /**
   * Single-shot result lookup — `GET /v1/runs/{pipeline_run_id}/results`.
   * Maps the server's poll semantics to a discriminated union:
   * - HTTP 202 → `running` (with the `Retry-After` hint)
   * - HTTP 200 → `completed` (with the result artifacts)
   * - HTTP 409 `run.failed` → `failed` (terminal non-`COMPLETED`), carrying the problem as
   *   `problem`, its `detail` as `message`, the terminal status its `run_status` parameter names
   *   as `status`, and the run's own problem, which it nests as `run_error`, as `error`; a `409`
   *   `run.not_finished` → `running`, and any other `409` throws `ApiResponseError`
   * - HTTP 503 → `running` (Temporal degraded — retry, never fail a poller)
   *
   * `options.artifacts` narrows the read to the named artifacts, sent as one
   * comma-separated `?artifacts=` parameter: only those are read, and an
   * unselected artifact is absent from the result (`undefined`) while a
   * selected one the run never wrote is `null`. Omitted, every artifact is
   * read. An empty selection or an unknown name throws a `RequestArgumentError`
   * before any request. `MissingMainStuffError` is thrown only for a read that asked
   * for `main_stuff` — no selection, or one naming it — and found it `null` with no link.
   *
   * An artifact the platform handed back by reference, because inline it would have taken the
   * body past the API Gateway's limit, is fetched from its signed link into its field by default
   * (`followArtifactLinks`), before the main-stuff check and the stored-text load, so it reads as
   * its content. `followArtifactLinks: false` hands the links back on `artifact_links`, each such
   * field `null`, for a caller that passes the link on rather than pull the file through itself.
   *
   * A completed result is read with `parseExactJson`, so an integer past
   * `Number.MAX_SAFE_INTEGER` anywhere in it, the main output, the working memory and the graph
   * included, is a `bigint` holding its exact digits, and an output passed back to `start` goes
   * back as the run produced it.
   *
   * Throws `RunLifecycleUnavailableError` when the lifecycle routes are absent
   * (a bare runner).
   */
  async getRunResult(runId: string, options: GetRunResultOptions = {}): Promise<RunResultState> {
    assertArtifactSelection(options.artifacts);
    const base = `${RUNS}/${idPathSegment(runId, "getRunResult", RUN_ID_ARGUMENT)}/results`;
    // Deduplicated, in the caller's order; the platform reads `a,b` as the set {a, b}. The names
    // are the validated vocabulary above, so they need no escaping and the comma stays literal.
    const endpoint =
      options.artifacts === undefined
        ? base
        : `${base}?artifacts=${[...new Set(options.artifacts)].join(",")}`;
    const url = this.url(endpoint);
    const res = await this.requestRaw("GET", url, {
      timeoutMs: POLL_REQUEST_TIMEOUT_MS,
      signal: options.signal,
    });

    if (res.status === 202 || res.status === 503) {
      return {
        state: "running",
        pipeline_run_id: runId,
        retry_after_seconds: parseRetryAfter(res.headers) ?? DEFAULT_DEGRADED_RETRY_SECONDS,
      };
    }
    if (res.status === 409) {
      const conflict = runResultConflict(runId, res);
      if (conflict !== undefined) return conflict;
      this.throwApiResponseError("GET", endpoint, res);
    }
    await this.throwIfLifecycleUnavailableOffHosted(res, url);
    if (res.status < 200 || res.status >= 300) {
      this.throwApiResponseError("GET", endpoint, res);
    }
    // Read exactly: the output, the working memory and the graph hold the run's data.
    let result = withPresentContracts(
      this.readObjectAnswer<RunResults>("GET", endpoint, res, {}, parseExactJson),
    );
    if (options.followArtifactLinks !== false) {
      result = await followArtifactLinksImpl(this, result, { signal: options.signal });
    }
    // A `main_stuff` handed back by reference is there, at the end of its link: only a null one
    // with no link breaks the main-stuff invariant.
    if (
      selectionIncludesMainStuff(options.artifacts) &&
      result.main_stuff == null &&
      result.artifact_links?.main_stuff == null
    ) {
      throw new MissingMainStuffError(
        `Completed run '${runId}' returned no main stuff — a completed run always delivers a main stuff.`,
        runId,
      );
    }
    if (options.loadStoredTexts === false || !selectionIncludesMainStuff(options.artifacts)) {
      return { state: "completed", pipeline_run_id: runId, result };
    }
    const loaded = await this.withStoredTextsLoaded(result, options.artifacts, options.signal);
    return { state: "completed", pipeline_run_id: runId, result: loaded };
  }

  /**
   * A completed result with the stored texts of its `main_stuff` loaded, as the result readers
   * hand it back by default (`loadStoredTexts`); only `main_stuff` changes in the result handed
   * back. A read that carried the concepts is walked by them at once, which costs no request when
   * nothing is stored. A read whose `selection` left them out reads the working memory and the
   * forms again by the run's id only when `main_stuff` holds a value shaped like a stored text's
   * reference ({@link mayHoldStoredTexts}), so a narrowed read of images and documents stays one
   * request.
   */
  private async withStoredTextsLoaded(
    result: RunResults,
    selection: readonly RunResultArtifact[] | undefined,
    signal: AbortSignal | undefined,
  ): Promise<RunResults> {
    if (result.main_stuff == null) return result;
    // A concept artifact handed back by reference, from a read that did not follow its links,
    // says nothing until fetched: read like one the selection left out, only when worth it.
    const linkedConcepts = holdsArtifactLinks(result, CONCEPT_ARTIFACTS);
    if (
      (!carriesConceptArtifacts(selection) || linkedConcepts) &&
      !mayHoldStoredTexts(result.main_stuff)
    ) {
      return result;
    }
    // The loader fetches a linked concept artifact for the load alone: the result keeps its links.
    const source = await withConceptArtifacts(this, result, selection, signal);
    const loaded = await loadStoredTextsImpl(this, { ...result, ...source } as RunResults, {
      signal,
    });
    return loaded.main_stuff === result.main_stuff
      ? result
      : { ...result, main_stuff: loaded.main_stuff };
  }

  /**
   * Poll an already-started run (by id) until it reaches a terminal state. With `onProgress`,
   * each poll that finds the run still running also reads `getRunProgress` and hands the callback
   * every snapshot fresher than the last it delivered; a failed progress read never fails the wait
   * (see `WaitForResultOptions.onProgress`). `timeoutMs` bounds the whole wait, the load of the
   * completed result's stored texts included: a run that completed but whose texts did not load
   * in the time left throws `RunTimeoutError` saying so.
   */
  async waitForResult(runId: string, options?: WaitForResultOptions): Promise<RunResults> {
    const selection = options?.artifacts;
    const follows = options?.followArtifactLinks !== false;
    const loads = options?.loadStoredTexts !== false && selectionIncludesMainStuff(selection);
    return pollUntilResult(
      (id, opts) => this.getRunResult(id, opts),
      runId,
      options,
      (id, opts) => this.getRunProgress(id, opts),
      !follows && !loads
        ? undefined
        : async (result, opts) => {
            let current = result;
            if (follows && loads) {
              // What the load reads first, and only that: a load that finds the concepts missing
              // polls again, so nothing else is fetched before it has passed.
              current = await followArtifactLinksImpl(this, current, {
                artifacts: LOAD_ARTIFACTS,
                signal: opts.signal,
              });
            }
            if (loads) current = await this.withStoredTextsLoaded(current, selection, opts.signal);
            return follows
              ? followArtifactLinksImpl(this, current, { signal: opts.signal })
              : current;
          },
    );
  }

  /**
   * What the configured server is, read from the `GET /v1/version` handshake: the Pipelex Hosted
   * API (`implementation` `pipelex-hosted`), a bare `pipelex-api` runner, or another runner. The
   * rule, the one the Python SDK follows: only a readable handshake is kept, for the client's
   * lifetime. An answer that is not a usable version — a non-2xx status, a body that is not JSON,
   * not UTF-8 or no version, or one that arrived and could not be decoded (`isUndecodableBody`) —
   * reads as `other` for this call alone, not confirmed hosted, and the next call asks again.
   *
   * `signal` stops the handshake: its abort is thrown as is and nothing is kept.
   *
   * @throws {ApiUnreachableError} The handshake got no answer. Nothing is kept, so the next call
   *   asks again, and no run is sent to a host that did not answer: sending it would wait a second
   *   time for the same silence.
   */
  private async readRunTarget(signal?: AbortSignal): Promise<RunTarget> {
    if (this.runTarget !== undefined) return this.runTarget;
    let info: VersionInfo;
    try {
      const askedAt = Date.now();
      info = await this.requestVersion(signal);
      this.versionCache = { info, askedAt };
    } catch (error) {
      // The caller's abort is no answer: it propagates, and nothing is kept.
      if (signal?.aborted === true) throw signal.reason;
      // No answer at all propagates. Every other failure here is an answer that is no usable
      // version: not confirmed hosted, and not kept.
      if (error instanceof ApiUnreachableError) throw error;
      return "other";
    }
    const impl = info.implementation;
    this.runTarget =
      impl === HOSTED_IMPLEMENTATION
        ? "hosted"
        : impl === BARE_RUNNER_IMPLEMENTATION
          ? "bare_runner"
          : "other";
    return this.runTarget;
  }

  /**
   * Start a run and wait for its result.
   *
   * - **Hosted** (the `/v1/version` handshake names `pipelex-hosted`): durable start + poll, the
   *   path that survives the gateway's ~30s synchronous ceiling, and never the blocking execute: a
   *   start the hosted API refuses, a `404` included, is thrown as it is.
   * - **Bare runner** (`pipelex-api`): the blocking `POST /v1/execute`, which
   *   has no gateway cap off-platform and returns the native `pipe_output`.
   * - **Any other target**, a runner naming another implementation or none, or a handshake that
   *   answered no usable version: the durable start first, and the blocking execute when the start
   *   is declined before any run exists, with a missing-route `404` or a `501`
   *   `runtime.unsupported` naming `asynchronous execution`. The client remembers a missing route,
   *   so its later calls go straight to the blocking execute; it does not remember the `501`, since
   *   an open runner resolves its orchestration per request, so each later call tries the start again.
   *
   * `pollOptions` are the wait's options, plus `onStarted`, called once with the
   * start acknowledgement as soon as the durable run exists, so the caller holds
   * the run's id while it waits; never on the blocking path, which has none to
   * give; and `onStarting`, called right before each request that may create a
   * run, so the caller knows until then that none exists (see
   * `StartAndWaitForResultOptions`).
   *
   * `pollOptions.signal` also stops everything before the run is created: the version handshake,
   * the listing of a `directory`, and the reads, the blob route and the uploads of a tree sent by
   * hash, each of them stopped in flight. It is read again right before the start and before the
   * blocking execute, so a caller that aborts before then gets its abort and no run is created.
   * Once one of them is sent, the abort stops only the wait.
   *
   * The method's tree is prepared once, before the start: when a runner turns out to lack the
   * durable routes, the blocking execute sends the same `files` map, its blobs already uploaded,
   * rather than listing, reading and hashing the tree again.
   *
   * An error from the start, or from the blocking execute, says whether that request may still
   * have started a run whose id never reached the caller: its problem's `retry` is then
   * `outcome_unknown`, since calling this method again could pay for the run twice, unless it is
   * made with the same `idempotencyKey`: look the run up in the run history first. An error from
   * the wait, once `onStarted` has named the run, started nothing, and its problem is about that
   * run: `client.follow_failed` for a wait that ran out of time, whose step is to read the run
   * again with `waitForResult`, or `run.failed` for a run that ended without success, never a
   * reason to call this method again.
   *
   * `options.idempotencyKey` rides the durable start, so a call that failed while its start may
   * have created a run can be made again with the same options and the same key: the hosted API
   * answers the start with the run the first call started, and the wait follows it. The blocking
   * execute carries no key, on a bare runner and on the fallback after a declined start alike: a
   * runner serving it has no idempotency to honour it, so a call that failed there may have run the
   * method, and calling again runs it again. A malformed key is refused before the version handshake.
   */
  async startAndWaitForResult(
    options: PipelexStartOptions,
    pollOptions?: StartAndWaitForResultOptions,
  ): Promise<RunResults & WithheldFiles> {
    // Before the run starts: a refusal after it would carry no run id to re-poll by.
    assertWaitOptions(pollOptions);
    // Before the handshake too: a key or an argument the start would refuse is the caller's to fix,
    // whatever runs.
    idempotencyKeyOf(options);
    this.runParts("start", options);
    const { onStarted, onStarting, ...waitOptions } = pollOptions ?? {};
    const signal = waitOptions.signal;
    const target = await this.readRunTarget(signal);
    // The handshake may have outlasted the caller's patience: an abort that landed during it
    // creates no run.
    throwIfAborted(signal);
    // The tree's bytes are held by `beginRun` alone, so they are let go before the wait, which can
    // last as long as the run.
    const begun = await this.beginRun(options, target, waitOptions, onStarting);
    if (begun.ack === undefined) return begun.results;
    const { ack } = begun;
    return namingWithheld(withheldFilesOf(ack), async () => {
      onStarted?.(ack);
      return this.waitForResult(ack.pipeline_run_id, waitOptions);
    });
  }

  /**
   * `startAndWaitForResult` up to its wait: the tree prepared, then the run started, answering its
   * acknowledgement, or, on a runner without the durable routes, executed blocking, answering its
   * results. Either names the files of the tree that stayed home, and so does an error.
   */
  private async beginRun(
    options: PipelexStartOptions,
    target: RunTarget,
    waitOptions: WaitForResultOptions,
    onStarting: (() => void) | undefined,
  ): Promise<BegunRun> {
    const { signal, loadStoredTexts } = waitOptions;
    const durable = target === "hosted" || (target === "other" && !this.durableStartDeclined);
    const sending = await this.prepareRunTree(durable ? "start" : "execute", options, signal);
    return namingWithheld(withheldOf(sending.source), async (): Promise<BegunRun> => {
      throwIfAborted(signal);
      onStarting?.();
      if (!durable) {
        const caller = this.durableStartDeclined ? "fallback" : "bare_runner";
        return {
          results: await this.executeBlocking(options, signal, sending, loadStoredTexts, caller),
        };
      }
      // A runner that is not confirmed hosted may lack the durable routes: `implementation` is an
      // extension field, so a compliant runner may omit it. Such a runner declines the start BEFORE
      // any run is created, with a missing-route 404 (`RunLifecycleUnavailableError`) or a 501
      // naming `asynchronous execution`, so falling back to the blocking path cannot double-run.
      // Only the 404 is remembered, so later calls skip the durable attempt: the route itself is
      // absent. The 501 is not, since an open runner resolves its orchestration per request, so it
      // can decline one start and take the next. A confirmed hosted target never falls back: its
      // refusal is thrown as it is.
      try {
        return { ack: await this.startRun(options, signal, sending) };
      } catch (err) {
        if (target === "hosted") throw err;
        const routeMissing = err instanceof RunLifecycleUnavailableError;
        if (!routeMissing && !declinesCapability(err, ASYNCHRONOUS_EXECUTION_CAPABILITY)) throw err;
        if (routeMissing) this.durableStartDeclined = true;
      }
      throwIfAborted(signal);
      onStarting?.();
      return {
        results: await this.executeBlocking(options, signal, sending, loadStoredTexts, "fallback"),
      };
    });
  }

  /**
   * A run's tree prepared once for `startAndWaitForResult`, under `call`'s refusals: the run's
   * arguments checked, the tree listed or read, and its `files` prepared, uploads included, under
   * `signal`, a `files` map given as a tree is (`prepareFilesMap`). No tree needs no preparation.
   */
  private async prepareRunTree(
    call: "execute" | "start",
    options: PipelexStartOptions,
    signal: AbortSignal | undefined,
  ): Promise<PreparedRunTree> {
    const parts = this.runParts(call, options);
    const source = await this.treeToSend(call, parts.forms, REQUEST_SENDING, signal);
    if (source === undefined) return { source, initial: undefined };
    return namingWithheld(withheldOf(source), async () => {
      const read = new Map<string, Uint8Array>();
      const prepared = await this.preparedFilesOf(source, call, REQUEST_SENDING, { signal }, read);
      return { source, initial: { prepared, read } };
    });
  }

  // ── Pipelex product surface (hosted management routes) ─────────────────
  //
  // The hosted catalog/account routes the Pipelex Studio drives. Every one rides the
  // same `{base}/v1/*` surface, `Authorization: Bearer`, org-from-JWT contract
  // as the protocol routes, and maps a non-2xx `problem+json` to a typed
  // `ApiResponseError` (branch on its problem's `code`, not the status).

  /** The authenticated user's profile — `GET /v1/me`. */
  async getMe(): Promise<UserProfile> {
    return this.requestProduct("GET", "me");
  }

  /**
   * One page of the org's method catalog, newest first — `GET /v1/methods`.
   *
   * **This returns a page, not an array.** It used to be
   * `Promise<MethodData[]>` — the whole catalog, every method carrying its full
   * `.mthds` bundle. That response hit DynamoDB's 1 MB page cap at a couple
   * hundred methods and came back TRUNCATED, with no error and no flag, so
   * methods simply disappeared from the UI. Code that rendered that array
   * directly should now either read `page.items` (accepting the first page) or
   * follow the cursor — `iterateMethods` does the latter for you.
   *
   * Rows are `MethodSummary`: no `mthds`, no `python`, no `updated_at`. Reach
   * for `getMethod(id)` when you need a method's source.
   *
   * `q` is applied server-side over the whole catalog, not over the page, and so are
   * `published` (`true` for the methods with a published version, `false` for those never
   * published) and `createdBy` (`"me"` for the caller's own methods, or a member's user id, sent
   * as `created_by`); the three combine. Each row carries the method's publish state
   * (`latest_version`, `latest_published`, `draft_digest`) and who created it
   * (`created_by_user_id`). The filters run after the index read, so a page can come back empty
   * and still carry a `nextCursor`: keep following it until it is `null`.
   */
  async listMethods(query: ListMethodsQuery = {}): Promise<MethodPage> {
    const search = productQuery({
      q: query.q,
      published: query.published,
      created_by: query.createdBy,
      limit: query.limit,
      cursor: query.cursor,
    });
    return this.requestPage<MethodSummary>(`methods${search}`);
  }

  /**
   * Every method in the catalog, streamed — follows the cursor for you.
   *
   * ```ts
   * for await (const method of client.iterateMethods()) {
   *   if (isTheOne(method)) break;   // stop whenever you like
   * }
   * ```
   *
   * **Prefer `listMethods`** for anything user-facing: this is O(catalog) by
   * construction and makes as many round trips as the data demands.
   *
   * An iterator rather than a `listAllMethods(): Promise<MethodSummary[]>`, for
   * the same reason `iterateRuns` is one: an all-at-once helper needs a page cap
   * so a misbehaving server cannot spin it forever, and a cap means it returns a
   * TRUNCATED list with no error — precisely the bug paging was introduced to
   * remove. If you truly want an array, `Array.fromAsync` makes that your
   * explicit choice.
   *
   * Takes the query `listMethods` takes, the cursor aside, and sends it with every page.
   *
   * It keeps going **through an empty page that carries a cursor**: under `q`, `published` or
   * `createdBy` such a page means "nothing matched in the slice just read", not "done". It stops
   * on a `null` cursor or on a cursor the server failed to advance, and throws
   * `PagingNotTerminatingError` past a page ceiling no real catalog reaches.
   */
  async *iterateMethods(
    query: Omit<ListMethodsQuery, "cursor"> = {},
  ): AsyncGenerator<MethodSummary, void, undefined> {
    yield* followCursor("listMethods", (cursor) => this.listMethods({ ...query, cursor }));
  }

  /**
   * One page of the template catalog — `GET /v1/method-templates`: the public methods of the
   * organization the deployment names as its templates organization, the same for every caller.
   *
   * The templates the ordering lists lead, in its order, and every other template follows by name.
   * `ordering` names the ordering to serve, such as `default` or an arm of a test; an absent,
   * unknown or malformed name serves `default`, and the page's `ordering` names the one served,
   * `null` when there is none. `category` keeps one category's templates, by slug, in the same
   * order; an unknown slug keeps none. Whatever the filter, the page's `categories` names, with its
   * labels, every category at least one template shows, in the catalog's order, so no tab drawn
   * from it is ever empty; `listMethodCategories` reads the whole list.
   *
   * Each `MethodTemplate` carries the method's id and name, its latest published version's number,
   * description and categories, its organization's display name and each thumbnail with its size
   * and a link to its bytes valid for about fifteen minutes. A template reads, runs and copies by
   * its `method_id`, as another organization's public method does (`getMethod`, `copyMethod`).
   *
   * Pass the page's `nextCursor` back as `cursor` with the same `ordering` and `category`, which the
   * cursor does not hold; `null` is the last page. `iterateMethodTemplates` follows it for you.
   *
   * Throws `ApiResponseError`: `403` `pipelex.org.required` without an active organization, `422`
   * `request.invalid` for a `limit` outside 1 to 200 or a cursor of another listing, `422`
   * `request.malformed` for a cursor that does not decode, `500` `runtime.misconfigured` when the
   * templates organization the deployment names has no record or a link cannot be signed, and
   * `503` `runtime.unavailable`, safe to retry. A page whose `items` or `categories` is not an
   * array, whose `next_cursor` or `ordering` is neither a string nor `null`, a template lacking a
   * member a card is drawn from (a string `method_id`, `name` and `organization_name`, a
   * `description` that is a string or `null`, a positive integer `latest_version`, an array of
   * string `categories`, and `thumbnails` each with a string `path`, `media_type`, `sha256`, `url`
   * and `expires_at` and a positive integer `width` and `height`), and a category without a string
   * `slug` and `label` or whose `labels` is not an object of strings are an answer the SDK cannot
   * read, thrown as an `ApiResponseError` too, its links redacted.
   */
  async listMethodTemplates(query: ListMethodTemplatesQuery = {}): Promise<MethodTemplatePage> {
    const search = productQuery({
      ordering: query.ordering,
      category: query.category,
      limit: query.limit,
      cursor: query.cursor,
    });
    const endpoint = `method-templates${search}`;
    const res = withLinks(await this.requestProductAnswer("GET", endpoint, undefined));
    const page = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const { items, next_cursor: nextCursor, ordering, categories } = page;
    let fault: string | null = null;
    if (!Array.isArray(items)) fault = "`items` is not an array";
    else if (nextCursor !== null && typeof nextCursor !== "string") {
      fault = "`next_cursor` is neither a string nor null";
    } else if (ordering !== null && typeof ordering !== "string") {
      fault = "`ordering` is neither a string nor null";
    } else if (!Array.isArray(categories)) fault = "`categories` is not an array";
    else fault = methodTemplatesFault(items) ?? methodCategoriesFault(categories);
    if (fault !== null) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a page of templates whose ${fault}`,
      );
    }
    return {
      items: items as MethodTemplate[],
      nextCursor: nextCursor as string | null,
      ordering: ordering as string | null,
      categories: categories as MethodTemplatePage["categories"],
    };
  }

  /**
   * Every template of the catalog, in the order served — follows `listMethodTemplates`'s cursor
   * for you, with the same `ordering` and `category` on every page. It stops on a `null` cursor or
   * on a cursor the server failed to advance, and throws `PagingNotTerminatingError` past a page
   * ceiling no real catalog reaches. The ordering served and the categories are on each page, so
   * read one page with `listMethodTemplates` when you need them.
   */
  async *iterateMethodTemplates(
    query: Omit<ListMethodTemplatesQuery, "cursor"> = {},
  ): AsyncGenerator<MethodTemplate, void, undefined> {
    yield* followCursor("listMethodTemplates", (cursor) =>
      this.listMethodTemplates({ ...query, cursor }),
    );
  }

  /**
   * The catalog's whole list of categories — `GET /v1/method-categories`: every category an admin
   * of the platform put on it, in the catalog's order, whether or not a template shows it, the same
   * for every caller. Each `MethodCategory` carries its `slug`, the one a manifest declares, its
   * English `label`, and its `labels` by language tag, which may lack a language the platform
   * added after the category was stored; show `labels[locale] ?? label`.
   *
   * A template shows under the categories its manifest declares that are on this list, so this is
   * the list a method's categories are picked from. `listMethodTemplates` names, on every page, only
   * the categories some template shows, for the tabs a client draws.
   *
   * Throws `ApiResponseError`: `403` `pipelex.org.required` without an active organization, and
   * `503` `runtime.unavailable`, safe to retry. An answer whose `categories` is not an array, or
   * holds a category without a string `slug` and `label` or whose `labels` is not an object of
   * strings, is an answer the SDK cannot read, thrown as an `ApiResponseError` too.
   */
  async listMethodCategories(): Promise<MethodCategoryList> {
    const endpoint = "method-categories";
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const list = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const { categories } = list;
    const fault = Array.isArray(categories)
      ? methodCategoriesFault(categories)
      : "`categories` is not an array";
    if (fault !== null) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a list of categories whose ${fault}`,
      );
    }
    return list as unknown as MethodCategoryList;
  }

  /**
   * Read one method with its files — `GET /v1/methods/{id}`. One of the caller's organization's
   * methods answers a `MethodDetail`: its identity, its draft
   * (`files`, `input_data`) with the draft's token (`updated_at`) and digest (`draft_digest`),
   * and its latest published version's summary (`latest_version`, `latest_published`), whatever
   * the publish state. A method never published reads with both `null`, never as an error.
   * `files` lists the draft's tree in tree path order, each file with its SHA-256, its size and a
   * link to its bytes valid for about fifteen minutes, and is empty for an empty draft;
   * `writeMethodTree` brings the tree to disk. An integer past `Number.MAX_SAFE_INTEGER` in
   * `input_data` or `pipe_output` is a `bigint` holding its exact digits, which `writeDraft` and a
   * run send back unchanged and `JSON.stringify` throws on: use `stringifyExactJson`.
   *
   * **Another organization's public method reads too, in a narrower shape**, a
   * `PublicMethodDetail`: its latest published version, that version's description, categories
   * and files, and nothing of its draft or of the owner's people, so no `updated_at` to write or
   * publish with. Narrow the answer with `"updated_at" in method` before reading the draft.
   *
   * Takes a bare catalog id: the method routes address the method itself, never a version of
   * it. A caller holding `mt_…@3` strips the suffix with `parseMethodSelector` and reads that
   * version with `getMethodVersion`. Every method route throws `RequestArgumentError` for a
   * suffixed id, before any request, rather than read back the `404` the platform would answer,
   * and for an id that is empty, `.` or `..`, which the URL would resolve into another route's
   * path.
   *
   * Throws `ApiResponseError`: `404` `pipelex.catalog.not_found` for an unknown method, for
   * another organization's internal one, and for a public one made internal again or being
   * erased; `409` `pipelex.catalog.being_deleted` while the erasure of the caller's own method
   * runs; and a `500` `runtime.unexpected` for a method whose tree the platform holds no record
   * of. An answer whose `files` is not a listing is an answer the SDK cannot read, thrown as an
   * `ApiResponseError` too, its links redacted, and so is one that lacks `updated_at` while it
   * carries a member only the owner's read has (`draft_digest`, `created_by_user_id`,
   * `input_data`, `pipe_output`, `copied_from`, `deletion_state`), which would otherwise pass for
   * another organization's public method, and a public read without an integer `latest_version`
   * and a `latest_published` object.
   */
  async getMethod(methodId: string): Promise<MethodDetail | PublicMethodDetail> {
    const endpoint = methodPath(methodId, "getMethod");
    const res = withLinks(await this.requestProductAnswer("GET", endpoint, undefined));
    const method = this.readSavedTree<MethodDetail | PublicMethodDetail>(
      "GET",
      endpoint,
      res,
      "a stored method",
    );
    const fault = methodReadFault(method as unknown as Record<string, unknown>);
    if (fault !== null) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a stored method ${fault}`,
      );
    }
    return method;
  }

  /**
   * Create a method — `POST /v1/methods`. The new method holds its tree as its draft and has no
   * published version, so its bare id answers `409` `pipelex.catalog.not_published` on the run and
   * tooling routes until its first `publishMethod`; its draft runs as `mt_…@draft` at once.
   *
   * The tree is `files`, sent as given, its inline entries by hash past 256 KiB
   * (`prepareFilesMap`), or `tree` or `contents`, which the client sends inline
   * when its inline map weighs 256 KiB or less, or when the platform keeps no blob store, and
   * otherwise every file by hash, after asking `POST /v1/blobs/missing` which files the
   * organization lacks and uploading those: a file uploaded once is never uploaded again. With
   * none of the three, the draft is empty (see `docs/method-trees.md`).
   *
   * Throws `RequestArgumentError` for two forms of the tree, or `contents` holding no file, before
   * any request; `MethodFileTransferError` when a file the organization lacks could not be
   * uploaded, and nothing is saved. Throws `ApiResponseError`: `422` `method.package_invalid` for
   * a map the standard refuses, naming the path in its `params`, and for a tree past one of the
   * deployment's limits, its `params` carrying `reason` `too_large` and the integer `limit`;
   * `422` `request.invalid` for a hash stated at another size than the one held; `422`
   * `request.blobs_missing` for a hash entry whose bytes the organization does not hold; `413`
   * `request.too_large` for a method that would leave no room for a publish.
   */
  async createMethod(
    input: MethodWriteInput,
    options: MethodSaveOptions = {},
  ): Promise<MethodData & WithheldFiles> {
    const { signal } = options;
    const source = await this.treeToSend("createMethod", input, SAVE_SENDING, signal);
    return this.saveMethodTree("POST", "methods", "createMethod", source, signal, (files) => {
      const body: Record<string, unknown> = { name: input.name };
      if (files != null) body.files = files;
      if (input.input_data !== undefined) body.input_data = input.input_data;
      return body;
    });
  }

  /**
   * Replace a method's draft — `PUT /v1/methods/{id}/draft` — and return the method with the
   * draft's new token (`updated_at`) and digest (`draft_digest`).
   *
   * The draft is never validated on write, and writing it changes nothing for the callers of
   * the method's bare id, who run the latest published version until the next `publishMethod`.
   * The write replaces the draft's whole tree, given in exactly one form: `files`, sent as
   * `createMethod` sends it, `files: null` emptying the draft, or `tree` or `contents`, sent inline or by hash as
   * `createMethod` sends them. `input_data` is three-way (see `MethodDraftInput`). With
   * `expected_updated_at`, the write is a compare-and-swap on the draft token: a draft that
   * moved since is refused with a `409` whose `code` is `pipelex.catalog.update_conflict`, and nothing is
   * written. Without it, last writer wins.
   *
   * A file of a `directory`, `contents` or `tree` that looks like a secret is left out of what is
   * sent, so the draft written no longer holds it, even if the draft before did; the answer's
   * `withheldFiles` names it.
   *
   * Takes a bare catalog id, as `getMethod` does. Throws `RequestArgumentError` for a draft that
   * gives its tree in no form or in two, or `contents` holding no file, before any request;
   * `MethodFileTransferError` when a file the organization lacks could not be uploaded. Throws
   * `ApiResponseError`: `404` `pipelex.catalog.not_found` for an unknown or foreign-org method,
   * `409` `pipelex.catalog.being_deleted` while its erasure runs, the `422` refusals of a tree
   * `createMethod` lists, `413` `request.too_large` for a draft that would grow the method past the
   * room a publish needs, `403` for a read-only key, and a `503` that wrote nothing, safe to retry,
   * when the method kept changing under the write.
   */
  async writeDraft(
    methodId: string,
    input: MethodDraftInput,
    options: MethodSaveOptions = {},
  ): Promise<MethodData & WithheldFiles> {
    const { signal } = options;
    const endpoint = `${methodPath(methodId, "writeDraft")}/draft`;
    if (treeFormsGiven(input).length === 0) {
      throw new RequestArgumentError(
        "writeDraft() replaces the draft's whole tree: give it as directory, contents, tree or " +
          "files (files: null empties the draft).",
        { problem: argumentInvalidProblem("files", "missing") },
      );
    }
    const source = await this.treeToSend("writeDraft", input, SAVE_SENDING, signal);
    return this.saveMethodTree("PUT", endpoint, "writeDraft", source, signal, (files) => {
      const body: Record<string, unknown> = { files: files ?? null };
      if (input.input_data !== undefined) body.input_data = input.input_data;
      if (input.expected_updated_at !== undefined) {
        body.expected_updated_at = input.expected_updated_at;
      }
      return body;
    });
  }

  /**
   * Send a save carrying a method's tree (`createMethod`, `writeDraft`) through the path every
   * request sends a tree by (`postMethodRequest`), its body built by `bodyOf` from the `files`
   * prepared, under `saveTimeoutMs`, and read the stored method it answers as
   * `readMethodData` reads it. `signal` is read before each step of the tree's preparation and
   * reaches the save itself, so an abort stops the handshake, the blob route, an upload or the save
   * under way and is thrown as is.
   */
  private async saveMethodTree(
    method: HttpMethod,
    endpoint: string,
    call: string,
    source: TreeToSend,
    signal: AbortSignal | undefined,
    bodyOf: (files: MethodFiles | null | undefined) => Record<string, unknown>,
  ): Promise<MethodData & WithheldFiles> {
    return namingWithheld(withheldOf(source), async () => {
      const res = await this.postMethodRequest(source, call, SAVE_SENDING, { signal }, (files) =>
        this.requestRaw(method, this.url(endpoint), {
          body: bodyOf(files),
          timeoutMs: this.saveTimeoutMs(files),
          signal,
        }),
      );
      if (res.status < 200 || res.status >= 300) {
        this.throwApiResponseError(method, endpoint, res);
      }
      return this.readMethodData(method, endpoint, res);
    });
  }

  /**
   * The time limit of a save carrying `files`: the client's request ceiling, as for a `start`
   * carrying its method, since a tree sent inline to a deployment with no blob store weighs up to
   * its `max_inline_bytes`, a `files` map whatever it weighs, and the whole upload is
   * charged against the limit; the poll timeout for a save sending no tree.
   */
  private saveTimeoutMs(files: MethodFiles | null | undefined): number {
    return files != null && Object.keys(files).length > 0
      ? this.requestTimeoutMs
      : POLL_REQUEST_TIMEOUT_MS;
  }

  /**
   * The limits the deployment holds a method's tree to — `GET /v1/version`, read from
   * `limits.method_tree` of the public handshake — in the shape the `mthds` package's
   * `listMethodTree` takes as its `limits` option, so a tree the platform would refuse is refused
   * while it is listed, before any file is hashed. A `directory` given to any route is listed under
   * them already; they serve a caller listing a tree of its own:
   *
   * ```ts
   * import { listMethodTree } from "mthds";
   * const tree = await listMethodTree("methods/receipts", { limits: await client.methodTreeLimits() });
   * await client.createMethod({ name: "Receipts", tree });
   * ```
   *
   * A limit the server does not announce is absent, so a bare runner, which announces none,
   * yields no limit, and none is ever assumed. A value that is not a positive integer is left out
   * rather than trusted. The inline limit, `max_inline_bytes`, is no listing limit: the client
   * applies it itself when it chooses how a tree travels.
   */
  async methodTreeLimits(): Promise<MethodTreeLimits> {
    return listerLimitsOf(announcedTreeLimits(await this.cachedVersion()));
  }

  /**
   * The version handshake, asked once per `HANDSHAKE_TTL_MS`: an answer is kept that long (see
   * `versionCache`), and a failure is thrown and not kept, so the next call asks again. `signal`
   * stops the ask, its abort thrown as is.
   */
  private async cachedVersion(signal?: AbortSignal): Promise<VersionInfo> {
    const cached = this.versionCache;
    if (cached !== undefined && Date.now() - cached.askedAt < HANDSHAKE_TTL_MS) return cached.info;
    const askedAt = Date.now();
    const info = await this.requestVersion(signal);
    this.versionCache = { info, askedAt };
    return info;
  }

  /** Drop the kept handshake, which a refusal has shown to be stale. */
  private forgetHandshake(): void {
    this.versionCache = undefined;
  }

  /**
   * Write a saved method's tree to disk: each file of a listing `getMethod` or `getMethodVersion`
   * served, at its tree path under `options.destination`. **Node only.**
   *
   * Each file is downloaded through its link, at most eight at a time, with no credential of this
   * client, and checked against the listing: its size and its SHA-256 must be the ones listed, so
   * what lands on disk is the tree the method's digest names. The files are written into a fresh
   * hidden directory beside the destination, which takes its name only once every file is
   * written: an interrupted or failed write never leaves a partial tree under that name. The
   * destination must not exist, or be an empty directory; one holding anything is refused rather
   * than written into or replaced. An empty listing writes an empty directory.
   *
   * The links expire about fifteen minutes after the read that served them: write the tree soon
   * after reading the method, and read it again for fresh links when a download is refused.
   *
   * Throws `RequestArgumentError` before any download when it runs outside Node, when the
   * destination exists and is not an empty directory, or when the listing holds a path that is not
   * a tree path, the same path twice, or paths that collide once case-folded or where one names a
   * directory of another;
   * `MethodFileTransferError` when a file could not be downloaded, or its bytes are not the file
   * listed, and nothing is left under the destination.
   */
  async writeMethodTree(
    files: readonly SavedMethodFile[],
    options: { destination: string },
  ): Promise<void> {
    await writeMethodTreeTo(files, options.destination, { timeoutMs: this.requestTimeoutMs });
  }

  /**
   * The method's tree a call was given, made ready to prepare: a `directory` listed, `contents`
   * turned into a tree, a `tree` checked, `files` kept as given; `undefined` when the input gives
   * none. Two forms are refused with `RequestArgumentError` before any request, naming `call`, and
   * so are a `directory` that is not a string, a `directory` where the Node host cannot be had
   * (outside Node, or in a toolchain that cannot load it), and a `tree` that is not a listed tree. A
   * `directory` is listed by the `mthds` package's lister under the limits the deployment
   * announces, so a tree past one is refused while it is listed, before any file is hashed; the
   * handshake that announces them is asked under `signal`. It is listed once per call: a request
   * sent again sends the tree this listing read.
   *
   * Every tree but a `files` map is held to the secret guard here, whatever call sends it
   * (`screenTree`): a file that looks like a secret is left out and listed as `withheld`, which the
   * call names to its caller (`namingWithheld`), and a bundle or the root manifest that looks like
   * one is refused with `SecretFileRefusedError`.
   */
  private async treeToSend(
    call: string,
    input: MethodTreeForms,
    sending: TreeSending,
    signal?: AbortSignal,
  ): Promise<TreeToSend> {
    const given = treeFormsGiven(input);
    if (given.length > 1) {
      throw new RequestArgumentError(
        `${call}() takes the method's tree in one form, directory, contents, tree or files; got ` +
          `${given.join(" and ")}.`,
        { problem: argumentInvalidProblem("files", "mutually_exclusive") },
      );
    }
    if (given[0] === "directory") {
      const directory: unknown = input.directory;
      if (typeof directory !== "string") throw directoryRefusal(call);
      // A request aborted already rejects with the caller's reason, whatever the runtime. Then,
      // where the Node host cannot be had, the directory is refused before the handshake, so a
      // failed or refused handshake cannot hide that refusal.
      throwIfAborted(signal);
      await treeListerFor(directory, call);
      throwIfAborted(signal);
      const limits = listerLimitsOf(announcedTreeLimits(await this.cachedVersion(signal)));
      throwIfAborted(signal);
      const tree = await listDirectoryTree(directory, limits, call);
      return this.screenedTree(call, "directory", tree, sending, signal);
    }
    if (input.tree != null) {
      const tree = checkedTreeSource(call, input.tree);
      return this.screenedTree(call, "tree", tree, sending, signal);
    }
    if (input.contents != null) {
      const tree = await contentsTreeSource(input.contents, call, sending);
      return this.screenedTree(call, "contents", tree, sending, signal);
    }
    return input.files === undefined ? undefined : { files: input.files };
  }

  /** `tree`, given to `call` as its `form`, without the files that look like secrets (`treeToSend`). */
  private async screenedTree(
    call: string,
    form: "directory" | "contents" | "tree",
    tree: MethodTreeSource,
    sending: TreeSending,
    signal: AbortSignal | undefined,
  ): Promise<TreeToSend> {
    const screened = await screenTree(tree, signal);
    if (screened.refused) throw secretRefusal(call, form, sending, screened);
    return { tree: screened.tree, withheld: screened.withheld };
  }

  /**
   * Post a request carrying a method's tree, by `mthds`'s `MthdsApiClient` rule: prepare the
   * tree's `files` (`preparedFilesOf`), hand them to `post`, which builds the body and sends it, and
   * answer the two refusals that call for sending the same request once more, as `mthds` does.
   *
   * - A `422` coded `request.blobs_missing` whose `missing_blobs` the tree sent by hash holds, such
   *   as a blob dropped since the check: the blob route is asked again for those, they are
   *   uploaded, and the request is sent once more (`postWithBlobRetry`).
   * - A `422` refusing a tree the client prepared as past one of the receiver's limits
   *   (`isMethodTreeTooLarge`): the handshake that announced the limits may be stale, so it is
   *   forgotten, and the tree prepared again on a fresh one and sent once more. A `files` map is
   *   held to 256 KiB alone, never to an announced limit, so it is never sent again; nor is a
   *   request whose `options.retryTooLarge` is `false`, a start under an idempotency key, which
   *   the platform binds to the refusal it stores.
   *
   * A `422` created nothing, so the request sent again is no repeat of one whose outcome is
   * unknown. `initial`, when given, is the tree already prepared for the first send, with the
   * bytes it read, so a caller sending one tree on two routes prepares it once. `options.signal`
   * is read before each step of the preparation and before each send. Answers the last answer
   * whole, its status unread, with the `files` it carried.
   */
  private async postMethodRequest(
    source: TreeToSend,
    call: string,
    sending: TreeSending,
    options: TreeSendOptions & { readonly retryTooLarge?: boolean },
    post: (files: MethodFiles | null | undefined) => Promise<RawResponse>,
    initial?: PreparedTreeSend,
  ): Promise<RawResponse> {
    const read = initial?.read ?? new Map<string, Uint8Array>();
    let ready = initial?.prepared;
    const send = async (): Promise<RawResponse> => {
      const prepared = ready ?? (await this.preparedFilesOf(source, call, sending, options, read));
      ready = undefined;
      throwIfAborted(options.signal);
      return this.postWithBlobRetry(prepared, read, post, sending, options);
    };
    const res = await send();
    if (
      source === undefined ||
      !("tree" in source) ||
      options.retryTooLarge === false ||
      !isMethodTreeTooLarge(res.status, res.body)
    ) {
      return res;
    }
    this.forgetHandshake();
    return send();
  }

  /**
   * Send a request whose tree may have travelled by hash. When it did and the receiver answers a
   * `422` coded `request.blobs_missing` whose `missing_blobs` the tree holds, the client asks the
   * blob route where to upload them, uploads them and sends the same request once more, which the
   * refusal left uncreated; any other answer, or a list naming a blob the tree does not hold, is
   * answered as it came.
   */
  private async postWithBlobRetry(
    prepared: PreparedFiles,
    read: Map<string, Uint8Array>,
    post: (files: MethodFiles | null | undefined) => Promise<RawResponse>,
    sending: TreeSending,
    options: TreeSendOptions,
  ): Promise<RawResponse> {
    const res = await post(prepared.files);
    const tree = prepared.byHashTree;
    if (tree === undefined) return res;
    const missing = missingBlobsOf(res.status, res.body);
    if (missing === undefined || missing.length === 0) return res;
    const byBlob = fileByBlob(tree);
    const files = missing.map((sha256) => byBlob.get(sha256));
    if (files.some((file) => file === undefined)) return res;
    throwIfAborted(options.signal);
    const asked = await this.findMissingBlobs(
      { blobs: files.map((file) => ({ sha256: file!.sha256, size: file!.size })) },
      options.readScope,
      options.signal,
    );
    await this.uploadMissing(tree, asked, read, sending, options.signal);
    throwIfAborted(options.signal);
    return post(prepared.files);
  }

  /**
   * The `files` a request or a save sends for `source`: a `files` map prepared (`prepareMap`), a
   * tree prepared (`prepareTree`), or none. A `files: null`, which empties a draft, is sent as is.
   */
  private async preparedFilesOf(
    source: TreeToSend,
    call: string,
    sending: TreeSending,
    options: TreeSendOptions,
    read: Map<string, Uint8Array>,
  ): Promise<PreparedFiles> {
    if (source === undefined) return { files: undefined, byHashTree: undefined };
    if ("files" in source) {
      return source.files === null
        ? { files: null, byHashTree: undefined }
        : this.prepareMap(source.files, sending, options, read);
    }
    return this.prepareTree(source.tree, call, sending, options, read);
  }

  /**
   * Make a `files` map one the platform takes inline — for a caller posting a map to a route of
   * its own, such as the build assistant's `POST /v1/build-assistant/sessions/{id}/runs`, that the
   * client's own calls do not send. It answers the map to send, which every call taking a `files`
   * map prepares the same way.
   *
   * A map whose inline entries (a text, a `{ base64 }`) weigh no more than 256 KiB
   * (`INLINE_TREE_MAX_BYTES`) is answered as given, with no request; a map carrying no inline
   * entry too. The weight is counted as the platform counts it against its `max_inline_bytes`: the
   * map as JSON with no whitespace, in UTF-8, less each hash entry. Past 256 KiB, the version
   * handshake is read, kept as for a tree: when the platform keeps a blob store, each inline entry
   * is hashed, `POST /v1/blobs/missing` is asked which of them the organization lacks, those are
   * uploaded, and each inline entry is answered as its hash entry; when it keeps none, the map is
   * answered as given. A hash entry given (`{ sha256, size }`) is answered as given and its file
   * never read or downloaded, since the organization holds it already. An inline entry whose bytes
   * the client cannot read — a text holding a lone surrogate, Base64 that is not canonical, any
   * other shape — stays as given, for the platform to refuse naming its path. The answer keeps the
   * map's order. Hashing is deterministic, so a map prepared again answers the same map, and a
   * caller resending one request under an idempotency key may prepare it again or resend the map
   * it was answered.
   *
   * `options.signal` is read before the handshake, the blob route and each upload, and reaches each
   * of them, so an abort stops a request or an upload under way and is thrown as is.
   * `options.readScope` is the `read_scope` the blob route is asked under, for a request carrying
   * one.
   *
   * Throws `RequestArgumentError` for a `files` that is not a map, before any request;
   * `MethodFileTransferError` when a file the organization lacks could not be uploaded;
   * `ApiResponseError` and `ApiUnreachableError` from the handshake and the blob route.
   */
  async prepareFilesMap(files: MethodFiles, options: TreeSendOptions = {}): Promise<MethodFiles> {
    if (
      files === null ||
      typeof files !== "object" ||
      Array.isArray(files) ||
      Object.prototype.toString.call(files) !== "[object Object]"
    ) {
      throw new RequestArgumentError(
        "prepareFilesMap() takes the method's tree as a files map, from tree path to file entry.",
        { problem: argumentInvalidProblem("files", "not_a_map") },
      );
    }
    const prepared = await this.prepareMap(files, REQUEST_SENDING, options, new Map());
    return prepared.files as MethodFiles;
  }

  /**
   * The `files` map that sends `files` (see `prepareFilesMap`), and, when its inline entries went
   * by hash, the tree of those entries, which reads their bytes from memory, so a blob a refusal
   * names as missing can be uploaded again (`postWithBlobRetry`); a hash entry given is in no tree,
   * so a refusal naming one is answered as it came. A `404` from the blob route
   * says the handshake that declared the store is stale, so it is forgotten and the map prepared
   * once more on a fresh one, as `prepareTree` does.
   */
  private async prepareMap(
    files: MethodFiles,
    sending: TreeSending,
    options: TreeSendOptions,
    read: Map<string, Uint8Array>,
    retried = false,
  ): Promise<PreparedFiles> {
    const { signal, readScope } = options;
    const asGiven: PreparedFiles = { files, byHashTree: undefined };
    // A value that is not a map, such as a list, is posted as given for the server to refuse.
    if (!isPlainObject(files) || !carriesInlineEntry(files)) return asGiven;
    // Past 256 KiB no announced limit lets the map travel inline, and below it the map is sent with
    // no round trip, as the `mthds` clients send a small tree. A map JSON cannot write, such as one
    // holding a cycle, or one only the request writer writes, such as one holding a `bigint`, is
    // sent as given, so the request writer refuses it or writes it as it always has.
    if ((inlineEntriesBytesOrUndefined(files) ?? 0) <= INLINE_TREE_MAX_BYTES) return asGiven;
    throwIfAborted(signal);
    const version = await this.cachedVersion(signal);
    throwIfAborted(signal);
    if (!declaresBlobStore(version)) return asGiven;
    const tree = await inlineEntriesTree(files);
    if (tree === undefined) return asGiven;
    throwIfAborted(signal);
    let asked: { result: MissingBlobsResult; res: RawResponse };
    try {
      asked = await this.findMissingBlobs({ blobs: uniqueBlobs(tree) }, readScope, signal);
    } catch (err) {
      if (!retried && err instanceof ApiResponseError && err.status === 404) {
        this.forgetHandshake();
        return this.prepareMap(files, sending, options, read, true);
      }
      throw err;
    }
    await this.uploadMissing(tree, asked, read, sending, signal);
    return { files: withEntriesByHash(files, tree), byHashTree: tree };
  }

  /**
   * The `files` map that sends `tree`: inline, or by hash once the receiver holds every file —
   * `mthds`'s `MthdsApiClient` rule, read from the version handshake the client keeps.
   *
   * When the handshake declares a blob store, a tree whose inline map weighs no more than the
   * inline threshold travels inline, measured as the request spends it, its JSON with no
   * whitespace in UTF-8; the threshold is the lower of 256 KiB (`INLINE_TREE_MAX_BYTES`) and the
   * `max_inline_bytes` the handshake announces, and a tree whose files alone pass it is not
   * encoded to be weighed. A heavier tree travels by hash: `POST /v1/blobs/missing` is asked which files
   * the receiver lacks, naming the tree's digest, each one it lacks is uploaded once, and every
   * file travels by hash. A `404` from the blob route says the handshake that declared the store
   * is stale, so it is forgotten and the tree prepared once more on a fresh one. When the
   * handshake declares no blob store, the whole tree travels inline whatever its weight, held to
   * the announced `max_inline_bytes` (`inlineWithin`). Each file is read at most once into `read`,
   * so a file read to be weighed is uploaded from memory. A tree holding no file is refused with
   * `RequestArgumentError` before any request, `call` naming the caller's method.
   * `options.readScope` is the scope the blob route is asked under, and `options.signal` is read
   * before each read, the handshake, the blob route and each upload, and is passed to each of
   * them, so an abort also stops a request or an upload under way.
   */
  private async prepareTree(
    tree: MethodTreeSource,
    call: string,
    sending: TreeSending,
    options: TreeSendOptions,
    read: Map<string, Uint8Array>,
    retried = false,
  ): Promise<PreparedFiles> {
    const { signal, readScope } = options;
    if (tree.files.length === 0) throw emptyTreeRefusal(call, "a tree", sending);
    throwIfAborted(signal);
    const version = await this.cachedVersion(signal);
    throwIfAborted(signal);
    const announced = announcedTreeLimits(version);
    if (!declaresBlobStore(version)) {
      const files = await inlineWithin(tree, call, sending, announced.maxInlineBytes, read, signal);
      return { files, byHashTree: undefined };
    }
    const threshold = inlineThreshold(announced);
    // An inline map is never smaller than the bytes it carries, so a tree whose bytes alone pass
    // the threshold is not encoded just to be measured.
    if (treeTotalSize(tree) <= threshold) {
      const inline = inlineFilesOf(tree, await readTreeBytesInto(tree, read, signal));
      if (inlineMapBytes(inline) <= threshold) return { files: inline, byHashTree: undefined };
    }
    throwIfAborted(signal);
    let asked: { result: MissingBlobsResult; res: RawResponse };
    try {
      asked = await this.findMissingBlobs(
        { blobs: uniqueBlobs(tree), digest: tree.digest },
        readScope,
        signal,
      );
    } catch (err) {
      if (!retried && err instanceof ApiResponseError && err.status === 404) {
        this.forgetHandshake();
        return this.prepareTree(tree, call, sending, options, read, true);
      }
      throw err;
    }
    await this.uploadMissing(tree, asked, read, sending, signal);
    return { files: hashMethodFiles(tree), byHashTree: tree };
  }

  /**
   * Which of these blobs the organization lacks, and where to upload each —
   * `POST /v1/blobs/missing` — with the answer it was read from, which carries signed links. A
   * blob held is left out, and an empty `missing` means nothing to upload. An answer whose
   * `missing` is not a list of blobs, each with its upload target, is an answer the SDK cannot
   * read, thrown as an `ApiResponseError` holding the answer with its links hidden.
   *
   * `readScope`, a crate request's `read_scope`, is sent as the route's `read_scope` query, the
   * Pipelex API's extension naming the blob store asked, so the blobs are uploaded into the store
   * the request's hash entries are read from; each upload target is signed for that scope. The
   * hosted platform's own route reads the caller's organization instead. `signal` stops the
   * request, its abort thrown as is.
   */
  private async findMissingBlobs(
    request: MissingBlobsRequest,
    readScope?: string,
    signal?: AbortSignal,
  ): Promise<{ result: MissingBlobsResult; res: RawResponse }> {
    const endpoint =
      readScope === undefined
        ? "blobs/missing"
        : `blobs/missing?${new URLSearchParams({ read_scope: readScope }).toString()}`;
    const res = withLinks(await this.requestProductAnswer("POST", endpoint, request, { signal }));
    const answer = this.readObjectAnswer<Record<string, unknown>>("POST", endpoint, res);
    const missing = answer.missing;
    if (!Array.isArray(missing) || !missing.every(isMissingBlob)) {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a body whose `missing` is not a list of blobs, each with its upload target",
      );
    }
    return { result: answer as MissingBlobsResult, res };
  }

  /**
   * Upload each missing blob from the tree's bytes, a few at a time, stopping at the first
   * failure. A blob the platform asks for that the tree does not hold, or holds at another size,
   * is the platform's fault, thrown before anything is sent as the `ApiResponseError` of an answer
   * the SDK cannot read. The bytes the tree reads for a blob are checked against it before they
   * are sent, since storage keeps a blob under the hash it is named by: bytes of another hash or
   * size are refused with `RequestArgumentError`, and nothing more is uploaded. `userSignal` is
   * read before each blob's read and before its upload, and reaches each upload under way: once it
   * has aborted, no further blob is read or sent, the uploads in flight are stopped, and the abort
   * is thrown rather than a transfer failure.
   */
  private async uploadMissing(
    tree: MethodTreeSource,
    asked: { result: MissingBlobsResult; res: RawResponse },
    read: ReadonlyMap<string, Uint8Array> | undefined,
    sending: TreeSending,
    userSignal?: AbortSignal,
  ): Promise<void> {
    const missing = asked.result.missing;
    const byBlob = fileByBlob(tree);
    const strangers = missing
      .filter((blob) => byBlob.get(blob.sha256)?.size !== blob.size)
      .map((blob) => blob.sha256);
    if (strangers.length > 0) {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/blobs/missing`,
        asked.res,
        `a body asking for blobs this tree does not hold: ${[...new Set(strangers)].sort().join(", ")}`,
      );
    }
    // The tasks share the one signal the run of uploads aborts on a failure, linked here once to
    // the caller's and detached when the uploads are over.
    let linked: { signal: AbortSignal; dispose: () => void } | undefined;
    try {
      await forEachConcurrently(missing, MAX_CONCURRENT_TRANSFERS, async (blob, signal) => {
        linked ??= eitherSignal(signal, userSignal);
        await this.uploadOne(tree, blob, byBlob, read, sending, linked.signal, userSignal);
      });
    } catch (err) {
      if (userSignal?.aborted === true) throw userSignal.reason;
      throw err;
    } finally {
      linked?.dispose();
    }
  }

  /** Read, check and upload one missing blob (see `uploadMissing`). */
  private async uploadOne(
    tree: MethodTreeSource,
    blob: MissingBlob,
    byBlob: ReadonlyMap<string, MethodTreeSourceFile>,
    read: ReadonlyMap<string, Uint8Array> | undefined,
    sending: TreeSending,
    signal: AbortSignal,
    userSignal: AbortSignal | undefined,
  ): Promise<void> {
    const file = byBlob.get(blob.sha256)!;
    throwIfAborted(userSignal);
    const bytes = read?.get(file.path) ?? (await tree.readFile(file.path));
    const bytesSha256 = await sha256Hex(bytes);
    if (bytes.length !== blob.size || bytesSha256 !== blob.sha256) {
      throw new RequestArgumentError(
        `The tree read ${bytes.length} bytes hashing to ${bytesSha256} for '${file.path}', which ` +
          `its listing names as ${blob.size} bytes hashing to ${blob.sha256}, so they were not ` +
          `uploaded and ${sending.unsent}.`,
        { problem: argumentInvalidProblem("tree", "changed_since_listed") },
      );
    }
    throwIfAborted(userSignal);
    await uploadBlob(blob, bytes, {
      timeoutMs: this.requestTimeoutMs,
      signal,
      unsent: sending.unsent,
    });
  }

  /**
   * Rename a method — `PATCH /v1/methods/{id}` — and return it. The name belongs to the method,
   * not to a version: a rename changes nothing else, moves no token, and never commits the
   * draft, so the `updated_at` a caller holds stays valid for its next `writeDraft` or
   * `publishMethod`.
   *
   * Takes a bare catalog id, as `getMethod` does. Throws `ApiResponseError`: `404`
   * `pipelex.catalog.not_found`, `409` `pipelex.catalog.being_deleted`, `403` for a read-only key,
   * `422` for an empty name or one holding a lone surrogate, `413` `request.too_large` for a name
   * so long it would leave the method too large to publish, and a `503` that wrote nothing, safe
   * to retry, when draft writes kept landing under the rename.
   *
   * `expected_name` makes the rename conditional on the name the caller read: a method no longer
   * named so is a `409` `pipelex.catalog.update_conflict` whose `location.field` is
   * `expected_name`, and nothing is written. A client applying a name nobody typed, such as a
   * proposed one, uses it so that a name a person set meanwhile is never overwritten.
   */
  async renameMethod(methodId: string, input: MethodRenameInput): Promise<MethodData> {
    return this.requestMethodData("PATCH", methodPath(methodId, "renameMethod"), {
      name: input.name,
      ...(input.expected_name === undefined ? {} : { expected_name: input.expected_name }),
    });
  }

  /**
   * Publish a method's draft as its next version — `POST /v1/methods/{id}/publish`.
   *
   * `expected_draft_updated_at` is the draft token the caller last saw, and it is required: a
   * publish never takes a draft its caller has not seen. The platform checks the token, answers
   * `unchanged` without asking the runner when the draft's digest equals the latest version's,
   * and otherwise validates the draft and, when it validates and runs, writes version N+1.
   *
   * The answer is a `MethodPublishResult` discriminated on `outcome` — branch on it:
   * `published` with the new `version`; `unchanged` with the existing latest `version`;
   * `refused` with a `reason`, a `message` and the runner's `validation` verdict, whose problem
   * items are read member by member as `validate` reads them. The reason is `invalid`, or
   * `not_runnable` for a draft that validates with pending signatures, and for a public method
   * also `thumbnail_missing`, `thumbnail_invalid`, `storage_reference` or `showcase_missing` (see
   * `MethodPublishRefusalReason`); a reason this SDK does not know is passed through as its raw
   * string, still a verdict, so show its `message`. Every arm carries the `method`. A publish
   * moves no token.
   *
   * Takes a bare catalog id, as `getMethod` does. Throws `RequestArgumentError` when
   * `expected_draft_updated_at` is not a string, before any request. Throws `ApiResponseError`
   * when no verdict was produced: `409` `pipelex.catalog.update_conflict` for a draft that moved since
   * the token, `409` `pipelex.catalog.being_deleted`, `404` `pipelex.catalog.not_found`, `422` for
   * a draft with no `.mthds` file or whose file names a run could not assemble (one name used by a
   * `.mthds` and a Python file), `413` `request.too_large` for a draft too large to publish, and
   * `403` for a read-only key.
   *
   * Only a draft that differs from the latest version reaches the runner, and a runner that
   * cannot be reached, answers unusably or does not finish within the platform's deadline is a
   * `502` or a `503` with nothing written, so a retry is safe; a runner that refuses the request
   * itself is relayed under its own status. A retry of a publish that landed while its answer was
   * lost, as on a client timeout, answers `unchanged` with the version it wrote. A method made
   * public while its publish ran is a `503` with nothing written, safe to retry, which a retry
   * judges as a public method's publish.
   *
   * An answer whose `outcome` is not one of the outcomes above, that carries no `method` object,
   * or a refusal whose `reason` or `message` is not a string or whose `validation` is not a verdict
   * object with a boolean `is_valid`, is an answer the SDK cannot read, thrown as an
   * `ApiResponseError` too.
   */
  async publishMethod(methodId: string, input: MethodPublishInput): Promise<MethodPublishResult> {
    const token: unknown = (input as Partial<MethodPublishInput> | undefined)
      ?.expected_draft_updated_at;
    if (typeof token !== "string") {
      throw new RequestArgumentError(
        "publishMethod() needs expected_draft_updated_at: the draft token (the method's " +
          "updated_at) the caller last saw, so a publish never takes a draft it has not seen.",
        { problem: argumentInvalidProblem("expected_draft_updated_at", "not_a_string") },
      );
    }
    const endpoint = `${methodPath(methodId, "publishMethod")}/publish`;
    const res = await this.requestProductAnswer("POST", endpoint, {
      expected_draft_updated_at: token,
    });
    const { answer, outcome, subject } = this.readVerdict("POST", endpoint, res, {
      verdict: "a publish result",
      outcomes: ["published", "unchanged", "refused"],
      member: "method",
      parse: parseExactJson,
    });
    const method = subject as unknown as MethodData;
    if (outcome !== "refused") {
      return { ...answer, outcome, method } as MethodPublishResult;
    }
    // The refused arm carries the runner's verdict, whose problem items are read member by
    // member as `validate` reads them, so one malformed item never costs the caller the others.
    const validation = answer.validation;
    let fault: string | null = null;
    if (typeof answer.reason !== "string") fault = "`reason` is not a string";
    else if (typeof answer.message !== "string") fault = "`message` is not a string";
    else if (!isPlainObject(validation) || typeof validation.is_valid !== "boolean") {
      fault = "`validation` is not an object";
    }
    if (fault !== null) {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a publish result whose ${fault}`,
      );
    }
    return {
      ...answer,
      outcome,
      validation: withReadVerdict(validation),
      method,
    } as MethodPublishResult;
  }

  /**
   * One page of a method's published versions, newest first, without their files —
   * `GET /v1/methods/{id}/versions`.
   *
   * Pass the page's `nextCursor` back as `cursor` to continue; `null` is the last page. A page
   * may be short while `nextCursor` is set, because the platform reads versions whole. A method
   * never published answers an empty page. Another organization's public method lists its
   * versions too, each without its `published_by` and its `note`.
   *
   * Takes a bare catalog id, as `getMethod` does. Throws `ApiResponseError`: `404`
   * `pipelex.catalog.not_found` for an unknown method and for another organization's internal
   * one, `409` `pipelex.catalog.being_deleted` while the erasure of the caller's own method runs,
   * and `422` `request.invalid` for a cursor the listing did not issue for this method or a `limit`
   * outside 1 to 100. A page whose `items` is not an array or whose `next_cursor` is neither a
   * string nor `null` is an answer the SDK cannot read, thrown as an `ApiResponseError` too.
   */
  async listMethodVersions(
    methodId: string,
    query: ListMethodVersionsQuery = {},
  ): Promise<MethodVersionPage> {
    const search = productQuery({ limit: query.limit, cursor: query.cursor });
    const endpoint = `${methodPath(methodId, "listMethodVersions")}/versions`;
    return this.requestPage<MethodVersionSummary>(`${endpoint}${search}`);
  }

  /**
   * One published version of a method, with its files — `GET /v1/methods/{id}/versions/{n}`.
   * `files` lists the version's tree as `getMethod` lists the draft's, each file with a link to
   * its bytes valid for about fifteen minutes, which `writeMethodTree` writes to disk. Another
   * organization's public method reads its versions too, without their `published_by` and `note`, the files
   * linked in the organization that holds it.
   *
   * Takes a bare catalog id, as `getMethod` does, and the version number. Throws
   * `RequestArgumentError` for a `version` that is not a positive integer, before any request.
   * Throws `ApiResponseError`: `404` `pipelex.catalog.not_found` for a version the method never
   * published, for an unknown method and for another organization's internal one, `409`
   * `pipelex.catalog.being_deleted` while the erasure of the caller's own method runs, and `500`
   * `runtime.unexpected` for a version stored before methods were trees and never rewritten as
   * one, which names no tree to serve.
   */
  async getMethodVersion(methodId: string, version: number): Promise<MethodVersion> {
    if (!Number.isSafeInteger(version) || version < 1) {
      throw argumentRefusal(
        "getMethodVersion",
        { name: "version", what: "a version number, a positive integer" },
        describeNumberArgument(version),
        "not_a_positive_integer",
      );
    }
    const endpoint = `${methodPath(methodId, "getMethodVersion")}/versions/${version}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    return this.readSavedTree<MethodVersion>(
      "GET",
      endpoint,
      withLinks(res),
      "a published version",
    );
  }

  /**
   * Prepare a snapshot of a method and answer the link it is read by —
   * `POST /v1/methods/{id}/snapshots`.
   *
   * A snapshot is what a project's code is generated from, for one revision of the method: its typed
   * models and its pipes' contracts, the method's `.mthds` files among them, in one JSON document.
   * Anyone holding the link reads it with no API key, as often as needed until `expires_at`, an hour
   * ahead, so it serves a code generator running where there is no key. The link is a bearer
   * credential for that hour. Each call prepares a new snapshot, with a link of its own.
   *
   * **Takes a version selector**, where the other method routes take a bare id: `mt_…` for the latest
   * published version, `mt_…@<n>` for version `n` and `mt_…@draft` for the draft, which is used only
   * when it is named. The answer's `method_id` names the revision the snapshot holds, so a bare id
   * comes back pinned, `mt_…@3`. Its `tree_digest` names the content, so it tells two states of a
   * draft apart; a platform that does not serve it yet leaves it out.
   *
   * The preparation asks the runner for the method's types and contracts, which can take several
   * seconds. The platform gives up at 27 seconds, within the 30 the client waits.
   *
   * Throws `RequestArgumentError` before any request for an id that is empty, `.` or `..`, is not a
   * string or holds a lone surrogate. Throws `ApiResponseError`: `409`
   * `pipelex.catalog.not_published` for a bare id of a method never published, whose next step names
   * the two ways on, publish it or name its draft; `404` `pipelex.catalog.not_found` for an unknown
   * method, another organization's internal one or the draft of its public one, its
   * `params.resource` `method`, and for a version never published, its `params.resource` `version`;
   * `403` `auth.forbidden` for a caller who may run the method and not build it; `409`
   * `pipelex.catalog.being_deleted` while the method's erasure is pending, under way or stopped;
   * `422` `pipelex.catalog.selector_invalid` for a malformed id or suffix; `422` `method.invalid`
   * for a method that does not load, its faults in the problem's `errors`; `422`
   * `method.package_invalid` for one with no `.mthds` source or whose snapshot is too large for its
   * link to serve (`params.reason` `snapshot_too_large`); and `503` `runtime.unavailable`, with
   * `retry` `yes`, past the platform's deadline. An answer missing `url`, `expires_at` or
   * `method_id`, or whose `tree_digest` is there and not a string, is an answer the SDK cannot read,
   * thrown as an `ApiResponseError` too, its link redacted.
   */
  async createMethodSnapshot(
    methodId: string,
    options: MethodSnapshotOptions = {},
  ): Promise<MethodSnapshotLink> {
    const endpoint = `${methodSelectorPath(methodId, "createMethodSnapshot")}/snapshots`;
    const res = withLinks(
      await this.requestProductAnswer("POST", endpoint, undefined, { signal: options.signal }),
    );
    const answer = this.readObjectAnswer<Record<string, unknown>>("POST", endpoint, res);
    for (const member of ["url", "expires_at", "method_id", "tree_digest"]) {
      if (member === "tree_digest" && answer[member] === undefined) continue;
      if (typeof answer[member] !== "string") {
        throw this.unreadableAnswer(
          "POST",
          `/${API_PREFIX}/${endpoint}`,
          res,
          `a snapshot link whose \`${member}\` is not a string`,
        );
      }
    }
    return answer as unknown as MethodSnapshotLink;
  }

  /**
   * Start a build of a method for Mistral, or find the finished one of the same content —
   * `POST /v1/methods/{id}/mistral-builds`.
   *
   * A build turns one revision of a method into the projects a person deploys on Mistral: the worker
   * that runs it on Mistral Workflows and, unless `target` is `worker`, the method app that calls
   * it. The platform builds after it has answered, so the answer is usually `building`, and
   * `getMistralBuild` reads it until its `state` is `ready` or `failed`. Where a build of the same
   * content, `workflowName` and `target` is already finished, the answer is that build, `ready`,
   * with a fresh link to its archive. **Branch on `state`**, not on which call answered.
   *
   * **Takes a version selector**, as `createMethodSnapshot` does: `mt_…` for the latest published
   * version, `mt_…@<n>` for version `n` and `mt_…@draft` for the draft, which is used only when it
   * is named. The answer's `method_id` names the revision built, and its `tree_digest` the content.
   *
   * A ready build's `archive.url` is a bearer credential for an hour, read with no API key: keep it
   * out of logs.
   *
   * Throws `RequestArgumentError` before any request for an id that is empty, `.` or `..`, is not a
   * string or holds a lone surrogate. Throws `ApiResponseError` for the refusals
   * `createMethodSnapshot` documents, and `422` `request.invalid` for a `workflowName` or a `target`
   * the platform does not take. A method that cannot be built for Mistral is no refusal of this
   * call: its build ends `failed`, its `error` saying why. An answer that does not read as a build
   * is an answer the SDK cannot read, thrown as an `ApiResponseError` too, its link redacted.
   */
  async startMistralBuild(
    methodId: string,
    options: MistralBuildStartOptions = {},
  ): Promise<MistralBuild> {
    const endpoint = `${methodSelectorPath(methodId, "startMistralBuild")}/mistral-builds`;
    // An option left out is `undefined`, which JSON leaves out of the body.
    const body = { workflow_name: options.workflowName, target: options.target };
    const res = await this.requestProductAnswer("POST", endpoint, body, { signal: options.signal });
    return this.readMistralBuild("POST", endpoint, res);
  }

  /**
   * Where a Mistral build stands — `GET /v1/mistral-builds/{build_id}` — with a fresh link to its
   * archive once it is `ready`.
   *
   * **Branch on `state`.** `building` means read it again. `ready` carries the `archive`, the names
   * of the projects it holds and what deploying them needs. `failed` carries the `error`, a problem
   * document, and is an answer of this call, never thrown.
   *
   * `waitSeconds`, from 0 to 15, asks the platform to hold the read until the build's state changes
   * or the wait is over, so a loop reading with a wait needs no pause of its own. A wait that ends
   * with nothing changed answers `building`. Aborting `signal` ends the wait and not the build.
   *
   * Throws `RequestArgumentError` before any request for a build id that is empty, `.` or `..`, is
   * not a string or holds a lone surrogate, and for a `waitSeconds` that is not a whole number from
   * 0 to 15. Throws `ApiResponseError` when the platform refuses the read, as it does for a caller
   * who could not have started the build. An answer that does not read as a build is an answer the
   * SDK cannot read, thrown as an `ApiResponseError` too, its link redacted.
   */
  async getMistralBuild(
    buildId: string,
    options: MistralBuildReadOptions = {},
  ): Promise<MistralBuild> {
    const call = "getMistralBuild";
    const segment = idPathSegment(buildId, call, BUILD_ID_ARGUMENT);
    const { waitSeconds } = options;
    if (
      waitSeconds !== undefined &&
      (!Number.isInteger(waitSeconds) ||
        waitSeconds < 0 ||
        waitSeconds > MAX_MISTRAL_BUILD_WAIT_SECONDS)
    ) {
      throw argumentRefusal(
        call,
        {
          name: "wait_seconds",
          what: `a wait in seconds, a whole number from 0 to ${MAX_MISTRAL_BUILD_WAIT_SECONDS}`,
        },
        describeNumberArgument(waitSeconds),
        "out_of_range",
      );
    }
    const endpoint = `mistral-builds/${segment}`;
    const search = productQuery({ wait_seconds: waitSeconds });
    const res = await this.requestProductAnswer("GET", `${endpoint}${search}`, undefined, {
      signal: options.signal,
    });
    return this.readMistralBuild("GET", endpoint, res);
  }

  /**
   * A Mistral build as `res` carried it, checked to be one (`mistralBuildFault`). Anything else is
   * an answer the SDK cannot read, thrown as the `ApiResponseError` `unreadableAnswer` builds with
   * every link hidden, since a ready build's answer carries one.
   */
  private readMistralBuild(method: HttpMethod, endpoint: string, res: RawResponse): MistralBuild {
    const linked = withLinks(res);
    const build = this.readObjectAnswer<Record<string, unknown>>(method, endpoint, linked);
    const fault = mistralBuildFault(build);
    if (fault !== undefined) {
      const what = `a Mistral build whose ${fault}`;
      throw this.unreadableAnswer(method, `/${API_PREFIX}/${endpoint}`, linked, what);
    }
    return build as unknown as MistralBuild;
  }

  /**
   * Store a layout designed for one pipe of a published version of a method —
   * `POST /v1/methods/{id}/versions/{n}/layouts` — and answer it as stored, with the `stored_at` the
   * platform stamped.
   *
   * A layout is a data file a producer designed over the version's input-form descriptor, in the
   * vocabulary of a catalog of components. The platform stores it beside the method, keyed by the
   * content it was designed for, and hands it back through `listMethodLayouts` and on every validate
   * of the method by `method_id` that names `layouts` among its `views` and resolves the same tree
   * (`PipelexValidationReport.layouts`). It never produces, parses or judges one.
   *
   * `layout.tree_digest` must be the digest of the tree `version` holds, its
   * `MethodVersionSummary.tree_digest`: a producer designs over the descriptor of the version it was
   * handed. **A write of the same identity replaces the layout**, the identity being `tree_digest`,
   * `pipe_ref`, `catalog`, `provenance.shell` and `prompt_hash`, and is answered the same `200` whether it stored a new
   * layout or replaced one. `options.idempotencyKey` is sent as the `Idempotency-Key` header, so a
   * write whose answer was lost is sent again under the same key and answered as the first was; sent
   * again without one, it runs again, with a new `stored_at` and the bound applied again
   * (`MethodLayoutWriteOptions`). A content keeps at most 16
   * layouts, every pipe, catalog, shell and prompt hash together; past the bound a write removes first what
   * newer prompts of the same pipe, catalog and shell superseded (see `docs/method-layouts.md`).
   * `layout.sample_json` keeps a written sample with the layout, never a run's output.
   *
   * The write changes the method, so it takes an `admin` or a `member` of the method's
   * organization. Takes a bare catalog id, as `getMethod` does, and the version number. Sends the
   * members of `MethodLayoutInput` and nothing else, the route's body being closed at both levels,
   * and leaves out `sample_json` and each optional provenance member that is `null` or omitted, for
   * the platform's default. Throws `RequestArgumentError` before any request for a `version` that is not a positive
   * integer and for a `layout` or a `provenance` that is not an object; every other member is sent
   * as given. Throws `ApiResponseError` when the platform refuses the write, which stores nothing:
   * `422` `request.invalid` for a member breaking its shape or bound, naming it in `params.field`
   * and `location.field` (`provenance.<member>` for one of the provenance's), and, naming
   * `tree_digest`, for a digest that is not the tree the version holds; `403` `auth.forbidden`
   * naming the `member` requirement for a `runner` or a caller with no recognised role; `404`
   * `pipelex.catalog.not_found` for an unknown method or another organization's, its
   * `params.resource` `method`, and for a version the method never published, its
   * `params.resource` `version`; `409` `pipelex.catalog.being_deleted` while the method's erasure is
   * pending, under way or stopped; and `500` `runtime.unexpected` for a version stored before
   * methods were trees, which names no tree. Under an idempotency key, `409`
   * `request.idempotency_conflict` for the key sent with a different body and `409`
   * `request.idempotency_key_in_use` while its earlier request is still being handled; a key that is
   * not 1 to 255 visible ASCII characters is a `RequestArgumentError` before any request. An answer
   * that does not read as a layout (`methodLayoutFault`) is an answer the SDK cannot read, thrown as
   * an `ApiResponseError` too.
   */
  async storeMethodLayout(
    methodId: string,
    version: number,
    layout: MethodLayoutInput,
    options: MethodLayoutWriteOptions = {},
  ): Promise<MethodLayout> {
    const call = "storeMethodLayout";
    if (!Number.isSafeInteger(version) || version < 1) {
      throw argumentRefusal(
        call,
        LAYOUT_VERSION_ARGUMENT,
        describeNumberArgument(version),
        "not_a_positive_integer",
      );
    }
    const endpoint = `${methodPath(methodId, call)}/versions/${version}/layouts`;
    const body = methodLayoutBody(layout, call);
    const idempotencyKey = idempotencyKeyOf(options, "store the layout");
    const res = await this.requestProductAnswer("POST", endpoint, body, { idempotencyKey });
    const answer = this.readObjectAnswer<Record<string, unknown>>("POST", endpoint, res);
    const stored = readMethodLayout(answer);
    if (stored === null) {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a layout ${methodLayoutFault(answer) ?? "that is not one"}`,
      );
    }
    return stored;
  }

  /**
   * The layouts stored for the content of a published version of a method —
   * `GET /v1/methods/{id}/versions/{n}/layouts` — newest first, at most 16, `items` empty when none
   * is stored. It touches only the platform's database and calls no runner, so it costs a host far
   * less than the `layouts` view of `validate`, which dry-runs every pipe of the method.
   *
   * It answers what is stored whatever `layouts_off` says: the switch is the host's to honour.
   * Another organization's public method reads too, with the layouts its builders stored, and a
   * `runner` reads what it is shown. Takes a bare catalog id, as `getMethod` does, and the version
   * number. `options.signal` cancels the read. Throws `RequestArgumentError` for a `version` that is
   * not a positive integer, before any request.
   *
   * Throws `ApiResponseError`: `404` `pipelex.catalog.not_found` for an unknown method or another
   * organization's internal one, its `params.resource` `method`, and for a version the method never
   * published, its `params.resource` `version`; `409` `pipelex.catalog.being_deleted` while the
   * erasure of the caller's own method is pending, under way or stopped; `500` `runtime.unexpected`
   * for a version stored before methods were trees, which names no tree. An answer whose `items` is
   * not an array is an answer the SDK cannot read, thrown as an `ApiResponseError` too; an entry
   * that does not read as a layout is left out (`readMethodLayouts`), so one layout it cannot read
   * never costs the caller the others.
   */
  async listMethodLayouts(
    methodId: string,
    version: number,
    options: MethodLayoutListOptions = {},
  ): Promise<MethodLayoutList> {
    const call = "listMethodLayouts";
    if (!Number.isSafeInteger(version) || version < 1) {
      throw argumentRefusal(
        call,
        LAYOUT_LIST_VERSION_ARGUMENT,
        describeNumberArgument(version),
        "not_a_positive_integer",
      );
    }
    const endpoint = `${methodPath(methodId, call)}/versions/${version}/layouts`;
    return this.requestMethodLayoutList(endpoint, options);
  }

  /**
   * The layouts stored for the content of a method's draft — `GET /v1/methods/{id}/draft/layouts` —
   * newest first, `items` empty for an empty draft or a draft none was designed for. A layout is
   * keyed by its content, so a draft holding a published tree finds that tree's layouts here, and a
   * builder sees the designs of what it is editing.
   *
   * It reads for the organization that holds the method alone, since a draft is its holder's. Takes
   * a bare catalog id, as `getMethod` does. `options.signal` cancels the read. Throws
   * `ApiResponseError`: `404` `pipelex.catalog.not_found` for a method the organization does not
   * hold, another organization's public one included, and `409` `pipelex.catalog.being_deleted`
   * while its erasure is pending, under way or stopped. An answer whose `items` is not an array is
   * an answer the SDK cannot read, thrown as an `ApiResponseError` too; an entry that does not read
   * as a layout is left out (`readMethodLayouts`).
   */
  async listMethodDraftLayouts(
    methodId: string,
    options: MethodLayoutListOptions = {},
  ): Promise<MethodLayoutList> {
    const endpoint = `${methodPath(methodId, "listMethodDraftLayouts")}/draft/layouts`;
    return this.requestMethodLayoutList(endpoint, options);
  }

  /** The `{items}` of a route answering layouts, each entry read as `readMethodLayouts` reads it. */
  private async requestMethodLayoutList(
    endpoint: string,
    options: MethodLayoutListOptions,
  ): Promise<MethodLayoutList> {
    const res = await this.requestProductAnswer("GET", endpoint, undefined, {
      signal: options.signal,
    });
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    if (!Array.isArray(answer.items)) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a list of layouts whose `items` is not an array",
      );
    }
    return { ...answer, items: readMethodLayouts(answer.items) };
  }

  /**
   * Freeze a completed run of a method into a showcase — `POST /v1/methods/{id}/showcases` — and
   * answer what the freeze did.
   *
   * A showcase is real output, frozen: the run's inputs, its main output, the forms and contracts
   * that describe them, and a private copy of every stored file they name. It is keyed by the
   * digest of the run's tree, so a builder freezes a run of the draft before publishing it, and
   * another organization reads it only through a published version holding that tree. The run must
   * be this method's, completed and with stored results, and its tree must be the draft's or the
   * latest published version's.
   *
   * The answer is a `MethodShowcaseFreezeResult`, a `200` discriminated on `outcome` — branch on it:
   * `frozen` with the new `showcase`; `unchanged` with the one that stands, when this run is already
   * a showcase, whatever has happened to its tree since, the name in the request being ignored; or
   * `refused` with a `reason` and a `message`, nothing written (`MethodShowcaseRefusalReason`, read
   * open, so a later reason arrives as its raw string).
   *
   * The write changes the method, so it takes an `admin` or a `member` of the method's organization.
   * Takes a bare catalog id, as `getMethod` does. Sends `run_id` and `name` and nothing else, the
   * body being closed. `options.idempotencyKey` is sent as the `Idempotency-Key` header
   * (`MethodShowcaseWriteOptions`). Throws `RequestArgumentError` before any request for a `run_id`
   * or a `name` that is not a non-empty string, and for a malformed idempotency key. Throws
   * `ApiResponseError` when no verdict was produced: `403` `auth.forbidden` for a `runner`; `404`
   * `pipelex.catalog.not_found` for a method the organization does not hold; `409`
   * `pipelex.catalog.being_deleted` while its erasure is pending, under way or stopped; `422`
   * `request.invalid` for a body that does not validate; and `503` `runtime.unavailable`, with
   * `retry` `yes`, past the freeze's deadline. An answer that is none of the verdict's arms is an
   * answer the SDK cannot read, thrown as an `ApiResponseError` too.
   */
  async freezeMethodShowcase(
    methodId: string,
    input: MethodShowcaseInput,
    options: MethodShowcaseWriteOptions = {},
  ): Promise<MethodShowcaseFreezeResult> {
    const call = "freezeMethodShowcase";
    const endpoint = `${methodPath(methodId, call)}/showcases`;
    const { run_id: runId, name } = (input as Partial<MethodShowcaseInput> | undefined) ?? {};
    const body = {
      run_id: requireNonEmptyId(runId, call, SHOWCASE_RUN_ID_ARGUMENT),
      name: requireNonEmptyId(name, call, SHOWCASE_NAME_ARGUMENT),
    };
    const idempotencyKey = idempotencyKeyOf(options, "freeze the showcase");
    const res = await this.requestProductAnswer("POST", endpoint, body, { idempotencyKey });
    const answer = this.readObjectAnswer<Record<string, unknown>>("POST", endpoint, res);
    const fault = methodShowcaseFreezeFault(answer);
    if (fault !== null) {
      throw this.unreadableAnswer("POST", `/${API_PREFIX}/${endpoint}`, res, fault);
    }
    return answer as unknown as MethodShowcaseFreezeResult;
  }

  /**
   * Withdraw a showcase — `DELETE /v1/methods/{id}/showcases/{showcase_id}`. The platform answers
   * `204`, the row going first, so every read closes at once, and then its stored document and
   * files. It runs no check, even on a public method's last showcase, because taking down something
   * published by mistake is never refused; the method then stays public and its next publish needs
   * a showcase. What another organization already copied stays theirs.
   *
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header, so a withdrawal whose answer
   * was lost is sent again under the same key and answered as the first was
   * (`MethodShowcaseWriteOptions`). Throws `RequestArgumentError` before any request for a showcase
   * id that is empty, `.` or `..`, or holds a lone surrogate, and for a malformed idempotency key.
   * Throws `ApiResponseError`: `404` `pipelex.catalog.not_found`, its `params.resource` `example`,
   * when there is no such showcase, one already withdrawn included; `403` `auth.forbidden` for a
   * `runner`; and `422` `request.invalid` for an id that is not one a showcase can have.
   */
  async withdrawMethodShowcase(
    methodId: string,
    showcaseId: string,
    options: MethodShowcaseWriteOptions = {},
  ): Promise<void> {
    const call = "withdrawMethodShowcase";
    const endpoint = `${methodPath(methodId, call)}/showcases/${idPathSegment(showcaseId, call, SHOWCASE_ID_ARGUMENT)}`;
    const idempotencyKey = idempotencyKeyOf(options, "withdraw the showcase");
    await this.requestProduct("DELETE", endpoint, undefined, { idempotencyKey });
  }

  /**
   * Every showcase of a method the caller's organization holds, across every tree, each naming its
   * digest, oldest first — `GET /v1/methods/{id}/showcases`.
   *
   * It reads for the holding organization's members alone: another organization reads a `404`,
   * public method or not, and reads a public method's showcases through
   * `listMethodVersionShowcases`. Takes a bare catalog id, as `getMethod` does. `options.signal`
   * cancels the read. Throws `ApiResponseError`: `404` `pipelex.catalog.not_found` for a method the
   * organization does not hold and `409` `pipelex.catalog.being_deleted` while its erasure is
   * pending, under way or stopped. An answer whose `items` is not an array is an answer the SDK
   * cannot read, thrown as an `ApiResponseError` too; an entry that does not read as a summary is
   * left out (`readMethodShowcaseSummaries`).
   */
  async listMethodShowcases(
    methodId: string,
    options: MethodShowcaseReadOptions = {},
  ): Promise<MethodShowcaseList> {
    const endpoint = `${methodPath(methodId, "listMethodShowcases")}/showcases`;
    return this.requestMethodShowcaseList(endpoint, options);
  }

  /**
   * One showcase of a method the caller's organization holds, in full, with a short-lived link to
   * each of its files — `GET /v1/methods/{id}/showcases/{showcase_id}`. Read with `parseExactJson`,
   * so an integer past `Number.MAX_SAFE_INTEGER` in its document is a `bigint`.
   *
   * It reads for the holding organization's members alone. Takes a bare catalog id, as `getMethod`
   * does, and refuses a showcase id as `withdrawMethodShowcase` does, before any request. Throws
   * `ApiResponseError`: `404` `pipelex.catalog.not_found` for a method the organization does not
   * hold and for a showcase it does not have, the latter's `params.resource` being `example`, and
   * `409` `pipelex.catalog.being_deleted` while its erasure is pending, under way or stopped. An
   * answer that does not read as a detail (`methodShowcaseDetailFault`) is an answer the SDK cannot
   * read, thrown as an `ApiResponseError` too, its signed links redacted.
   */
  async getMethodShowcase(
    methodId: string,
    showcaseId: string,
    options: MethodShowcaseReadOptions = {},
  ): Promise<MethodShowcaseDetail> {
    const call = "getMethodShowcase";
    const endpoint = `${methodPath(methodId, call)}/showcases/${idPathSegment(showcaseId, call, SHOWCASE_ID_ARGUMENT)}`;
    return this.requestMethodShowcaseDetail(endpoint, options);
  }

  /**
   * The showcases of the tree a published version holds, oldest first —
   * `GET /v1/methods/{id}/versions/{n}/showcases` — for every reader of that version, another
   * organization's on a public method included. `items` is empty when none is frozen. A showcase of
   * a tree no published version holds is never read through this route.
   *
   * Takes a bare catalog id, as `getMethod` does, and the version number. `options.signal` cancels
   * the read. Throws `RequestArgumentError` for a `version` that is not a positive integer, before
   * any request. Throws `ApiResponseError`: `404` `pipelex.catalog.not_found` for an unknown method
   * or another organization's internal one, its `params.resource` `method`, and for a version the
   * method never published, its `params.resource` `version`; and `409`
   * `pipelex.catalog.being_deleted` while the erasure of the caller's own method is pending, under
   * way or stopped. An answer whose `items` is not an array is an answer the SDK cannot read, thrown
   * as an `ApiResponseError` too; an entry that does not read as a summary is left out.
   */
  async listMethodVersionShowcases(
    methodId: string,
    version: number,
    options: MethodShowcaseReadOptions = {},
  ): Promise<MethodShowcaseList> {
    const endpoint = methodVersionShowcasesPath(methodId, version, "listMethodVersionShowcases");
    return this.requestMethodShowcaseList(endpoint, options);
  }

  /**
   * One showcase of the tree a published version holds, in full, with a short-lived link to each of
   * its files — `GET /v1/methods/{id}/versions/{n}/showcases/{showcase_id}`. Read with
   * `parseExactJson`, so an integer past `Number.MAX_SAFE_INTEGER` in its document is a `bigint`. A
   * showcase of another tree reads as not found.
   *
   * The refusals are `listMethodVersionShowcases`'s, and a showcase that tree does not hold is a
   * `404` `pipelex.catalog.not_found` whose `params.resource` is `example`. The showcase id is
   * refused as `withdrawMethodShowcase` refuses it. An answer that does not read as a detail is an
   * answer the SDK cannot read, thrown as an `ApiResponseError` too, its signed links redacted.
   */
  async getMethodVersionShowcase(
    methodId: string,
    version: number,
    showcaseId: string,
    options: MethodShowcaseReadOptions = {},
  ): Promise<MethodShowcaseDetail> {
    const call = "getMethodVersionShowcase";
    const list = methodVersionShowcasesPath(methodId, version, call);
    const endpoint = `${list}/${idPathSegment(showcaseId, call, SHOWCASE_ID_ARGUMENT)}`;
    return this.requestMethodShowcaseDetail(endpoint, options);
  }

  /** The `{items}` of a route answering showcase summaries, each read as `readMethodShowcaseSummaries` reads it. */
  private async requestMethodShowcaseList(
    endpoint: string,
    options: MethodShowcaseReadOptions,
  ): Promise<MethodShowcaseList> {
    const res = await this.requestProductAnswer("GET", endpoint, undefined, {
      signal: options.signal,
    });
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    if (!Array.isArray(answer.items)) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a list of showcases whose `items` is not an array",
      );
    }
    return { ...answer, items: readMethodShowcaseSummaries(answer.items) };
  }

  /** A route answering one showcase in full, its answer read exactly and any error's links redacted. */
  private async requestMethodShowcaseDetail(
    endpoint: string,
    options: MethodShowcaseReadOptions,
  ): Promise<MethodShowcaseDetail> {
    const res = withLinks(
      await this.requestProductAnswer("GET", endpoint, undefined, { signal: options.signal }),
    );
    const answer = this.readObjectAnswer<Record<string, unknown>>(
      "GET",
      endpoint,
      res,
      {},
      parseExactJson,
    );
    const fault = methodShowcaseDetailFault(answer);
    if (fault !== null) {
      throw this.unreadableAnswer("GET", `/${API_PREFIX}/${endpoint}`, res, `a showcase ${fault}`);
    }
    const detail = answer as unknown as MethodShowcaseDetail;
    return { ...detail, document: withPresentContracts(detail.document) };
  }

  /**
   * Set which catalogs of a method have their layouts switched off —
   * `PUT /v1/methods/{id}/layouts-off` — and return the method, its `layouts_off` the list as held.
   *
   * `catalogs` is the whole list and replaces the one held, each catalog id once, at most 8, empty
   * when every design is on: to change one, read `layouts_off` and write the new list. The switch
   * acts at once, with no publish, and holds across every publish. A layout switched off is kept,
   * and `listMethodLayouts` still answers it; a host draws the plain page instead. Like a rename, it
   * never moves the draft token, so the `updated_at` a caller holds stays valid.
   *
   * The last write to land is the one held. `options.idempotencyKey` is sent as the
   * `Idempotency-Key` header, so a write whose answer was lost is sent again under the same key and
   * answered as the first was (`MethodLayoutsOffOptions`).
   *
   * The write changes the method, so it takes an `admin` or a `member` of the method's
   * organization. Takes a bare catalog id, as `getMethod` does. Throws `RequestArgumentError` before
   * any request for `catalogs` that is not an array; its entries are sent as given. Throws
   * `ApiResponseError`: `404` `pipelex.catalog.not_found` for an unknown method or another
   * organization's, a public one included; `403` `auth.forbidden` naming the `member` requirement
   * for a `runner` or a caller with no recognised role; `409` `pipelex.catalog.being_deleted` while
   * the method's erasure is pending, under way or stopped; `413` `request.too_large` for a list that
   * would leave the method too large to publish, which a list that does not grow never is; and
   * `422` `request.invalid` for more than 8 catalogs, a catalog named twice or one that is not a
   * slug. Under an idempotency key, `409` `request.idempotency_conflict` for the key sent with a
   * different list and `409` `request.idempotency_key_in_use` while its earlier request is still
   * being handled; a key that is not 1 to 255 visible ASCII characters is a `RequestArgumentError`
   * before any request.
   */
  async setMethodLayoutsOff(
    methodId: string,
    catalogs: readonly string[],
    options: MethodLayoutsOffOptions = {},
  ): Promise<MethodData> {
    const call = "setMethodLayoutsOff";
    const endpoint = `${methodPath(methodId, call)}/layouts-off`;
    if (!Array.isArray(catalogs)) {
      throw argumentRefusal(
        call,
        LAYOUTS_OFF_CATALOGS_ARGUMENT,
        describeNumberArgument(catalogs),
        "not_a_list",
      );
    }
    const idempotencyKey = idempotencyKeyOf(options, "set the layouts off");
    return this.requestMethodData("PUT", endpoint, { catalogs }, { idempotencyKey });
  }

  // ── An app's fixed inputs (`/v1/methods/{id}/fixed-inputs`) ─────────────
  // A builder fixes the value of an input once, on the app, and the host shows the app's runners
  // only the other inputs, merging the fixed values into every run it starts under the person's
  // own. Every route answers the whole map, read with `parseExactJson`, since a value is a person's
  // data, and checked by `methodFixedInputsFault`, its entries read one by one
  // (`readMethodFixedInputs`). See `docs/method-fixed-inputs.md`.

  /**
   * Every input a builder fixed on a method's app — `GET /v1/methods/{id}/fixed-inputs` — keyed by
   * input name, in the order the inputs were first fixed; `fixed` is empty when none is.
   *
   * Every member of the organization that holds the method reads it, the runner role included,
   * since a runner's host needs the values to send them. The platform never checks a value against
   * the method's inputs: a host sends a fixed value only for an input the version it runs declares,
   * under the person's own inputs, and treats a value whose concept differs from the one that
   * version declares as stale. Takes a bare catalog id, as `getMethod` does, and `options.signal`
   * cancels the read. Throws `ApiResponseError`: `404` `pipelex.catalog.not_found` for an unknown
   * method or another organization's, a public one included, and `409`
   * `pipelex.catalog.being_deleted` while its erasure is pending, under way or stopped. An answer
   * that does not read as the map is an answer the SDK cannot read, thrown as an
   * `ApiResponseError` too; an entry that does not read as a fixed input is left out.
   */
  async getMethodFixedInputs(
    methodId: string,
    options: MethodFixedInputsReadOptions = {},
  ): Promise<MethodFixedInputs> {
    const endpoint = `${methodPath(methodId, "getMethodFixedInputs")}/fixed-inputs`;
    return this.requestMethodFixedInputs("GET", endpoint, undefined, { signal: options.signal });
  }

  /**
   * Fix one input of a method's app to `value` —
   * `PUT /v1/methods/{id}/fixed-inputs/{input_name}` — replacing the value it held, and answer the
   * whole map.
   *
   * `value` is in the run wire's own shape, `{ concept, content }`, and the client sends those two
   * members and nothing else, the route's body being closed, so a value read back from the map can
   * be passed as it is. `content` is written with `stringifyExactJson`, so a `bigint` goes as its
   * exact digits. The platform holds the value to the checks a run's inputs are held to, refusing it
   * with the problem a run would answer, and copies a file a run made into the organization's
   * `assets/`, the value then naming the copy. It never checks the value against the method's
   * inputs: an input the method does not declare is stored as any other.
   *
   * The write changes the app, so it takes an `admin` or a `member` of the method's organization.
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header (`MethodFixedInputWriteOptions`).
   * Takes a bare catalog id, as `getMethod` does. Throws `RequestArgumentError` before any request
   * for an input name that is empty, `.` or `..`, or holds a lone surrogate, for a `value` that is
   * not an object, whose `concept` is not a non-empty string, that has no `content` or whose
   * `content` holds a number that is not finite, which JSON would send as `null`, and for a
   * malformed idempotency key; the platform judges the rest of the name's and the value's shape.
   * Throws `ApiResponseError`: `403` `auth.forbidden` naming the `member` requirement for a
   * `runner`; `404` `pipelex.catalog.not_found` for an unknown method or another organization's;
   * `409` `pipelex.catalog.being_deleted` during its erasure; `413` `request.too_large` for a map
   * that would no longer fit the one item that holds it; `422` `request.invalid` for an input name
   * that is not a snake_case identifier of at most 64 characters, a concept over 256 characters, a
   * content nesting deeper than 64 levels, or a stored file that is neither an upload nor a run's
   * file; the run inputs' own refusals, `403` `pipelex.org.mismatch`, `422`
   * `pipelex.storage.uri_invalid`, `422` `security.input_url_refused` and `422`
   * `pipelex.security.reserved_key`; `422` `input.reference_not_found` for a file of a deleted run
   * and `422` `input.too_large` for one too large to copy; and `503` `runtime.unavailable`, with
   * `retry` `yes`, when the map kept changing under the write. Nothing is stored on any of them.
   */
  async fixMethodInput(
    methodId: string,
    inputName: string,
    value: FixedInputValue,
    options: MethodFixedInputWriteOptions = {},
  ): Promise<MethodFixedInputs> {
    const call = "fixMethodInput";
    const endpoint = methodFixedInputPath(methodId, inputName, call);
    const body = fixedInputBody(value, call);
    const idempotencyKey = idempotencyKeyOf(options, "fix the input");
    return this.requestMethodFixedInputs("PUT", endpoint, body, { idempotencyKey });
  }

  /**
   * Unfix one input of a method's app, so its runners give it again —
   * `DELETE /v1/methods/{id}/fixed-inputs/{input_name}` — and answer the whole map. An input that
   * was not fixed answers the map unchanged, so a retry is safe.
   *
   * The write takes an `admin` or a `member`, as `fixMethodInput` does, and
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header. Throws `RequestArgumentError`
   * before any request for a method id or an input name `fixMethodInput` refuses and for a
   * malformed idempotency key. Throws `ApiResponseError`: `403` `auth.forbidden` for a `runner`,
   * `404` `pipelex.catalog.not_found`, `409` `pipelex.catalog.being_deleted`, `422`
   * `request.invalid` for an input name that is not a snake_case identifier of at most 64
   * characters, and `503` `runtime.unavailable` when the map kept changing under the write.
   */
  async unfixMethodInput(
    methodId: string,
    inputName: string,
    options: MethodFixedInputWriteOptions = {},
  ): Promise<MethodFixedInputs> {
    const call = "unfixMethodInput";
    const endpoint = methodFixedInputPath(methodId, inputName, call);
    const idempotencyKey = idempotencyKeyOf(options, "unfix the input");
    return this.requestMethodFixedInputs("DELETE", endpoint, undefined, { idempotencyKey });
  }

  /** A fixed-inputs route's answer, the whole map, read exactly and checked as `readMethodFixedInputs` reads it. */
  private async requestMethodFixedInputs(
    method: HttpMethod,
    endpoint: string,
    body: unknown,
    options: { signal?: AbortSignal; idempotencyKey?: string },
  ): Promise<MethodFixedInputs> {
    const res = await this.requestProductAnswer(method, endpoint, body, options);
    const answer = this.readObjectAnswer<Record<string, unknown>>(
      method,
      endpoint,
      res,
      {},
      parseExactJson,
    );
    const fault = methodFixedInputsFault(answer);
    if (fault !== null) {
      throw this.unreadableAnswer(method, `/${API_PREFIX}/${endpoint}`, res, fault);
    }
    return readMethodFixedInputs(answer);
  }

  /**
   * Copy a method into an organization the caller may change methods in —
   * `POST /v1/methods/{id}/copy`: the method's own organization for a duplicate, another team, or
   * the caller's personal workspace.
   *
   * The copy is a new, unpublished method of the destination, the caller's, holding the
   * original's draft tree (the same `draft_digest`), its name unless `name` gives another, its
   * form inputs and every saved example, each stored file they name copied into the destination,
   * and `copied_from` naming the original. Published versions and runs are not copied, and the
   * original stays as it was. The copy takes the draft, never the latest published version; with
   * `expected_draft_updated_at`, it takes exactly the draft the caller last saw.
   *
   * **Another organization's public method copies too**, a template of the catalog among them,
   * from its latest published version rather than its draft: that version's tree, description and
   * categories, and the method's examples, never the owner's form inputs, with `copied_from`
   * naming the `version`. Leave `expected_draft_updated_at` out then: sent with such a method, it
   * is refused with a `422` `request.invalid` naming it.
   *
   * The answer is a `MethodCopyResult` discriminated on `outcome` — branch on it: `copied` with
   * the copy as `method`, `examples_copied`, `stored_files_copied` and the counts reserved for
   * showcases, `showcases_copied` and `layouts_copied`; `refused` with the
   * `reason` `bundle_names_other_storage`, a `message` and every `references` entry (`{ path, uri
   * }`) a `.mthds` file of the tree holds that the destination cannot read and, in a duplicate,
   * that names a file under the original's run files, which erasing the original would remove,
   * nothing written.
   *
   * The route serves web sessions only: a Pipelex API key belongs to one organization and cannot
   * speak for another. `options.idempotencyKey` is sent as the `Idempotency-Key` header, so a copy
   * sent again under the same key is answered with the first one's answer rather than copied
   * twice (see `MethodCopyRequestOptions`).
   *
   * Takes a bare catalog id, as `getMethod` does. Sends `destination_org_id` and, when given,
   * `name` and `expected_draft_updated_at`, and nothing else: the body is closed, and a `null`
   * reads as not given. Throws `RequestArgumentError` before any request for a
   * `destination_org_id` that is not a non-empty string, a `name` or an
   * `expected_draft_updated_at` given that is not a string, and a malformed idempotency key.
   * Throws `ApiResponseError` when no verdict was produced, each refusal writing nothing a reader
   * sees but for the `503` whose `detail` names the copy: `403` `auth.forbidden` for a request
   * that is not from a web session, or for a role that may not change methods, in the method's
   * organization or in the destination; `404` `pipelex.org.not_found` for a destination the
   * caller does not belong to, still being set up or unknown, alike; `404`
   * `pipelex.catalog.not_found` for an unknown method and for another organization's internal
   * one; `409` `pipelex.catalog.being_deleted` while the erasure of the caller's own method runs;
   * `409` `pipelex.catalog.update_conflict` for a draft that moved since
   * `expected_draft_updated_at`; a `409` whose `domain` is `runtime` and `retry` `no`, for a
   * draft whose tree the method's organization holds no record of or no longer holds every file
   * of; `413`
   * `request.too_large` for a copied example, or the copy's row, too large for one stored item,
   * the row keeping room for the summary a publish adds, so a `name` that would leave none is
   * refused; `422` `request.invalid` for a body that does not validate, such as a name holding a
   * lone surrogate; `422` `pipelex.catalog.copy_too_large` past one of the copy's bounds on the
   * stored files it copies, named by the problem's `limit` member (`MethodCopyLimit`); a `502`
   * `runtime.unavailable`, with `retry` `yes`, when the platform could not read the caller's
   * memberships; a `503` `pipelex.storage.unavailable`, with `retry` `yes`, when storage failed,
   * and a `500` `pipelex.storage.not_configured`, with `retry` `no`, when the platform has no
   * usable credentials for storage; and a `503` `runtime.unavailable`, with `retry` `yes`, past
   * the copy's deadline, when a stored file it copies is written over meanwhile, or when DynamoDB
   * fails. When DynamoDB failed both the copy's row write and the read that would confirm it,
   * that `503`'s `detail` names the copy's method id: the copy may stand in the destination, so
   * look for that id there before copying again, since a retry may make a second copy. An answer
   * whose `outcome` is neither arm's, a `copied` one whose `method` is not an object or a
   * `refused` one whose `references` is not an array, is an answer the SDK cannot read, thrown as
   * an `ApiResponseError` too.
   */
  async copyMethod(
    methodId: string,
    input: MethodCopyInput,
    options: MethodCopyRequestOptions = {},
  ): Promise<MethodCopyResult> {
    const call = "copyMethod";
    const endpoint = `${methodPath(methodId, call)}/copy`;
    const {
      destination_org_id: destinationOrgId,
      name,
      expected_draft_updated_at: token,
    } = (input as Partial<MethodCopyInput> | undefined) ?? {};
    const body: Record<string, unknown> = {
      destination_org_id: requireNonEmptyId(destinationOrgId, call, COPY_DESTINATION_ARGUMENT),
    };
    if (name != null) {
      if (typeof name !== "string") {
        throw argumentRefusal(
          call,
          COPY_NAME_ARGUMENT,
          describeNumberArgument(name),
          "not_a_string",
        );
      }
      body.name = name;
    }
    if (token != null) {
      if (typeof token !== "string") {
        throw argumentRefusal(
          call,
          COPY_DRAFT_TOKEN_ARGUMENT,
          describeNumberArgument(token),
          "not_a_string",
        );
      }
      body.expected_draft_updated_at = token;
    }
    const idempotencyKey = idempotencyKeyOf(options, "copy the method");
    const res = await this.requestProductAnswer("POST", endpoint, body, { idempotencyKey });
    // Read exactly, as every answer carrying a method is: its `input_data` is a person's data.
    const answer = this.readObjectAnswer<Record<string, unknown>>(
      "POST",
      endpoint,
      res,
      {},
      parseExactJson,
    );
    let fault: string | undefined;
    switch (answer.outcome) {
      case "copied":
        if (!isPlainObject(answer.method)) {
          fault = "a `copied` copy result whose `method` is not an object";
        }
        break;
      case "refused":
        if (!Array.isArray(answer.references)) {
          fault = "a `refused` copy result whose `references` is not an array";
        }
        break;
      default:
        fault = `a copy result whose \`outcome\` is not ${inWords(
          METHOD_COPY_OUTCOMES.map((outcome) => `\`${outcome}\``),
          "or",
        )}`;
    }
    if (fault !== undefined) {
      throw this.unreadableAnswer("POST", `/${API_PREFIX}/${endpoint}`, res, fault);
    }
    return answer as unknown as MethodCopyResult;
  }

  /**
   * Erase a method and everything it produced — `DELETE /v1/methods/{id}`.
   *
   * **Asynchronous, and the return value says so.** The platform answers `202`
   * the moment it has claimed the method and terminated its in-flight
   * workflows; the rest of the cascade (runs, events, S3 objects) is enqueued.
   * So a resolved promise means "accepted", never "gone" — completion is the
   * method's row disappearing from `listMethods`, not any field of the
   * acceptance body. Until then the row stays listed with a `deletion_state`,
   * which is what lets a UI render it as "Deleting…", while `getMethod` refuses
   * it with a `409`.
   *
   * A double-clicked delete is safe: the claim is a conditional write, so the
   * second call is an `ApiResponseError` (`409` `pipelex.catalog.being_deleted`) rather than a
   * second cascade over the same runs. An unknown or foreign-org id is a `404`. The
   * erasure deletes the method's published versions with the rest. Takes a bare catalog id,
   * as `getMethod` does: the whole method is erased, never one of its versions.
   */
  async deleteMethod(methodId: string): Promise<MethodDeletionAccepted> {
    return this.requestProduct("DELETE", methodPath(methodId, "deleteMethod"));
  }

  // ── Method examples (`/v1/methods/{id}/examples`) ──────────────────────
  //
  // Every example route takes a bare catalog id, as `getMethod` does, and answers `404`
  // `pipelex.catalog.not_found` for an unknown method or example and `409`
  // `pipelex.catalog.being_deleted` while the method's erasure runs. The writes are `403` to a
  // read-only key, which may still read.
  //
  // Every answer carrying an example is read with `parseExactJson`, so an integer past
  // `Number.MAX_SAFE_INTEGER` in its inputs, which another client may have saved, is a `bigint`
  // holding its exact digits, and every request body is written with `stringifyExactJson`, so
  // such inputs go back digit for digit, to `updateMethodExample` or as a run's inputs. Each
  // example is checked by `readMethodExample`: one missing a field the Python SDK's model
  // requires, or holding one of another type, is an answer the SDK cannot read.

  /**
   * Save an example on a method — `POST /v1/methods/{id}/examples`: a named set of inputs, and
   * with `run_id`, a run of this method that used exactly those inputs, recorded as its latest
   * run. Answers the example as stored, at `input_revision` 1.
   *
   * Sends `name`, `inputs` and, when given, `run_id`, and nothing else: the route's body is
   * closed, and a `null` `run_id` reads as not given. Throws `RequestArgumentError` before any
   * request when `name` or `inputs` is not given (`null` counting as not given), and for a
   * `run_id` that is given but is not a non-empty string. Throws `ApiResponseError`: `404`
   * `run.not_found` for a `run_id` that is not one of this method's runs in the caller's
   * organization, with nothing written; `413` `request.too_large` for an example larger than one
   * stored item holds; `422` for a name that is empty, blank or over 200 characters, or inputs
   * that are not a JSON object; and the codes every example route answers.
   */
  async createMethodExample(
    methodId: string,
    input: MethodExampleCreateInput,
  ): Promise<MethodExample> {
    const endpoint = `${methodPath(methodId, "createMethodExample")}/examples`;
    const {
      name,
      inputs,
      run_id: runId,
    } = (input as Partial<MethodExampleCreateInput> | undefined) ?? {};
    requireNameAndInputs(name, inputs, "createMethodExample", "the example's name and its inputs");
    const body: Record<string, unknown> = { name, inputs };
    if (runId != null) {
      body.run_id = requireNonEmptyId(runId, "createMethodExample", CREATE_RUN_ID_ARGUMENT);
    }
    return this.requestMethodExample("POST", endpoint, body);
  }

  /**
   * One page of a method's examples, oldest first, inputs included —
   * `GET /v1/methods/{id}/examples`.
   *
   * Pass the page's `nextCursor` back as `cursor` to continue; `null` is the last page. A page
   * may be short while `nextCursor` is set, because the platform reads examples whole and stops
   * a read at 1 MB; `iterateMethodExamples` follows the cursor for a caller that wants them all.
   *
   * Throws `ApiResponseError`: `422` `request.invalid` for a cursor the listing did not issue for
   * this method or a `limit` outside 1 to 100, and the codes every example route answers. A page
   * whose `items` is not an array, whose `next_cursor` is neither a string nor `null`, or one of
   * whose items is not an example `readMethodExample` can read, is an answer the SDK cannot read,
   * thrown as an `ApiResponseError` too. An example whose inputs hold an integer past the safe
   * range is read like any other, that integer as a `bigint`.
   */
  async listMethodExamples(
    methodId: string,
    query: ListMethodExamplesQuery = {},
  ): Promise<MethodExamplePage> {
    const search = productQuery({ limit: query.limit, cursor: query.cursor });
    const endpoint = `${methodPath(methodId, "listMethodExamples")}/examples${search}`;
    return this.requestPage<MethodExample>(endpoint, {
      parse: parseExactJson,
      item: (row, res) => this.readMethodExample("GET", endpoint, res, row, "a page item"),
    });
  }

  /**
   * Every example of a method, oldest first, streamed — follows the cursor of
   * `listMethodExamples` for you.
   *
   * ```ts
   * for await (const example of client.iterateMethodExamples(methodId)) {
   *   rerun(example); // stop whenever you like
   * }
   * ```
   *
   * An iterator rather than an all-at-once list, for the reason `iterateMethods` is one: a
   * helper returning an array needs a page cap, and a cap returns a truncated list with no
   * error. It runs the same loop as `iterateMethods` and `iterateRuns`, so it keeps going through
   * a short or empty page that carries a cursor, stops on a `null` cursor or on a cursor the
   * server failed to advance, and throws `PagingNotTerminatingError` past the same page ceiling.
   *
   * Throws `RequestArgumentError` at the call, before the iterator is pulled or anything is sent,
   * for a method id `listMethodExamples` refuses: a suffixed one, or one that is empty, `.` or `..`
   * or holds a lone surrogate.
   */
  iterateMethodExamples(
    methodId: string,
    query: Omit<ListMethodExamplesQuery, "cursor"> = {},
  ): AsyncGenerator<MethodExample, void, undefined> {
    // Checked here rather than in a generator's body, which runs only once the iterator is pulled
    // and would refuse the id at the first pull, away from the call that passed it.
    methodPath(methodId, "iterateMethodExamples");
    return followCursor("listMethodExamples", (cursor) =>
      this.listMethodExamples(methodId, { ...query, cursor }),
    );
  }

  /**
   * One example of a method — `GET /v1/methods/{id}/examples/{example_id}`, read consistently,
   * so an example saved a moment ago is found.
   *
   * Throws `RequestArgumentError` for an example id that is empty, `.` or `..`, or holds a lone
   * surrogate, before any request. Throws `ApiResponseError`: `422` for an example id longer
   * than one can be (64 characters), and the codes every example route answers.
   */
  async getMethodExample(methodId: string, exampleId: string): Promise<MethodExample> {
    const endpoint = methodExamplePath(methodId, exampleId, "getMethodExample");
    return this.requestMethodExample("GET", endpoint);
  }

  /**
   * Rename an example, give it new inputs, or both —
   * `PATCH /v1/methods/{id}/examples/{example_id}` — and return it as it now stands.
   *
   * **New inputs raise `input_revision` by one and clear `latest_run_id`**, since the run no
   * longer shows what the inputs produce; inputs that are the same as the stored ones, their
   * keys in another order included, change nothing, while `3` becoming `3.0` is a change. A
   * rename alone keeps both. The edit takes no revision or token: the latest-run write is what
   * the revision guards. Sends `name` and `inputs` when given, and nothing else; `null` reads as
   * not given, as the platform reads it.
   *
   * **Send `inputs` only when they changed.** Inputs read from an example and sent back unchanged
   * are a change for the platform when they hold a float with no fractional part, `3.0`, which
   * JavaScript reads as `3` (see `MethodExample.inputs`): they raise the revision and clear the
   * latest run. A rename sent alone never does. An integer past `Number.MAX_SAFE_INTEGER` is no
   * such case: it reads as a `bigint` and is sent back as its exact digits.
   *
   * Throws `RequestArgumentError` before any request for an example id that is empty, `.` or
   * `..`, or when neither `name` nor `inputs` is given. Throws `ApiResponseError`: `413`
   * `request.too_large` for inputs larger than one stored item holds, `422` for a name that is
   * empty, blank or over 200 characters, or inputs that are not a JSON object, a `503` that wrote
   * nothing, safe to retry, when concurrent edits kept landing under the write, and the codes
   * every example route answers.
   */
  async updateMethodExample(
    methodId: string,
    exampleId: string,
    input: MethodExampleUpdateInput,
  ): Promise<MethodExample> {
    const endpoint = methodExamplePath(methodId, exampleId, "updateMethodExample");
    const { name, inputs } = (input as Partial<MethodExampleUpdateInput> | undefined) ?? {};
    const body: Record<string, unknown> = {};
    if (name != null) body.name = name;
    if (inputs != null) body.inputs = inputs;
    if (Object.keys(body).length === 0) {
      throw new RequestArgumentError(
        "updateMethodExample() needs a new name, new inputs, or both; got neither.",
        { problem: argumentInvalidProblem("name", "nothing_to_update") },
      );
    }
    return this.requestMethodExample("PATCH", endpoint, body);
  }

  /**
   * Record a run as an example's latest —
   * `PUT /v1/methods/{id}/examples/{example_id}/latest-run` — **only while the example still
   * holds the revision whose inputs the run used**.
   *
   * `input_revision` is the example's `input_revision` the caller read when it started the run
   * with the example's inputs; the platform trusts it and does not compare the run's own inputs.
   * The answer is a `MethodExampleLatestRunResult` discriminated on `outcome` — branch on it:
   * `recorded`, the run is now the example's latest; `stale`, the example's inputs were edited
   * since and nothing was written. A stale run is the expected end of a run that outlasted an
   * edit, so it is answered, never thrown. Both arms carry the `example` as it stands.
   *
   * Throws `RequestArgumentError` before any request, checking in this order: an example id that is
   * empty, `.` or `..`, or holds a lone surrogate, a `run_id` that is not a non-empty string, and
   * an `input_revision` that is not a positive integer. Throws `ApiResponseError` when no verdict
   * was produced: `404` `pipelex.catalog.not_found` for an example deleted since, `404`
   * `run.not_found` for a run that is not one of this method's, with nothing written, and the codes
   * every example route answers. An answer whose `outcome` is neither arm's, or whose `example` is
   * not an example `readMethodExample` can read, is an answer the SDK cannot read, thrown as an
   * `ApiResponseError` too, read as `publishMethod` reads its verdict.
   */
  async recordMethodExampleLatestRun(
    methodId: string,
    exampleId: string,
    input: MethodExampleLatestRunInput,
  ): Promise<MethodExampleLatestRunResult> {
    const call = "recordMethodExampleLatestRun";
    const endpoint = `${methodExamplePath(methodId, exampleId, call)}/latest-run`;
    const { run_id: runId, input_revision: revision } =
      (input as Partial<MethodExampleLatestRunInput> | undefined) ?? {};
    const run = requireNonEmptyId(runId, call, RECORD_RUN_ID_ARGUMENT);
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
      throw argumentRefusal(
        call,
        {
          name: "input_revision",
          what: "an input_revision, the example's revision whose inputs the run used, a positive integer",
        },
        describeNumberArgument(revision),
        "not_a_positive_integer",
      );
    }
    const res = await this.requestProductAnswer("PUT", endpoint, {
      run_id: run,
      input_revision: revision,
    });
    const { answer, outcome, subject } = this.readVerdict("PUT", endpoint, res, {
      verdict: "a latest-run result",
      outcomes: ["recorded", "stale"],
      member: "example",
      parse: parseExactJson,
      // Checked once, by the check every example the client hands back goes through.
      readMember: (value) =>
        this.readMethodExample("PUT", endpoint, res, value, "a latest-run result's `example`"),
    });
    return { ...answer, outcome, example: subject } as MethodExampleLatestRunResult;
  }

  /**
   * Save the build assistant's test inputs as its example of the method —
   * `POST /v1/methods/{id}/examples/assistant-save` — **never writing over a person's edit**.
   *
   * The assistant keeps one example of a method current with its test inputs, until a person
   * edits that example's inputs. Find its example as the method's newest with `kept_by_assistant`
   * true (`listMethodExamples` answers them oldest first), and send its `example_id` with the
   * `input_revision` you read it at. The platform writes the inputs into it only while it still
   * exists, still carries the flag and still holds that revision, in one conditional write that it
   * never retries. Otherwise, and when no example is named, which is how the first save on a
   * method creates the assistant's example, it saves the inputs as a new example flagged as the
   * assistant's, under `name`.
   *
   * The answer is a `MethodExampleAssistantSaveResult` discriminated on `outcome` — branch on it:
   * `kept`, the named example now holds the inputs, its name untouched; `created`, a new example
   * holds them. Both carry the `example`, which is the assistant's from then on. A retry of a save
   * that landed answers `kept` and writes nothing again.
   *
   * Sends `name`, `inputs` and, when given, `example_id` with `input_revision`, and nothing else:
   * the body is closed, and `null` reads as not given. Throws `RequestArgumentError` before any
   * request when `name` or `inputs` is not given, for an `example_id` that is not a non-empty
   * string or an `input_revision` that is not a positive integer, and when only one of the two is
   * given. Throws `ApiResponseError`: `403` `auth.forbidden` for a role that may not change
   * methods, such as a runner; `413` `request.too_large` for an example larger than one stored item
   * holds; `422` for a name that is empty, blank or over 200 characters, or inputs that are not a
   * JSON object; and the codes every example route answers. An answer whose `outcome` is neither
   * arm's, or whose `example` is not an example `readMethodExample` can read, is an answer the SDK
   * cannot read, thrown as an `ApiResponseError` too.
   */
  async saveAssistantMethodExample(
    methodId: string,
    input: MethodExampleAssistantSaveInput,
  ): Promise<MethodExampleAssistantSaveResult> {
    const call = "saveAssistantMethodExample";
    const endpoint = `${methodPath(methodId, call)}/examples/assistant-save`;
    const {
      name,
      inputs,
      example_id: exampleId,
      input_revision: revision,
    } = (input as Partial<MethodExampleAssistantSaveInput> | undefined) ?? {};
    requireNameAndInputs(name, inputs, call, "the name a new example takes and the inputs");
    const body: Record<string, unknown> = { name, inputs };
    if (exampleId != null) {
      body.example_id = requireNonEmptyId(exampleId, call, ASSISTANT_EXAMPLE_ID_ARGUMENT);
    }
    if (revision != null) {
      if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
        throw argumentRefusal(
          call,
          ASSISTANT_REVISION_ARGUMENT,
          describeNumberArgument(revision),
          "not_a_positive_integer",
        );
      }
      body.input_revision = revision;
    }
    if ((body.example_id === undefined) !== (body.input_revision === undefined)) {
      throw new RequestArgumentError(
        `${call}() names the assistant's example by both its example_id and the input_revision ` +
          `it was read at, or neither; got only ${body.example_id === undefined ? "input_revision" : "example_id"}.`,
        {
          problem: argumentInvalidProblem(
            body.example_id === undefined ? "example_id" : "input_revision",
            "missing",
          ),
        },
      );
    }
    const res = await this.requestProductAnswer("POST", endpoint, body);
    const { answer, outcome, subject } = this.readVerdict("POST", endpoint, res, {
      verdict: "an assistant save result",
      outcomes: ["kept", "created"],
      member: "example",
      parse: parseExactJson,
      readMember: (value) =>
        this.readMethodExample(
          "POST",
          endpoint,
          res,
          value,
          "an assistant save result's `example`",
        ),
    });
    return { ...answer, outcome, example: subject } as MethodExampleAssistantSaveResult;
  }

  /**
   * Delete an example — `DELETE /v1/methods/{id}/examples/{example_id}`. The platform answers
   * `204`. Deleting the example leaves its latest run in the method's history.
   *
   * Throws `RequestArgumentError` for an example id that is empty, `.` or `..`, before any request:
   * `..` would address the method, and its erasure would answer the delete. Throws
   * `ApiResponseError`: `404` `pipelex.catalog.not_found` when there is no such example, one
   * already deleted included, and the codes every example route answers.
   */
  async deleteMethodExample(methodId: string, exampleId: string): Promise<void> {
    await this.requestProduct(
      "DELETE",
      methodExamplePath(methodId, exampleId, "deleteMethodExample"),
    );
  }

  /** The caller's org memberships + active-org feature flags — `GET /v1/organizations/memberships`. */
  async listMemberships(): Promise<MembershipsResponse> {
    return this.requestProduct("GET", "organizations/memberships");
  }

  /** Create an organization — `POST /v1/organizations`. */
  async createOrganization(input: { name: string }): Promise<Membership> {
    return this.requestProduct("POST", "organizations", input);
  }

  /** Rename an organization — `PATCH /v1/organizations/{org_id}`. */
  async renameOrganization(orgId: string, input: { name: string }): Promise<Membership> {
    const segment = idPathSegment(orgId, "renameOrganization", ORG_ID_ARGUMENT);
    return this.requestProduct("PATCH", `organizations/${segment}`, input);
  }

  /**
   * The branding of the caller's active organization — `GET /v1/branding`: its default kit, named
   * by its `kit_id` and `kit_name`, both `null` for an organization with no kit. Its name, its light
   * and dark colour sets, its square and wide logos with their dark variants, its preset, shell
   * and typeface, its design system, and whether it holds the white-label entitlement. Any role
   * reads it, `runner` included, by web session or API key, so an app scaffolded from the
   * method-app template reads its organization's branding with its own key. A personal workspace,
   * or a team that set nothing, answers every colour and logo `null`, no preset, shell or typeface
   * and no design system. A logo's `uri` is a `pipelex-storage://` reference, which
   * `resolveStorageUrl` turns into a short-lived link to its bytes. An answer without one of the
   * dark logos, the three ids or the design system, as a platform that predates them sends, reads
   * it as `null`, and one without `white_label` reads it as `false`. Its `revision`, `null` for an
   * organization with no kit, is what `updateOrganizationBranding` sends back as
   * `expected_revision` to land only over the kit read; an answer without one reads it as `null`.
   *
   * Throws `ApiResponseError`: `403` `pipelex.org.required` when the caller has no active
   * organization, `404` when its row is missing, and an answer that is not a JSON object, an
   * empty one included.
   */
  async getBranding(): Promise<OrganizationBranding> {
    const answer = await this.requestProductObject<Record<string, unknown>>("GET", "branding");
    return withCheckedBrandingChoices(answer);
  }

  /**
   * Set or clear an organization's branding — `PATCH /v1/organizations/{org_id}/branding`, a
   * write into its default kit by the `admin` or the `member` role, never a `runner`; an
   * organization with no kit gets its first, the default, named after the organization. Every
   * key of `input` is optional: a value sets it, `null` clears it, and a key left out keeps its
   * value (`OrganizationBrandingUpdate`), so `{}` writes nothing. A new logo is the
   * `pipelex-storage://` URI of a file the organization uploaded on its own or of a logo of one of
   * its kits, which the platform reads and measures, then copies under `branding/`: the answer's
   * `uri` is that copy, and sending
   * it back unchanged keeps the logo. The logo a write replaces or clears is erased. A preset, a
   * shell or a typeface is an id of the shape `^[a-z0-9-]{1,32}$`, stored whether or not it names
   * one that exists. A design system replaces the stored one whole, and `null` removes it. Answers
   * the branding as the write left it, read as `getBranding` reads it. `input.expected_revision`,
   * the `revision` `getBranding` answered, or `null` when it answered no kit, makes the write land
   * only over the kit read (`OrganizationBrandingUpdate`); left out, the write lands over whatever
   * the kit holds.
   *
   * Throws `RequestArgumentError` for an organization id that is empty, `.` or `..`, before any
   * request. Throws `ApiResponseError`, refusing every change of the request when it refuses one:
   * `403` `pipelex.org.mismatch` when `orgId` is not the active organization, `403`
   * `auth.forbidden` for a runner or a caller with no recognised role, `404`
   * `pipelex.org.not_found` for a missing organization, `409` `pipelex.org.not_manageable` for a
   * personal workspace, which has no branding, and `422` `request.invalid` for a colour that is
   * not `#rrggbb`, a preset, a shell or a typeface of another shape, a design system of another
   * shape, or a key the body does not know, which names the field in `location.field`: the
   * problem's own when it refuses one field alone, each item's of its `errors` when it refuses
   * several. `white_label` is such a key, since only Pipelex staff grant it, and so is `style`, the
   * retired app style. A logo's refusal names its slot's key, such as `square_logo` or
   * `dark_wide_logo`, in `location.field`: `422` `pipelex.storage.uri_invalid` for a URI that is
   * not a storage URI and `403` `pipelex.org.mismatch` for another organization's file, both on the
   * problem itself, and `422` `request.unsupported` for a file the platform refused, naming the
   * first broken rule in `params.field` and `params.reason`, a `LogoRefusalCode`, and, when several
   * rules are broken, one item per rule in its `errors`, each naming its own slot and reason. A
   * `503` `runtime.unavailable` is a failure of the platform's storage or its database, after which
   * the write may have landed or not: the same input sent again is safe, though one carrying an
   * `expected_revision` is then refused as `branding_kit_changed` when the first landed. A `409`
   * `pipelex.org.not_manageable` whose `params.reason` is `branding_kit_changed`
   * (`BrandingKitRefusalReason`), naming `expected_revision` in `location.field`, refuses a write
   * whose kit was written since it was read, writing nothing.
   */
  async updateOrganizationBranding(
    orgId: string,
    input: OrganizationBrandingUpdate,
  ): Promise<OrganizationBranding> {
    const segment = idPathSegment(orgId, "updateOrganizationBranding", ORG_ID_ARGUMENT);
    const answer = await this.requestProductObject<Record<string, unknown>>(
      "PATCH",
      `organizations/${segment}/branding`,
      input,
    );
    return withCheckedBrandingChoices(answer);
  }

  /**
   * Every branding kit of the caller's active organization — `GET /v1/branding/kits`: the kits
   * oldest first within each owner, each without its design system (`BrandingKitSummary`), and
   * which is the default.
   * The kits read are the organization's when no owner is named, a workspace's own with
   * `options.workspaceId`, and those a project's app may wear with `options.projectId` (the
   * organization's, its workspace's, then its own), the default being that owner's, and for
   * `options.projectId` the kit its app wears when it was given none (its workspace's default,
   * else the organization's), never a kit the app was given. Any role reads the organization's kits, `runner`
   * included, by web session or API key; a workspace's or a project's take a Builder or a workspace
   * admin of the workspace. An organization or a workspace with no kit, a personal workspace among
   * them, answers no kit and a `null` default, and a project a `null` default only when its
   * workspace and organization have none. Each kit's dark logos, preset, shell and typeface are read as
   * `getBranding` reads them.
   *
   * Throws `RequestArgumentError` for options naming both a workspace and a project, before any
   * request. Throws `ApiResponseError`: `404` `pipelex.org.not_found` for a workspace the caller is
   * not in, or a project of one, as for one that does not exist, and when the organization's row is
   * missing; `403` `auth.forbidden` naming `member` for a Runner of the workspace; `403`
   * `pipelex.org.required` when the caller has no active organization; and an answer that is not a
   * JSON object or whose `kits` is not an array of objects.
   */
  async listBrandingKits(options: BrandingKitOwnerOptions = {}): Promise<BrandingKitList> {
    const endpoint = `branding/kits${productQuery(brandingKitOwnerQuery("listBrandingKits", options))}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const kits: unknown = answer.kits;
    if (!Array.isArray(kits) || !kits.every(isPlainObject)) {
      const what = "a kit list whose `kits` is not an array of objects";
      throw this.unreadableAnswer("GET", `/${API_PREFIX}/${endpoint}`, res, what);
    }
    return {
      ...answer,
      default_kit_id: typeof answer.default_kit_id === "string" ? answer.default_kit_id : null,
      kits: kits.map(withCheckedKitSummaryChoices),
    } as BrandingKitList;
  }

  /**
   * One branding kit of the caller's active organization, with its design system — `GET
   * /v1/branding/kits/{kit_id}`. The kit is read among the organization's kits when no owner is
   * named, a workspace's own with `options.workspaceId`, and those a project's app may wear with
   * `options.projectId` (the organization's, its workspace's, then its own). Any role reads the
   * organization's kits, `runner` included, by web session or API key; a workspace's or a
   * project's take a Builder or a workspace admin of the workspace. Read as `getBranding` reads the
   * default kit.
   *
   * Throws `RequestArgumentError` for a kit id that is empty, `.` or `..`, and for options naming
   * both a workspace and a project, before any request. Throws `ApiResponseError`: `422`
   * `request.invalid` naming `kit_id` in `location.field` for a kit outside what was named, another
   * organization's included; `404` `pipelex.org.not_found` for a workspace the caller is not in, or
   * a project of one, as for one that does not exist; `403` `auth.forbidden` naming `member` for a
   * Runner of the workspace; `403` `pipelex.org.required` and `404` `pipelex.org.not_found` as
   * `getBranding` answers them; and an answer that is not a JSON object.
   */
  async getBrandingKit(kitId: string, options: BrandingKitOwnerOptions = {}): Promise<BrandingKit> {
    const segment = idPathSegment(kitId, "getBrandingKit", KIT_ID_ARGUMENT);
    const query = productQuery(brandingKitOwnerQuery("getBrandingKit", options));
    const answer = await this.requestProductObject<Record<string, unknown>>(
      "GET",
      `branding/kits/${segment}${query}`,
    );
    return withCheckedKitChoices(answer);
  }

  /**
   * Create a branding kit — `POST /v1/organizations/{org_id}/branding/kits`, answered `201` with
   * the kit. A write to the active organization by the `admin` or the `member` role, never a
   * `runner`, by web session. The body is `updateOrganizationBranding`'s branding keys
   * (`BrandingFieldsUpdate`) plus the kit's required `name` (`BrandingKitCreate`); a key left out
   * starts unset. The organization's first kit
   * becomes its default; any other does not, until `setDefaultBrandingKit` makes it so. A kit is
   * duplicated by creating one with another kit's values: its logos' URIs are copied into objects
   * of the new kit's own. `options.idempotencyKey` is sent as the `Idempotency-Key` header
   * (`BrandingKitWriteOptions`).
   *
   * Throws `RequestArgumentError` for an organization id that is empty, `.` or `..`, and for a
   * malformed idempotency key, before any request. Throws `ApiResponseError` with
   * `updateOrganizationBranding`'s refusals, and `409` `pipelex.org.not_manageable` whose
   * `params.reason` (`BrandingKitRefusalReason`) is `branding_kit_name_taken` for a name another
   * kit carries or `branding_kit_limit` past the most kits an organization keeps, and
   * `personal_organization` for a personal workspace; a `422` `request.invalid` naming `name`
   * for a name that is empty once trimmed, too long or holds a control character.
   */
  async createBrandingKit(
    orgId: string,
    input: BrandingKitCreate,
    options: BrandingKitWriteOptions = {},
  ): Promise<BrandingKit> {
    const endpoint = brandingKitsPath(orgId, "createBrandingKit");
    const idempotencyKey = idempotencyKeyOf(options, "create the kit");
    const res = await this.requestProductAnswer("POST", endpoint, input, { idempotencyKey });
    return withCheckedKitChoices(
      this.readObjectAnswer<Record<string, unknown>>("POST", endpoint, res),
    );
  }

  /**
   * Write into a branding kit, its name included — `PATCH
   * /v1/organizations/{org_id}/branding/kits/{kit_id}`. The body is `updateOrganizationBranding`'s
   * branding keys (`BrandingFieldsUpdate`) plus an optional `name` and an optional
   * `expected_revision` (`BrandingKitUpdate`), so a rename is `{ name }` alone, and every key left
   * out keeps its value. Answers the kit as the write left it. Who may call it is
   * `createBrandingKit`'s. `input.expected_revision`, the `revision` the kit was read at, makes the
   * write land only over the kit as it was read (`BrandingKitUpdate`); left out, the write lands
   * over whatever the kit holds.
   *
   * Throws `RequestArgumentError` for an organization or kit id that is empty, `.` or `..`, before
   * any request. Throws `ApiResponseError` with `updateOrganizationBranding`'s refusals, `409`
   * `pipelex.org.not_manageable` with the reason `branding_kit_name_taken` for a name another kit
   * carries or `branding_kit_changed`, naming `expected_revision` in `location.field`, for a kit
   * written since the revision the write expected, and `422` `request.invalid` naming `kit_id` for
   * a kit the organization does not have, one deleted while the write ran included, which then
   * writes nothing, or naming `expected_revision` for a `null` one.
   */
  async updateBrandingKit(
    orgId: string,
    kitId: string,
    input: BrandingKitUpdate,
  ): Promise<BrandingKit> {
    const call = "updateBrandingKit";
    const endpoint = `${brandingKitsPath(orgId, call)}/${idPathSegment(kitId, call, KIT_ID_ARGUMENT)}`;
    const answer = await this.requestProductObject<Record<string, unknown>>(
      "PATCH",
      endpoint,
      input,
    );
    return withCheckedKitChoices(answer);
  }

  /**
   * Make a branding kit the organization's default — `POST
   * /v1/organizations/{org_id}/branding/kits/{kit_id}/default`: `getBranding` then answers it, and
   * every method that names no kit wears it. Setting the default again answers the same. Answers
   * the kit, now `is_default`. Who may call it is `createBrandingKit`'s.
   *
   * Throws `RequestArgumentError` for an organization or kit id that is empty, `.` or `..`, before
   * any request. Throws `ApiResponseError`: `422` `request.invalid` naming `kit_id` for a kit the
   * organization does not have, and the guards' refusals `updateOrganizationBranding` names (`403`
   * `pipelex.org.mismatch`, `403` `auth.forbidden`, `404` `pipelex.org.not_found`, `409`
   * `pipelex.org.not_manageable` for a personal workspace).
   */
  async setDefaultBrandingKit(orgId: string, kitId: string): Promise<BrandingKit> {
    const call = "setDefaultBrandingKit";
    const endpoint = `${brandingKitsPath(orgId, call)}/${idPathSegment(kitId, call, KIT_ID_ARGUMENT)}/default`;
    const answer = await this.requestProductObject<Record<string, unknown>>("POST", endpoint);
    return withCheckedKitChoices(answer);
  }

  /**
   * Delete a branding kit — `DELETE /v1/organizations/{org_id}/branding/kits/{kit_id}`. Its logos
   * and its document templates, with their files, are erased, and every method whose app wore it moves to the default, each listed in the
   * answer's `moved_method_ids` (`BrandingKitDeletion`). The default kit is never deleted: make
   * another kit the default first. `options.idempotencyKey` is sent as the `Idempotency-Key`
   * header (`BrandingKitWriteOptions`). Who may call it is `createBrandingKit`'s.
   *
   * Throws `RequestArgumentError` for an organization or kit id that is empty, `.` or `..`, and for
   * a malformed idempotency key, before any request. Throws `ApiResponseError`: `409`
   * `pipelex.org.not_manageable` with the reason `default_branding_kit` for the default kit, `422`
   * `request.invalid` naming `kit_id` for a kit the organization does not have, one already
   * deleted included, the guards' refusals `setDefaultBrandingKit` names, and an answer that is not
   * a JSON object holding a `deleted_kit_id`, a `default_kit_id` (a string or `null`) and
   * `moved_method_ids` as a list of method ids.
   */
  async deleteBrandingKit(
    orgId: string,
    kitId: string,
    options: BrandingKitWriteOptions = {},
  ): Promise<BrandingKitDeletion> {
    const call = "deleteBrandingKit";
    const endpoint = `${brandingKitsPath(orgId, call)}/${idPathSegment(kitId, call, KIT_ID_ARGUMENT)}`;
    const idempotencyKey = idempotencyKeyOf(options, "delete the kit");
    const res = await this.requestProductAnswer("DELETE", endpoint, undefined, { idempotencyKey });
    const deletion = this.readObjectAnswer<Record<string, unknown>>("DELETE", endpoint, res);
    const moved: unknown = deletion.moved_method_ids;
    if (
      typeof deletion.deleted_kit_id !== "string" ||
      (deletion.default_kit_id !== null && typeof deletion.default_kit_id !== "string") ||
      !Array.isArray(moved) ||
      !moved.every((methodId) => typeof methodId === "string")
    ) {
      const what =
        "a kit deletion without its `deleted_kit_id`, `default_kit_id` or `moved_method_ids`";
      throw this.unreadableAnswer("DELETE", `/${API_PREFIX}/${endpoint}`, res, what);
    }
    return deletion as unknown as BrandingKitDeletion;
  }

  /**
   * The kit a method's surfaces wear — `GET /v1/methods/{id}/branding/kit` (`MethodBrandingKit`):
   * the `kit` its app was given through its design draft, else the kit the method's own branding
   * still names (the top-level `kit_id`), else its workspace's default kit, else the organization's
   * default; `null` when none exists. Read its id from `kit.kit_id`. The step through the method's
   * own branding goes away when the platform retires per-method branding. The top-level `kit_id` is the kit a
   * method's own branding still names, which the platform retires with per-method branding: do not
   * rely on it. A Builder of the method's workspace reads it, by web session or API key; a `runner`
   * is refused `403` `auth.forbidden` and reads the brand an app shows through `/v1/apps`. Takes a
   * bare catalog id, as `getMethod` does.
   *
   * Throws `RequestArgumentError` for a method id that is empty, `.` or `..`, or carries a version
   * suffix, before any request. Throws `ApiResponseError`: `403` `auth.forbidden` for a `runner`,
   * `404` `pipelex.catalog.not_found` for a method the organization does not hold, and an answer
   * that is not a JSON object or whose `kit` is neither an object nor `null`.
   */
  async getMethodBrandingKit(methodId: string): Promise<MethodBrandingKit> {
    const endpoint = `${methodPath(methodId, "getMethodBrandingKit")}/branding/kit`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    return this.readMethodBrandingKit("GET", endpoint, res);
  }

  /**
   * A method's kit answer, read as `readObjectAnswer` reads it, then its `kit` checked: one that is
   * missing, or neither an object nor `null`, is an answer the SDK cannot read, as the Python twin
   * reads it; an object is read as
   * `getBrandingKit` reads a kit, and a `kit_id` that is not a string as `null`.
   */
  private readMethodBrandingKit(
    method: HttpMethod,
    endpoint: string,
    res: RawResponse,
  ): MethodBrandingKit {
    const answer = this.readObjectAnswer<Record<string, unknown>>(method, endpoint, res);
    const kit: unknown = answer.kit;
    if (kit !== null && !isPlainObject(kit)) {
      const what = "a method's kit whose `kit` is missing, or neither an object nor null";
      throw this.unreadableAnswer(method, `/${API_PREFIX}/${endpoint}`, res, what);
    }
    return {
      ...answer,
      kit_id: typeof answer.kit_id === "string" ? answer.kit_id : null,
      kit: kit === null ? null : withCheckedKitChoices(kit),
    } as MethodBrandingKit;
  }

  /**
   * The design a method's app was last published with, as data — `GET
   * /v1/methods/{id}/app/design-export` (`MethodAppDesignExport`): its compiled stylesheet, its page
   * shell, its name, logos and fonts, and its designed pages. Branch on `status`: `available` with
   * the `design_export`, the version of the method it was published with and when; `no_app` when the
   * method has no app; `not_exported`, with the `app_id`, when the app was last published without its
   * design, or never published since its creation. A Builder of the method's workspace reads it, by
   * web session or API key. Takes a bare catalog id, as `getMethod` does.
   *
   * The document is served as it was stored, so a later platform may answer another schema:
   * `isDesignExport` tells a `DesignExport`, schema version 1, from an `UnknownDesignExport`, any
   * other, and narrows to it. A logo's `uri` is a
   * `pipelex-storage://` reference, whose bytes `fetchArtifact` reads. See
   * `docs/method-app-design-export.md`.
   *
   * Throws `RequestArgumentError` for a method id that is empty, `.` or `..`, or carries a version
   * suffix, before any request. Throws `ApiResponseError`: `403` `auth.forbidden` for a `runner`,
   * `404` `pipelex.catalog.not_found` for a method the organization does not hold, and an answer
   * that is not a JSON object, whose `status` is none of the three, or that lacks what its `status`
   * brings.
   */
  async getMethodAppDesignExport(methodId: string): Promise<MethodAppDesignExport> {
    const endpoint = `${methodPath(methodId, "getMethodAppDesignExport")}/app/design-export`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const fault = methodAppDesignExportFault(answer);
    if (fault !== null) {
      const what = `a method app's design export ${fault}`;
      throw this.unreadableAnswer("GET", `/${API_PREFIX}/${endpoint}`, res, what);
    }
    const unset = { method_version: null, published_at: null, design_export: null };
    switch (answer.status as MethodAppDesignExportStatus) {
      case "available":
        return answer as unknown as MethodAppDesignExportAvailable;
      case "no_app":
        return { ...answer, app_id: null, ...unset } as MethodAppDesignExportNoApp;
      case "not_exported":
        return { ...answer, ...unset } as MethodAppDesignExportNotExported;
    }
  }

  /**
   * The document templates of one branding kit of the caller's active organization — `GET
   * /v1/branding/templates`: the default kit's, or those of the kit `options.kitId` names, oldest
   * first (`DocumentTemplateList`). The kits it is read among are the organization's when no owner
   * is named, a workspace's own with `options.workspaceId`, and those a project's app may wear with
   * `options.projectId` (the organization's, its workspace's, then its own), the default kit being
   * that owner's. Any role reads the organization's kits, `runner` included, by web session or API
   * key, so a program holding only an API key, such as a method app or an agent, sees the kit's
   * templates; a workspace's or a project's take a Builder or a workspace admin of the workspace.
   * An organization or a workspace with no kit, a personal workspace among them, answers a `null`
   * `kit_id` and no template, and so does a project whose workspace and organization have none. A
   * template's `uri` is a `pipelex-storage://` reference, which `resolveStorageUrl`
   * turns into a short-lived link to its bytes.
   *
   * Throws `RequestArgumentError` for options naming both a workspace and a project, before any
   * request. Throws `ApiResponseError`: `422` `request.invalid` naming `kit_id` in
   * `location.field` for a kit outside what was named, another organization's included; `404`
   * `pipelex.org.not_found` for a workspace the caller is not in, or a project of one, as for one
   * that does not exist, and when the organization's row is missing; `403` `auth.forbidden` naming
   * `member` for a Runner of the workspace; `403` `pipelex.org.required` when the caller has no
   * active organization; and an answer that is not a JSON object or whose `templates` is not an
   * array of objects.
   */
  async listBrandingTemplates(
    options: ListBrandingTemplatesOptions = {},
  ): Promise<DocumentTemplateList> {
    const endpoint = `branding/templates${productQuery({
      kit_id: options.kitId,
      ...brandingKitOwnerQuery("listBrandingTemplates", options),
    })}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const templates: unknown = answer.templates;
    if (!Array.isArray(templates) || !templates.every(isPlainObject)) {
      const what = "a template list whose `templates` is not an array of objects";
      throw this.unreadableAnswer("GET", `/${API_PREFIX}/${endpoint}`, res, what);
    }
    return {
      ...answer,
      kit_id: typeof answer.kit_id === "string" ? answer.kit_id : null,
      templates,
    } as unknown as DocumentTemplateList;
  }

  /**
   * Add a document template to a branding kit — `POST
   * /v1/organizations/{org_id}/branding/templates`, answered `201` with the template. A write to
   * the active organization by the `admin` or the `member` role, never a `runner`, by web session.
   * The body (`DocumentTemplateCreate`) names the file by its `pipelex-storage://` URI, its role,
   * and optionally its `filename` and the `kit_id` it goes on, the default kit when left out; an
   * organization with no kit gets its first, the default, as `updateOrganizationBranding` gives
   * it. A template of another kit is copied into this one by sending its URI.
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header
   * (`DocumentTemplateWriteOptions`).
   *
   * Throws `RequestArgumentError` for an organization id that is empty, `.` or `..`, and for a
   * malformed idempotency key, before any request. Throws `ApiResponseError`:
   *
   * - the guards of `updateOrganizationBranding`, in its order: `403` `pipelex.org.mismatch` when
   *   `orgId` is not the active organization, `403` `auth.forbidden` for a runner or a caller with
   *   no recognised role, `404` `pipelex.org.not_found` for a missing organization, and `409`
   *   `pipelex.org.not_manageable` with the reason `personal_organization` for a personal
   *   workspace;
   * - the file's refusals: `422` `pipelex.storage.uri_invalid` for a URI that is not a storage URI
   *   and `403` `pipelex.org.mismatch` for another organization's file, both naming `file` in
   *   `location.field`, and `422` `request.unsupported` with `params.field` `file` and a
   *   `params.reason` (`DocumentTemplateRefusalCode`) for a file the platform read and refused;
   * - `409` `pipelex.org.not_manageable` with the reason (`DocumentTemplateRefusalReason`)
   *   `branding_template_role_taken` for a role the kit already holds in the file's format, or
   *   `branding_template_limit` past the most templates a kit holds;
   * - `422` `request.invalid` naming `role` for a role that is empty once trimmed, too long or
   *   holds a control character, `filename` for a name made of dots alone or too long, and
   *   `kit_id` for a kit the organization does not have, one deleted while the write ran included;
   * - `503` `runtime.unavailable`, a failure of the platform's storage or its database.
   */
  async addBrandingTemplate(
    orgId: string,
    input: DocumentTemplateCreate,
    options: DocumentTemplateWriteOptions = {},
  ): Promise<DocumentTemplate> {
    const endpoint = brandingTemplatesPath(orgId, "addBrandingTemplate");
    const idempotencyKey = idempotencyKeyOf(options, "add the template");
    const res = await this.requestProductAnswer("POST", endpoint, input, { idempotencyKey });
    return this.readObjectAnswer<DocumentTemplate>("POST", endpoint, res);
  }

  /**
   * Replace a document template's file, or change its role or its name — `PATCH
   * /v1/organizations/{org_id}/branding/templates/{template_id}`. Each key of `input`
   * (`DocumentTemplateUpdate`) is optional and a key left out is kept, so `{}` writes nothing and
   * answers the template as it stands. A new file of another format, sent without a `filename`,
   * keeps the name it had under the new format's extension, and the previous file is erased once
   * the template names the new one. Answers the template as the write left it. Who may call it is
   * `addBrandingTemplate`'s, and sending the same input again is safe.
   *
   * Throws `RequestArgumentError` for an organization or template id that is empty, `.` or `..`,
   * before any request. Throws `ApiResponseError` with `addBrandingTemplate`'s refusals, a role
   * already taken counting the template's new format, and `422` `request.invalid` naming
   * `template_id` for a template the organization does not have, one deleted while the write ran
   * included.
   */
  async updateBrandingTemplate(
    orgId: string,
    templateId: string,
    input: DocumentTemplateUpdate,
  ): Promise<DocumentTemplate> {
    const call = "updateBrandingTemplate";
    const endpoint = `${brandingTemplatesPath(orgId, call)}/${idPathSegment(templateId, call, TEMPLATE_ID_ARGUMENT)}`;
    return this.requestProductObject<DocumentTemplate>("PATCH", endpoint, input);
  }

  /**
   * Delete a document template, then its file — `DELETE
   * /v1/organizations/{org_id}/branding/templates/{template_id}`, answering the organization, the
   * kit and the template deleted (`DocumentTemplateDeletion`). A deletion sent again once the first
   * landed finds no template and is refused `422` `request.invalid` naming `template_id`, so
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header
   * (`DocumentTemplateWriteOptions`), under which a retry gets the first deletion's answer. Who may
   * call it is `addBrandingTemplate`'s.
   *
   * Throws `RequestArgumentError` for an organization or template id that is empty, `.` or `..`,
   * and for a malformed idempotency key, before any request. Throws `ApiResponseError`: `422`
   * `request.invalid` naming `template_id` for a template the organization does not have, one
   * already deleted included, the guards' refusals `addBrandingTemplate` names, and an answer that
   * is not a JSON object holding an `org_id`, a `kit_id` and a `deleted_template_id`.
   */
  async deleteBrandingTemplate(
    orgId: string,
    templateId: string,
    options: DocumentTemplateWriteOptions = {},
  ): Promise<DocumentTemplateDeletion> {
    const call = "deleteBrandingTemplate";
    const endpoint = `${brandingTemplatesPath(orgId, call)}/${idPathSegment(templateId, call, TEMPLATE_ID_ARGUMENT)}`;
    const idempotencyKey = idempotencyKeyOf(options, "delete the template");
    const res = await this.requestProductAnswer("DELETE", endpoint, undefined, { idempotencyKey });
    const deletion = this.readObjectAnswer<Record<string, unknown>>("DELETE", endpoint, res);
    if (
      typeof deletion.org_id !== "string" ||
      typeof deletion.kit_id !== "string" ||
      typeof deletion.deleted_template_id !== "string"
    ) {
      const what = "a template deletion without its `org_id`, `kit_id` or `deleted_template_id`";
      throw this.unreadableAnswer("DELETE", `/${API_PREFIX}/${endpoint}`, res, what);
    }
    return deletion as unknown as DocumentTemplateDeletion;
  }

  /**
   * The organization's webhook signing secret — `GET /v1/organizations/{org_id}/webhook-secret`:
   * the `whsec_` secret every caller webhook of the organization is signed with, which a receiver
   * hands to `verifyWebhook`. The platform generates it on this first read when the organization
   * has none. Treat the answer as a credential: never log or cache it.
   *
   * An admin's route, from a web session only: the hosted gateway refuses an API key on it. Throws
   * `ApiResponseError`: `403` `auth.forbidden` whose `params.requirement` names `admin` for any
   * other role, `403` `pipelex.org.mismatch` for an organization other than the caller's active
   * one, and `404` `pipelex.org.not_found` for one with no record.
   */
  async getWebhookSecret(orgId: string): Promise<WebhookSecret> {
    const segment = idPathSegment(orgId, "getWebhookSecret", ORG_ID_ARGUMENT);
    return this.requestProductObject("GET", `organizations/${segment}/webhook-secret`);
  }

  /**
   * Rotate the organization's webhook signing secret — `POST
   * /v1/organizations/{org_id}/webhook-secret/rotate`: a new secret is current at once, and the
   * one it replaces keeps signing beside it for 24 hours, then is dropped, so a receiver has a day
   * to take the new one. An organization with no secret yet gets its first. Answers the new secret,
   * as `getWebhookSecret` does, with its guards and refusals.
   *
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header. The answer carries a secret,
   * so the platform never replays it: the same key sent again is refused `409`
   * `request.already_executed` and rotates nothing more, and the secret is then read with
   * `getWebhookSecret`. A malformed key is a `RequestArgumentError` before anything is sent.
   */
  async rotateWebhookSecret(
    orgId: string,
    options: WebhookSecretRotateOptions = {},
  ): Promise<WebhookSecret> {
    const endpoint = `organizations/${idPathSegment(orgId, "rotateWebhookSecret", ORG_ID_ARGUMENT)}/webhook-secret/rotate`;
    const idempotencyKey = idempotencyKeyOf(options, "rotate the secret");
    const res = await this.requestProductAnswer("POST", endpoint, undefined, { idempotencyKey });
    return this.readObjectAnswer<WebhookSecret>("POST", endpoint, res);
  }

  /** The active org's subscription state — `GET /v1/billing/subscription`. */
  async getSubscription(): Promise<SubscriptionResponse> {
    return this.requestProduct("GET", "billing/subscription");
  }

  /** Available plans (with `is_current`) — `GET /v1/billing/plans`. */
  async listPlans(): Promise<PlanView[]> {
    return this.requestProduct("GET", "billing/plans");
  }

  /** Past invoices — `GET /v1/billing/invoices`. */
  async listInvoices(): Promise<InvoiceView[]> {
    return this.requestProduct("GET", "billing/invoices");
  }

  /**
   * What each run was charged on both credit ledgers — `POST /v1/billing/run-charges`.
   *
   * The figures are the platform's charges, read from its ledgers, never the runtime's own estimate
   * (`summarizeUsage`): the inference credits in US dollars, the usage credits with their dollar
   * value, and whether they are `settled`. Any number of runs is read, `RUN_CHARGES_BATCH_SIZE` per
   * request, a repeated id once; the items come back in the order the ids were first given, and an
   * empty list sends nothing. A run that is unknown, erased, another organization's or made in a
   * workspace the caller does not build in has no item, and never fails the call.
   *
   * Throws `RequestArgumentError` when `runIds` is not an array of strings, before any request, so
   * a lone id is never read as its characters. Throws `ApiResponseError`: `403` `auth.forbidden` for
   * a caller who builds in no workspace of the organization, a Runner everywhere, and an answer whose
   * `items` is not an array.
   */
  async readRunCharges(runIds: readonly string[]): Promise<RunCharges[]> {
    if (!Array.isArray(runIds)) {
      throw new RequestArgumentError(
        "readRunCharges takes an array of run ids, so nothing was sent.",
        { problem: argumentInvalidProblem("runIds", "not_a_list") },
      );
    }
    if (runIds.some((runId) => typeof runId !== "string")) {
      throw new RequestArgumentError(
        "readRunCharges takes each run id as a string, so nothing was sent.",
        {
          problem: argumentInvalidProblem("runIds", "not_a_string"),
        },
      );
    }
    const endpoint = "billing/run-charges";
    const uniqueIds = [...new Set(runIds)];
    const charges: RunCharges[] = [];
    for (let start = 0; start < uniqueIds.length; start += RUN_CHARGES_BATCH_SIZE) {
      const batch = uniqueIds.slice(start, start + RUN_CHARGES_BATCH_SIZE);
      const res = await this.requestProductAnswer("POST", endpoint, { pipeline_run_ids: batch });
      const answer = this.readObjectAnswer<Record<string, unknown>>("POST", endpoint, res);
      if (!Array.isArray(answer.items)) {
        throw this.unreadableAnswer(
          "POST",
          `/${API_PREFIX}/${endpoint}`,
          res,
          "run charges whose `items` is not an array",
        );
      }
      charges.push(...(answer.items as RunCharges[]));
    }
    return charges;
  }

  /** Open a Stripe checkout for a plan — `POST /v1/billing/checkout`. */
  async createCheckout(input: { plan: string }): Promise<CheckoutResponse> {
    return this.requestProduct("POST", "billing/checkout", input);
  }

  /**
   * Switch the existing subscription's plan — `POST /v1/billing/change-plan`.
   * A 409 `pipelex.billing.subscription_conflict` (`ApiResponseError.code`) means there is no subscription
   * to change — start one via `createCheckout` first.
   */
  async changePlan(input: { plan: string }): Promise<ChangePlanResponse> {
    return this.requestProduct("POST", "billing/change-plan", input);
  }

  /**
   * A Stripe billing-portal session URL — `GET /v1/billing/portal`. A 409
   * `pipelex.billing.subscription_conflict` (`ApiResponseError.code`) means there is no subscription yet.
   */
  async getBillingPortal(): Promise<BillingPortalResponse> {
    return this.requestProduct("GET", "billing/portal");
  }

  /** List the caller's Pipelex API keys — `GET /v1/pipelex-api-keys`. */
  async listPipelexApiKeys(): Promise<PipelexApiKeyList> {
    return this.requestProduct("GET", "pipelex-api-keys");
  }

  /**
   * Mint a Pipelex API key — `POST /v1/pipelex-api-keys`. The plaintext
   * `api_key` is returned ONCE. A 409 `pipelex.billing.plan_limit`
   * (`ApiResponseError.code`) means the per-account key limit is hit.
   */
  async createPipelexApiKey(input: { label: string }): Promise<PipelexApiKeyCreated> {
    return this.requestProduct("POST", "pipelex-api-keys", input);
  }

  /** Revoke a Pipelex API key — `DELETE /v1/pipelex-api-keys/{id}`. */
  async revokePipelexApiKey(id: string): Promise<void> {
    const segment = idPathSegment(id, "revokePipelexApiKey", API_KEY_ID_ARGUMENT);
    await this.requestProduct("DELETE", `pipelex-api-keys/${segment}`);
  }

  /**
   * Rotate a Pipelex API key — `POST /v1/pipelex-api-keys/{id}/rotate` (no
   * body). Returns the new plaintext `api_key` once; the old key stops working.
   */
  async rotatePipelexApiKey(id: string): Promise<PipelexApiKeyCreated> {
    const segment = idPathSegment(id, "rotatePipelexApiKey", API_KEY_ID_ARGUMENT);
    return this.requestProduct("POST", `pipelex-api-keys/${segment}/rotate`);
  }

  /** Submit the onboarding questionnaire — `POST /v1/onboarding/submit`. */
  async submitOnboarding(input: OnboardingSubmission): Promise<void> {
    await this.requestProduct("POST", "onboarding/submit", input);
  }

  /**
   * Resolve a storage URI to a presigned URL — `POST /v1/resolve-storage-url`.
   * Only the hosted platform serves this route: a self-hosted runner, from
   * pipelex-api 0.118.0, serves the bulk route alone and answers this one a
   * `404`, so a self-hosted caller with one link to mint calls
   * {@link resolveArtifacts} with a one-item list.
   */
  async resolveStorageUrl(input: { uri: string }): Promise<ResolvedStorageUrl> {
    return this.requestProduct("POST", "resolve-storage-url", input);
  }

  /**
   * Resolve a list of storage URIs in one request — `POST /v1/resolve-storage-url/bulk`,
   * the single route applied to a list. One item per reference, in request order,
   * duplicates included; a refused reference is a value on its item (`error`),
   * and the request is a `200` whenever every reference got a verdict. At most
   * `BULK_RESOLVE_MAX_URIS` references per call (a longer list is a `422`) —
   * {@link resolveArtifacts} chunks a longer set. Served by the hosted platform
   * and, from pipelex-api 0.118.0, a self-hosted runner, which resolves the
   * references under the caller's own scope to links on its own origin: a
   * deployment without the route answers a `404` `ApiResponseError`.
   */
  async resolveStorageUrls(
    input: BulkResolveStorageUrlsInput,
    options: { signal?: AbortSignal } = {},
  ): Promise<BulkResolvedStorageUrls> {
    return this.requestProductObject("POST", "resolve-storage-url/bulk", input, options);
  }

  /**
   * Resolve a whole list of `pipelex-storage://` references through the bulk
   * route, chunked at its bound, answering one `ResolvedArtifact` per reference
   * in request order with per-reference failure as a value. The reading layer of
   * the artifact stack: pair it with `collectArtifacts` to mint fresh links for
   * everything a run produced. See `docs/artifact-download.md`.
   */
  async resolveArtifacts(
    uris: string[],
    options?: { signal?: AbortSignal },
  ): Promise<ResolvedArtifact[]> {
    return resolveArtifactsImpl(this, uris, options);
  }

  /**
   * A bounded `Response` for one `pipelex-storage://` reference: resolved fresh,
   * a timeout, redirects refused, the byte cap enforced mid-stream, no credentials
   * forwarded, the store's headers untouched. What `downloadArtifacts` and a
   * same-origin proxy share. See `docs/artifact-download.md`.
   */
  async fetchArtifact(uri: string, options?: FetchArtifactOptions): Promise<Response> {
    return fetchArtifactImpl(this, uri, options);
  }

  /**
   * Fetch one result artifact the platform handed back by reference — an entry of
   * `RunResults.artifact_links` — and read it as the result fields it fills: `{ graph_spec }`,
   * `{ main_stuff }`, …, and `{ tokens_usages, usage_assembly_error }` unpacked from the usage
   * envelope. Read exactly (`parseExactJson`), under `fetchArtifact`'s bounds. The links inside the
   * artifact are as stored, never re-signed. See `docs/run-results.md`, "Artifacts handed back by
   * reference".
   */
  async fetchRunArtifact(
    artifact: RunResultArtifact,
    link: RunArtifactLink,
    options?: FetchArtifactOptions,
  ): Promise<Partial<RunResults>> {
    return fetchRunArtifactImpl(this, artifact, link, options);
  }

  /**
   * A result with the artifacts it handed back by reference fetched into their fields, every one
   * or those `options.artifacts` names, each followed entry dropped from `artifact_links`. What the
   * result readers do by default; for a result read with `followArtifactLinks: false`. Returns a
   * new result, or the same one when it holds no link to follow.
   */
  async followArtifactLinks(
    results: RunResults,
    options?: FollowArtifactLinksOptions,
  ): Promise<RunResults> {
    return followArtifactLinksImpl(this, results, options);
  }

  /**
   * Save a run's produced files under a directory — the download twin of
   * {@link prepareInputs}, Node-only. Keyed on a `run_id` (the results are
   * re-read, so it works days after the run) or a `RunResults` in hand; walks the
   * `main_stuff` scope by default, `working_memory` on request; resolves every
   * link fresh (never the embedded `public_url`); names each file after the field
   * it fills; and returns a produced verdict, one entry per reference with the
   * paths it sits at, errors as values. See `docs/artifact-download.md`.
   */
  async downloadArtifacts(request: DownloadArtifactsRequest): Promise<DownloadArtifactsResult> {
    return downloadArtifactsImpl(this, request);
  }

  /**
   * Request a grant to upload one file straight to storage — `POST /v1/upload/grant`.
   * For a caller that holds the bytes but not this client's credential, such as a
   * browser page: the holder of the bytes describes the file with `describeUpload`,
   * its SHA-256 included, the credential-holding side asks for the grant with that
   * description and hands the grant over, and the holder of the bytes sends them with
   * `uploadWithGrant`. Both are on the browser-safe `@pipelex/sdk/upload` entry. The
   * bytes cross neither this client nor the API gateway, so the gateway's request quota
   * does not cap the file below the service's own limit (`max_bytes`).
   *
   * **Branch on the answer's `stored`.** With the file's `sha256`, the object is named
   * after its bytes: when the organization already holds them, the grant answers
   * `stored: true` with the file's `uri` and `file_id` and no upload target, and nothing
   * is to be sent. Otherwise, and always without a `sha256`, it answers a presigned,
   * create-only `PUT` whose `uri` exists once the `PUT` succeeds, and not before. That
   * target is short-lived and a bearer capability, so keep it out of logs. The route
   * never replays a grant: ask again for a new one rather than retrying; with a
   * `sha256`, a new grant answers the same file record. A declared `size` over the cap
   * is a `413` `ApiResponseError` (`code` `request.too_large`), a malformed `sha256` and
   * a `size` other than the one the organization holds those bytes at are a `422`
   * (`request.invalid`), and a deployment without the route answers a `404`. An answer with no
   * non-empty string `uri` names no file, so it is an answer the SDK cannot read, an
   * `ApiResponseError` whose problem is `client.response_unreadable`, held with its links hidden.
   * `input.workspace_id` names the workspace the file goes to, on a platform release that takes
   * it, and is left out of the request when not given.
   * `uploadFile` and `prepareInputs` upload every file through this grant. See
   * `docs/input-preparation.md`.
   */
  async requestUploadGrant(
    input: UploadGrantInput,
    options: { signal?: AbortSignal } = {},
  ): Promise<UploadGrant> {
    // The answer holds the presigned target, a bearer credential, so an error built from it
    // holds its body with the link hidden.
    const res = withLinks(await this.requestProductAnswer("POST", "upload/grant", input, options));
    const grant = this.readObjectAnswer<Partial<Record<keyof UploadGrant, unknown>>>(
      "POST",
      "upload/grant",
      res,
    );
    if (typeof grant.uri !== "string" || grant.uri === "") {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/upload/grant`,
        res,
        "an answer with no string `uri`",
      );
    }
    return grant as UploadGrant;
  }

  /**
   * Upload one local asset and return its {@link UploadRecord} — the single-asset
   * convenience over {@link requestUploadGrant} and `uploadWithGrant`. Accepts `Blob`/`File`/`ArrayBuffer`/`Uint8Array`
   * in every runtime; a path string is Node-only (it fails instructively elsewhere).
   * The record guarantees `uri`, `contentType`, `size`, and `filename`. A `kind` and its
   * `method_id` in the options record the upload as a method's test file, and a `workspace_id`
   * says which workspace it goes to, each checked before the asset is read. Transport failures surface as the semantic input-preparation errors
   * (rejected asset, refused test file, auth, unsupported capability, transport). See
   * `docs/input-preparation.md`.
   */
  async uploadFile(asset: UploadableAsset, options?: UploadFileOptions): Promise<UploadRecord> {
    return uploadFileImpl(this, asset, options);
  }

  /**
   * Prepare a pipe's inputs — resolve the declared signature, upload the
   * file-bearing assets, and return copy-on-write rewritten inputs (canonical
   * content carrying `pipelex-storage://` in `url`) plus one upload record per
   * prepared asset. HTTP(S) URLs and existing `pipelex-storage://` URIs pass
   * through unchanged; all failures are raised before any run is created.
   *
   * Name the method exactly one of three ways, all server-resolved through the
   * one `pipeIo` call this composes:
   *
   * - the method's tree — a `directory`, `contents`, a listed `tree` or the `files`
   *   map, sent as `pipeIo` sends it, with the files its steps read (a `PipeDocGen`
   *   step's `template_file`) among its files;
   * - `method_ref` — a published method's address, fetched by the runner;
   * - `method_id` — a stored method's catalog id, resolved by the platform
   *   (hosted only; requires an API key).
   *
   * The route also selects the pipe — the caller's qualified `pipe_ref`, else the
   * method's own entry pipe — and the signature is the input-form descriptor it
   * answers with, which states the kind of every input at every depth, so a file
   * position is a fact of the method, never a guess from the value's shape. It
   * needs an API serving `POST /v1/pipe-io`. See `docs/input-preparation.md`.
   *
   * A value at a file input that cannot be a file, such as a number or a
   * `data:` URL that does not decode, throws `InvalidInputValueError`, naming the
   * input. With `allowUploads: false` it uploads nothing and reads no file: a
   * value that would need an upload throws `UploadNotAllowedError`, naming the
   * input too.
   */
  async prepareInputs(request: PrepareInputsRequest): Promise<PreparedInputs> {
    return prepareInputsImpl(this, request);
  }

  /**
   * One page of the organization's files, newest first — `GET /v1/files`.
   *
   * Rows are `FileSummary`: the record's id, its `uri`, which a run's inputs take as they take
   * any address, the name a person sees, its type, size and kind, and where it came from. A list
   * never holds a file a run made along the way, nor an upload whose bytes have not been seen
   * stored. Every role of the organization reads every file of it.
   *
   * `methodId`, `runId` and `createdBy` choose which list serves the page: the method's files
   * (what its runs and examples took or made), the run's own files (its final outputs and inline
   * inputs, in the order of their addresses), one member's (`"me"` for the caller's own), or the
   * organization's. `q`, `kind`, `format`, `mediaType`, `createdFrom` and `createdTo` filter that
   * list server-side; `format` and `mediaType` are sent as one repeated parameter per value, and
   * an empty list of either is a `RequestArgumentError` before any request. The filters run after
   * the index read, so **a filtered page can hold fewer rows than `limit`, or none, and still
   * carry a `nextCursor`**: keep following it until it is `null`, with the same filters, since a
   * cursor is bound to the list and filters that issued it.
   *
   * Throws `ApiResponseError`: `400` for a date bound that is not an instant with an offset, a
   * range whose start is after its end, or a cursor of another list or other filters; `404`
   * `run.not_found` for a run that is not the organization's; `422` for a `limit` outside 1 to
   * 200, an unknown `kind`, more than 100 values of `format` or `mediaType`, or an id that cannot
   * be one. A page whose `items` is not an array or whose `next_cursor` is neither a string nor
   * `null` is an `ApiResponseError` of an answer the SDK cannot read. See `docs/files.md`.
   */
  async listFiles(query: ListFilesQuery = {}): Promise<FilePage> {
    const search = productQuery({
      method_id: query.methodId,
      run_id: query.runId,
      created_by: query.createdBy,
      kind: query.kind,
      format: repeatedFilter("listFiles", "format", query.format),
      media_type: repeatedFilter("listFiles", "mediaType", query.mediaType),
      created_from: query.createdFrom,
      created_to: query.createdTo,
      q: query.q,
      limit: query.limit,
      cursor: query.cursor,
    });
    return this.requestPage<FileSummary>(`files${search}`);
  }

  /**
   * Every file of the organization the query selects, streamed — follows the cursor for you.
   *
   * ```ts
   * for await (const file of client.iterateFiles({ kind: "uploaded", format: ["pdf"] })) {
   *   if (file.name === "March invoice.pdf") break; // stop whenever you like
   * }
   * ```
   *
   * **Prefer `listFiles`** for anything user-facing: this makes as many round trips as the data
   * demands. It is an iterator rather than an all-at-once helper for the reason `iterateRuns` is
   * one: a helper returning an array needs a page cap, and a cap returns a truncated list with no
   * error.
   *
   * It keeps going **through an empty page that carries a cursor**, which under any filter means
   * "nothing matched in the slice just read", not "done", sending the same filters with every
   * page. It stops on a `null` cursor or on a cursor the server failed to advance, and throws
   * `PagingNotTerminatingError` past a page ceiling no real file list reaches.
   */
  async *iterateFiles(
    query: Omit<ListFilesQuery, "cursor"> = {},
  ): AsyncGenerator<FileSummary, void, undefined> {
    yield* followCursor("listFiles", (cursor) => this.listFiles({ ...query, cursor }));
  }

  /**
   * One file with its provenance, the methods whose lists hold it, and one page of its uses —
   * `GET /v1/files/{file_id}`.
   *
   * The answer is a `FileDetail`: the file's whole record (`FileRecord`), its `method_ids`, and
   * `uses`, one page of the examples that hold its address, then the runs that took it. Page the
   * uses by passing `uses.next_cursor` back as `usesCursor`; `null` is the last page. A record whose
   * upload looked unfinished past the upload grant's lifespan is settled by the read, so it answers
   * `stored` when its bytes are there. Each use's `created_by` names who started the run or saved
   * the example; a use the platform answers without the member, as one that predates it does, or
   * with a member that is not a string, reads as `null`. Each use's `method_version` names the
   * version or draft its run ran; a use answered without it, or with anything but an integer or
   * `"draft"`, reads as `null`.
   *
   * Throws `RequestArgumentError` for a file id that is empty, `.` or `..`, or holds a lone
   * surrogate, before any request. Throws `ApiResponseError`: `404` `pipelex.storage.not_found` for
   * a file that is not the organization's; `422` for a `usesLimit` outside 1 to 200 or an id that
   * cannot be one. An answer that is not an object, or whose `uses` is not a page of `items` and
   * `next_cursor`, is an answer the SDK cannot read, thrown as an `ApiResponseError` too. See
   * `docs/files.md`.
   */
  async getFile(fileId: string, query: GetFileQuery = {}): Promise<FileDetail> {
    const search = productQuery({ uses_limit: query.usesLimit, uses_cursor: query.usesCursor });
    const endpoint = `files/${idPathSegment(fileId, "getFile", FILE_ID_ARGUMENT)}${search}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const detail = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const uses = detail.uses;
    if (
      !isPlainObject(uses) ||
      !Array.isArray(uses.items) ||
      (uses.next_cursor !== null && typeof uses.next_cursor !== "string")
    ) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a file whose `uses` is not a page of `items` and `next_cursor`",
      );
    }
    const items: unknown[] = uses.items;
    return {
      ...detail,
      uses: { ...uses, items: items.map(withCheckedUse) },
    } as unknown as FileDetail;
  }

  /**
   * The records holding one `pipelex-storage://` address — `GET /v1/files/by-uri` — in the order a
   * surface picks the one to show, the first being it.
   *
   * Several records hold one address when several members uploaded the same bytes. With `runId`,
   * the records of the member who started that run come first, so a run's inputs show the name its
   * starter gave the file; then the caller's; then the rest, each group oldest first. A record
   * whose upload has not finished is answered with its `state`, `pending`. An address no record
   * holds answers an empty `items`, which is how a client tells a file stored before the platform
   * kept records.
   *
   * Throws `RequestArgumentError` for a `uri` that is not a non-empty string, before any request.
   * Throws `ApiResponseError`: `pipelex.storage.uri_invalid` for a malformed address, `403`
   * `pipelex.org.mismatch` for another organization's, `404` `run.not_found` for a run that is not
   * the organization's, and `422` for an address over 512 characters. An answer whose `items` is
   * not an array is an answer the SDK cannot read, thrown as an `ApiResponseError` too.
   */
  async getFilesByUri(uri: string, options: GetFilesByUriOptions = {}): Promise<FileRecordList> {
    const checkedUri = requireNonEmptyId(uri, "getFilesByUri", STORAGE_URI_ARGUMENT);
    const endpoint = `files/by-uri${productQuery({ uri: checkedUri, run_id: options.runId })}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    if (!Array.isArray(answer.items)) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "an answer whose `items` is not an array",
      );
    }
    return answer as unknown as FileRecordList;
  }

  /**
   * Rename a file — `PATCH /v1/files/{file_id}` — and return its record as it now stands.
   *
   * **The platform holds the name to one rule, for every client**: it removes the characters no
   * list or header can show (control and format characters, a right-to-left override among
   * them), trims the ends, refuses a name with nothing left, and adds the file's own extension,
   * the one its `original_name` ends with, when the name does not end with it, case aside:
   * `March invoice` becomes `March invoice.pdf`, and `March.docx` becomes `March.docx.pdf`. A file
   * whose original name has no extension gains none. Read the saved name from the answer's
   * `name`. The rename changes `name` alone, never the file's bytes, its address or its
   * `original_name`.
   *
   * An `admin` or a `member` renames any file; any other role, a runner among them, only the files
   * whose record names it as `created_by`: its own uploads and the outputs of the runs it started.
   *
   * Sends `name` alone: the body is closed. Throws `RequestArgumentError` for a file id that is
   * empty, `.` or `..`, or holds a lone surrogate, and for a `name` that is not a string, before
   * any request. Throws `ApiResponseError`: `403` `auth.forbidden` past the rule above; `404`
   * `pipelex.storage.not_found` for a file that is not the organization's; `422` for a name over
   * 512 characters or with nothing left once cleaned. An answer that is not an object is an answer the SDK cannot
   * read, thrown as an `ApiResponseError` too.
   */
  async renameFile(fileId: string, input: FileRenameInput): Promise<FileRecord> {
    const segment = idPathSegment(fileId, "renameFile", FILE_ID_ARGUMENT);
    const { name } = (input as Partial<FileRenameInput> | undefined) ?? {};
    if (typeof name !== "string") {
      throw argumentRefusal(
        "renameFile",
        RENAME_NAME_ARGUMENT,
        describeNumberArgument(name),
        "not_a_string",
      );
    }
    return this.requestProductObject("PATCH", `files/${segment}`, { name });
  }

  /**
   * Fresh links to read files — `POST /v1/files/links` — one per requested file, in the request's
   * order, each named by exactly one of its record's id (`file_id`) and its address (`uri`).
   *
   * **Branch on each item's `error`, never on the status**: the request is a `200` whenever every
   * file got a verdict. A linked file carries its `url`, a presigned `GET` valid for fifteen
   * minutes, with its `expires_at`, the `name` the download saves under and its `media_type`, and
   * a `null` `error`. A file that got no link carries `error`, `{ code, detail }`, and `null` link
   * members: the platform's registry codes, `request.invalid` naming `file_id` or `uri` for an
   * unknown file or one whose upload has not finished, `pipelex.storage.uri_invalid` for a malformed
   * address and `pipelex.org.mismatch` for another organization's.
   *
   * Each link is signed with a `Content-Disposition` naming the file, so a download saves under
   * the name a person sees rather than the bytes' hash. It opens in place (`inline`) for an image,
   * a PDF or plain text and downloads (`attachment`) for every other type, SVG, HTML and XML
   * included, so a file that could run scripts never opens from a link. A file named by its id is
   * linked under its record's name; an address under the name of its first stored record, the
   * caller's before another member's, whose id the item's `file_id` names. A link is a bearer
   * capability: keep it out of logs, and ask again for a fresh one rather than storing it.
   *
   * Sends each file as `{ file_id }` or `{ uri }` and nothing else: the body is closed. Throws
   * `RequestArgumentError` before any request when `files` is not a list, or one of its items does
   * not name exactly one of `file_id` and `uri` as a non-empty string. Throws `ApiResponseError`:
   * `422` `request.invalid` for more than 100 files, or an id or address longer than one can be;
   * `500` `pipelex.storage.not_configured` when the platform cannot sign at all. An answer that is not one item per requested file, each an
   * object with its `url` or its `error`, is an answer the SDK cannot read, thrown as an
   * `ApiResponseError` whose body hides every link.
   */
  async linkFiles(files: readonly FileLinkTarget[]): Promise<FileLinksResult> {
    if (!Array.isArray(files)) {
      throw argumentRefusal(
        "linkFiles",
        { name: "files", what: "a list of files to link" },
        describeNumberArgument(files),
        "not_a_list",
      );
    }
    const targets = files.map((target: unknown) => fileLinkTarget(target));
    const res = withLinks(
      await this.requestProductAnswer("POST", "files/links", { files: targets }),
    );
    const answer = this.readObjectAnswer<Record<string, unknown>>("POST", "files/links", res);
    const items = answer.items;
    if (!Array.isArray(items) || items.length !== targets.length) {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/files/links`,
        res,
        "an answer that is not one item per requested file",
      );
    }
    for (const item of items) {
      const linked = isPlainObject(item) && item.error === null && typeof item.url === "string";
      const refused = isPlainObject(item) && isPlainObject(item.error) && item.url === null;
      if (!linked && !refused) {
        throw this.unreadableAnswer(
          "POST",
          `/${API_PREFIX}/files/links`,
          res,
          "an item that carries neither a link nor an error",
        );
      }
    }
    return answer as unknown as FileLinksResult;
  }

  /**
   * Ask for one zip of chosen files, or of a run's files — `POST /v1/files/archives` — and return
   * the archive, `queued`.
   *
   * The platform cannot build a zip inside a request, so the zip is two calls: this one queues the
   * archive and answers at once (`202`), and `getFileArchive` reads it until its `state` is `ready`,
   * whose `url` downloads the zip, or `failed`, whose `failure` says why. Name the files by exactly
   * one of `file_ids`, in the order the zip holds them, and `run_id`, whose zip holds what went in
   * and what came out of the run, never a file it made along the way nor an input given as a web
   * link. `name` is the name the zip downloads under (see `FileArchiveRequest`). An archive is never
   * a file: no list shows it, and it is gone a day after it was asked for.
   *
   * Sends `file_ids` or `run_id`, and `name` when given, and nothing else: the body is closed, and a
   * `null` member reads as not given. Throws `RequestArgumentError` before any request when the
   * request names both or neither of `file_ids` and `run_id`, when `file_ids` is not a non-empty
   * list of non-empty strings, when `run_id` is not a non-empty string, and when `name` is not a
   * string. Throws `ApiResponseError`:
   *
   * - `422` `pipelex.files.archive_too_large` past a cap, at most 500 files or 2,000,000,000
   *   bytes, whose problem's `limit` member names it (`FileArchiveLimit`), so the person can be told
   *   how far over the selection is;
   * - `422` `request.invalid` for more than 1,000 ids listed, or an id longer than one can be;
   * - `404` `pipelex.storage.not_found` for a file that is not the organization's, the `detail`
   *   naming up to five of them, or a run whose files hold nothing stored to zip; `404`
   *   `run.not_found` for a run that is not the organization's;
   * - `409` `run.not_finished`, `retry` `yes`, for a run whose files are not all recorded yet,
   *   which the same request clears a few seconds after the run ends, and a `409` with `retry` `no`
   *   for a selected file whose upload has not finished;
   * - `503` `runtime.unavailable`, `retry` `yes`, when the archive could not be queued: the same
   *   request sent again asks for a new archive.
   *
   * An answer that is not an archive, an object with a string `archive_id` and a known `state`, is
   * an answer the SDK cannot read, thrown as an `ApiResponseError` too.
   */
  async requestFileArchive(request: FileArchiveRequest): Promise<FileArchive> {
    const call = "requestFileArchive";
    if (!isPlainObject(request)) {
      throw argumentRefusal(
        call,
        { name: "request", what: "an archive request, an object naming `file_ids` or `run_id`" },
        describeNumberArgument(request),
        "not_an_object",
      );
    }
    const raw = request as { file_ids?: unknown; run_id?: unknown; name?: unknown };
    const fileIds = raw.file_ids ?? undefined;
    const runId = raw.run_id ?? undefined;
    const name = raw.name ?? undefined;
    if ((fileIds === undefined) === (runId === undefined)) {
      throw new RequestArgumentError(
        `${call}() names the files to zip by exactly one of file_ids and run_id; got ` +
          `${fileIds === undefined ? "neither" : "both"}.`,
        { problem: argumentInvalidProblem("file_ids", "not_exactly_one") },
      );
    }
    const body: Record<string, unknown> = {};
    if (fileIds !== undefined) {
      if (!Array.isArray(fileIds) || fileIds.length === 0) {
        throw argumentRefusal(
          call,
          { name: "file_ids", what: "file_ids, a non-empty list of the file ids to zip" },
          Array.isArray(fileIds) ? "an empty list" : describeNumberArgument(fileIds),
          Array.isArray(fileIds) ? "empty" : "not_a_list",
        );
      }
      body.file_ids = fileIds.map((id: unknown) =>
        requireNonEmptyId(id, call, ARCHIVE_FILE_ID_ARGUMENT),
      );
    } else {
      body.run_id = requireNonEmptyId(runId, call, ARCHIVE_RUN_ID_ARGUMENT);
    }
    if (name !== undefined) {
      if (typeof name !== "string") {
        throw argumentRefusal(
          call,
          ARCHIVE_NAME_ARGUMENT,
          describeNumberArgument(name),
          "not_a_string",
        );
      }
      body.name = name;
    }
    const res = await this.requestProductAnswer("POST", "files/archives", body);
    return this.readFileArchive("POST", "files/archives", res);
  }

  /**
   * Where an archive stands — `GET /v1/files/archives/{archive_id}` — with a fresh link to its zip
   * once it is `ready`.
   *
   * **Branch on `state`.** `queued` and `building` mean read it again shortly: a zip of a few files
   * is ready within seconds, and the largest the caps allow within a few minutes. `ready` carries
   * `url`, a presigned `GET` of the zip valid for fifteen minutes and signed with a
   * `Content-Disposition` naming the archive's `name`, with `archive_bytes` and `ready_at`; each read
   * signs a fresh link, so a caller that let one lapse reads the archive again. `failed` carries
   * `failure`, `file_gone` or `build_failed`, and the remedy for both is a new request. An archive
   * still `queued` or `building` an hour after it was asked for reads as `failed`.
   *
   * Throws `RequestArgumentError` for an archive id that is empty, `.` or `..`, or holds a lone
   * surrogate, before any request. Throws `ApiResponseError`: `404` `pipelex.storage.not_found` for
   * an archive that is not the organization's, never existed, or has expired, a day after
   * `created_at`; `500` when the link cannot be signed. An answer that is not an archive is an
   * answer the SDK cannot read, thrown as an `ApiResponseError` whose body hides the link.
   */
  async getFileArchive(archiveId: string): Promise<FileArchive> {
    const segment = idPathSegment(archiveId, "getFileArchive", ARCHIVE_ID_ARGUMENT);
    const endpoint = `files/archives/${segment}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    return this.readFileArchive("GET", endpoint, res);
  }

  /**
   * An archive as `res` carried it, checked to be one: an object with a string `archive_id` and a
   * `state` this SDK knows, the field a caller branches on. Anything else is an answer the SDK
   * cannot read, thrown as the `ApiResponseError` `unreadableAnswer` builds with every link hidden,
   * since a ready archive's answer carries one.
   */
  private readFileArchive(method: HttpMethod, endpoint: string, res: RawResponse): FileArchive {
    const linked = withLinks(res);
    const archive = this.readObjectAnswer<Record<string, unknown>>(method, endpoint, linked);
    if (typeof archive.archive_id !== "string") {
      throw this.unreadableAnswer(
        method,
        `/${API_PREFIX}/${endpoint}`,
        linked,
        "an archive whose `archive_id` is not a string",
      );
    }
    if (!(FILE_ARCHIVE_STATES as readonly unknown[]).includes(archive.state)) {
      throw this.unreadableAnswer(
        method,
        `/${API_PREFIX}/${endpoint}`,
        linked,
        `an archive whose \`state\` is not ${inWords(
          FILE_ARCHIVE_STATES.map((state) => `\`${state}\``),
          "or",
        )}`,
      );
    }
    return archive as unknown as FileArchive;
  }

  /**
   * Where a file's preview stands — `GET /v1/files/preview?uri=&format=` — naming the file by its
   * `pipelex-storage://` address, whose extension decides what its preview is:
   *
   * - **An Office file's is a PDF of it**: Word, Excel and PowerPoint files and their OpenDocument
   *   and older counterparts (`docx`, `xlsx`, `pptx`, `doc`, `xls`, `ppt`, `odt`, `ods`, `odp`).
   * - **A recording's is a copy to listen to**, for one the caller's browser refused to play (`wav`,
   *   `flac`, `ogg`, `oga`, `opus`, `m4a`, `aac`, `aif`, `aiff`, `caf`, `weba`, `webm`, `mka`,
   *   `wma`, `3gp`, `3g2`, `amr`). It is the copy a run kept of the recording when there is one,
   *   nearly always Ogg Opus, else an MP3 the platform makes: read its type from the `Content-Type`
   *   the link answers. A browser may refuse the run's copy too, as Safari before 18.4 does Ogg
   *   Opus: ask again with `options.format` `"mp3"`, which leaves that copy out. `format` changes
   *   nothing for an Office file.
   *
   * **The answer is always a `200`: branch on `state`.** The platform never waits on a conversion:
   * the first ask queues one and answers `preparing` at once, and asking again queues nothing more,
   * so polling is safe (the Pipelex Studio polls for up to three minutes). `ready` carries `url`, a presigned
   * `GET` of the PDF or the copy signed fresh on each read and valid for fifteen minutes, with its
   * `url_expires_at`; it is a bearer capability, so keep it out of logs. `failed` carries
   * `failure`, `{ code, detail }`, which stands for a day from when it failed, asking again within
   * it answering the same failure. `unavailable` means the file gets no preview: a type that is not
   * converted, an MP3 included, an Office file over 50 MB, a recording over 50 MiB, or an address
   * holding nothing. The SDK has no waiting helper, since how long to wait and how to show it is the
   * caller's.
   *
   * Throws `RequestArgumentError` for a `uri` that is not a non-empty string, before any request.
   * Throws `ApiResponseError`: `422` `pipelex.storage.uri_invalid` for a malformed address, `403`
   * `pipelex.org.mismatch` for another organization's, `422` `request.invalid` for an address over
   * 512 characters or any `format` but `mp3`, and `503` `runtime.unavailable`, `retry` `yes`, when
   * the conversion could not be queued, so the same request can be sent again. An
   * answer that is not a preview, an object with a known `state` and the members that state fills,
   * is an answer the SDK cannot read, thrown as an `ApiResponseError` whose body hides the link.
   */
  async getFilePreview(uri: string, options: GetFilePreviewOptions = {}): Promise<FilePreview> {
    const checkedUri = requireNonEmptyId(uri, "getFilePreview", STORAGE_URI_ARGUMENT);
    const endpoint = `files/preview${productQuery({ uri: checkedUri, format: options.format })}`;
    const res = withLinks(await this.requestProductAnswer("GET", endpoint, undefined));
    const answer = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const unreadable = (what: string): ApiResponseError =>
      this.unreadableAnswer("GET", `/${API_PREFIX}/${endpoint}`, res, what);
    switch (answer.state) {
      case "ready":
        if (typeof answer.url !== "string" || answer.url === "") {
          throw unreadable("a ready preview whose `url` is not a non-empty string");
        }
        if (typeof answer.url_expires_at !== "string") {
          throw unreadable("a ready preview whose `url_expires_at` is not a string");
        }
        return {
          state: "ready",
          url: answer.url,
          url_expires_at: answer.url_expires_at,
          failure: null,
        };
      case "failed": {
        const failure = answer.failure;
        if (
          !isPlainObject(failure) ||
          typeof failure.code !== "string" ||
          typeof failure.detail !== "string"
        ) {
          throw unreadable("a failed preview whose `failure` is not a `code` and a `detail`");
        }
        return {
          state: "failed",
          url: null,
          url_expires_at: null,
          failure: { code: failure.code, detail: failure.detail },
        };
      }
      case "preparing":
      case "unavailable":
        return { state: answer.state, url: null, url_expires_at: null, failure: null };
      default:
        throw unreadable(
          `a preview whose \`state\` is not ${inWords(
            FILE_PREVIEW_STATES.map((state) => `\`${state}\``),
            "or",
          )}`,
        );
    }
  }

  /**
   * Copy one of the organization's files into a method's draft —
   * `POST /v1/methods/{id}/draft/files/from-file`, "Add to method files".
   *
   * The file becomes a file of the draft at `path`, replacing a file already there. Its bytes are
   * copied into the organization's blob store by the storage service itself, so they never cross
   * the client or the API whatever their size, and are skipped when the store already holds them.
   * The method file then lives apart from its source: erasing the file's record, the run that made
   * it or the method it came from leaves it readable.
   *
   * The answer is a `DraftFileFromFileResult`, a `200` discriminated on `blob`: `copied`, or
   * `already_held` when the store held the bytes and nothing was copied. Both carry the `file` as
   * the draft's tree now names it and the `method` as the draft write stored it, whose
   * `updated_at` is the new draft token. With `expected_updated_at`, the write is a
   * compare-and-swap on the draft token; without it, the file is added to the draft as it stands,
   * never erasing someone else's save.
   *
   * Takes a bare catalog id, as `writeDraft` does. Sends `file_id`, `path` and, when given,
   * `expected_updated_at`, and nothing else: the body is closed, and a `null` token reads as not
   * given. Throws `RequestArgumentError` before any request for a `file_id` or a `path` that is not
   * a non-empty string, and an `expected_updated_at` that is not a string. Throws
   * `ApiResponseError`: `403` `auth.forbidden` for a role that may not change methods; `404`
   * for an unknown method or a file that is not the organization's; `409` `pipelex.catalog.being_deleted`,
   * `409` `pipelex.catalog.update_conflict` for a stale `expected_updated_at`, and `409` `conflict` for a
   * file whose upload has not finished or whose stored bytes do not match its record; and `422`
   * `method.package_invalid` for a path the draft cannot hold, such as `.env` or `../logo.png`,
   * naming the path in its `params`, and past the deployment's limits, its `params` carrying
   * `reason` `too_large` and the integer `limit`. An answer whose `blob` is neither arm's, or
   * whose `file` or `method` is not an object, is an answer the SDK cannot read, thrown as an
   * `ApiResponseError` too.
   */
  async copyFileIntoDraft(
    methodId: string,
    input: DraftFileFromFileInput,
  ): Promise<DraftFileFromFileResult> {
    const call = "copyFileIntoDraft";
    const endpoint = `${methodPath(methodId, call)}/draft/files/from-file`;
    const {
      file_id: fileId,
      path,
      expected_updated_at: token,
    } = (input as Partial<DraftFileFromFileInput> | undefined) ?? {};
    const body: Record<string, unknown> = {
      file_id: requireNonEmptyId(fileId, call, FILE_ID_ARGUMENT),
      path: requireNonEmptyId(path, call, DRAFT_PATH_ARGUMENT),
    };
    if (token != null) {
      if (typeof token !== "string") {
        throw argumentRefusal(
          call,
          DRAFT_TOKEN_ARGUMENT,
          describeNumberArgument(token),
          "not_a_string",
        );
      }
      body.expected_updated_at = token;
    }
    const res = await this.requestProductAnswer("POST", endpoint, body);
    // Read exactly, as every answer carrying a method is: its `input_data` is a person's data.
    const answer = this.readObjectAnswer<Record<string, unknown>>(
      "POST",
      endpoint,
      res,
      {},
      parseExactJson,
    );
    let fault: string | undefined;
    if (!(DRAFT_FILE_BLOBS as readonly unknown[]).includes(answer.blob)) {
      fault = `whose \`blob\` is not ${inWords(
        DRAFT_FILE_BLOBS.map((blob) => `\`${blob}\``),
        "or",
      )}`;
    } else if (!isPlainObject(answer.file)) fault = "whose `file` is not an object";
    else if (!isPlainObject(answer.method)) fault = "whose `method` is not an object";
    if (fault !== undefined) {
      throw this.unreadableAnswer(
        "POST",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a copy into a draft ${fault}`,
      );
    }
    return answer as unknown as DraftFileFromFileResult;
  }

  /**
   * One PAGE of the run history, newest first — `GET /v1/runs`.
   *
   * **This returns a page, not the whole history.** The API serves it from a
   * time-ordered index, so its cost is the page size rather than the size of
   * the history; a method with 100k runs answers as fast as one with 50. To
   * read further, pass the previous response's `nextCursor` back as
   * `query.cursor`, with the same filters, until it comes back `null`. A
   * cursor is bound to the list that issued it: the cursor of one method's runs
   * is refused on the organization's, and the other way round.
   *
   * The method is one filter among the others. `methodId` lists that method's
   * runs, or those of several methods; omitted, the page holds the organization's runs of every method. Each
   * row names its method (`method_id`), the version it ran (`method_version`)
   * and who started it (`created_by_user_id`), so a list across methods can name
   * each from the catalog and the organization's members.
   *
   * Each item is a `RunHistoryItem` — the id, method, author, status,
   * timestamps, pipe and, for a failed run, its own problem. A row also says
   * whether its results are stored (`results_stored`), so a history reads no
   * results for a row whose results were not kept, such as a blocking
   * `execute` run's, whose `getRunResult` would answer
   * `404 run.results_not_stored`. A platform that predates the field leaves it
   * out, and an absent field does not mean `false`. The run's organization,
   * workflow id and result location are not on the list; `getRunDetail`
   * returns them.
   *
   * `createdFrom` / `createdTo` are applied server-side as index key
   * conditions, so a bounded page genuinely reads less. They are INSTANTS,
   * not days — see `ListRunsQuery`.
   *
   * `createdBy` keeps the runs of the members it names, by user id or `"me"` for the caller,
   * `methodVersion` those of the given versions, numbers or `"draft"`, `status` those in any of the
   * given statuses, and `q` those whose run id contains the text. `methodId`, `createdBy`,
   * `methodVersion` and `status` each take one value or a list, sent as one repeated parameter per
   * value. The platform may apply any of them after its index read, so a filtered page can hold fewer
   * runs than `limit`, or none, and still carry a `nextCursor`: an empty page is not the end, a
   * `null` cursor is. An empty list of any of the four, a `methodVersion` that is neither a positive
   * integer nor `"draft"`, or a `status` that is no `RunStatus`, is a `RequestArgumentError` before
   * any request, and so is a `query` that is not an object, such as the method id a call written for
   * the former `listRuns(methodId, query)` passes first.
   *
   * `include: "facets"`, with exactly one `methodId`, adds `facets` to the page: how many runs the
   * method has, how many the filters keep, and how many each choice of version, member, status and
   * date would show, the date choices being the instants of `facetCreatedFrom`. See `RunListFacets`.
   * A platform that does not serve them leaves `facets` out; facets that are not the counts declared
   * are an answer the SDK cannot read, thrown as an `ApiResponseError`.
   *
   * `methodId` is a bare catalog id: the history files the runs of every
   * version and of the draft together under it, so `mt_…@3` names no history of
   * its own and the platform refuses it as `request.invalid`. Strip a suffix
   * with `parseMethodSelector`, and read which version a run ran from its
   * `method_version`.
   *
   * Breaking in v0.10.0: this used to return `PipelineRun[]` — the complete
   * history in one array. `iterateRuns` follows the cursor for a caller that
   * wants every run.
   */
  async listRuns(query: ListRunsQuery = {}): Promise<RunPage> {
    checkRunListQuery("listRuns", query);
    // An empty date or method id is sent, not dropped: it reaches the API's parse and comes back
    // refused, where dropping it would return every run (`productQuery`).
    const search = productQuery({
      method_id: oneOrMoreFilter("listRuns", "methodId", query.methodId),
      created_from: query.createdFrom,
      created_to: query.createdTo,
      created_by: oneOrMoreFilter("listRuns", "createdBy", query.createdBy),
      status: runStatusFilter(query.status),
      method_version: methodVersionFilter("listRuns", query.methodVersion),
      q: query.q,
      include: askedValues("listRuns", "include", query.include),
      facet_created_from: askedValues("listRuns", "facetCreatedFrom", query.facetCreatedFrom),
      limit: query.limit,
      cursor: query.cursor,
    });
    const endpoint = `runs${search}`;
    const { res, page, items, nextCursor } = await this.requestPageAnswer(endpoint);
    const runs: RunPage = {
      items: (items as RunHistoryItem[]).map(withCheckedProblem),
      nextCursor,
    };
    const { facets } = page;
    if (facets === undefined || facets === null) return runs;
    if (!isRunListFacets(facets)) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a page whose `facets` are not the counts of a run list's filters",
      );
    }
    return { ...runs, facets };
  }

  /**
   * Every run the query selects, streamed — follows the cursor for you.
   *
   * ```ts
   * for await (const run of client.iterateRuns({ methodId })) {
   *   if (isTheOne(run)) break;   // stop whenever you like
   * }
   * ```
   *
   * **Prefer `listRuns`** for anything user-facing: this is O(history) by
   * construction and makes as many round trips as the data demands.
   *
   * An iterator rather than a `listAllRuns(): Promise<RunHistoryItem[]>`, and that
   * is not stylistic. An all-at-once helper needs a page cap so a misbehaving
   * server cannot spin it forever — and a cap means it returns a TRUNCATED list
   * with no error and no flag, a method with 6,000 runs quietly yielding 5,000.
   * Silently returning less than everything, from a method called "all", is the
   * exact failure mode paging was introduced to remove. Streaming has no such
   * cliff: it yields until the server says there is no more, the caller decides
   * when to stop, and only one page is ever in memory. If you truly want an
   * array, `Array.fromAsync` makes that your explicit choice.
   *
   * It keeps going **through an empty page that carries a cursor**: under any filter but the
   * dates such a page means "nothing matched in the slice just read", not "done". It stops on
   * a `null` cursor or on a cursor the server failed to advance, and throws
   * `PagingNotTerminatingError` past a page ceiling no real history reaches.
   *
   * Takes the filters `listRuns` takes and sends them with every page: with a `methodId`, that
   * method's runs; without one, the organization's runs of every method. The query is copied at the
   * call, its lists included, so changing it while iterating changes no page. **It never asks for the
   * facets**, which it would have nowhere to yield: its query has no `include` and no
   * `facetCreatedFrom`, and one that carries them all the same sends neither. Read them with
   * `listRuns`. A `query` that is not an object, such as the method id a call written for the former
   * `iterateRuns(methodId)` passes, is a `RequestArgumentError` thrown at the call, before the
   * iterator exists.
   */
  iterateRuns(
    query: Omit<ListRunsQuery, "cursor" | "include" | "facetCreatedFrom"> = {},
  ): AsyncGenerator<RunHistoryItem, void, undefined> {
    // Checked here rather than left to `listRuns`: spread into a page's query, a string becomes
    // an object of its characters, which `listRuns` would take for a query naming no filter.
    checkRunListQuery("iterateRuns", query);
    // A `ListRunsQuery` held in a variable passes the type above with its `include`, and every page
    // would then pay for the same counts, which nothing yields.
    const filters: ListRunsQuery = {
      ...query,
      methodId: ownList(query.methodId),
      createdBy: ownList(query.createdBy),
      status: ownList(query.status),
      methodVersion: ownList(query.methodVersion),
      include: undefined,
      facetCreatedFrom: undefined,
    };
    return followCursor("listRuns", (cursor) => this.listRuns({ ...filters, cursor }));
  }

  /**
   * The whole record for one run — `GET /v1/runs/{id}`.
   *
   * The ONLY call that returns what the run actually executed and its
   * `inputs`. Kept off the status read, which pollers hit every few seconds. A failed run's problem, `error`, is kept when it is a
   * problem document and read as `null` otherwise.
   *
   * Read with `parseExactJson`, so an integer past `Number.MAX_SAFE_INTEGER` in the inputs is a
   * `bigint` holding its exact digits, and the inputs passed back to `start` or saved as an
   * example's go back as the run used them.
   */
  async getRunDetail(runId: string): Promise<RunDetail> {
    const endpoint = `runs/${idPathSegment(runId, "getRunDetail", RUN_ID_ARGUMENT)}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    return withCheckedProblem(
      this.readObjectAnswer<RunDetail>("GET", endpoint, res, {}, parseExactJson),
    );
  }

  /**
   * One page of a run's files, sorted by where they sit in the run — `GET /v1/runs/{id}/files`.
   *
   * Each entry carries its `mark`, `input`, `final` or `intermediate`, and the record a surface
   * shows for it (`RunFileEntry`): `inputs` are what went in, the inputs given by their address
   * with the record of the member who started the run first, then the inline inputs; `outputs` are
   * the run's final outputs; `intermediates` the files it made along the way. An input given as a
   * web link gets no record and is listed in `links`, with the warning that replaying the run needs
   * it to still serve the same file.
   *
   * **`state` is `listing` until the platform has recorded every file of the run**, a few seconds
   * after it ends: read it again until it is `listed` before taking the list as whole. The run's
   * own records are paged by address with `limit` and `cursor`; the inputs by address and the links
   * come on the first page only. Pass `nextCursor` back as `cursor`; `null` is the last page.
   *
   * Throws `RequestArgumentError` for a run id that is empty, `.` or `..`, or holds a lone
   * surrogate, before any request. Throws `ApiResponseError`: `404` for a run that is not the
   * organization's, exactly as for one that does not exist; `400` for a run id holding a character
   * outside letters, digits, `_` and `-`, or a cursor another listing issued; `422` for a `limit`
   * outside 1 to 200. A page whose `state` is unknown, whose lists are not arrays, or whose `next_cursor` is neither a
   * string nor `null`, is an answer the SDK cannot read, thrown as an `ApiResponseError` too.
   */
  async listRunFiles(runId: string, query: ListRunFilesQuery = {}): Promise<RunFilesPage> {
    const segment = idPathSegment(runId, "listRunFiles", RUN_ID_ARGUMENT);
    const search = productQuery({ limit: query.limit, cursor: query.cursor });
    const endpoint = `runs/${segment}/files${search}`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const page = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    const { next_cursor: nextCursor, ...rest } = page;
    const notAList = RUN_FILES_LISTS.find((list) => !Array.isArray(page[list]));
    let fault: string | undefined;
    if (!(RUN_FILES_STATES as readonly unknown[]).includes(page.state)) {
      fault = "whose `state` is not `listing` or `listed`";
    } else if (notAList !== undefined) {
      fault = `whose \`${notAList}\` is not an array`;
    } else if (nextCursor !== null && typeof nextCursor !== "string") {
      fault = "whose `next_cursor` is neither a string nor null";
    }
    if (fault !== undefined) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        `a page of a run's files ${fault}`,
      );
    }
    return { ...rest, nextCursor } as unknown as RunFilesPage;
  }

  /**
   * A run's caller-webhook deliveries — `GET /v1/runs/{id}/webhook-deliveries`: one per URL the
   * run registered in `callback_urls`, in their order, once the run has ended, each with its
   * state and every attempt, its URL redacted. A run that registered none, or has not ended, lists
   * none. Any member of the organization reads them, by web session or API key.
   *
   * Throws `RequestArgumentError` for a run id that is empty, `.` or `..`, or holds a lone
   * surrogate, before any request. Throws `ApiResponseError`: `404` `run.not_found` for a run that
   * is not the organization's, exactly as for one that does not exist. An answer whose
   * `deliveries` is not an array is an answer the SDK cannot read, thrown as an `ApiResponseError`
   * too.
   */
  async listRunWebhookDeliveries(runId: string): Promise<WebhookDeliveryList> {
    const segment = idPathSegment(runId, "listRunWebhookDeliveries", RUN_ID_ARGUMENT);
    const endpoint = `runs/${segment}/webhook-deliveries`;
    const res = await this.requestProductAnswer("GET", endpoint, undefined);
    const list = this.readObjectAnswer<Record<string, unknown>>("GET", endpoint, res);
    if (!Array.isArray(list.deliveries)) {
      throw this.unreadableAnswer(
        "GET",
        `/${API_PREFIX}/${endpoint}`,
        res,
        "a run's deliveries whose `deliveries` is not an array",
      );
    }
    return list as unknown as WebhookDeliveryList;
  }

  /**
   * One delivery of a run's webhooks, with its event —
   * `GET /v1/runs/{id}/webhook-deliveries/{delivery_id}`: the body its latest attempt sent, or,
   * before any attempt, the body its first attempt will send. Every attempt and replay of the
   * delivery sends that body, only its `attempt` changing, so the event matches what a receiver
   * logged only once an attempt was made: it then equals, as JSON, the body that attempt brought
   * the receiver. Compare the two as parsed JSON values, never as text: the read promises the same
   * value, not the same bytes.
   * `deliveryId` is the delivery's `delivery_id`, the receiver's `webhook-id`.
   *
   * Throws `RequestArgumentError` for an id that is empty, `.` or `..`, or holds a lone surrogate,
   * before any request. Throws `ApiResponseError`: `404` `run.not_found` for a run the caller
   * cannot read, and `422` `request.invalid` naming `delivery_id` for a delivery the run does not
   * have.
   */
  async getRunWebhookDelivery(runId: string, deliveryId: string): Promise<WebhookDeliveryDetail> {
    const call = "getRunWebhookDelivery";
    const run = idPathSegment(runId, call, RUN_ID_ARGUMENT);
    const delivery = idPathSegment(deliveryId, call, DELIVERY_ID_ARGUMENT);
    return this.requestProductObject("GET", `runs/${run}/webhook-deliveries/${delivery}`);
  }

  /**
   * Send a settled delivery again — `POST /v1/runs/{id}/webhook-deliveries/{delivery_id}/replay`:
   * one new attempt under the same `webhook-id`, with the same `data`, the next `attempt`, a fresh
   * timestamp, and the signatures of the secrets live when it is sent. A replay the receiver
   * accepts marks the delivery `delivered`; one it does not leaves its state as it was, and the
   * attempt is recorded either way. A replay never returns a delivery to `pending`. Anyone who
   * can read the run asks for one, an API key included, under the organization's replay rate.
   *
   * Answers the attempt number the replay is sent under; a replay asked again before it is sent is
   * that same attempt.
   *
   * `options.idempotencyKey` is sent as the `Idempotency-Key` header, and nothing is sent when it
   * is absent or `null`. The platform stores the replay's answer under the key, so the same replay
   * sent again under the same key, as after an answer lost to a time limit, gets the stored answer,
   * naming the same attempt, and the delivery is not sent twice. A key reused for another request
   * is refused `409` `request.idempotency_conflict`, and one whose earlier request is still being
   * handled `409` `request.idempotency_key_in_use`, whose `retry` is `yes`: send it again under the
   * same key after its `retry_after`. See `WebhookReplayOptions`.
   *
   * Throws `RequestArgumentError` for an id that is empty, `.` or `..`, or holds a lone surrogate,
   * or for an idempotency key that is not 1 to 255 visible ASCII characters, before any request.
   * Throws `ApiResponseError`: `404` `run.not_found` for a run the caller cannot read; `422`
   * `request.invalid` naming `delivery_id` for a delivery the run does not have; `409`
   * `pipelex.org.not_manageable` with the reason `webhook_delivery_pending` for a delivery still on
   * its retry schedule, or `webhook_delivery_attempts_exhausted` for one holding the most attempts
   * a delivery holds; `429` `account.rate_limited`, with its `retry_after`, past the
   * organization's replay rate; and a `500` or `503` when the replay could not be queued, which
   * then counts nothing against the rate.
   */
  async replayRunWebhookDelivery(
    runId: string,
    deliveryId: string,
    options: WebhookReplayOptions = {},
  ): Promise<WebhookReplayAccepted> {
    const call = "replayRunWebhookDelivery";
    const run = idPathSegment(runId, call, RUN_ID_ARGUMENT);
    const delivery = idPathSegment(deliveryId, call, DELIVERY_ID_ARGUMENT);
    const endpoint = `runs/${run}/webhook-deliveries/${delivery}/replay`;
    const idempotencyKey = idempotencyKeyOf(options, "replay the delivery");
    const res = await this.requestProductAnswer("POST", endpoint, undefined, { idempotencyKey });
    return this.readObjectAnswer<WebhookReplayAccepted>("POST", endpoint, res);
  }

  /** Patch a run's status (admin/manual) — `PUT /v1/runs/{id}`. */
  async updateRun(runId: string, input: UpdateRunInput): Promise<void> {
    const segment = idPathSegment(runId, "updateRun", RUN_ID_ARGUMENT);
    await this.requestProduct("PUT", `runs/${segment}`, input);
  }

  /**
   * A run's arguments checked before anything is listed, read or sent, `call` naming the caller's
   * method in each refusal: the generic `extra` passthrough, the Pipelex API's and the hosted
   * API's own selectors, and the method's tree in its forms as the standard checks them; then the
   * "something to run" precondition, the `method_ref` pairings and the linkage form's bare
   * `method_id`.
   */
  private runParts(call: "execute" | "start", options: PipelexRunOptions): RunParts {
    const extensions = buildExtensions(options.extra);
    const api = buildApiRunExtensions(options);
    const hosted = buildHostedRunExtensions(options);
    // Neither is a run source, so both stay outside the parts whose size the precondition reads.
    const webhooks = buildCallbackUrls(call, options);
    const workspace = buildRunWorkspace(call, options);
    const forms = protocolTreeForms(call, options);
    const treeForms = treeFormsGiven(forms);
    if (
      !options.pipe_code &&
      treeForms.length === 0 &&
      Object.keys(api).length === 0 &&
      Object.keys(hosted).length === 0 &&
      Object.keys(extensions).length === 0
    ) {
      throw new RequestArgumentError(
        `Either pipe_code, the method's tree (directory, contents, tree or files), a method_ref, a hosted method_id or a server-specific extension arg (extra) must be provided to ${call}().`,
        { problem: argumentInvalidProblem("pipe_code", "nothing_to_run") },
      );
    }
    assertMethodRefPairsWithNothing(options, treeForms);
    assertLinkageMethodIdIsBare(options, treeForms);
    return { forms, extensions, api, hosted, webhooks, workspace };
  }

  /**
   * Blocking `POST /v1/execute` adapted onto `RunResults` — the bare-runner
   * path. Forwards every protocol field PLUS every extension surface: the
   * runner-resolved `method_ref`, the run's `callback_urls`, the hosted
   * `method_id` and `workspace_id`, and the generic `extra` passthrough. An
   * extension-only call (`{ extra }` with no pipe_code/bundle) or a vendor
   * selector riding `extra` must survive this path, not just the durable one — a `method_ref` run must run the same
   * fetched package here, and a hosted `method_id` must reach the server too,
   * so a runner that cannot resolve it says so (Rule 4) instead of the client
   * silently dropping it.
   */
  private async executeBlocking(
    options: PipelexStartOptions,
    signal: AbortSignal | undefined,
    sending: PreparedRunTree,
    loadStoredTexts: boolean | undefined,
    caller: ExecuteCaller,
  ): Promise<RunResults & WithheldFiles> {
    const response = await this.executeRun(
      {
        pipe_code: options.pipe_code ?? undefined,
        inputs: options.inputs ?? undefined,
        output_name: options.output_name ?? undefined,
        output_multiplicity: options.output_multiplicity ?? undefined,
        dynamic_output_concept_ref: options.dynamic_output_concept_ref ?? undefined,
        // The method's tree must survive the fallback too — a bare runner reached through this path
        // runs the same method as the durable one, or it runs nothing. Its forms are checked here as
        // the start checked them, and `sending` carries the tree the start prepared, sent as is.
        directory: options.directory ?? undefined,
        contents: options.contents ?? undefined,
        tree: options.tree ?? undefined,
        files: options.files ?? undefined,
        method_ref: options.method_ref ?? undefined,
        // A runner calls the run's webhooks once the blocking run has ended, as the platform does.
        callback_urls: options.callback_urls ?? undefined,
        method_id: options.method_id ?? undefined,
        workspace_id: options.workspace_id ?? undefined,
        extra: options.extra ?? undefined,
      },
      signal,
      sending,
      caller,
    );
    const results = resultsFromExecute(response);
    if (loadStoredTexts === false) return results;
    // The blocking answer carries the working memory and the forms, so nothing is read again.
    try {
      return await this.withStoredTextsLoaded(results, undefined, signal);
    } catch (err) {
      if (!(err instanceof StoredTextLoadError)) throw err;
      // The answer is the only copy of a completed run, and a runner older than pipelex-api 0.118.0
      // serves no bulk resolve route: the error carries the result. It is set on the load's own
      // error, rethrown, so its every other member, `requirement` included, stays as it was.
      err.wireResults = results;
      throw err;
    }
  }
}

// ── Module helpers ────────────────────────────────────────────────────

/**
 * Whether a base URL is host-only — http/https, no path, query, fragment, or
 * embedded credentials (auth travels in the Authorization header, never the URL).
 * Endpoints compose as `{base}/v1/{endpoint}`, so a path-prefixed base would
 * double the prefix.
 */
function isValidBaseUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return false;
  if (parsed.username || parsed.password) return false;
  return !parsed.search && !parsed.hash;
}

/**
 * A refused base URL as its refusal may show it: the scheme and the host, then the names of the
 * parts beyond them that the URL carried, never their text. Credentials, a query and a path are
 * exactly where a secret travels in a URL, and the refusal reaches logs and, through an app that
 * relays an error's message, a browser. A value that is not an http or https URL is not shown at
 * all, since nothing says which of its characters are a secret: `localhost:8081`, with no scheme,
 * parses as a URL whose scheme is `localhost:`.
 */
function describeRefusedBaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return "(not shown: it is not an absolute URL)";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "(not shown: it is not an http or https URL)";
  }
  const parts: string[] = [];
  if (parsed.username || parsed.password) parts.push("credentials");
  if (parsed.pathname !== "/" && parsed.pathname !== "") parts.push("a path");
  if (parsed.search) parts.push("a query");
  if (parsed.hash) parts.push("a fragment");
  const shown = `"${parsed.protocol}//${parsed.host}"`;
  if (parts.length === 0) return shown;
  return `${shown} with ${inWords(parts, "and")} (not shown)`;
}

// The protocol's own request fields — `extra` is for extension args only.
// `files` is reserved too: it is the method's tree, a named option, so smuggling
// it through `extra` (which merges last into the body) would overwrite the
// prepared tree and bypass the one-form check.
const PROTOCOL_REQUEST_KEYS: readonly string[] = [
  "pipe_code",
  "inputs",
  "output_name",
  "output_multiplicity",
  "dynamic_output_concept_ref",
  "files",
];

// The PIPELEX API's own request fields — the layer-2 extensions the runner reads
// itself: `method_ref`, a run source in its own right, and `callback_urls`, the
// webhooks to call once the run has ended. Reserved on `extra` for the same
// reason the protocol fields are: `extra` merges last, so a smuggled copy would
// overwrite the validated named option and bypass its checks.
const PIPELEX_API_REQUEST_KEYS: readonly string[] = ["method_ref", "callback_urls"];

// The HOSTED API's own request fields — the layer-3 extensions this client
// names itself. Reserved on `extra` for the same reason the protocol fields
// are: `extra` merges last, so a smuggled copy would overwrite the validated
// named option and arrive by a second path with different validation.
//
// The guard is deliberately PER LAYER. It lives here, in the hosted client,
// and must never be pushed down into the protocol clients (`mthds` /
// `mthds-python`): a layer that does not own an argument has no business
// rejecting it — a protocol client talking to some other vendor's server must
// keep passing that vendor's `method_id` straight through. That per-layer
// split is normative for the whole layered client stack.
const HOSTED_REQUEST_KEYS: readonly string[] = ["method_id", "workspace_id"];

// The client-only options, which are never serialized as such: the three forms of
// the method's tree the client turns into `files` (`directory`, `contents`, `tree`)
// and the `bundleMain` hint. Reserved on `extra` so none of them reaches the wire
// through the passthrough under its own name.
const CLIENT_ONLY_KEYS: readonly string[] = ["directory", "contents", "tree", "bundleMain"];

// Keys that must never ride `extra`: the named request options above (which
// `extra` would overwrite — it merges last into the body) plus the client-only
// options. A field the client no longer names, such as the runner's legacy
// `mthds_contents`, is NOT reserved: `extra` is the passthrough for exactly that.
const RESERVED_EXTRA_KEYS: ReadonlySet<string> = new Set([
  ...PROTOCOL_REQUEST_KEYS,
  ...PIPELEX_API_REQUEST_KEYS,
  ...HOSTED_REQUEST_KEYS,
  ...CLIENT_ONLY_KEYS,
]);

// Prototype-pollution vectors. An own `__proto__` (exactly what `JSON.parse`
// yields, and `extra` is the field most likely populated from untrusted JSON),
// `constructor`, or `prototype` copied onto the body would make this client a
// pollution carrier for any JS hop that later deep-merges the parsed request —
// so they are stripped, never forwarded.
const POLLUTION_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Validate and copy the generic `extra` passthrough. Extension args ride the
 * request body as top-level properties; reserved request options (protocol
 * args, run sources, the client-only `bundleMain` hint) must be passed as named
 * options, never smuggled through `extra`.
 */
function buildExtensions(
  extra: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!extra) return {};
  // Snapshot once, then validate and copy the snapshot — reading `extra` twice
  // (e.g. a `Proxy` whose `ownKeys` trap answers differently per call) could
  // otherwise let a reserved key pass the check yet reach the copy.
  const snapshot = { ...extra };
  const reserved = Object.keys(snapshot).filter((key) => RESERVED_EXTRA_KEYS.has(key));
  if (reserved.length > 0) {
    throw new RequestArgumentError(
      `extra carries reserved request args [${reserved.sort().join(", ")}] — pass them as named options instead.`,
      { problem: argumentInvalidProblem("extra", "reserved_argument") },
    );
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(snapshot)) {
    if (!POLLUTION_KEYS.has(key)) result[key] = value;
  }
  return result;
}

// `method_ref` resolution can make the server CLONE a repository before it
// answers, and the server-side clone timeout runs well past the 30s static-route
// budget on a cold cache. This budget covers that without touching the static
// routes' no-transport-options policy (see the note on `requestExtension`): it
// is an internal budget matched to what the server actually does, not a new
// caller-facing parameter — and inert on the hosted path, where the gateway
// caps responses regardless.
const METHOD_REF_FETCH_TIMEOUT_MS = 180_000; // 3 min — covers the server's clone + resolve

/**
 * Whether a crate request's `files` carry more inline than `INLINE_TREE_MAX_BYTES`, weighed as the
 * request spends them: a tree or a `files` map sent inline to an API keeping no blob store,
 * whatever its weight. A map of hash entries weighs little, and a value that is not a map
 * is not weighed.
 */
/**
 * What a `files` map's inline entries weigh (`inlineEntriesBytes`), or `undefined` for a map JSON
 * cannot write, which the request writer refuses as the caller's argument or, for a `bigint`,
 * writes as it always has.
 */
function inlineEntriesBytesOrUndefined(files: MethodFiles): number | undefined {
  try {
    return inlineEntriesBytes(files);
  } catch {
    return undefined;
  }
}

function carriesLargeInlineTree(files: MethodFiles | null | undefined): boolean {
  if (files === null || files === undefined || !isPlainObject(files)) return false;
  try {
    return inlineMapBytes(files) > INLINE_TREE_MAX_BYTES;
  } catch {
    // A map JSON cannot carry is refused as the caller's argument when the request is written.
    return false;
  }
}

/**
 * A method's tree as a call gave it, ready to send: a tree to prepare (listed from a `directory`,
 * built from `contents`, or given) with the files of it that stay home, a `files` map to prepare
 * (`null` emptying a draft), or `undefined` for a call that gives none.
 */
type TreeToSend =
  | { readonly tree: MethodTreeSource; readonly withheld: readonly SecretFinding[] }
  | { readonly files: MethodFiles | null }
  | undefined;

/** The files of the tree a call sends that stay home, for `namingWithheld`. */
function withheldOf(source: TreeToSend): readonly SecretFinding[] {
  return source !== undefined && "tree" in source ? source.withheld : [];
}

/** A tree prepared for one send: the `files` map it carries, and the tree when it went by hash. */
interface PreparedFiles {
  readonly files: MethodFiles | null | undefined;
  readonly byHashTree: MethodTreeSource | undefined;
}

/** A tree already prepared for a first send, with the bytes read while preparing it. */
interface PreparedTreeSend {
  readonly prepared: PreparedFiles;
  readonly read: Map<string, Uint8Array>;
}

/**
 * The tree `startAndWaitForResult` prepares once and hands to the start and to the blocking
 * execute: what the call gave, and, for a tree to prepare, its first preparation.
 */
interface PreparedRunTree {
  readonly source: TreeToSend;
  readonly initial: PreparedTreeSend | undefined;
}

/** What `startAndWaitForResult` has before its wait: the run's acknowledgement, or its results. */
type BegunRun =
  | { readonly ack: PipelexRunResultStart & WithheldFiles }
  | { readonly ack?: undefined; readonly results: RunResults & WithheldFiles };

/** A run's arguments as `runParts` checked them. */
interface RunParts {
  readonly forms: MethodTreeForms;
  readonly extensions: Record<string, unknown>;
  readonly api: Record<string, unknown>;
  readonly hosted: Record<string, unknown>;
  /** The run's `callback_urls`, when it registers any (`buildCallbackUrls`). */
  readonly webhooks: Record<string, unknown>;
  /** The run's `workspace_id`, when it names one (`buildRunWorkspace`). */
  readonly workspace: Record<string, unknown>;
}

/**
 * A run's wire body: the protocol's arguments, the method's `files`, then the Pipelex API's and
 * the hosted API's selectors and the `extra` passthrough. A start drops a `null` argument, as it
 * always has; `execute` sends its arguments as given. `?? undefined` so `JSON.stringify` drops an
 * absent field from the wire body.
 */
function runRequestBody(
  call: "execute" | "start",
  options: PipelexRunOptions,
  files: MethodFiles | null | undefined,
  parts: RunParts,
): RunRequest & Record<string, unknown> {
  const dropNull = call === "start";
  return {
    pipe_code: dropNull ? (options.pipe_code ?? undefined) : options.pipe_code,
    inputs: dropNull ? (options.inputs ?? undefined) : options.inputs,
    output_name: dropNull ? (options.output_name ?? undefined) : options.output_name,
    output_multiplicity: dropNull
      ? (options.output_multiplicity ?? undefined)
      : options.output_multiplicity,
    dynamic_output_concept_ref: dropNull
      ? (options.dynamic_output_concept_ref ?? undefined)
      : options.dynamic_output_concept_ref,
    files: files ?? undefined,
    ...parts.api,
    ...parts.webhooks,
    ...parts.hosted,
    ...parts.workspace,
    ...parts.extensions,
  };
}

/**
 * Whether a run's `extra` carries a method bundle a runner reads, `mthds_contents` or
 * `bundle_b64`, as the `pipelex-sdk` command sends one: a start carrying one gets the request
 * ceiling, as the Python SDK gives it, since the bundle can make the body large.
 */
function carriesExtraBundle(extensions: Record<string, unknown>): boolean {
  const contents = extensions["mthds_contents"];
  const carriesContents = Array.isArray(contents) ? contents.length > 0 : Boolean(contents);
  return carriesContents || Boolean(extensions["bundle_b64"]);
}

/** The refusal of a `directory` that is not a path, `call` naming the caller's method. */
function directoryRefusal(call: string): RequestArgumentError {
  return new RequestArgumentError(
    `${call}() got a directory that is not a path: give the method's directory as a string.`,
    { problem: argumentInvalidProblem("directory", "not_a_string") },
  );
}

/**
 * `value` as a listed tree, or the refusal of one that is not, `call` naming the caller's method:
 * a `tree` must have its `files`, its `digest` and a `readFile`, as the `MethodTree` the `mthds`
 * package's `listMethodTree` returns has, which the shape check `prepareInputs` applies too.
 */
function checkedTreeSource(call: string, value: unknown): MethodTreeSource {
  const fault = treeShapeFault(value);
  if (fault !== undefined) {
    throw new RequestArgumentError(
      `${call}() got a tree that is not a listed method tree — its files, its digest and a ` +
        `readFile — such as the MethodTree listMethodTree returns; got ${fault}.`,
      { problem: argumentInvalidProblem("tree", "not_a_tree") },
    );
  }
  return value as MethodTreeSource;
}

/**
 * The whole tree inline, for a receiver keeping no blob store, held to the inline limit it
 * announces as `mthds`'s `MthdsApiClient` holds it: its files' declared sizes are checked before
 * anything is encoded, since the inline map weighs at least that much, then the encoded map, so a
 * tree the receiver would refuse is refused here with `RequestArgumentError`, naming the limit,
 * without being sent. Each file is read into `read`, under `signal`.
 */
async function inlineWithin(
  tree: MethodTreeSource,
  call: string,
  sending: TreeSending,
  maxInlineBytes: number | undefined,
  read: Map<string, Uint8Array>,
  signal: AbortSignal | undefined,
): Promise<MethodFiles> {
  if (maxInlineBytes !== undefined && treeTotalSize(tree) > maxInlineBytes) {
    throw inlineLimitRefusal(
      call,
      sending,
      "its files alone weigh",
      treeTotalSize(tree),
      maxInlineBytes,
    );
  }
  const inline = inlineFilesOf(tree, await readTreeBytesInto(tree, read, signal));
  if (maxInlineBytes !== undefined) {
    const weight = inlineMapBytes(inline);
    if (weight > maxInlineBytes) {
      throw inlineLimitRefusal(call, sending, "its inline map weighs", weight, maxInlineBytes);
    }
  }
  return inline;
}

/** The refusal of a tree past the inline limit of a receiver keeping no blob store. */
function inlineLimitRefusal(
  call: string,
  sending: TreeSending,
  measured: string,
  weight: number,
  limit: number,
): RequestArgumentError {
  return new RequestArgumentError(
    `${call}() cannot send the method's tree: the API keeps no blob store, so the tree travels ` +
      `inline, and ${measured} ${weight} bytes, past the ${limit} bytes it takes inline (its ` +
      `max_inline_bytes), so ${sending.unsent}.`,
    { problem: argumentInvalidProblem("files", "past_inline_limit") },
  );
}

/**
 * Copy the Pipelex API's own run arguments onto the wire body. Named options,
 * not `extra` entries — see `PipelexApiRunExtensions`. Same emptiness rule as
 * the hosted builder below: an absent or empty `method_ref` yields an empty
 * object, so the key is not sent and does not count towards the "something to
 * run" precondition.
 */
function buildApiRunExtensions(options: PipelexApiRunExtensions): Record<string, unknown> {
  const methodRef = nonEmptyString(options.method_ref);
  return methodRef === undefined ? {} : { method_ref: methodRef };
}

/**
 * Copy a run's `callback_urls` onto the wire body, `call` naming the caller's method in a refusal.
 * An absent, `null` or empty list yields an empty object, so the key is not sent, as the platform
 * treats an empty list as absent. A value that is not an array, or an array holding anything but
 * strings, is refused before anything is sent; the URLs themselves are the server's to judge,
 * since the hosted API and a self-hosted runner each hold them to their own rules. The Python SDK
 * reads the argument the same way.
 */
function buildCallbackUrls(
  call: string,
  options: PipelexApiRunExtensions,
): Record<string, unknown> {
  const urls: unknown = options.callback_urls;
  if (urls == null) return {};
  if (!Array.isArray(urls)) {
    throw new RequestArgumentError(
      `${call}() takes callback_urls as an array of URLs; got ${typeof urls}.`,
      { problem: argumentInvalidProblem("callback_urls", "not_a_list") },
    );
  }
  const copy: unknown[] = [...urls];
  if (copy.some((url) => typeof url !== "string")) {
    throw new RequestArgumentError(`${call}() takes each of callback_urls as a string URL.`, {
      problem: argumentInvalidProblem("callback_urls", "not_a_string"),
    });
  }
  return copy.length === 0 ? {} : { callback_urls: copy };
}

/**
 * Copy the hosted API's own run arguments onto the wire body. Named options,
 * not `extra` entries — see `PipelexHostedRunExtensions`.
 *
 * An absent or empty `method_id` yields an empty object, so the key is simply
 * not sent: `method_id: ""` selects no method and carries no linkage, and
 * putting it on the wire would only make the server reject a request the client
 * already knows is empty. That emptiness also means it does not count towards
 * the "something to run" precondition, which reads this object's size.
 */
function buildHostedRunExtensions(options: PipelexHostedRunExtensions): Record<string, unknown> {
  const methodId = nonEmptyString(options.method_id);
  return methodId === undefined ? {} : { method_id: methodId };
}

/**
 * Copy a run's `workspace_id` onto the wire body, `call` naming the caller's method in a refusal:
 * an absent or `null` one yields an empty object, so the key is not sent, and a value that names
 * no workspace is refused (`workspaceIdFault`). It is kept apart from
 * `buildHostedRunExtensions`, whose size counts as something to run, which a workspace is not.
 */
function buildRunWorkspace(
  call: string,
  options: PipelexHostedRunExtensions,
): Record<string, unknown> {
  const fault = workspaceIdFault(options.workspace_id);
  if (fault !== undefined) {
    throw new RequestArgumentError(
      `${call}() takes workspace_id as a workspace's id, a non-empty string; got ${fault.got}.`,
      { problem: argumentInvalidProblem("workspace_id", fault.reason) },
    );
  }
  return options.workspace_id == null ? {} : { workspace_id: options.workspace_id };
}

/**
 * The forms of the method's tree a protocol route (a run, `validate`) was given, checked as the
 * MTHDS standard checks them: its `assertOneMethodSource` on `files` and `tree` (both at once, or
 * either holding no file, refused whatever else the request carries), its refusal rethrown as a
 * `RequestArgumentError` with the same message, the standard's error as `cause` and its problem
 * (`client.argument_invalid`, naming the argument), like every other argument the client refuses;
 * and `contents` holding no file refused the same way. A `null` member and an empty `directory` are absent.
 */
function protocolTreeForms(call: string, options: MethodTreeForms): MethodTreeForms {
  // A `tree` the standard's check would read as a tree is checked as one first, so a value that
  // is not one is refused as the caller's argument rather than failing as a native TypeError.
  if (options.tree != null) checkedTreeSource(call, options.tree);
  try {
    assertOneMethodSource({ files: options.files ?? null, tree: options.tree ?? null });
  } catch (err) {
    if (err instanceof ProblemError) {
      throw new RequestArgumentError(err.message, { cause: err, problem: err.problem });
    }
    throw err;
  }
  const contents = options.contents ?? undefined;
  if (
    contents !== undefined &&
    typeof contents === "object" &&
    Object.keys(contents).length === 0
  ) {
    throw emptyTreeRefusal(call, "contents", REQUEST_SENDING);
  }
  return {
    directory:
      typeof options.directory === "string"
        ? nonEmptyString(options.directory)
        : (options.directory ?? undefined),
    contents,
    tree: options.tree ?? undefined,
    files: options.files ?? undefined,
  };
}

/**
 * The names of the forms of the method's tree `input` gives, in the order the refusals name them.
 * `files` counts when it is not `undefined`, since a save's `files: null` empties a draft; the
 * other forms count when they are neither `undefined` nor `null`, and `directory` when it is not
 * empty either. A route that reads `files: null` as absent normalizes it before asking.
 */
function treeFormsGiven(input: MethodTreeForms): string[] {
  const given: string[] = [];
  if (input.directory != null && input.directory !== "") given.push("directory");
  if (input.contents != null) given.push("contents");
  if (input.tree != null) given.push("tree");
  if (input.files !== undefined) given.push("files");
  return given;
}

/**
 * Enforce the run routes' `method_ref` exclusivity, mirroring the server's own
 * 422s so an illegal pairing fails before anything is listed, read or sent. A
 * `method_ref` is a complete run source (the fetched package carries its whole
 * tree and its entry pipe), so it pairs with NOTHING: not with the method's tree
 * in any form, and not with the hosted `method_id` — an address run has its own
 * provenance and needs no linkage id.
 *
 * The one documented run-route exception is deliberately NOT here: a tree +
 * `method_id` stays legal (the tree runs; the id demotes to run-history linkage),
 * its one condition, a bare id, held by `assertLinkageMethodIdIsBare` below.
 * `pipe_code` beside a `method_ref` is legal too — it overrides the manifest's
 * `main_pipe`. The selectors count when non-empty.
 */
function assertMethodRefPairsWithNothing(
  options: PipelexApiRunExtensions & PipelexHostedRunExtensions,
  treeForms: readonly string[],
): void {
  if (nonEmptyString(options.method_ref) === undefined) return;
  if (treeForms.length > 0) {
    throw new RequestArgumentError(
      `method_ref and the method's tree (${treeForms.join(", ")}) are mutually exclusive: a ` +
        "published method's tree is its package's own. Send one or the other.",
      { problem: argumentInvalidProblem("method_ref", "mutually_exclusive") },
    );
  }
  if (nonEmptyString(options.method_id) !== undefined) {
    throw new RequestArgumentError(
      "method_ref and method_id are mutually exclusive: an address run carries its own provenance " +
        "and takes no run-history linkage id. Send exactly one method selector.",
      { problem: argumentInvalidProblem("method_ref", "mutually_exclusive") },
    );
  }
}

/**
 * Enforce the run routes' linkage clause, mirroring the platform's own `422` so a
 * suffixed linkage id fails before anything is listed, read or sent. Beside the
 * method's tree, in any form, the `method_id` is run-history linkage and must be a
 * bare catalog id: the tree is what runs, so a version suffix (`mt_…@3`,
 * `mt_…@draft`) would claim a version that did not. A `method_id` alone keeps its
 * suffix, which names the version to run. Only the suffix is checked, by its `@`,
 * since the catalog id's alphabet has none: the id itself stays a pass-through the
 * platform resolves.
 */
function assertLinkageMethodIdIsBare(
  options: PipelexHostedRunExtensions,
  treeForms: readonly string[],
): void {
  const methodId = nonEmptyString(options.method_id);
  if (methodId === undefined || !methodId.includes("@")) return;
  if (treeForms.length === 0) return;
  throw new RequestArgumentError(
    `method_id "${methodId}" beside the method's tree is run-history linkage and must be a bare ` +
      "catalog id: the tree is what runs, so a version suffix would claim a version that did " +
      "not. Send the bare id (parseMethodSelector(...).method_id), or drop the tree to run the " +
      "version the selector names.",
    { problem: argumentInvalidProblem("method_id", "version_suffix_beside_inline_source") },
  );
}

function nonEmptyString(value: string | null | undefined): string | undefined {
  return value != null && value.length > 0 ? value : undefined;
}

/** The request header the hosted API reads a request's idempotency key from. */
const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

/**
 * The longest idempotency key a request sends. It is room for any generated key, and keeps the
 * hosted API's stored record of the key far inside its store's limit, which a longer key could
 * exceed, so that the request would run without the protection the key was sent for.
 */
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

/**
 * Visible ASCII, `!` to `~`: what a header value carries unchanged through every proxy and both
 * SDKs' transports, where fetch refuses a line break, httpx a character outside ASCII, and a space
 * at either end is trimmed on the way.
 */
const VISIBLE_ASCII = /^[\x21-\x7E]+$/;

/**
 * The idempotency key a start, a method copy, a layout write, a write of the layouts switched off,
 * a showcase write, a secret rotation or a delivery replay sends, or
 * `undefined` when the options carry none (absent or `null`). A key that is not a string of 1 to
 * 255 visible ASCII characters is refused with a `RequestArgumentError` rather than dropped, an
 * empty one included, since a request sent without the key its caller gave would lose the
 * protection the caller asked for without a word. `request` says what the request does, as the
 * refusal's last sentence names it ("start the run", "copy the method", "store the layout",
 * "set the layouts off", "freeze the showcase", "withdraw the showcase", "rotate the secret",
 * "replay the delivery", "create the kit", "delete the kit", "add the template", "delete the template",
 * "fix the input", "unfix the input"). The message never quotes the key, which a caller may derive from
 * something private. The Python SDK holds a key to the same rule, in the same words.
 */
function idempotencyKeyOf(
  options: { idempotencyKey?: string | null },
  request = "start the run",
): string | undefined {
  const key: unknown = options.idempotencyKey;
  if (key == null) return undefined;
  const fault = idempotencyKeyFault(key);
  if (fault !== undefined) {
    throw new RequestArgumentError(
      `The idempotency key must be 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} visible ASCII characters ` +
        `(\`!\` to \`~\`), and this one ${fault.words}. Leave it out to ${request} without one.`,
      { problem: argumentInvalidProblem("idempotency_key", fault.reason) },
    );
  }
  return key as string;
}

/**
 * What is wrong with an idempotency key, or `undefined` when it is a valid one: in words for the
 * message, and as the problem's reason. The characters are checked before the length, which then
 * counts ASCII characters alone, so the two SDKs, which count a character outside ASCII
 * differently, word every refusal alike.
 */
function idempotencyKeyFault(key: unknown): { words: string; reason: string } | undefined {
  if (typeof key !== "string") return { words: "is not a string", reason: "not_a_string" };
  if (key.length === 0) return { words: "is empty", reason: "empty" };
  if (!VISIBLE_ASCII.test(key)) {
    return { words: "holds a character outside visible ASCII", reason: "not_visible_ascii" };
  }
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return { words: `is ${key.length} characters long`, reason: "too_long" };
  }
  return undefined;
}

function withValidateMarkdownRender(render: string[] | undefined): string[] {
  const formats = new Set(render ?? []);
  formats.add(VALIDATE_MARKDOWN_RENDER_FORMAT);
  return [...formats];
}

/**
 * The codes Node's fetch gives a body that arrived and could not be decoded. It decodes a
 * `Content-Encoding` while it reads the body, after the status and the headers, and a body that
 * does not decode fails the read with the decompressor's own code: zlib's `Z_…` for `gzip` and
 * `deflate`, brotli's `ERR__ERROR_…` for `br`, zstd's `ZSTD_error_…` for `zstd`.
 */
const UNDECODABLE_BODY_CODE = /^(Z_|ERR__ERROR_|ZSTD_error_)/;

/**
 * Whether the network code of a failure met while a body was read says the body arrived and could
 * not be decoded, rather than that it never arrived. The Python SDK's twin is httpx's
 * `DecodingError`.
 */
function isUndecodableBody(code: string | undefined): boolean {
  return code !== undefined && UNDECODABLE_BODY_CODE.test(code);
}

/** A SHA-256 as the platform names a blob: 64 lowercase hexadecimal digits. */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** `res`, marked as an answer whose body carries signed links (`RawResponse.carriesLinks`). */
function withLinks(res: RawResponse): RawResponse {
  return { ...res, carriesLinks: true };
}

/** Whether one entry of a `POST /v1/blobs/missing` answer is a blob with its upload target. */
function isMissingBlob(entry: unknown): entry is MissingBlob {
  if (!isPlainObject(entry)) return false;
  const { sha256, size, upload } = entry;
  if (typeof sha256 !== "string" || !SHA256_HEX.test(sha256)) return false;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) return false;
  if (!isPlainObject(upload)) return false;
  if (typeof upload.method !== "string" || typeof upload.url !== "string") return false;
  const headers = upload.headers;
  return (
    isPlainObject(headers) && Object.values(headers).every((value) => typeof value === "string")
  );
}

/**
 * Why a saved tree's listing is not one the SDK reads, or `null` when it is: an array of objects,
 * each with a string `path`, `sha256`, `url` and `expires_at` and a non-negative integer `size`.
 */
function savedFilesFault(files: unknown): string | null {
  if (!Array.isArray(files)) return "is not an array";
  for (let index = 0; index < files.length; index += 1) {
    const file: unknown = files[index];
    if (!isPlainObject(file)) return `holds an entry that is not an object, at [${index}]`;
    for (const member of ["path", "sha256", "url", "expires_at"]) {
      if (typeof file[member] !== "string") {
        return `holds an entry whose \`${member}\` is not a string, at [${index}]`;
      }
    }
    if (!SHA256_HEX.test(file.sha256 as string)) {
      return `holds an entry whose \`sha256\` is not 64 lowercase hex digits, at [${index}]`;
    }
    const size = file.size;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
      return `holds an entry whose \`size\` is not a non-negative integer, at [${index}]`;
    }
  }
  return null;
}

/** The members only the owner's read of a method carries, never another organization's. */
const OWNER_ONLY_METHOD_MEMBERS = [
  "draft_digest",
  "created_by_user_id",
  "input_data",
  "pipe_output",
  "copied_from",
  "deletion_state",
] as const;

/**
 * Why a method read is not one the SDK reads, or `null` when it is. The owner's read carries the
 * draft's token, `updated_at`, which is what tells it from another organization's public method;
 * so an answer without the token that still carries a member only the owner's read has is a
 * damaged owner read rather than a public one, and a public read must carry the latest published
 * version it is about.
 */
function methodReadFault(method: Record<string, unknown>): string | null {
  if ("updated_at" in method) return null;
  const ownerMember = OWNER_ONLY_METHOD_MEMBERS.find((member) => member in method);
  if (ownerMember !== undefined) {
    return `without \`updated_at\` that carries the owner's \`${ownerMember}\``;
  }
  if (!isPositiveInteger(method.latest_version)) {
    return "read as another organization's public method whose `latest_version` is not a positive integer";
  }
  if (!isPlainObject(method.latest_published)) {
    return "read as another organization's public method whose `latest_published` is not an object";
  }
  return null;
}

/** Whether a run page's `facets` hold every count `RunListFacets` declares; what else they hold is kept. */
function isRunListFacets(facets: unknown): facets is RunListFacets {
  if (!isPlainObject(facets) || typeof facets.is_exact !== "boolean") return false;
  const counts = [facets.total, facets.matched];
  const choices = [facets.versions, facets.created_by, facets.statuses, facets.created_from];
  return (
    counts.every(
      (count) =>
        isPlainObject(count) &&
        Number.isInteger(count.count) &&
        typeof count.is_exact === "boolean",
    ) &&
    choices.every(
      (list) =>
        Array.isArray(list) &&
        list.every(
          (choice) =>
            isPlainObject(choice) &&
            typeof choice.value === "string" &&
            Number.isInteger(choice.count),
        ),
    )
  );
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/**
 * Why the catalog's templates are not ones the SDK reads, or `null` when they are: each an object
 * with what a card is drawn from, a string `method_id`, `name` and `organization_name`, a
 * `description` that is a string or `null`, a positive integer `latest_version`, an array of string `categories`, and `thumbnails`, each with
 * a string `path`, `media_type`, `sha256`, `url` and `expires_at` and a positive integer `width`
 * and `height`.
 */
function methodTemplatesFault(items: unknown[]): string | null {
  for (let index = 0; index < items.length; index += 1) {
    const item: unknown = items[index];
    if (!isPlainObject(item))
      return `\`items\` holds an entry that is not an object, at [${index}]`;
    for (const member of ["method_id", "name", "organization_name"]) {
      if (typeof item[member] !== "string") {
        return `\`items\` holds a template whose \`${member}\` is not a string, at [${index}]`;
      }
    }
    if (
      item.description !== null &&
      item.description !== undefined &&
      typeof item.description !== "string"
    ) {
      return `\`items\` holds a template whose \`description\` is neither a string nor null, at [${index}]`;
    }
    if (!isPositiveInteger(item.latest_version)) {
      return `\`items\` holds a template whose \`latest_version\` is not a positive integer, at [${index}]`;
    }
    if (!isStringArray(item.categories)) {
      return `\`items\` holds a template whose \`categories\` is not an array of strings, at [${index}]`;
    }
    const thumbnails = item.thumbnails;
    if (!Array.isArray(thumbnails)) {
      return `\`items\` holds a template whose \`thumbnails\` is not an array, at [${index}]`;
    }
    for (let position = 0; position < thumbnails.length; position += 1) {
      const thumbnail: unknown = thumbnails[position];
      const where = `at [${index}].thumbnails[${position}]`;
      if (!isPlainObject(thumbnail))
        return `\`items\` holds a thumbnail that is not an object, ${where}`;
      for (const member of ["path", "media_type", "sha256", "url", "expires_at"]) {
        if (typeof thumbnail[member] !== "string") {
          return `\`items\` holds a thumbnail whose \`${member}\` is not a string, ${where}`;
        }
      }
      for (const member of ["width", "height"]) {
        if (!isPositiveInteger(thumbnail[member])) {
          return `\`items\` holds a thumbnail whose \`${member}\` is not a positive integer, ${where}`;
        }
      }
    }
  }
  return null;
}

/**
 * Why the catalog's categories are not ones the SDK reads, or `null`: each a string `slug` and
 * `label`, and `labels`, an object whose every value is a string.
 */
function methodCategoriesFault(categories: unknown[]): string | null {
  for (let index = 0; index < categories.length; index += 1) {
    const category: unknown = categories[index];
    if (
      !isPlainObject(category) ||
      typeof category.slug !== "string" ||
      typeof category.label !== "string"
    ) {
      return `\`categories\` holds an entry without a string \`slug\` and \`label\`, at [${index}]`;
    }
    const labels = category.labels;
    if (
      !isPlainObject(labels) ||
      !Object.values(labels).every((label) => typeof label === "string")
    ) {
      return `\`categories\` holds an entry whose \`labels\` is not an object of strings, at [${index}]`;
    }
  }
  return null;
}

function extractNetworkErrorCode(err: unknown): string | undefined {
  if (err instanceof DOMException && err.name === "TimeoutError") {
    return ABORT_TIMEOUT;
  }
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause && typeof cause === "object" && "code" in cause) {
      const code = (cause as { code?: unknown }).code;
      if (typeof code === "string") return code;
    }
  }
  return undefined;
}

/**
 * Whether a 404 says that no route serves the path (no run store deployed), rather than that a
 * route answered it on purpose, such as a run or a method that does not exist. A route that
 * answers a 404 of its own names its failure by a `code`, whether in a problem document
 * (`run.not_found`, or a runner's `method.not_found` for a `method_ref` it cannot find) or in
 * an older native body the platform still answers (`run_not_found`, `not_found`), and one defect
 * elsewhere in the document does not make the route missing. So the 404 is a missing route when
 * its body is not a JSON object naming a non-empty string `code`, as a bare runner's framework
 * default `{"detail": "Not Found"}` and an empty or non-JSON body are not, or when that code is
 * `request.not_found`, the problem a runner answers for a path no route serves (pipelex-api 0.90
 * and later). The Python SDK's `_is_missing_route_404` reads the same rule.
 */
function isMissingRoute404(body: string): boolean {
  const reading = parseJsonBody(body);
  if (!reading.ok || !isPlainObject(reading.value)) return true;
  const code = reading.value["code"];
  return typeof code !== "string" || code === "" || code === "request.not_found";
}

/**
 * Whether a 2xx answer to `execute` is the completed run the route returns, as far as the SDK reads
 * it: a string `pipeline_run_id`, and a `pipe_output` object whose `working_memory` carries its
 * `root` and `aliases` objects and whose own `pipeline_run_id` is a string, the envelope the Python
 * SDK's model of the answer requires. Anything less is an answer the SDK cannot read, rather than
 * a result that fails with a bare `TypeError` once its output is lifted. The stuffs inside `root`,
 * which the Python model also checks, are left to the read of the main stuff, whose
 * `MissingMainStuffError` names the run.
 */
function isCompletedRunAnswer(answer: object): answer is DictRunResultExecute {
  const { pipeline_run_id: runId, pipe_output: pipeOutput } = answer as {
    pipeline_run_id?: unknown;
    pipe_output?: unknown;
  };
  if (typeof runId !== "string" || !isPlainObject(pipeOutput)) return false;
  const workingMemory = pipeOutput["working_memory"];
  return (
    typeof pipeOutput["pipeline_run_id"] === "string" &&
    isPlainObject(workingMemory) &&
    isPlainObject(workingMemory["root"]) &&
    isPlainObject(workingMemory["aliases"])
  );
}

/** Parse the `Retry-After` header (seconds form, which the platform uses). */
function parseRetryAfter(headers: Headers): number | null {
  const raw = headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

/**
 * Read the results read's `409` answer. The platform answers it with a problem document:
 *
 * - `run.failed`: the run ended without success, and the answer is the failed arm, its `problem`
 *   that document as received, its `status` the terminal status its `run_status` parameter names
 *   (`FAILED` when it names none the SDK knows), its `message` the document's `detail`, and its
 *   `error` the run's own problem, which the document nests as `run_error`, or `null` when it nests
 *   none that is a problem document;
 * - `run.not_finished`: the run is still going, and the answer is the running arm, waiting the
 *   document's `retry_after`, rounded up to whole seconds, else the `Retry-After` header's (or the
 *   default) before the next read.
 *
 * Any other `409`, a problem document of another code or a body that is none, is no answer about
 * the run's end, so it reads as `undefined` and the caller throws its `ApiResponseError`.
 */
function runResultConflict(runId: string, res: RawResponse): RunResultState | undefined {
  const problem = readProblemBody(res.body);
  if (problem === undefined) return undefined;
  if (problem.code === "run.not_finished") {
    // The run's own delay, in whole seconds as the running arm counts them, else the header's.
    const retryAfter =
      problem.retry_after !== undefined
        ? Math.ceil(problem.retry_after)
        : parseRetryAfter(res.headers);
    return {
      state: "running",
      pipeline_run_id: runId,
      retry_after_seconds: retryAfter ?? DEFAULT_DEGRADED_RETRY_SECONDS,
    };
  }
  if (problem.code !== "run.failed") return undefined;
  const nested = problem.run_error;
  return {
    state: "failed",
    pipeline_run_id: runId,
    status: knownRunStatus(problem.params?.run_status) ?? "FAILED",
    message: problem.detail,
    problem: problem.status === undefined ? { ...problem, status: res.status } : problem,
    error: isProblem(nested) ? nested : null,
  };
}

/**
 * A verdict with its problem items read member by member (`readProblemItems`), the `errors` of an
 * invalid arm and the `warnings` of a valid one, and with the contracts an older runtime wrote in
 * the standard's present form (`convertOlderContracts`), each only when the answer carries the key.
 * An answer that is not an object is returned as it came.
 */
function withReadVerdict<T>(answer: T): T {
  if (!isPlainObject(answer)) return answer;
  const read: Record<string, unknown> = { ...answer };
  if (answer.is_valid === false) read.errors = readProblemItems(answer.errors);
  else if (Object.hasOwn(answer, "warnings")) read.warnings = readProblemItems(answer.warnings);
  return withPresentContracts(read) as T;
}

/**
 * A valid verdict with its `layouts` read entry by entry (`readMethodLayouts`), only when the
 * answer carries the key: each entry that reads as a layout is kept, in the answer's order, and a
 * list left with none is removed, so `layouts` is either absent or holds at least one layout, as
 * the platform sends it. Any other answer is returned as it came.
 */
function withReadLayouts<T>(answer: T): T {
  if (!isPlainObject(answer) || answer.is_valid !== true || !Object.hasOwn(answer, "layouts")) {
    return answer;
  }
  const read: Record<string, unknown> = { ...answer };
  const layouts = readMethodLayouts(answer.layouts);
  if (layouts.length === 0) delete read.layouts;
  else read.layouts = layouts;
  return read as T;
}

/** `source`'s members that `members` lists, each `optional` one left out when `null` or omitted. */
function sentMembers(
  members: Record<string, "required" | "optional">,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const sent: Record<string, unknown> = {};
  for (const [member, presence] of Object.entries(members)) {
    const value = source[member];
    if (presence === "required" || value != null) sent[member] = value;
  }
  return sent;
}

/**
 * The body `storeMethodLayout` sends for `layout`: the members of `MethodLayoutInput` and nothing
 * else, since the route's body is closed at both levels, `sample_json` and each provenance member
 * that is `null` or omitted left out for the platform's default. The members are `LAYOUT_INPUT_MEMBERS` and
 * `PROVENANCE_INPUT_MEMBERS`, which the build holds to the interfaces. A layout or a provenance that is not an object is
 * refused with `RequestArgumentError` before anything is sent; every other member is sent as given,
 * for the platform to hold to its shapes, its `422` naming the member it refuses.
 */
function methodLayoutBody(layout: unknown, call: string): Record<string, unknown> {
  if (!isPlainObject(layout)) {
    throw argumentRefusal(call, LAYOUT_ARGUMENT, describeNumberArgument(layout), "not_an_object");
  }
  const provenance = layout.provenance;
  if (!isPlainObject(provenance)) {
    throw argumentRefusal(
      call,
      LAYOUT_PROVENANCE_ARGUMENT,
      describeNumberArgument(provenance),
      "not_an_object",
    );
  }
  const body = sentMembers(LAYOUT_INPUT_MEMBERS, layout);
  body.provenance = sentMembers(PROVENANCE_INPUT_MEMBERS, provenance);
  return body;
}

/**
 * A run record with its `error` kept only when it is a problem document, and read as `null`
 * otherwise. Only when the record carries the `error` key, so a server that does not serve it
 * still leaves it absent; a record that is not an object is returned as it came.
 */
function withCheckedProblem<T>(record: T): T {
  if (!isPlainObject(record) || !Object.hasOwn(record, "error")) return record;
  return { ...record, error: isProblem(record.error) ? record.error : null } as T;
}

/**
 * A file use with its `created_by` kept only when it is a string, and its `method_version` only
 * when it is an integer or `"draft"`, each read as `null` otherwise: when the answer leaves the
 * member out, as a platform that predates it does, sends `null`, or sends any other type, a number
 * with a fraction included. So each member is what `FileUse` declares, never `undefined` nor
 * anything else. A use that is not an object is returned as it came.
 */
function withCheckedUse(use: unknown): unknown {
  if (!isPlainObject(use)) return use;
  const version = use.method_version;
  return {
    ...use,
    created_by: typeof use.created_by === "string" ? use.created_by : null,
    method_version: Number.isInteger(version) || version === "draft" ? version : null,
  };
}

/**
 * A branding with its `preset`, `shell` and `typeface` kept only when each is a string, its
 * `design_system` only when it is a JSON object, each read as `null` otherwise, its dark logos read
 * as `null` when the answer leaves them out, and its `white_label` read as `true` only when it is
 * `true`: when the answer leaves a member out, as a platform that predates it does, sends `null`,
 * or sends any other type. So each is what `OrganizationBranding` declares, never `undefined`, and
 * anything but the entitlement itself reads as no entitlement, which keeps Pipelex's mark. The rest
 * is returned as it came.
 */
function withCheckedBrandingChoices(answer: Record<string, unknown>): OrganizationBranding {
  return {
    ...withCheckedKitFields(answer),
    kit_id: typeof answer.kit_id === "string" ? answer.kit_id : null,
    kit_name: typeof answer.kit_name === "string" ? answer.kit_name : null,
  } as OrganizationBranding;
}

/** A kit, read as `withCheckedBrandingChoices` reads the default kit's branding members. */
function withCheckedKitChoices(answer: Record<string, unknown>): BrandingKit {
  return withCheckedKitFields(answer) as unknown as BrandingKit;
}

/**
 * The branding members every answer of a kit holds, checked as `withCheckedBrandingChoices`
 * describes; the rest returned as it came.
 */
function withCheckedKitFields(answer: Record<string, unknown>): Record<string, unknown> {
  return {
    ...withCheckedSummaryFields(answer),
    design_system: isPlainObject(answer.design_system) ? answer.design_system : null,
    white_label: answer.white_label === true,
  };
}

/** One kit of a kit list, its dark logos and its three ids read as a kit's are. */
function withCheckedKitSummaryChoices(summary: Record<string, unknown>): BrandingKitSummary {
  return withCheckedSummaryFields(summary) as unknown as BrandingKitSummary;
}

function withCheckedSummaryFields(answer: Record<string, unknown>): Record<string, unknown> {
  return {
    ...answer,
    revision: typeof answer.revision === "string" ? answer.revision : null,
    dark_square_logo: answer.dark_square_logo ?? null,
    dark_wide_logo: answer.dark_wide_logo ?? null,
    preset: typeof answer.preset === "string" ? answer.preset : null,
    shell: typeof answer.shell === "string" ? answer.shell : null,
    typeface: typeof answer.typeface === "string" ? answer.typeface : null,
  };
}

/**
 * The path of an organization's document templates, `organizations/{org_id}/branding/templates`,
 * its id checked.
 */
function brandingTemplatesPath(orgId: string, call: string): string {
  return `organizations/${idPathSegment(orgId, call, ORG_ID_ARGUMENT)}/branding/templates`;
}

/** The path of an organization's kits, `organizations/{org_id}/branding/kits`, its id checked. */
function brandingKitsPath(orgId: string, call: string): string {
  return `organizations/${idPathSegment(orgId, call, ORG_ID_ARGUMENT)}/branding/kits`;
}

/**
 * A status read with its `degradation` checked by `readRunDegradation`. Only when the read carries
 * the key, so a platform that predates it still leaves it absent; `degraded` is left as sent.
 */
function withCheckedDegradation(run: RunRead): RunRead {
  if (!Object.hasOwn(run, "degradation")) return run;
  return { ...run, degradation: readRunDegradation(run.degradation) };
}

function knownRunStatus(value: unknown): RunStatus | undefined {
  return typeof value === "string" && (RUN_STATUSES as readonly string[]).includes(value)
    ? (value as RunStatus)
    : undefined;
}
