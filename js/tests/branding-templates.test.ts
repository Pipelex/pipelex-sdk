/**
 * A branding kit's document templates — `listBrandingTemplates` (`GET /v1/branding/templates`) and
 * the template writes under `/v1/organizations/{org_id}/branding/templates`.
 *
 * The bodies are the platform's own `DocumentTemplateResponse`, `DocumentTemplateListResponse`,
 * `DeleteDocumentTemplateResponse` and problem documents, so these tests pin the wire shape the
 * Pipelex Studio's template manager and its build assistant read. The Python twin is
 * `python/tests/unit/test_client_branding_templates.py`.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError, RequestArgumentError } from "../src/errors.js";
import { problemResponse as problemAnswer } from "./helpers/problems.js";
import type { DocumentTemplateRefusalCode, DocumentTemplateRefusalReason } from "../src/errors.js";
import type {
  DocumentTemplate,
  DocumentTemplateCreate,
  DocumentTemplateDeletion,
  DocumentTemplateFormat,
  DocumentTemplateList,
  DocumentTemplateUpdate,
} from "../src/index.js";

/** Each test's own ceiling: every answer is mocked, so a test that waits is a test that hangs. */
const TEST_TIMEOUT_MS = 5_000;

const BASE_URL = "http://localhost:8081";
const ORG_ID = "0f6c2a4e-org";
const DEFAULT_KIT_ID = "kit_6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const EVENT_KIT_ID = "kit_9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const WORKSPACE_ID = "ws_3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
const PROJECT_ID = "prj_5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b";
const LETTERHEAD_ID = "doctpl_1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const REPORT_ID = "doctpl_7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d";
const TEMPLATES_URL = `${BASE_URL}/v1/organizations/${ORG_ID}/branding/templates`;
const UPLOAD_URI = `pipelex-storage://${ORG_ID}/assets/5d6e7f80-letterhead.docx`;

/** A Word letterhead on the default kit, as the platform answers it. */
const LETTERHEAD: DocumentTemplate = {
  template_id: LETTERHEAD_ID,
  kit_id: DEFAULT_KIT_ID,
  role: "letterhead",
  format: "docx",
  filename: "Acme letterhead.docx",
  uri: `pipelex-storage://${ORG_ID}/branding/2b3c4d5e-6f70-4a8b-9c0d-1e2f3a4b5c6d.docx`,
  sha256: "4e5f60718293a4b5c6d7e8f90a1b2c3d4e9b2f6d0c1e4a7b3c5d8e9f0a1b2c3d",
  content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  size: 48_213,
  created_at: "2026-11-29T09:12:03.000000+00:00",
  updated_at: "2026-11-29T09:12:03.000000+00:00",
};

/** An HTML report on the same kit, named after its role since no name was given. */
const REPORT: DocumentTemplate = {
  ...LETTERHEAD,
  template_id: REPORT_ID,
  role: "report",
  format: "html",
  filename: "report.html",
  uri: `pipelex-storage://${ORG_ID}/branding/8c9d0e1f-2a3b-4c4d-8e5f-6a7b8c9d0e1f.html`,
  content_type: "text/html",
  size: 3_120,
  created_at: "2026-11-29T09:40:11.000000+00:00",
  updated_at: "2026-11-29T09:40:11.000000+00:00",
};

const TEMPLATE_LIST: DocumentTemplateList = {
  org_id: ORG_ID,
  kit_id: DEFAULT_KIT_ID,
  templates: [LETTERHEAD, REPORT],
};

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The URL, method, headers and parsed body of the single fetch call recorded by the spy. */
function lastRequest(spy: ReturnType<typeof vi.spyOn>): {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
} {
  const [url, init] = spy.mock.calls[0] as [string, RequestInit];
  return {
    url,
    method: String(init.method),
    headers: new Headers(init.headers),
    body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
  };
}

async function caught(promise: Promise<unknown>): Promise<ApiResponseError> {
  const err = await promise.then(
    () => expect.fail("expected the call to throw"),
    (error: unknown) => error,
  );
  expect(err).toBeInstanceOf(ApiResponseError);
  return err as ApiResponseError;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("listBrandingTemplates", { timeout: TEST_TIMEOUT_MS }, () => {
  it("GETs /v1/branding/templates and hands back the default kit's templates", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, TEMPLATE_LIST));

    const list = await client.listBrandingTemplates();

    const req = lastRequest(spy);
    expect(req.method).toBe("GET");
    expect(req.url).toBe(`${BASE_URL}/v1/branding/templates`);
    expect(req.body).toBeUndefined();
    expect(list).toStrictEqual(TEMPLATE_LIST);
  });

  it("names the kit to list in the kit_id query parameter", async () => {
    const client = makeClient();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse(200, { org_id: ORG_ID, kit_id: EVENT_KIT_ID, templates: [] }),
      );

    const list = await client.listBrandingTemplates({ kitId: EVENT_KIT_ID });

    expect(lastRequest(spy).url).toBe(`${BASE_URL}/v1/branding/templates?kit_id=${EVENT_KIT_ID}`);
    expect(list).toStrictEqual({ org_id: ORG_ID, kit_id: EVENT_KIT_ID, templates: [] });
  });

  it.each([
    ["workspace", { workspaceId: WORKSPACE_ID }, `workspace_id=${WORKSPACE_ID}`],
    ["project", { projectId: PROJECT_ID }, `project_id=${PROJECT_ID}`],
  ] as const)(
    "names the %s whose kits it reads in its query parameter, beside the kit",
    async (_owner, owner, query) => {
      const client = makeClient();
      const spy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(() =>
          Promise.resolve(
            jsonResponse(200, { org_id: ORG_ID, kit_id: EVENT_KIT_ID, templates: [] }),
          ),
        );

      await client.listBrandingTemplates(owner);
      await client.listBrandingTemplates({ kitId: EVENT_KIT_ID, ...owner });

      const [ownerOnly, withKit] = spy.mock.calls.map(([url]) => String(url));
      expect(ownerOnly).toBe(`${BASE_URL}/v1/branding/templates?${query}`);
      expect(withKit).toBe(`${BASE_URL}/v1/branding/templates?kit_id=${EVENT_KIT_ID}&${query}`);
    },
  );

  it("refuses a workspace and a project together before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await client
      .listBrandingTemplates({ workspaceId: WORKSPACE_ID, projectId: PROJECT_ID })
      .then(
        () => expect.fail("expected the call to throw"),
        (error: unknown) => error,
      );

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as RequestArgumentError).problem.params).toStrictEqual({
      argument: "project_id",
      reason: "mutually_exclusive",
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("answers an organization with no kit as no kit and no template", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { org_id: ORG_ID, kit_id: null, templates: [] }),
    );

    const list = await client.listBrandingTemplates();

    expect(list).toStrictEqual({ org_id: ORG_ID, kit_id: null, templates: [] });
  });

  it("reads a kit_id that is missing or not a string as null", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { org_id: ORG_ID, templates: [] }),
    );

    const list = await client.listBrandingTemplates();

    expect(list.kit_id).toBeNull();
  });

  it.each([
    ["no templates", { org_id: ORG_ID, kit_id: null }],
    ["templates that are not an array", { org_id: ORG_ID, kit_id: null, templates: {} }],
    [
      "a template that is not an object",
      { org_id: ORG_ID, kit_id: DEFAULT_KIT_ID, templates: [LETTERHEAD_ID] },
    ],
  ])("refuses an answer with %s as one it cannot read", async (_topic, body) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, body));

    const err = await caught(client.listBrandingTemplates());

    expect(err.status).toBe(200);
    expect(err.code).toBe("client.response_unreadable");
  });

  it("hands back the refusal of a kit the organization does not have, naming kit_id", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("request.invalid", 422, {
        params: { field: "kit_id" },
        location: { field: "kit_id" },
      }),
    );

    const err = await caught(client.listBrandingTemplates({ kitId: "kit_of_another_org" }));

    expect(err.status).toBe(422);
    expect(err.code).toBe("request.invalid");
    expect(err.problem.location?.field).toBe("kit_id");
  });

  it("types a template's format and role open, beside the ones the SDK knows", () => {
    expectTypeOf<"docx">().toMatchTypeOf<DocumentTemplate["format"]>();
    expectTypeOf<"markdown">().toMatchTypeOf<DocumentTemplate["format"]>();
    expectTypeOf<DocumentTemplateFormat>().toEqualTypeOf<"docx" | "xlsx" | "pptx" | "html">();
    expectTypeOf<"Board minutes">().toMatchTypeOf<DocumentTemplate["role"]>();
    expectTypeOf<DocumentTemplateList["kit_id"]>().toEqualTypeOf<string | null>();
  });
});

describe("addBrandingTemplate", { timeout: TEST_TIMEOUT_MS }, () => {
  it("POSTs the file and the role, and hands back the 201's template", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, LETTERHEAD));

    const template = await client.addBrandingTemplate(ORG_ID, {
      file: UPLOAD_URI,
      role: "letterhead",
    });

    const req = lastRequest(spy);
    expect(req.method).toBe("POST");
    expect(req.url).toBe(TEMPLATES_URL);
    expect(req.headers.get("Content-Type")).toBe("application/json");
    expect(req.body).toEqual({ file: UPLOAD_URI, role: "letterhead" });
    expect(req.headers.has("Idempotency-Key")).toBe(false);
    expect(template).toStrictEqual(LETTERHEAD);
  });

  it("sends the name and the kit it is given", async () => {
    const client = makeClient();
    const onEvent = { ...LETTERHEAD, kit_id: EVENT_KIT_ID };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, onEvent));

    const template = await client.addBrandingTemplate(ORG_ID, {
      file: LETTERHEAD.uri,
      role: "letterhead",
      filename: "Summit letterhead.docx",
      kit_id: EVENT_KIT_ID,
    });

    expect(lastRequest(spy).body).toEqual({
      file: LETTERHEAD.uri,
      role: "letterhead",
      filename: "Summit letterhead.docx",
      kit_id: EVENT_KIT_ID,
    });
    expect(template.kit_id).toBe(EVENT_KIT_ID);
  });

  it("sends the idempotency key it is given", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, LETTERHEAD));

    await client.addBrandingTemplate(
      ORG_ID,
      { file: UPLOAD_URI, role: "letterhead" },
      { idempotencyKey: "tpl-1" },
    );

    expect(lastRequest(spy).headers.get("Idempotency-Key")).toBe("tpl-1");
  });

  it("refuses a malformed idempotency key before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await client
      .addBrandingTemplate(
        ORG_ID,
        { file: UPLOAD_URI, role: "letterhead" },
        { idempotencyKey: "a key" },
      )
      .then(
        () => expect.fail("expected the call to throw"),
        (error: unknown) => error,
      );

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toContain("Leave it out to add the template without one.");
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    "template_not_an_upload",
    "template_not_found",
    "template_too_large",
    "template_type_not_accepted",
    "template_macro_enabled",
    "template_unreadable",
  ] satisfies DocumentTemplateRefusalCode[])(
    "hands back the refusal of a file the platform read, naming file and %s",
    async (reason) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        problemAnswer("request.unsupported", 422, { params: { field: "file", reason } }),
      );

      const err = await caught(
        client.addBrandingTemplate(ORG_ID, { file: UPLOAD_URI, role: "letterhead" }),
      );

      expect(err.status).toBe(422);
      expect(err.code).toBe("request.unsupported");
      expect(err.problem.params?.field).toBe("file");
      expect(err.problem.params?.reason).toBe(reason);
    },
  );

  it.each([
    ["a role the kit holds in this format", "branding_template_role_taken"],
    ["one template past the limit", "branding_template_limit"],
    ["a personal workspace", "personal_organization"],
  ] satisfies [string, DocumentTemplateRefusalReason][])(
    "hands back the refusal of %s",
    async (_topic, reason) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        problemAnswer("pipelex.org.not_manageable", 409, { params: { reason } }),
      );

      const err = await caught(
        client.addBrandingTemplate(ORG_ID, { file: UPLOAD_URI, role: "Letterhead" }),
      );

      expect(err.status).toBe(409);
      expect(err.code).toBe("pipelex.org.not_manageable");
      expect(err.problem.params?.reason).toBe(reason);
    },
  );

  it.each(["role", "filename", "kit_id"])(
    "hands back the refusal of a %s the platform does not accept",
    async (field) => {
      const client = makeClient();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        problemAnswer("request.invalid", 422, { params: { field }, location: { field } }),
      );

      const err = await caught(
        client.addBrandingTemplate(ORG_ID, { file: UPLOAD_URI, role: "letterhead" }),
      );

      expect(err.code).toBe("request.invalid");
      expect(err.problem.location?.field).toBe(field);
    },
  );

  it("hands back the refusal of a URI that is not a storage URI, naming file", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("pipelex.storage.uri_invalid", 422, { location: { field: "file" } }),
    );

    const err = await caught(
      client.addBrandingTemplate(ORG_ID, { file: "https://example.com/a.docx", role: "report" }),
    );

    expect(err.code).toBe("pipelex.storage.uri_invalid");
    expect(err.problem.location?.field).toBe("file");
  });

  it("types the body as a required file and role, and an optional name and kit", () => {
    expectTypeOf<DocumentTemplateCreate["file"]>().toEqualTypeOf<string>();
    expectTypeOf<DocumentTemplateCreate["filename"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<DocumentTemplateCreate["kit_id"]>().toEqualTypeOf<string | undefined>();
  });
});

describe("updateBrandingTemplate", { timeout: TEST_TIMEOUT_MS }, () => {
  it("PATCHes the template with the keys it is given alone", async () => {
    const client = makeClient();
    const renamed = { ...REPORT, role: "quarterly report", filename: "Q4.html" };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, renamed));

    const template = await client.updateBrandingTemplate(ORG_ID, REPORT_ID, {
      role: "quarterly report",
      filename: "Q4.html",
    });

    const req = lastRequest(spy);
    expect(req.method).toBe("PATCH");
    expect(req.url).toBe(`${TEMPLATES_URL}/${REPORT_ID}`);
    expect(req.body).toEqual({ role: "quarterly report", filename: "Q4.html" });
    expect(req.headers.has("Idempotency-Key")).toBe(false);
    expect(template).toStrictEqual(renamed);
  });

  it("replaces the file, the answer naming the new copy", async () => {
    const client = makeClient();
    const replaced = {
      ...LETTERHEAD,
      uri: `pipelex-storage://${ORG_ID}/branding/9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a.docx`,
      updated_at: "2026-11-29T11:02:00.000000+00:00",
    };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, replaced));

    const template = await client.updateBrandingTemplate(ORG_ID, LETTERHEAD_ID, {
      file: UPLOAD_URI,
    });

    expect(lastRequest(spy).body).toEqual({ file: UPLOAD_URI });
    expect(template.uri).toBe(replaced.uri);
  });

  it("sends an empty body, which writes nothing, as it is", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, LETTERHEAD));

    await client.updateBrandingTemplate(ORG_ID, LETTERHEAD_ID, {});

    expect(lastRequest(spy).body).toEqual({});
  });

  it("hands back the refusal of a template the organization does not have, naming template_id", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("request.invalid", 422, { location: { field: "template_id" } }),
    );

    const err = await caught(client.updateBrandingTemplate(ORG_ID, "doctpl_gone", { role: "x" }));

    expect(err.status).toBe(422);
    expect(err.problem.location?.field).toBe("template_id");
  });

  it("refuses an organization or template id that would leave its path segment, before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    await expect(client.updateBrandingTemplate("..", REPORT_ID, {})).rejects.toBeInstanceOf(
      RequestArgumentError,
    );
    await expect(client.updateBrandingTemplate(ORG_ID, "", {})).rejects.toBeInstanceOf(
      RequestArgumentError,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("types every key as optional", () => {
    expectTypeOf<DocumentTemplateUpdate>().toEqualTypeOf<Partial<DocumentTemplateUpdate>>();
  });
});

describe("deleteBrandingTemplate", { timeout: TEST_TIMEOUT_MS }, () => {
  const deletion: DocumentTemplateDeletion = {
    org_id: ORG_ID,
    kit_id: DEFAULT_KIT_ID,
    deleted_template_id: REPORT_ID,
  };

  it("DELETEs the template with no body and hands back the deletion", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, deletion));

    const answer = await client.deleteBrandingTemplate(ORG_ID, REPORT_ID);

    const req = lastRequest(spy);
    expect(req.method).toBe("DELETE");
    expect(req.url).toBe(`${TEMPLATES_URL}/${REPORT_ID}`);
    expect(req.body).toBeUndefined();
    expect(req.headers.has("Idempotency-Key")).toBe(false);
    expect(answer).toStrictEqual(deletion);
  });

  it("sends the idempotency key it is given", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, deletion));

    await client.deleteBrandingTemplate(ORG_ID, REPORT_ID, { idempotencyKey: "del-1" });

    expect(lastRequest(spy).headers.get("Idempotency-Key")).toBe("del-1");
  });

  it("refuses a malformed idempotency key before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await client.deleteBrandingTemplate(ORG_ID, REPORT_ID, { idempotencyKey: "" }).then(
      () => expect.fail("expected the call to throw"),
      (error: unknown) => error,
    );

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toContain("Leave it out to delete the template without one.");
    expect(spy).not.toHaveBeenCalled();
  });

  it("hands back the refusal of a deletion sent again once the first landed, naming template_id", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("request.invalid", 422, { location: { field: "template_id" } }),
    );

    const err = await caught(client.deleteBrandingTemplate(ORG_ID, REPORT_ID));

    expect(err.status).toBe(422);
    expect(err.problem.location?.field).toBe("template_id");
  });

  it.each([
    ["no org_id", { kit_id: DEFAULT_KIT_ID, deleted_template_id: REPORT_ID }],
    ["no kit_id", { org_id: ORG_ID, deleted_template_id: REPORT_ID }],
    ["no deleted_template_id", { org_id: ORG_ID, kit_id: DEFAULT_KIT_ID }],
    ["a kit_id that is not a string", { ...deletion, kit_id: null }],
  ])("refuses an answer with %s as one it cannot read", async (_topic, body) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, body));

    const err = await caught(client.deleteBrandingTemplate(ORG_ID, REPORT_ID));

    expect(err.status).toBe(200);
    expect(err.code).toBe("client.response_unreadable");
  });

  it("hands back the refusal of a runner", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("auth.forbidden", 403, { params: { requirement: "member" } }),
    );

    const err = await caught(client.deleteBrandingTemplate(ORG_ID, REPORT_ID));

    expect(err.status).toBe(403);
    expect(err.code).toBe("auth.forbidden");
  });

  it("escapes a template id into one path segment", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, deletion));

    await client.deleteBrandingTemplate(ORG_ID, "doctpl_a/b");

    expect(lastRequest(spy).url).toBe(`${TEMPLATES_URL}/doctpl_a%2Fb`);
  });
});
