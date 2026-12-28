/**
 * `@pipelex/sdk` — TypeScript SDK for the Pipelex hosted API.
 *
 * One import source for consumers: this barrel re-exports the pure MTHDS Protocol
 * surface (from the `mthds/protocol` subpath) alongside the Pipelex product client
 * (`PipelexApiClient`), its wire models, the run-lifecycle types, and the typed
 * errors. Consumers should import everything they need from `@pipelex/sdk`.
 */

/** Package version. Kept in sync with `package.json` — enforced by `tests/index.test.ts`. */
export { SDK_VERSION } from "./version.js";

// ── Pure MTHDS Protocol surface (re-exported from the `mthds/protocol` subpath) ──
// The standard's interface, wire models, request/options surface, abstract domain
// shapes, and the protocol-base `PipelineRequestError`. Re-exported so apps have a
// single import source.
export * from "mthds/protocol";

// ── Pipelex product client ───────────────────────────────────────────
export { PipelexApiClient, DEFAULT_API_BASE_URL, RUN_CHARGES_BATCH_SIZE } from "./client.js";
// Client identification: the `User-Agent` the client sends, exported so a caller that
// makes its own raw requests to the API sends the same value, and can check an `appInfo`
// against the grammar and the length ceiling before constructing a client.
export { buildUserAgent, validateAppInfo, MAX_USER_AGENT_LENGTH } from "./user-agent.js";
export type { AppInfo, RuntimeInfo } from "./user-agent.js";
export type {
  PipelexApiRunExtensions,
  PipelexHostedRunExtensions,
  PipelexRunOptions,
  PipelexStartOptions,
  PipelexStartRequestOptions,
  MethodCopyRequestOptions,
  MethodLayoutListOptions,
  MethodLayoutsOffOptions,
  MethodLayoutWriteOptions,
  MethodShowcaseReadOptions,
  MethodShowcaseWriteOptions,
  MethodSnapshotOptions,
  MistralBuildReadOptions,
  MistralBuildStartOptions,
  MethodFixedInputsReadOptions,
  MethodFixedInputWriteOptions,
  BrandingKitOwnerOptions,
  BrandingKitWriteOptions,
  DocumentTemplateWriteOptions,
  ListBrandingTemplatesOptions,
  PipelexValidateSource,
  ValidateMethodSelector,
  ValidateOptions,
  PipelexApiClientOptions,
} from "./client.js";

// A method's tree: the four forms every method-taking route takes it in, the limits
// `methodTreeLimits` reports, the inline threshold below which a tree travels whole, the options
// `prepareFilesMap` takes and the signal a save takes. The
// standard's own tree types (`MethodTreeSource`, `BlobRef`, `MissingBlobsResult` and the rest)
// come with the `mthds/protocol` re-export above.
export { INLINE_TREE_MAX_BYTES } from "./method-trees.js";
export type {
  MethodSaveOptions,
  MethodTreeForms,
  MethodTreeLimits,
  TreeSendOptions,
} from "./method-trees.js";
// What of a method's tree stays home: the `withheldFiles` a call sending a tree adds to its answer,
// read from an answer or an error by `withheldFilesOf`, and the secret guard itself, for a caller
// holding files the client sends as given, such as a `files` map.
export { withheldFilesOf } from "./tree-screen.js";
export type { WithheldFiles } from "./tree-screen.js";
export { secretFindings } from "./secret-guard.js";
export type { SecretFinding } from "./secret-guard.js";
// A method selector (`mt_…`, `mt_…@<n>`, `mt_…@draft`) → its bare id and the version it names.
export { parseMethodSelector } from "./method-selector.js";
export type { ParsedMethodSelector } from "./method-selector.js";
// JSON whose integers stay exact: the reader of the answers carrying a person's data (a method
// example's inputs, a run's inputs, outputs and working memory), which keeps an integer past
// `Number.MAX_SAFE_INTEGER` as a `bigint`, and the writer of every request body, which writes it
// back as its digits — for a caller showing such data as JSON text. The error is the reader's
// refusal on a runtime that cannot read such an integer exactly.
export { ExactJsonUnsupportedError, parseExactJson, stringifyExactJson } from "./exact-json.js";

// The blocking `execute()` result — a `DictRunResultExecute` with a resolved `.main_stuff` — and
// the lift from it onto `RunResults`, for a caller who drives `execute()` itself.
export { PipelexExecuteResult, resultsFromExecute } from "./execute-result.js";

// The absence a run delivers in place of its main output, read from either form a runtime writes,
// and the reason to show for it. `isAbsenceDocument`, from the `mthds/protocol` re-export above,
// reads the present form alone. A list output declared `X?[]` holds the absence of each missing item
// in its slot: `readListWithGaps` reads one, typed `ListWithGaps`.
export {
  absenceReason,
  listEntries,
  pairWithInputs,
  readAbsence,
  readListWithGaps,
  withoutGaps,
} from "./absence.js";

// ── Input preparation (client.uploadFile / client.prepareInputs — hosted upload capability) ──
// The operations are client methods; only their public types travel with the barrel.
// What an upload is recorded as, its kind and a test file's method: `uploadFile`'s options and
// `prepareInputs`' `upload` both take it.
export type { UploadKindOptions } from "./upload.js";
export type { UploadableAsset, UploadFileOptions, UploadRecord } from "./upload.js";
// Except the upload grant's two halves that run where the bytes are, the description and the
// sender, which are standalone so the holder of the bytes needs no client. They are also the
// browser-safe `@pipelex/sdk/upload` entry.
export { describeUpload, uploadWithGrant } from "./upload-grant.js";
export type {
  DescribeUploadOptions,
  GrantedUpload,
  UploadDescription,
  UploadWithGrantOptions,
} from "./upload-grant.js";
export type {
  InputFormFault,
  PrepareInputsBase,
  PrepareInputsClosure,
  PrepareInputsRequest,
  PreparedInputs,
} from "./prepare-inputs.js";
// The check `prepareInputs` makes of a pipe's input-form entry before walking it, for a caller
// that reads the entry itself, as the command's `--inputs-template` does.
export { inputFormFault } from "./prepare-inputs.js";

// ── Artifacts (the download twin of input preparation) ──────────────
// `locateArtifacts`, `collectArtifacts` and `artifactFilename` are pure and standalone;
// the network operations (`resolveArtifacts` / `fetchArtifact` / `downloadArtifacts`) are
// client methods, and only their public types and bounds travel with the barrel.
export {
  locateArtifacts,
  collectArtifacts,
  locateStoredReferences,
  artifactFilename,
  PIPELEX_STORAGE_SCHEME,
  BULK_RESOLVE_MAX_URIS,
  DEFAULT_ARTIFACT_MAX_BYTES,
  DEFAULT_ARTIFACT_TIMEOUT_MS,
  DEFAULT_DOWNLOAD_MAX_TOTAL_BYTES,
  DEFAULT_DOWNLOAD_CONCURRENCY,
  loadStoredTexts,
  lacksStoredTextConcepts,
  DEFAULT_STORED_TEXT_MAX_BYTES,
  DEFAULT_STORED_TEXT_MAX_TOTAL_BYTES,
  DEFAULT_STORED_TEXT_CONCURRENCY,
  STORED_TEXT_CONCEPTS_MISSING,
} from "./artifacts.js";
// Result artifacts handed back by reference (`RunResults.artifact_links`): the pure parse of one
// stored file, for a browser that fetched the link itself, and the fetches the result readers make.
export {
  parseRunArtifact,
  fetchRunArtifact,
  followArtifactLinks,
  RUN_ARTIFACT_UNREADABLE,
} from "./run-artifact-links.js";
export type { FollowArtifactLinksOptions } from "./run-artifact-links.js";
// Stored texts — which values of a run the runtime holds by reference, told by concept.
export {
  STORED_TEXT_CONCEPT_REFS,
  isStoredTextConcept,
  storedTextKindOf,
  storedTextKindOfNode,
  mainStuffNode,
  workingMemoryNode,
} from "./stored-texts.js";
export type { StoredTextKind } from "./stored-texts.js";
export type {
  ArtifactItemError,
  ArtifactLocation,
  ArtifactScope,
  BulkResolveStorageUrlsInput,
  BulkResolvedStorageUrls,
  DownloadArtifactsOptions,
  DownloadArtifactsRequest,
  DownloadArtifactsResult,
  DownloadedArtifact,
  DownloadedKind,
  FetchArtifactOptions,
  LoadStoredTextsOptions,
  ResolvedArtifact,
  StoredReferences,
  StoredTextLocation,
} from "./artifacts.js";

// ── Wire models (Dict concretes, validate surface, tools + crate routes, model check) ──
export type {
  DiagnosticKind,
  DiagnosticRange,
  Diagnostic,
  LintResponse,
  FormatResponse,
  DictStuff,
  DictWorkingMemory,
  DictPipeOutput,
  DictRunResultExecute,
  MethodProvenance,
  PipelexRunResultStart,
  PipelexHostedToolingExtensions,
  DryRunStatus,
  ValidatedPipeEntry,
  LiftablePipeEntry,
  TreeFileUse,
  TreeFileRead,
  PipelexValidationReport,
  PipelexInvalidReport,
  PipelexValidationResult,
  ValidateView,
  CrateRequestBase,
  CrateRouteOptions,
  CrateInvalidReport,
  GeneratedArtifact,
  ResolveRequest,
  ResolveValidReport,
  ResolveResponse,
  CodegenKind,
  CodegenTarget,
  CodegenRequest,
  CodegenValidReport,
  CodegenResponse,
  PipeIORequest,
  PipeIOValidReport,
  PipeIOResponse,
  ModelCheckCategory,
  ModelReferenceKind,
  ModelReferenceResolution,
  ModelReferenceMatchBase,
  PresetMatch,
  AliasMatch,
  WaterfallMatch,
  HandleMatch,
  ModelReferenceMatch,
  ModelReferenceVerdictBase,
  PresetReferenceVerdict,
  AliasReferenceVerdict,
  WaterfallReferenceVerdict,
  HandleReferenceVerdict,
  ModelReferenceVerdict,
} from "./models.js";

// ── A method's stored layouts (`storeMethodLayout`, `listMethodLayouts`, `PipelexValidationReport.layouts`) ──
// The layout a producer designed for one pipe of a published version, as the write sends it and
// as the platform stores it, reads it back by the version and carries it on a validate by
// `method_id` naming `layouts`.
export type {
  LayoutProvenance,
  LayoutProvenanceInput,
  MethodLayout,
  MethodLayoutInput,
  MethodLayoutList,
} from "./method-layouts.js";

// ── A method's showcases (`freezeMethodShowcase`, `listMethodShowcases`, `getMethodVersionShowcase`) ──
// A completed run of a method, frozen with a private copy of its files, for people to look at
// without spending credit, and the verdict of a freeze.
export type {
  MethodShowcaseDetail,
  MethodShowcaseDocument,
  MethodShowcaseFile,
  MethodShowcaseFreezeOutcome,
  MethodShowcaseFreezeResult,
  MethodShowcaseFrozen,
  MethodShowcaseInput,
  MethodShowcaseList,
  MethodShowcaseRefusalReason,
  MethodShowcaseRefused,
  MethodShowcaseSummary,
  MethodShowcaseUnchanged,
} from "./method-showcases.js";

// ── An app's fixed inputs (`getMethodFixedInputs`, `fixMethodInput`, `unfixMethodInput`) ──
// The input values a builder fixed once on a method's app, in the run wire's `{concept, content}`
// shape, which a host merges into every run it starts under the person's own inputs.
export type {
  FixedInputValue,
  MethodFixedInput,
  MethodFixedInputs,
} from "./method-fixed-inputs.js";

// ── The design export of a method's app ──
// `getMethodAppDesignExport` is a client method; `isDesignExport` tells whether the document it
// answers is in the schema version this SDK types.
export { isDesignExport } from "./method-app-design-export.js";
export type {
  DesignExport,
  DesignExportElement,
  DesignExportLayout,
  DesignExportLayouts,
  DesignExportLogo,
  DesignExportLogos,
  DesignExportNode,
  DesignExportShell,
  DesignExportSlot,
  DesignExportSlotName,
  DesignExportTag,
  MethodAppDesignExport,
  MethodAppDesignExportAvailable,
  MethodAppDesignExportNoApp,
  MethodAppDesignExportNotExported,
  MethodAppDesignExportStatus,
  UnknownDesignExport,
} from "./method-app-design-export.js";

// ── Offline codegen drift check (pure — no filesystem, no network, no key) ──
// The CI half of the codegen trust chain: hand it a committed tree plus its
// `codegen.lock` and it returns the structured drift verdict. Regeneration needs
// the engine (a dev action); the check needs only hashes (the CI action).
export {
  runCodegenCheck,
  isStampableArtifactPath,
  STAMPABLE_ARTIFACT_SUFFIXES,
  CodegenLockError,
} from "./codegen-check.js";
export type {
  CodegenCheckInput,
  CodegenCheckReport,
  CodegenDrift,
  CodegenDriftCategory,
  CodegenTreeFile,
} from "./codegen-check.js";

// ── Pipelex product surface (hosted management routes) ───────────────
export type {
  UserProfile,
  BundleStorageReference,
  ListMethodExamplesQuery,
  ListMethodsQuery,
  ListMethodTemplatesQuery,
  ListMethodVersionsQuery,
  MethodCategory,
  MethodCategoryList,
  MethodCopied,
  MethodCopiedFrom,
  MethodCopyInput,
  MethodCopyLimit,
  MethodCopyOutcome,
  MethodCopyRefusalReason,
  MethodCopyRefused,
  MethodCopyResult,
  MethodData,
  MethodDeletionAccepted,
  MethodDeletionState,
  MethodDetail,
  MethodDraftInput,
  MethodExample,
  MethodExampleAssistantCreated,
  MethodExampleAssistantKept,
  MethodExampleAssistantSaveInput,
  MethodExampleAssistantSaveOutcome,
  MethodExampleAssistantSaveResult,
  MethodExampleCreateInput,
  MethodExampleLatestRunInput,
  MethodExampleLatestRunOutcome,
  MethodExampleLatestRunRecorded,
  MethodExampleLatestRunResult,
  MethodExampleLatestRunStale,
  MethodExamplePage,
  MethodExampleUpdateInput,
  MethodPage,
  MethodPublished,
  MethodPublishInput,
  MethodPublishOutcome,
  MethodPublishRefusalReason,
  MethodPublishRefused,
  MethodPublishResult,
  MethodPublishUnchanged,
  MethodRenameInput,
  MethodSnapshotLink,
  MethodSummary,
  MethodTemplate,
  MethodTemplatePage,
  MethodTemplateThumbnail,
  MethodThumbnail,
  MethodTreeInput,
  MethodVersion,
  MethodVersionPage,
  MethodVersionSummary,
  MethodVisibility,
  MethodWriteInput,
  MistralBuild,
  MistralBuildArchive,
  MistralBuildBuilding,
  MistralBuildCommon,
  MistralBuildFailed,
  MistralBuildReady,
  MistralBuildState,
  MistralBuildTarget,
  PublicMethodDetail,
  SavedMethodFile,
  Membership,
  MembershipsResponse,
  OrgRole,
  BrandingColors,
  BrandingColorsUpdate,
  BrandingDesignSystem,
  BrandingFields,
  BrandingFieldsUpdate,
  BrandingKit,
  BrandingKitCreate,
  BrandingKitDeletion,
  BrandingKitList,
  BrandingKitSummary,
  BrandingKitUpdate,
  DocumentTemplate,
  DocumentTemplateCreate,
  DocumentTemplateDeletion,
  DocumentTemplateFormat,
  DocumentTemplateList,
  DocumentTemplateRole,
  DocumentTemplateUpdate,
  LogoDescriptor,
  MethodBrandingKit,
  OrganizationBranding,
  OrganizationBrandingUpdate,
  SubscriptionResponse,
  PlanView,
  InvoiceView,
  InferenceCharges,
  UsageCharges,
  RunCharges,
  RunChargesResponse,
  CheckoutResponse,
  ChangePlanResponse,
  BillingPortalResponse,
  PipelexApiKey,
  PipelexApiKeyCreated,
  PipelexApiKeyList,
  OnboardingRole,
  OnboardingCurrentTool,
  OnboardingInputType,
  OnboardingHeardFrom,
  OnboardingSubmission,
  DraftFileAdded,
  DraftFileBlob,
  DraftFileFromFileInput,
  DraftFileFromFileResult,
  FileArchive,
  FileArchiveFailure,
  FileArchiveFailureCode,
  FileArchiveLimit,
  FileArchiveRequest,
  FileArchiveSource,
  FileArchiveState,
  FileDetail,
  FileKind,
  FileLink,
  FileLinkError,
  FileLinksResult,
  FileLinkTarget,
  FileOrigin,
  FilePage,
  FilePreview,
  FilePreviewFailure,
  FilePreviewFailureCode,
  FilePreviewState,
  FileRecord,
  FileRecordList,
  FileRenameInput,
  FileRole,
  FileState,
  FileSummary,
  FileUse,
  FileUseHolderType,
  FileUsePage,
  GetFileQuery,
  GetFilePreviewOptions,
  GetFilesByUriOptions,
  ListFilesQuery,
  ListRunFilesQuery,
  RunFileEntry,
  RunFileMark,
  RunFilesPage,
  RunFilesState,
  RunInputLink,
  ResolvedStorageUrl,
  UploadGrantInput,
  UploadGrant,
  UploadKind,
  ListRunsQuery,
  PipelineRun,
  RunChoiceCount,
  RunCount,
  RunDetail,
  RunHistoryItem,
  RunListFacets,
  RunListInclude,
  RunPage,
  UpdateRunInput,
} from "./product-models.js";

// ── Run lifecycle (hosted extension — NOT part of the protocol) ──────
export {
  isFresherRunProgress,
  isTerminalRunStatus,
  isSuccessRunStatus,
  RUN_RESULT_ARTIFACTS,
} from "./runs.js";
export type {
  DegradationReason,
  GetRunResultOptions,
  ProgressAttempt,
  ProgressBatch,
  ProgressCondition,
  ProgressFailure,
  ProgressInvocation,
  ProgressInvocationStatus,
  RunDegradation,
  RunProgress,
  RunProgressStatus,
  RunArtifactLink,
  RunArtifactLinks,
  RunResultArtifact,
  RunStatus,
  RunPublic,
  RunRead,
  RunResults,
  RunResultState,
  StartAndWaitForResultOptions,
  TokensUsageRecord,
  WaitForResultOptions,
} from "./runs.js";

// ── Caller webhooks (the `run.finished` event, its verification, the delivery log, the secret) ──
// `verifyWebhook` runs where the receiver runs, with Web Crypto, so it needs no client; the
// delivery-log and secret routes are client methods, and only their shapes travel here.
export {
  verifyWebhook,
  isRunFinishedEvent,
  RUN_FINISHED_EVENT_TYPE,
  WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
  WebhookVerificationError,
  WebhookEventUnreadableError,
} from "./webhooks.js";
export type {
  RunFinishedEvent,
  RunFinishedEventData,
  RunFinishedStatus,
  UnknownWebhookEvent,
  VerifyWebhookOptions,
  WebhookAttemptFailure,
  WebhookDeliveryAttempt,
  WebhookDeliveryDetail,
  WebhookDeliveryList,
  WebhookDeliveryState,
  WebhookDeliverySummary,
  WebhookEvent,
  WebhookHeaders,
  WebhookRefusal,
  WebhookReplayAccepted,
  WebhookReplayOptions,
  WebhookSecret,
  WebhookSecretRotateOptions,
} from "./webhooks.js";

// ── Usage summary (pure — folds a run's usage pair into one null-aware reading) ──
export { summarizeUsage } from "./usage.js";
export type {
  PipeUsageSummary,
  RunUsagePair,
  UsageSummary,
  UsageSummaryState,
  UsageTokenTotals,
} from "./usage.js";

// ── Typed errors (ProblemError and PipelineRequestError ride the protocol re-export above) ──
// Every one is a `ProblemError` carrying the failure as its `problem`, an RFC 9457 problem
// document with the MTHDS core members: a caller branches on `code`, and reads `domain`, `retry`
// (`outcome_unknown` where a run may already exist) and `nextStep` off the error.
export {
  PipelexRequestError,
  RequestArgumentError,
  SecretFileRefusedError,
  ApiResponseError,
  ApiUnreachableError,
  MissingMainStuffError,
  PagingNotTerminatingError,
  ExecuteUnsupportedError,
  RunFailedError,
  RunTimeoutError,
  RunStillRunningError,
  RunLifecycleUnavailableError,
  InputPreparationError,
  InvalidLocalSourceError,
  InvalidInputValueError,
  UploadNotAllowedError,
  MethodLoadError,
  RejectedAssetError,
  UnsupportedUploadCapabilityError,
  UploadAuthenticationError,
  TestFileRefusedError,
  UploadTransportError,
  ArtifactOperationError,
  ArtifactAuthenticationError,
  ArtifactFetchError,
  StoredTextLoadError,
  ScopeUnavailableError,
  MethodFileTransferError,
} from "./errors.js";
export type {
  ApiResponseErrorOptions,
  BrandingKitRefusalReason,
  DocumentTemplateRefusalCode,
  DocumentTemplateRefusalReason,
  IdempotencyErrorCode,
  LogoRefusalCode,
  MethodErrorCode,
  MethodFileTransferOperation,
  MethodFileTransferReason,
  RejectedAssetReason,
  TestFileRefusalReason,
  UploadNotAllowedKind,
  UploadTransportReason,
} from "./errors.js";

// ── Problem items (a verdict's `errors` and `warnings`, read member by member) ──
export { readProblemItems } from "./problem-items.js";
