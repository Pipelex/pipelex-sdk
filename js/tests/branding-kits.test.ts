/**
 * An organization's branding kits — `listBrandingKits` and `getBrandingKit` (`GET
 * /v1/branding/kits[/{kit_id}]`), the kit writes under `/v1/organizations/{org_id}/branding/kits`,
 * and the kit a method's app wears (`/v1/methods/{method_id}/branding/kit`).
 *
 * The bodies are the platform's own `BrandingKitResponse`, `BrandingKitListResponse`,
 * `DeleteBrandingKitResponse`, `MethodBrandingKitResponse` and problem documents, so these tests pin
 * the wire shape the Pipelex Studio's kit picker reads. The Python twin is
 * `python/tests/unit/test_client_branding_kits.py`.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError, RequestArgumentError } from "../src/errors.js";
import { problemResponse as problemAnswer } from "./helpers/problems.js";
import type { BrandingKitRefusalReason } from "../src/errors.js";
import type {
  BrandingFieldsUpdate,
  BrandingKit,
  BrandingKitCreate,
  BrandingKitDeletion,
  BrandingKitList,
  BrandingKitSummary,
  BrandingKitUpdate,
  MethodBrandingKit,
  OrganizationBrandingUpdate,
} from "../src/index.js";

const BASE_URL = "http://localhost:8081";
const ORG_ID = "0f6c2a4e-org";
const METHOD_ID = "mt_3f2c9a";
const DEFAULT_KIT_ID = "kit_6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const EVENT_KIT_ID = "kit_9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const WORKSPACE_ID = "ws_3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
const PROJECT_ID = "prj_5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b";
const KITS_URL = `${BASE_URL}/v1/organizations/${ORG_ID}/branding/kits`;
const SQUARE_LOGO_URI = `pipelex-storage://${ORG_ID}/branding/3f9a1c2e-5b7d-4e8f-9a0b-1c2d3e4f5a6b.png`;
const COPIED_LOGO_URI = `pipelex-storage://${ORG_ID}/branding/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png`;

const SQUARE_LOGO = {
  uri: SQUARE_LOGO_URI,
  sha256: "9b2f6d0c1e4a7b3c5d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e",
  content_type: "image/png",
  width: 512.0,
  height: 512.0,
};

/** The default kit as a kit route answers it: the branding members plus the kit's own. */
const DEFAULT_KIT: BrandingKit = {
  org_id: ORG_ID,
  org_name: "Acme Corp",
  kit_id: DEFAULT_KIT_ID,
  kit_name: "Acme Corp",
  revision: "5d0c9a7e-3b1f-4c2a-9e8d-7f6a5b4c3d2e",
  is_default: true,
  colors: { action: "#14213d", accent: "#fca311", header: null },
  dark_colors: { action: null, accent: null, header: "#e5e5e5" },
  square_logo: SQUARE_LOGO,
  wide_logo: null,
  dark_square_logo: null,
  dark_wide_logo: null,
  preset: "corporate",
  shell: "masthead",
  typeface: null,
  design_system: { color: { $type: "color" } },
  white_label: false,
  created_at: "2026-11-29T09:12:03.000000+00:00",
  updated_at: "2026-11-29T09:40:11.000000+00:00",
};

/** A second kit, not the default, with nothing set but its name. */
const EVENT_KIT: BrandingKit = {
  ...DEFAULT_KIT,
  kit_id: EVENT_KIT_ID,
  kit_name: "Summit 2027",
  revision: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
  is_default: false,
  colors: { action: null, accent: null, header: null },
  dark_colors: { action: null, accent: null, header: null },
  square_logo: null,
  preset: null,
  shell: null,
  design_system: null,
  created_at: "2026-11-29T10:02:44.000000+00:00",
  updated_at: "2026-11-29T10:02:44.000000+00:00",
};

/** A kit as the list answers it: no design system, no organization members, `name` for its name. */
function summaryOf(kit: BrandingKit): BrandingKitSummary {
  return {
    kit_id: kit.kit_id,
    name: kit.kit_name,
    revision: kit.revision,
    is_default: kit.is_default,
    colors: kit.colors,
    dark_colors: kit.dark_colors,
    square_logo: kit.square_logo,
    wide_logo: kit.wide_logo,
    dark_square_logo: kit.dark_square_logo,
    dark_wide_logo: kit.dark_wide_logo,
    preset: kit.preset,
    shell: kit.shell,
    typeface: kit.typeface,
    created_at: kit.created_at,
    updated_at: kit.updated_at,
  };
}

const KIT_LIST: BrandingKitList = {
  org_id: ORG_ID,
  default_kit_id: DEFAULT_KIT_ID,
  kits: [summaryOf(DEFAULT_KIT), summaryOf(EVENT_KIT)],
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

describe("listBrandingKits", () => {
  it("GETs /v1/branding/kits and hands back every kit and the default", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, KIT_LIST));

    const list = await client.listBrandingKits();

    const req = lastRequest(spy);
    expect(req.method).toBe("GET");
    expect(req.url).toBe(`${BASE_URL}/v1/branding/kits`);
    expect(req.body).toBeUndefined();
    expect(list).toStrictEqual(KIT_LIST);
    expect(list.kits.map((kit) => kit.name)).toEqual(["Acme Corp", "Summit 2027"]);
    expect(list.kits.find((kit) => kit.is_default)?.kit_id).toBe(list.default_kit_id);
  });

  it("answers an organization with no kit as no kit and no default", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { org_id: ORG_ID, default_kit_id: null, kits: [] }),
    );

    const list = await client.listBrandingKits();

    expect(list).toStrictEqual({ org_id: ORG_ID, default_kit_id: null, kits: [] });
  });

  it("reads each kit's choices and dark logos as getBranding reads them", async () => {
    const client = makeClient();
    const { dark_square_logo: _dark, dark_wide_logo: _wide, ...older } = summaryOf(EVENT_KIT);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, {
        ...KIT_LIST,
        kits: [{ ...older, preset: 3, shell: ["masthead"], typeface: { id: "x" } }],
      }),
    );

    const list = await client.listBrandingKits();

    expect(list.kits).toStrictEqual([
      { ...summaryOf(EVENT_KIT), preset: null, shell: null, typeface: null },
    ]);
  });

  it("reads each kit's revision, and one left out or of another type as none", async () => {
    const client = makeClient();
    const { revision: _revision, ...older } = summaryOf(DEFAULT_KIT);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...KIT_LIST, kits: [older, { ...summaryOf(EVENT_KIT), revision: 7 }] }),
    );

    const list = await client.listBrandingKits();

    expect(list.kits.map((kit) => kit.revision)).toEqual([null, null]);
    expectTypeOf<BrandingKitSummary["revision"]>().toEqualTypeOf<string | null>();
  });

  it.each([
    ["no kits", { org_id: ORG_ID, default_kit_id: null }],
    ["kits that are not an array", { org_id: ORG_ID, default_kit_id: null, kits: {} }],
    ["a kit that is not an object", { org_id: ORG_ID, default_kit_id: null, kits: ["kit_1"] }],
  ])("refuses an answer with %s as one it cannot read", async (_topic, body) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, body));

    const err = await caught(client.listBrandingKits());

    expect(err.status).toBe(200);
    expect(err.code).toBe("client.response_unreadable");
  });

  it.each([
    ["workspace", { workspaceId: WORKSPACE_ID }, `workspace_id=${WORKSPACE_ID}`],
    ["project", { projectId: PROJECT_ID }, `project_id=${PROJECT_ID}`],
  ] as const)(
    "names the %s whose kits it reads in its query parameter",
    async (_owner, owner, query) => {
      const client = makeClient();
      const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, KIT_LIST));

      const list = await client.listBrandingKits(owner);

      expect(lastRequest(spy).url).toBe(`${BASE_URL}/v1/branding/kits?${query}`);
      expect(list).toStrictEqual(KIT_LIST);
    },
  );

  it("refuses a workspace and a project together before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await client
      .listBrandingKits({ workspaceId: WORKSPACE_ID, projectId: PROJECT_ID })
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

  it("types a summary without the design system or the organization's members", () => {
    expectTypeOf<BrandingKitSummary>().not.toHaveProperty("design_system");
    expectTypeOf<BrandingKitSummary>().not.toHaveProperty("org_id");
    expectTypeOf<BrandingKitSummary>().not.toHaveProperty("white_label");
    expectTypeOf<BrandingKitSummary["name"]>().toEqualTypeOf<string>();
    expectTypeOf<BrandingKitList["default_kit_id"]>().toEqualTypeOf<string | null>();
  });
});

describe("getBrandingKit", () => {
  it("GETs one kit with its design system", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EVENT_KIT));

    const kit = await client.getBrandingKit(EVENT_KIT_ID);

    const req = lastRequest(spy);
    expect(req.method).toBe("GET");
    expect(req.url).toBe(`${BASE_URL}/v1/branding/kits/${EVENT_KIT_ID}`);
    expect(kit).toStrictEqual(EVENT_KIT);
  });

  it.each([
    ["workspace", { workspaceId: WORKSPACE_ID }, `workspace_id=${WORKSPACE_ID}`],
    ["project", { projectId: PROJECT_ID }, `project_id=${PROJECT_ID}`],
  ] as const)(
    "names the %s whose kits it reads in its query parameter",
    async (_owner, owner, query) => {
      const client = makeClient();
      const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EVENT_KIT));

      const kit = await client.getBrandingKit(EVENT_KIT_ID, owner);

      expect(lastRequest(spy).url).toBe(`${BASE_URL}/v1/branding/kits/${EVENT_KIT_ID}?${query}`);
      expect(kit).toStrictEqual(EVENT_KIT);
    },
  );

  it("refuses a workspace and a project together before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await client
      .getBrandingKit(EVENT_KIT_ID, { workspaceId: WORKSPACE_ID, projectId: PROJECT_ID })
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

  it("reads a kit's choices, design system and entitlement as getBranding reads them", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...DEFAULT_KIT, preset: 1, design_system: "{}", white_label: "true" }),
    );

    const kit = await client.getBrandingKit(DEFAULT_KIT_ID);

    expect(kit).toStrictEqual({
      ...DEFAULT_KIT,
      preset: null,
      design_system: null,
      white_label: false,
    });
  });

  it("hands back the kit's revision, and reads one left out, as an older platform sends, as none", async () => {
    const client = makeClient();
    const { revision: _revision, ...older } = EVENT_KIT;
    const spy = vi.spyOn(globalThis, "fetch");
    spy.mockResolvedValueOnce(jsonResponse(200, EVENT_KIT));
    spy.mockResolvedValueOnce(jsonResponse(200, older));

    const kit = await client.getBrandingKit(EVENT_KIT_ID);
    const olderKit = await client.getBrandingKit(EVENT_KIT_ID);

    expect(kit.revision).toBe(EVENT_KIT.revision);
    expect(olderKit).toStrictEqual({ ...EVENT_KIT, revision: null });
    expectTypeOf<BrandingKit["revision"]>().toEqualTypeOf<string | null>();
  });

  it("hands back the refusal of a kit the organization does not have, naming kit_id", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("request.invalid", 422, {
        params: { field: "kit_id" },
        location: { field: "kit_id" },
      }),
    );

    const err = await caught(client.getBrandingKit("kit_of_another_org"));

    expect(err.status).toBe(422);
    expect(err.code).toBe("request.invalid");
    expect(err.problem.location?.field).toBe("kit_id");
  });

  it.each(["", ".", ".."])("refuses the kit id %j before any request", async (kitId) => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    await expect(client.getBrandingKit(kitId)).rejects.toBeInstanceOf(RequestArgumentError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("escapes a kit id into one path segment", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EVENT_KIT));

    await client.getBrandingKit("kit_a/b");

    expect(lastRequest(spy).url).toBe(`${BASE_URL}/v1/branding/kits/kit_a%2Fb`);
  });
});

describe("createBrandingKit", () => {
  it("POSTs the name and the branding, and hands back the 201's kit", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, EVENT_KIT));

    const kit = await client.createBrandingKit(ORG_ID, {
      name: "Summit 2027",
      colors: { action: "#14213D" },
    });

    const req = lastRequest(spy);
    expect(req.method).toBe("POST");
    expect(req.url).toBe(KITS_URL);
    expect(req.body).toEqual({ name: "Summit 2027", colors: { action: "#14213D" } });
    expect(req.headers.has("Idempotency-Key")).toBe(false);
    expect(kit).toStrictEqual(EVENT_KIT);
  });

  it("duplicates a kit by sending another kit's logo, which the answer names as its own copy", async () => {
    const client = makeClient();
    const copy = { ...EVENT_KIT, square_logo: { ...SQUARE_LOGO, uri: COPIED_LOGO_URI } };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, copy));

    const kit = await client.createBrandingKit(ORG_ID, {
      name: "Acme Corp (copy)",
      square_logo: SQUARE_LOGO_URI,
    });

    expect(lastRequest(spy).body).toEqual({
      name: "Acme Corp (copy)",
      square_logo: SQUARE_LOGO_URI,
    });
    expect(kit.square_logo?.uri).toBe(COPIED_LOGO_URI);
  });

  it("sends the idempotency key it is given", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, EVENT_KIT));

    await client.createBrandingKit(ORG_ID, { name: "Summit 2027" }, { idempotencyKey: "kit-1" });

    expect(lastRequest(spy).headers.get("Idempotency-Key")).toBe("kit-1");
  });

  it("refuses a malformed idempotency key before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    const err = await client
      .createBrandingKit(ORG_ID, { name: "Summit 2027" }, { idempotencyKey: "a key" })
      .then(
        () => expect.fail("expected the call to throw"),
        (error: unknown) => error,
      );

    expect(err).toBeInstanceOf(RequestArgumentError);
    expect((err as Error).message).toContain("Leave it out to create the kit without one.");
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ["a name another kit carries", "branding_kit_name_taken"],
    ["one kit past the limit", "branding_kit_limit"],
  ] as const)("hands back the refusal of %s", async (_topic, reason) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("pipelex.org.not_manageable", 409, { params: { reason } }),
    );

    const err = await caught(client.createBrandingKit(ORG_ID, { name: "Acme corp" }));

    expect(err.status).toBe(409);
    expect(err.code).toBe("pipelex.org.not_manageable");
    expect(err.problem.params?.reason).toBe(reason);
  });

  it("types the body as the branding keys plus a required name, and no expected revision", () => {
    expectTypeOf<Omit<BrandingKitCreate, "name">>().toEqualTypeOf<BrandingFieldsUpdate>();
    expectTypeOf<BrandingKitCreate["name"]>().toEqualTypeOf<string>();
    expectTypeOf<BrandingKitCreate>().not.toHaveProperty("expected_revision");
  });
});

describe("updateBrandingKit", () => {
  it("PATCHes the kit, and renames it with a body holding the name alone", async () => {
    const client = makeClient();
    const renamed = { ...EVENT_KIT, kit_name: "Summit 2028" };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, renamed));

    const kit = await client.updateBrandingKit(ORG_ID, EVENT_KIT_ID, { name: "Summit 2028" });

    const req = lastRequest(spy);
    expect(req.method).toBe("PATCH");
    expect(req.url).toBe(`${KITS_URL}/${EVENT_KIT_ID}`);
    expect(req.body).toEqual({ name: "Summit 2028" });
    expect(kit.kit_name).toBe("Summit 2028");
  });

  it("writes the branding and leaves the name out to keep it", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EVENT_KIT));

    await client.updateBrandingKit(ORG_ID, EVENT_KIT_ID, { preset: "warm", wide_logo: null });

    expect(lastRequest(spy).body).toEqual({ preset: "warm", wide_logo: null });
  });

  it("sends the revision the kit was read at, so the write lands only over that kit", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, EVENT_KIT));

    await client.updateBrandingKit(ORG_ID, EVENT_KIT_ID, {
      preset: "warm",
      expected_revision: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
    });

    expect(lastRequest(spy).body).toEqual({
      preset: "warm",
      expected_revision: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
    });
  });

  it("hands back the refusal of a kit written since it was read, naming expected_revision", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("pipelex.org.not_manageable", 409, {
        params: { reason: "branding_kit_changed" },
        location: { field: "expected_revision" },
      }),
    );

    const err = await caught(
      client.updateBrandingKit(ORG_ID, EVENT_KIT_ID, {
        preset: "warm",
        expected_revision: "stale",
      }),
    );

    expect(err.status).toBe(409);
    expect(err.code).toBe("pipelex.org.not_manageable");
    expect(err.problem.params?.reason).toBe("branding_kit_changed");
    expect(err.problem.location?.field).toBe("expected_revision");
  });

  it("hands back the refusal of a kit deleted meanwhile, naming kit_id", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("request.invalid", 422, { location: { field: "kit_id" } }),
    );

    const err = await caught(client.updateBrandingKit(ORG_ID, EVENT_KIT_ID, { name: "x" }));

    expect(err.problem.location?.field).toBe("kit_id");
  });

  it("refuses an organization or kit id that would leave its path segment, before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    await expect(client.updateBrandingKit("..", EVENT_KIT_ID, {})).rejects.toBeInstanceOf(
      RequestArgumentError,
    );
    await expect(client.updateBrandingKit(ORG_ID, "..", {})).rejects.toBeInstanceOf(
      RequestArgumentError,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("types the name and the expected revision as optional and never null, since the kit is named", () => {
    expectTypeOf<
      Omit<BrandingKitUpdate, "name" | "expected_revision">
    >().toEqualTypeOf<BrandingFieldsUpdate>();
    expectTypeOf<BrandingKitUpdate["name"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<BrandingKitUpdate["expected_revision"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<
      Omit<OrganizationBrandingUpdate, "expected_revision">
    >().toEqualTypeOf<BrandingFieldsUpdate>();
  });
});

describe("setDefaultBrandingKit", () => {
  it("POSTs the kit's default route with no body and hands back the kit, now the default", async () => {
    const client = makeClient();
    const answer = { ...EVENT_KIT, is_default: true };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, answer));

    const kit = await client.setDefaultBrandingKit(ORG_ID, EVENT_KIT_ID);

    const req = lastRequest(spy);
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`${KITS_URL}/${EVENT_KIT_ID}/default`);
    expect(req.body).toBeUndefined();
    expect(kit.is_default).toBe(true);
  });
});

describe("deleteBrandingKit", () => {
  const DELETION: BrandingKitDeletion = {
    org_id: ORG_ID,
    deleted_kit_id: EVENT_KIT_ID,
    default_kit_id: DEFAULT_KIT_ID,
    moved_method_ids: [METHOD_ID],
  };

  it("DELETEs the kit and hands back the methods moved to the default", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, DELETION));

    const deletion = await client.deleteBrandingKit(ORG_ID, EVENT_KIT_ID, {
      idempotencyKey: "delete-1",
    });

    const req = lastRequest(spy);
    expect(req.method).toBe("DELETE");
    expect(req.url).toBe(`${KITS_URL}/${EVENT_KIT_ID}`);
    expect(req.headers.get("Idempotency-Key")).toBe("delete-1");
    expect(deletion).toStrictEqual(DELETION);
  });

  it("hands back the refusal of the default kit, which is never deleted", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("pipelex.org.not_manageable", 409, {
        params: { reason: "default_branding_kit" },
      }),
    );

    const err = await caught(client.deleteBrandingKit(ORG_ID, DEFAULT_KIT_ID));

    expect(err.status).toBe(409);
    expect(err.problem.params?.reason).toBe("default_branding_kit");
  });

  it("refuses an empty answer as one it cannot read", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));

    const err = await caught(client.deleteBrandingKit(ORG_ID, EVENT_KIT_ID));

    expect(err.status).toBe(200);
  });

  it.each([
    [
      "without its moved methods",
      { org_id: ORG_ID, deleted_kit_id: EVENT_KIT_ID, default_kit_id: null },
    ],
    ["whose moved methods are not ids", { ...DELETION, moved_method_ids: [1] }],
    ["whose default is not a kit id", { ...DELETION, default_kit_id: 3 }],
    ["without the kit deleted", { ...DELETION, deleted_kit_id: undefined }],
  ])("refuses an answer %s as one it cannot read", async (_topic, body) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, body));

    const err = await caught(client.deleteBrandingKit(ORG_ID, EVENT_KIT_ID));

    expect(err.code).toBe("client.response_unreadable");
  });

  it("names the reasons a kit write is refused as not manageable", () => {
    expectTypeOf<BrandingKitRefusalReason>().toEqualTypeOf<
      | "branding_kit_changed"
      | "default_branding_kit"
      | "branding_kit_name_taken"
      | "branding_kit_limit"
      | "personal_organization"
    >();
  });
});

describe("getMethodBrandingKit", () => {
  it("GETs the method's kit and hands back the kit it wears", async () => {
    const client = makeClient();
    const answer: MethodBrandingKit = { method_id: METHOD_ID, kit_id: null, kit: DEFAULT_KIT };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, answer));

    const methodKit = await client.getMethodBrandingKit(METHOD_ID);

    const req = lastRequest(spy);
    expect(req.method).toBe("GET");
    expect(req.url).toBe(`${BASE_URL}/v1/methods/${METHOD_ID}/branding/kit`);
    expect(methodKit).toStrictEqual(answer);
  });

  it("answers an organization with no kit as no kit worn", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { method_id: METHOD_ID, kit_id: null, kit: null }),
    );

    const methodKit = await client.getMethodBrandingKit(METHOD_ID);

    expect(methodKit.kit).toBeNull();
  });

  it("reads the kit worn as getBrandingKit reads a kit", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, {
        method_id: METHOD_ID,
        kit_id: EVENT_KIT_ID,
        kit: { ...EVENT_KIT, shell: 4 },
      }),
    );

    const methodKit = await client.getMethodBrandingKit(METHOD_ID);

    expect(methodKit.kit).toStrictEqual({ ...EVENT_KIT, shell: null });
  });

  it.each([
    [
      "whose kit is neither an object nor null",
      { method_id: METHOD_ID, kit_id: null, kit: "kit_1" },
    ],
    ["that leaves its kit out", { method_id: METHOD_ID, kit_id: null }],
  ])("refuses an answer %s", async (_topic, body) => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, body));

    const err = await caught(client.getMethodBrandingKit(METHOD_ID));

    expect(err.code).toBe("client.response_unreadable");
  });

  it("refuses a versioned method id before any request", async () => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    await expect(client.getMethodBrandingKit(`${METHOD_ID}@3`)).rejects.toBeInstanceOf(
      RequestArgumentError,
    );
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("setMethodBrandingKit", () => {
  it("PUTs the kit the method names", async () => {
    const client = makeClient();
    const answer = { method_id: METHOD_ID, kit_id: EVENT_KIT_ID, kit: EVENT_KIT };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, answer));

    const methodKit = await client.setMethodBrandingKit(METHOD_ID, EVENT_KIT_ID);

    const req = lastRequest(spy);
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(`${BASE_URL}/v1/methods/${METHOD_ID}/branding/kit`);
    expect(req.body).toEqual({ kit_id: EVENT_KIT_ID });
    expect(methodKit).toStrictEqual(answer);
  });

  it("PUTs null so the app follows the default", async () => {
    const client = makeClient();
    const answer = { method_id: METHOD_ID, kit_id: null, kit: DEFAULT_KIT };
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, answer));

    await client.setMethodBrandingKit(METHOD_ID, null);

    expect(lastRequest(spy).body).toEqual({ kit_id: null });
  });

  it.each([
    ["an empty kit id", ""],
    ["a missing kit id", undefined],
    ["a kit id that is not a string", 7],
  ])("refuses %s before any request", async (_topic, kitId) => {
    const client = makeClient();
    const spy = vi.spyOn(globalThis, "fetch");

    await expect(
      client.setMethodBrandingKit(METHOD_ID, kitId as unknown as string),
    ).rejects.toBeInstanceOf(RequestArgumentError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("hands back the refusal of a kit the organization does not have, naming kit_id", async () => {
    const client = makeClient();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      problemAnswer("request.invalid", 422, { location: { field: "kit_id" } }),
    );

    const err = await caught(client.setMethodBrandingKit(METHOD_ID, "kit_gone"));

    expect(err.problem.location?.field).toBe("kit_id");
  });
});
