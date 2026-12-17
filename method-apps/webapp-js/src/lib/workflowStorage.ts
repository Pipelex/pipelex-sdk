/**
 * The files of a method that runs as a Mistral workflow, in and out: one S3
 * bucket this app and the workflow's worker share (`docs/mistral-workflows.md`,
 * "Files"). Nothing here calls the Pipelex API, which keeps the files of every
 * other method.
 *
 * **A file is named by its address, `pipelex-storage://<key>`, on both sides.**
 * The worker's runtime reads and writes the same bucket under the same keys, so
 * an address is all that crosses: no signed link enters a run's input, which
 * Mistral keeps in the run's history.
 *
 * **Every key starts with the workflow's name**, the only place this app reads
 * or writes: `<workflow>/uploads/…` for a file dropped in the form, and the
 * worker's own `<workflow>/runs/…` for what a run stores. An address anywhere
 * else in the bucket is answered as a file that does not exist.
 *
 * What differs from Pipelex storage is who signs a link. There it is the API;
 * here it is this server, with the bucket's key. So `WorkflowStorageClient` is
 * the SDK's client with that one step replaced, and the SDK's bounded fetch and
 * its loading of long texts work unchanged on top of it.
 */
import "server-only";

import { randomUUID } from "node:crypto";
import { AwsV4Signer } from "aws4fetch";
import {
  DEFAULT_API_BASE_URL,
  PipelexApiClient,
  StoredTextLoadError,
  buildProblem,
  loadStoredTexts,
  type BulkResolvedStorageUrls,
  type BulkResolveStorageUrlsInput,
  type ResolvedStorageUrl,
  type RunResults,
  type OutputForm,
  type PipeInputFormDescriptor,
  type UploadGrant,
} from "@pipelex/sdk";
import type { PipeIOContract } from "@pipelex/mthds-form";
import type { PipelineError } from "@/lib/errors";
import {
  MAX_FILE_BYTES,
  checkFileInputs,
  refuseUploadRequest,
  storedMimeType,
  type UploadRequest,
} from "@/lib/fileInputs";
import { storageKey } from "@/lib/storageAsset";
import type { GrantOutcome } from "@/lib/uploadGrant";

/** The variables naming the bucket and the key that reaches it, the worker's own names. */
export const STORAGE_VARS = [
  "STORAGE_S3_BUCKET",
  "STORAGE_S3_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
] as const;

/** How long the browser has to start an upload. Storage checks it as the upload starts. */
const UPLOAD_LINK_SECONDS = 15 * 60;

/** How long a link to read a file works: the server's own reads, and a link a person copies. */
const READ_LINK_SECONDS = 15 * 60;

/** A file's name in its key: what an address, a URL and an S3 key all carry unescaped. */
const KEY_NAME_MAX = 100;

interface StorageSettings {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/**
 * The server lacks some of `STORAGE_VARS`, or holds one no link can be made
 * with. `fault` completes "this server …": it names the variables and holds no
 * value.
 */
export class WorkflowStorageNotConfiguredError extends Error {
  constructor(readonly fault: string) {
    super(`This server ${fault}.`);
    this.name = "WorkflowStorageNotConfiguredError";
  }
}

/**
 * A bucket's name as the host of its own address: a dot in it would fall outside
 * Amazon's certificate, and every request to the bucket would fail.
 */
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/** An AWS region's name, such as `eu-west-3`. */
const REGION_PATTERN = /^[a-z0-9-]+$/;

function readSettings(): StorageSettings {
  const [bucket, region, accessKeyId, secretAccessKey] = STORAGE_VARS.map(
    (name) => process.env[name]?.trim() ?? "",
  ) as [string, string, string, string];
  const missing = STORAGE_VARS.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    throw new WorkflowStorageNotConfiguredError(`has no ${missing.join(", ")}`);
  }
  if (!BUCKET_PATTERN.test(bucket)) {
    throw new WorkflowStorageNotConfiguredError(
      "has a STORAGE_S3_BUCKET this app cannot use: it takes a bucket's bare name, in lowercase letters, digits and hyphens, with no dot",
    );
  }
  if (!REGION_PATTERN.test(region)) {
    throw new WorkflowStorageNotConfiguredError(
      "has a STORAGE_S3_REGION that is not a region's name, such as eu-west-3",
    );
  }
  return { bucket, region, accessKeyId, secretAccessKey };
}

/** The bucket missing from the server's settings, or unusable, worded for whoever runs the app. */
export function storageNotConfigured(err: WorkflowStorageNotConfiguredError): PipelineError {
  return {
    kind: "config_invalid",
    domain: "operator",
    title: "File storage not set up",
    message: `This app and its workflow pass files through an S3 bucket, and its server ${err.fault}.`,
    hint: {
      summary:
        "Give the server the same bucket, region and AWS key as the workflow's worker, then restart it:",
      code: STORAGE_VARS.map((name) => `${name}=`).join("\n"),
      codeLanguage: "env",
    },
    details: `${err.name}: ${err.message}`,
  };
}

/** A presigned request for one object of the bucket, as a URL and the headers it was signed with. */
async function presign(
  method: "GET" | "PUT",
  key: string,
  expiresIn: number,
  headers: Record<string, string> = {},
): Promise<{ url: string; expiresAt: string }> {
  const { bucket, region, accessKeyId, secretAccessKey } = readSettings();
  const path = key.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`https://${bucket}.s3.${region}.amazonaws.com/${path}`);
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const signed = await new AwsV4Signer({
    method,
    url: url.href,
    headers,
    accessKeyId,
    secretAccessKey,
    region,
    service: "s3",
    signQuery: true,
    // The type and the size too, so storage refuses a file that differs from them.
    allHeaders: true,
  }).sign();
  return { url: signed.url.href, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() };
}

/** Whether a `pipelex-storage://` address names a file of this workflow. */
export function isWorkflowFile(workflow: string, uri: string): boolean {
  const key = storageKey(uri);
  return key !== undefined && key.startsWith(`${workflow}/`);
}

/**
 * Grant the browser one upload straight to the bucket: `grantFileUpload`'s twin,
 * with the same checks and the same answer, so the form's `useFileInputs` sends
 * the file either way.
 *
 * The grant is a create-only `PUT` for one new object, signed for the file's
 * exact size, its type as `storedMimeType` reads it, and its SHA-256 when the
 * browser computed one.
 * **It is a bearer capability**, and the action that hands it out is a public
 * endpoint, as `uploadGrant.ts` says.
 */
export async function grantWorkflowUpload(
  workflow: string,
  request: unknown,
  opts: { allowedMimes: string[]; maxBytes: number },
): Promise<GrantOutcome> {
  const refused = refuseUploadRequest(request, opts);
  if (refused) return { ok: false, error: refused };
  // `refuseUploadRequest` proved each field's type, so the request is read as one.
  const { filename, content_type, size, sha256 } = request as UploadRequest;
  const key = `${workflow}/uploads/${randomUUID()}/${keyName(filename)}`;
  const headers: Record<string, string> = {
    "content-type":
      storedMimeType(filename, content_type, opts.allowedMimes) || "application/octet-stream",
    "if-none-match": "*",
    ...(sha256 === undefined
      ? {}
      : { "x-amz-checksum-sha256": Buffer.from(sha256, "hex").toString("base64") }),
  };
  try {
    const { url, expiresAt } = await presign("PUT", key, UPLOAD_LINK_SECONDS, {
      ...headers,
      "content-length": String(size),
    });
    const grant: UploadGrant = {
      uri: `pipelex-storage://${key}`,
      stored: false,
      url,
      // Not the size: a browser sets `Content-Length` itself, from the file.
      headers,
      expires_at: expiresAt,
      max_bytes: MAX_FILE_BYTES,
    };
    return { ok: true, grant };
  } catch (err) {
    if (err instanceof WorkflowStorageNotConfiguredError) {
      return { ok: false, error: storageNotConfigured(err) };
    }
    throw err;
  }
}

/**
 * A file's name as the last part of its key: plain letters, digits, dots, dashes
 * and underscores, its extension kept. The name as the person knows it travels
 * beside the address, in the input's `filename`.
 */
export function keyName(filename: string): string {
  const plain = filename
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+/, "");
  // Cut from the front, which keeps the extension.
  return plain.slice(-KEY_NAME_MAX).replace(/^[-.]+/, "") || "file";
}

/**
 * The SDK's client for the files of `workflows`, whose links this server signs.
 * Only what reads a stored file is meant to be called on it: `fetchArtifact`,
 * the two resolving calls and `loadStoredTexts`. It holds no Pipelex key, and
 * names an address it never calls: left out, the SDK would read the server's
 * `PIPELEX_BASE_URL`, and one it refuses would fail an app that does not use it.
 */
export class WorkflowStorageClient extends PipelexApiClient {
  constructor(private readonly workflows: readonly string[]) {
    super({ apiKey: "", baseUrl: DEFAULT_API_BASE_URL });
  }

  override async resolveStorageUrls({
    uris,
  }: BulkResolveStorageUrlsInput): Promise<BulkResolvedStorageUrls> {
    return { items: await Promise.all(uris.map((uri) => this.signRead(uri))) };
  }

  override async resolveStorageUrl({ uri }: { uri: string }): Promise<ResolvedStorageUrl> {
    const { error, ...link } = await this.signRead(uri);
    if (error !== null) throw new Error(error.detail);
    return link as ResolvedStorageUrl;
  }

  private async signRead(uri: string): Promise<BulkResolvedStorageUrls["items"][number]> {
    const key = storageKey(uri);
    if (key === undefined || !this.workflows.some((workflow) => isWorkflowFile(workflow, uri))) {
      return {
        uri,
        url: null,
        expires_at: null,
        content_type: null,
        // The code the SDK reads as a missing file. `input.reference_not_found`,
        // which it reports that as, is none it knows here, so it would pass for
        // storage failing.
        error: {
          ...buildProblem("input.reference_not_found", { input: "uri" }),
          code: "not_found",
        },
      };
    }
    const { url, expiresAt } = await presign("GET", key, READ_LINK_SECONDS);
    return { uri, url, expires_at: expiresAt, content_type: null, error: null };
  }
}

/**
 * `checkFileInputs` for a method that runs as a workflow: the same gate, and an
 * uploaded file must also be one of this workflow's. The worker can read no
 * other, and a Server Action is a public endpoint.
 */
export function checkWorkflowFileInputs(
  workflow: string,
  descriptor: PipeInputFormDescriptor,
  inputs: Record<string, unknown>,
): PipelineError | null {
  return checkFileInputs(descriptor, inputs, (uri) => isWorkflowFile(workflow, uri));
}

/**
 * A run's output with its long texts loaded. The runtime keeps a generated text
 * past a few kilobytes in its storage and answers with its address, where the
 * generated types expect the text itself. The concept at each path says which
 * values are texts, so the method's own output form is handed to the SDK in
 * place of the run's, which a workflow does not return.
 *
 * A list is loaded one item at a time. Wrapped in the `{ items }` envelope the
 * SDK reads as a list, it would pass for a single result whenever the concept has
 * a field named `items`, as an invoice does.
 */
export async function loadWorkflowTexts(
  workflow: string,
  runId: string,
  output: unknown,
  contract: PipeIOContract,
  outputForm: OutputForm,
): Promise<RunResults> {
  const client = new WorkflowStorageClient([workflow]);
  const load = async (content: unknown): Promise<unknown> => {
    const results = {
      pipeline_run_id: runId,
      main_stuff: content,
      working_memory: {
        root: { main_stuff: { concept: contract.output.concept_ref, content } },
        aliases: { main_stuff: "main_stuff" },
      },
      output_form: outputForm,
    } as unknown as RunResults;
    return (await loadStoredTexts(client, results)).main_stuff;
  };
  try {
    const mainStuff = Array.isArray(output)
      ? await Promise.all(output.map(load))
      : await load(output);
    return { pipeline_run_id: runId, main_stuff: mainStuff } as RunResults;
  } catch (err) {
    // The SDK wraps what the signing threw; the settings are what to fix.
    const cause = err instanceof StoredTextLoadError ? err.cause : undefined;
    throw cause instanceof WorkflowStorageNotConfiguredError ? cause : err;
  }
}
