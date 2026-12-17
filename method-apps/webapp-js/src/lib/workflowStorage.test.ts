import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PipeInputFormDescriptor } from "@pipelex/sdk";

import { MAX_FILE_BYTES } from "./fileInputs";
import {
  STORAGE_VARS,
  WorkflowStorageClient,
  checkWorkflowFileInputs,
  grantWorkflowUpload,
  keyName,
} from "./workflowStorage";

const SECRET = "made-up-secret";
const SHA256 = "1b48e21282963dfba2ffff3a4c331471242fe42fd0a51161e56df72085c445c9";
const OPTS = { allowedMimes: ["image/jpeg", "image/png"], maxBytes: MAX_FILE_BYTES };
const REQUEST = { filename: "Reçu taxi.jpg", content_type: "image/jpeg", size: 2_500_000 };

beforeEach(() => {
  vi.stubEnv("STORAGE_S3_BUCKET", "shared");
  vi.stubEnv("STORAGE_S3_REGION", "eu-west-3");
  vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIAEXAMPLE");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", SECRET);
});
afterEach(() => vi.unstubAllEnvs());

describe("grantWorkflowUpload", () => {
  it("signs a create-only PUT for one new object under the workflow's uploads", async () => {
    const outcome = await grantWorkflowUpload("audit", { ...REQUEST, sha256: SHA256 }, OPTS);
    if (!outcome.ok || outcome.grant.url === null) throw new Error("expected a grant to send");
    const { uri, url, headers } = outcome.grant;
    expect(uri).toMatch(/^pipelex-storage:\/\/audit\/uploads\/[0-9a-f-]{36}\/Recu-taxi\.jpg$/);
    const signed = new URL(url);
    expect(signed.origin + signed.pathname).toBe(
      uri.replace("pipelex-storage://", "https://shared.s3.eu-west-3.amazonaws.com/"),
    );
    // Storage holds the browser to each of these, the size included.
    expect(signed.searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host;if-none-match;x-amz-checksum-sha256",
    );
    expect(signed.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(headers).toEqual({
      "content-type": "image/jpeg",
      "if-none-match": "*",
      "x-amz-checksum-sha256": Buffer.from(SHA256, "hex").toString("base64"),
    });
    expect(JSON.stringify(outcome)).not.toContain(SECRET);
  });

  it("never reuses an address", async () => {
    const [one, two] = await Promise.all([
      grantWorkflowUpload("audit", REQUEST, OPTS),
      grantWorkflowUpload("audit", REQUEST, OPTS),
    ]);
    expect(one.ok && two.ok && one.grant.uri !== two.grant.uri).toBe(true);
  });

  it("refuses what the form's own gate refuses, before signing anything", async () => {
    vi.unstubAllEnvs();
    expect(
      await grantWorkflowUpload("audit", { ...REQUEST, content_type: "application/pdf" }, OPTS),
    ).toMatchObject({ ok: false, error: { kind: "unsupported_file_type" } });
    expect(
      await grantWorkflowUpload("audit", { ...REQUEST, size: MAX_FILE_BYTES + 1 }, OPTS),
    ).toMatchObject({ ok: false, error: { kind: "file_too_large" } });
  });

  it("signs the type a file's extension implies when the browser reports none", async () => {
    const outcome = await grantWorkflowUpload(
      "audit",
      { ...REQUEST, filename: "invoice.pdf", content_type: "application/octet-stream" },
      { ...OPTS, allowedMimes: ["application/pdf"] },
    );
    expect(outcome).toMatchObject({
      ok: true,
      grant: { headers: { "content-type": "application/pdf" } },
    });
  });

  it.each([
    ["STORAGE_S3_BUCKET", "files.example.com"],
    ["STORAGE_S3_BUCKET", "s3://shared"],
    ["STORAGE_S3_BUCKET", "evil.test/x"],
    ["STORAGE_S3_REGION", "eu west 3"],
    ["STORAGE_S3_REGION", "Europe/Paris"],
  ])("names %s when it holds %s, and not the value", async (name, value) => {
    vi.stubEnv(name, value);
    const outcome = await grantWorkflowUpload("audit", REQUEST, OPTS);
    expect(outcome).toMatchObject({ ok: false, error: { kind: "config_invalid" } });
    expect(!outcome.ok && outcome.error.message).toContain(name);
    expect(JSON.stringify(outcome)).not.toContain(value);
  });

  it.each(STORAGE_VARS)("names %s when the server lacks it, and no value", async (name) => {
    vi.stubEnv(name, " ");
    const outcome = await grantWorkflowUpload("audit", REQUEST, OPTS);
    expect(outcome).toMatchObject({ ok: false, error: { kind: "config_invalid" } });
    expect(!outcome.ok && outcome.error.message).toContain(`has no ${name}.`);
    expect(JSON.stringify(outcome)).not.toContain(SECRET);
  });
});

describe("keyName", () => {
  it.each([
    ["Reçu taxi (Uber).pdf", "Recu-taxi-Uber-.pdf"],
    ["../../etc/passwd", "etc-passwd"],
    ["領収書", "file"],
    [`${"a".repeat(300)}.jpeg`, `${"a".repeat(95)}.jpeg`],
  ])("writes %s as %s", (given, expected) => {
    expect(keyName(given)).toBe(expected);
  });
});

describe("WorkflowStorageClient", () => {
  const client = new WorkflowStorageClient(["audit"]);

  it("signs a link for a file of its workflows, and finds no other", async () => {
    const { items } = await client.resolveStorageUrls({
      uris: [
        "pipelex-storage://audit/runs/a b.png",
        "pipelex-storage://payroll/a.png",
        "pipelex-storage://audit/../payroll/a.png",
        "pipelex-storage://audit-2/a.png",
      ],
    });
    expect(items[0]!.url).toMatch(
      /^https:\/\/shared\.s3\.eu-west-3\.amazonaws\.com\/audit\/runs\/a%20b\.png\?/,
    );
    expect(items).toHaveLength(4);
    for (const item of items.slice(1)) {
      expect(item).toMatchObject({ url: null, error: { code: "not_found" } });
    }
    await expect(
      client.resolveStorageUrl({ uri: "pipelex-storage://payroll/a.png" }),
    ).rejects.toThrow();
  });
});

describe("a PIPELEX_BASE_URL the SDK refuses", () => {
  it.each(["", "https://api.example.com/v1"])("%j leaves the bucket's files readable", (url) => {
    vi.stubEnv("PIPELEX_BASE_URL", url);
    expect(() => new WorkflowStorageClient(["audit"])).not.toThrow();
  });
});

describe("checkWorkflowFileInputs", () => {
  const DESCRIPTOR = {
    pipe_ref: "audit.run",
    fields: [
      { name: "receipt", kind: "image", concept_ref: "native.Image", required: true, gating: true },
    ],
  } as unknown as PipeInputFormDescriptor;
  const check = (url: string) =>
    checkWorkflowFileInputs("audit", DESCRIPTOR, {
      receipt: { concept: "native.Image", content: { url } },
    });

  it("takes the workflow's own uploads and a link, and no other stored file", () => {
    expect(check("pipelex-storage://audit/uploads/1/a.png")).toBeNull();
    expect(check("https://example.com/a.png")).toBeNull();
    expect(check("pipelex-storage://payroll/a.png")?.details).toBe("outside_storage: receipt");
    expect(check("/etc/passwd")?.details).toBe("unsupported_scheme: receipt");
  });
});
