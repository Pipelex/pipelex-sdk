/**
 * The design a method's app was last published with — `getMethodAppDesignExport`, `GET
 * /v1/methods/{method_id}/app/design-export`.
 *
 * The bodies are the platform's own `MethodDesignExport` and `DesignExportDocument`, so these tests
 * pin the wire shape the method-app template dresses a project from. The Python twin is
 * `python/tests/unit/test_client_method_app_design_export.py`.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError, RequestArgumentError } from "../src/errors.js";
import { isDesignExport } from "../src/index.js";
import { problemResponse } from "./helpers/problems.js";
import type {
  DesignExport,
  MethodAppDesignExport,
  MethodAppDesignExportAvailable,
  MethodAppDesignExportNotExported,
  UnknownDesignExport,
} from "../src/index.js";

const BASE_URL = "http://localhost:8081";
const METHOD_ID = "mt_3f2c9a";
const APP_ID = "app_7d1e4b";

const DOCUMENT: DesignExport = {
  schema_version: 1,
  brand_name: "Newsroom",
  shell: {
    id: "masthead",
    compose: {
      tag: "div",
      attrs: { "data-app-shell": "masthead" },
      class_name: "flex flex-1 flex-col bg-canvas",
      children: [
        {
          tag: "div",
          attrs: { "data-shell-band": true },
          class_name: "bg-shell-band text-on-shell-band",
          children: [
            { slot: "header" },
            { tag: "h1", attrs: {}, class_name: "shell-display", children: [{ slot: "title" }] },
          ],
        },
        { slot: "content" },
      ],
    },
    run: {
      tag: "div",
      attrs: { "data-app-shell": "masthead" },
      class_name: "flex flex-1 flex-col bg-canvas",
      children: [null, { slot: "content" }],
    },
    composer: {
      tag: "div",
      attrs: { "data-shell-card": true },
      class_name: "rounded-panel style-panel",
      children: [{ slot: "composer" }],
    },
  },
  stylesheet: "html[data-design] { --canvas: #ffffff; }",
  fonts: ["https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;700&display=swap"],
  logos: {
    light: {
      uri: "pipelex-storage://org_1/ws_1/pj_1/design-exports/app_7d1e4b/logo.svg",
      sha256: "6f9d41a64d803298f385e057126dc0ae0876537dfe6c87ea640a5b24f6e5a305",
      content_type: "image/svg+xml",
      width: 200.5,
      height: 48,
    },
    dark: null,
    tile_in_dark: true,
  },
  layouts: {
    composer: {
      root: "form",
      elements: { form: { type: "Composer", props: { headline: "Write" }, children: [] } },
    },
    result: null,
  },
};

const AVAILABLE: MethodAppDesignExportAvailable = {
  method_id: METHOD_ID,
  status: "available",
  app_id: APP_ID,
  method_version: 4,
  published_at: "2026-12-20T09:12:03.000000+00:00",
  design_export: DOCUMENT,
};

const NOTHING = { method_version: null, published_at: null, design_export: null };
const NO_APP: MethodAppDesignExport = {
  method_id: METHOD_ID,
  status: "no_app",
  app_id: null,
  ...NOTHING,
};
const NOT_EXPORTED: MethodAppDesignExport = {
  method_id: METHOD_ID,
  status: "not_exported",
  app_id: APP_ID,
  ...NOTHING,
};

/** Answer the next request with a `200` holding `body`, and read it through the client. */
function readAnswer(body: unknown): Promise<MethodAppDesignExport> {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  return makeClient().getMethodAppDesignExport(METHOD_ID);
}

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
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

describe("getMethodAppDesignExport", () => {
  it.each([
    ["available", AVAILABLE],
    ["no_app", NO_APP],
    ["not_exported", NOT_EXPORTED],
  ])("GETs the export and hands back an answer that is %s", async (_status, body) => {
    const answer = await readAnswer(body);

    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect(url).toBe(`${BASE_URL}/v1/methods/${METHOD_ID}/app/design-export`);
    expect(answer).toStrictEqual(body);
  });

  it("narrows on the status", () => {
    type Arm<S extends MethodAppDesignExport["status"]> = Extract<
      MethodAppDesignExport,
      { status: S }
    >;
    expectTypeOf<Arm<"available">["design_export"]>().toEqualTypeOf<
      DesignExport | UnknownDesignExport
    >();
    expectTypeOf<Arm<"no_app">["app_id"]>().toEqualTypeOf<null>();
    expectTypeOf<Arm<"not_exported">>().toEqualTypeOf<MethodAppDesignExportNotExported>();
  });

  it("reads what a status does not bring as null when the answer leaves it out", async () => {
    expect(await readAnswer({ method_id: METHOD_ID, status: "no_app" })).toStrictEqual(NO_APP);
    expect(
      await readAnswer({ method_id: METHOD_ID, status: "not_exported", app_id: APP_ID }),
    ).toStrictEqual(NOT_EXPORTED);
  });

  it("keeps the members a later platform adds", async () => {
    const body = { ...AVAILABLE, later: 1, design_export: { ...DOCUMENT, motion: { speed: 2 } } };

    expect(await readAnswer(body)).toStrictEqual(body);
  });

  it("hands back a document of another schema version as it was stored", async () => {
    const body = { ...AVAILABLE, design_export: { schema_version: 2, shells: [] } };

    const answer = await readAnswer(body);

    expect(answer).toStrictEqual(body);
    if (answer.status !== "available") expect.fail("expected the answer to be available");
    const document = answer.design_export;
    expect(isDesignExport(document)).toBe(false);
    if (!isDesignExport(document)) {
      expectTypeOf(document).toEqualTypeOf<UnknownDesignExport>();
      // Reading version 1 off a document of another version does not compile.
      // @ts-expect-error -- `shell` is unknown here
      expect(() => document.shell.id).toThrow(TypeError);
    }
  });

  it("narrows a document of schema version 1 to the design it types", async () => {
    const answer = await readAnswer(AVAILABLE);

    if (answer.status !== "available" || !isDesignExport(answer.design_export)) {
      expect.fail("expected a document of schema version 1");
    }
    expectTypeOf(answer.design_export).toEqualTypeOf<DesignExport>();
    expect(answer.design_export.shell.id).toBe("masthead");
  });

  it.each([
    ["status", "whose status it does not know", { ...NO_APP, status: "pending" }],
    ["method_id", "that names no method", { ...NO_APP, method_id: null }],
    ["app_id", "not exported that names no app", { ...NOT_EXPORTED, app_id: null }],
    ["method_version", "available without its version", { ...AVAILABLE, method_version: null }],
    ["published_at", "available without its date", { ...AVAILABLE, published_at: null }],
    ["design_export", "available without its document", { ...AVAILABLE, design_export: null }],
    ["schema_version", "whose document has no version", { ...AVAILABLE, design_export: {} }],
  ])("names `%s` in refusing an answer %s", async (member, _topic, body) => {
    const err = await caught(readAnswer(body));

    expect(err.code).toBe("client.response_unreadable");
    expect(err.message).toContain(`\`${member}\``);
  });

  it.each([
    [403, "auth.forbidden"],
    [404, "pipelex.catalog.not_found"],
  ])("relays a %i %s", async (status, code) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(problemResponse(code, status));

    const err = await caught(makeClient().getMethodAppDesignExport(METHOD_ID));

    expect([err.status, err.code]).toEqual([status, code]);
  });

  it("refuses a versioned method id before any request", async () => {
    const spy = vi.spyOn(globalThis, "fetch");

    await expect(makeClient().getMethodAppDesignExport(`${METHOD_ID}@3`)).rejects.toBeInstanceOf(
      RequestArgumentError,
    );
    expect(spy).not.toHaveBeenCalled();
  });
});
