/**
 * The workspace a caller names, `workspace_id`: on an upload, through `requestUploadGrant`,
 * `uploadFile` and `prepareInputs`, and on a run, through `start`, `execute` and
 * `startAndWaitForResult` with its blocking fallback. Each sends it when given and leaves it out of
 * the body when not, refuses a value that names no workspace before anything is sent, and never
 * counts it as something to run. The Python SDK holds the same requests to the same tests in
 * `tests/unit/test_workspace_id.py`.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { PipelexApiClient } from "../src/client.js";
import {
  ApiResponseError,
  InputPreparationError,
  RequestArgumentError,
  TestFileRefusedError,
  UnsupportedUploadCapabilityError,
  UploadAuthenticationError,
} from "../src/errors.js";
import type {
  PipelexStartOptions,
  UploadFileOptions,
  UploadGrantInput,
  UploadKindOptions,
} from "../src/index.js";
import { asBareRunner } from "./helpers/bare-runner.js";
import { problemResponse } from "./helpers/problems.js";

const BASE_URL = "http://localhost:8081";
const WORKSPACE_ID = "ws_0199a1b2";
const RUN_ID = "84bbc909-cde4-4b99-a9ad-d09d3b1241a5";
const FILES = { "main.mthds": 'domain = "demo"' };
const METHOD_REF = "github.com/Pipelex/methods/documents@v0.1.0";

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-token" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Answer each route of the API, and return the spy whose calls `bodiesSentTo` reads. */
function serve(answers: Record<string, () => Response>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    const answer = answers[path];
    if (answer === undefined) throw new Error(`no answer for ${path}`);
    return answer();
  });
}

/** The JSON bodies sent to one route, in order. */
function bodiesSentTo(
  spy: { mock: { calls: unknown[][] } },
  path: string,
): Record<string, unknown>[] {
  return spy.mock.calls
    .filter((call) => new URL(String(call[0])).pathname === path)
    .map((call) => JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>);
}

async function failureOf(call: () => Promise<unknown>): Promise<unknown> {
  return call().then(
    () => expect.fail("expected the call to throw"),
    (thrown: unknown) => thrown,
  );
}

const stored = () => jsonResponse(200, { uri: "pipelex-storage://org_1/stored.png", stored: true });
const version = (implementation: string) => () =>
  jsonResponse(200, { protocol_version: "0.6.0", implementation });
const acknowledged = () =>
  jsonResponse(202, { pipeline_run_id: RUN_ID, created_at: "t0", state: "STARTED" });
const executed = () =>
  jsonResponse(200, {
    pipeline_run_id: RUN_ID,
    created_at: "t0",
    state: "COMPLETED",
    main_stuff_name: "result",
    pipe_output: {
      working_memory: {
        root: { result: { concept: "native.Text", content: { text: "hello" } } },
        aliases: { main_stuff: "result" },
      },
      pipeline_run_id: RUN_ID,
    },
  });
const pipeIo = () =>
  jsonResponse(200, {
    is_valid: true,
    pipe_ref: "demo.main",
    pipe_io_contracts: {},
    input_form: {
      "demo.main": {
        fields: [
          { name: "photo", kind: "image", required: true, presence: "plain", gating: true },
          { name: "scan", kind: "document", required: true, presence: "plain", gating: true },
        ],
      },
    },
    output_form: {},
    default_pipe_ref: "demo.main",
    pending_signatures: [],
    is_runnable: true,
  });

/** Values that name no workspace, each with the reason its refusal gives. */
const REFUSED: [topic: string, value: unknown, reason: string][] = [
  ["a number", 12, "not_a_string"],
  ["an object", { id: WORKSPACE_ID }, "not_a_string"],
  ["an empty string", "", "empty"],
];

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("an upload's workspace_id", () => {
  it("is an optional string on every surface that takes it", () => {
    expectTypeOf<UploadGrantInput["workspace_id"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<UploadKindOptions["workspace_id"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<UploadFileOptions["workspace_id"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<PipelexStartOptions["workspace_id"]>().toEqualTypeOf<string | null | undefined>();
  });

  it("requestUploadGrant sends it as given, and nothing when it is not", async () => {
    const spy = serve({ "/v1/upload/grant": stored });
    const client = makeClient();

    await client.requestUploadGrant({ filename: "a.png", size: 3, workspace_id: WORKSPACE_ID });
    await client.requestUploadGrant({ filename: "a.png", size: 3 });

    expect(bodiesSentTo(spy, "/v1/upload/grant")).toEqual([
      { filename: "a.png", size: 3, workspace_id: WORKSPACE_ID },
      { filename: "a.png", size: 3 },
    ]);
  });

  it("uploadFile sends it, and nothing when it is absent or null", async () => {
    const spy = serve({ "/v1/upload/grant": stored });
    const client = makeClient();
    const asset = new Uint8Array([1, 2, 3]);

    await client.uploadFile(asset, { filename: "a.png", workspace_id: WORKSPACE_ID });
    await client.uploadFile(asset, { filename: "a.png" });
    await client.uploadFile(asset, {
      filename: "a.png",
      workspace_id: null as unknown as undefined,
    });

    const [named, absent, nulled] = bodiesSentTo(spy, "/v1/upload/grant");
    expect(named).toMatchObject({ filename: "a.png", workspace_id: WORKSPACE_ID });
    expect(named).not.toHaveProperty("kind");
    expect(absent).not.toHaveProperty("workspace_id");
    expect(nulled).not.toHaveProperty("workspace_id");
  });

  it("prepareInputs sends it with every file it uploads, and never to the pipe I/O route", async () => {
    const spy = serve({ "/v1/pipe-io": pipeIo, "/v1/upload/grant": stored });
    const inputs = { photo: new Uint8Array([1]), scan: "data:application/pdf;base64,JVBERg==" };

    await makeClient().prepareInputs({
      method_id: "mt_abc",
      inputs,
      upload: { workspace_id: WORKSPACE_ID },
    });
    await makeClient().prepareInputs({ method_id: "mt_abc", inputs });

    const sent = bodiesSentTo(spy, "/v1/upload/grant");
    expect(sent.map((body) => body["workspace_id"])).toEqual([
      WORKSPACE_ID,
      WORKSPACE_ID,
      undefined,
      undefined,
    ]);
    expect(sent[2]).not.toHaveProperty("workspace_id");
    for (const body of bodiesSentTo(spy, "/v1/pipe-io")) {
      expect(body).not.toHaveProperty("workspace_id");
      expect(body).not.toHaveProperty("upload");
    }
  });

  it.each(REFUSED)("refuses %s before anything is sent", async (_topic, value, reason) => {
    const spy = serve({});
    const workspace_id = value as string;

    const fromUpload = await failureOf(() =>
      makeClient().uploadFile("/no/such/file.png", { workspace_id }),
    );
    const fromPreparation = await failureOf(() =>
      makeClient().prepareInputs({ method_id: "mt_abc", inputs: {}, upload: { workspace_id } }),
    );

    expect(fromUpload).toBeInstanceOf(InputPreparationError);
    expect((fromUpload as InputPreparationError).problem.params).toEqual({
      argument: "workspace_id",
      reason,
    });
    expect(fromPreparation).toBeInstanceOf(InputPreparationError);
    expect((fromPreparation as InputPreparationError).problem.params).toEqual({
      argument: "upload.workspace_id",
      reason,
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    [404, "pipelex.org.not_found"],
    [403, "auth.forbidden"],
  ])("reads a %i %s as the workspace refused, and says so", async (status, code) => {
    serve({
      "/v1/upload/grant": () =>
        problemResponse(code, status, { detail: "You are not a member of this workspace." }),
    });

    const error = await failureOf(() =>
      makeClient().uploadFile(new Uint8Array([1]), {
        filename: "a.png",
        workspace_id: WORKSPACE_ID,
      }),
    );

    expect(error).toBeInstanceOf(UploadAuthenticationError);
    const refused = error as UploadAuthenticationError;
    expect(refused.message).toBe(
      `Upload of "a.png" to the workspace "${WORKSPACE_ID}" was refused (${status}): ` +
        "You are not a member of this workspace.",
    );
    expect([refused.status, refused.code, refused.filename]).toEqual([status, code, "a.png"]);
  });

  it("keeps the other refusals' reading for an upload naming a workspace", async () => {
    const answers = [
      () => problemResponse("request.not_found", 404),
      () => jsonResponse(403, { message: "Forbidden" }),
      () => problemResponse("auth.forbidden", 403),
    ];
    serve({ "/v1/upload/grant": () => answers.shift()!() });
    const client = makeClient();
    const upload = (options: UploadFileOptions) =>
      failureOf(() => client.uploadFile(new Uint8Array([1]), { filename: "a.png", ...options }));

    const noRoute = await upload({ workspace_id: WORKSPACE_ID });
    const credential = await upload({ workspace_id: WORKSPACE_ID });
    const testFile = await upload({
      workspace_id: WORKSPACE_ID,
      kind: "test",
      method_id: "mt_abc",
    });

    expect(noRoute).toBeInstanceOf(UnsupportedUploadCapabilityError);
    expect(credential).toBeInstanceOf(UploadAuthenticationError);
    expect((credential as Error).message).toContain("Check the configured Pipelex API key");
    expect(testFile).toBeInstanceOf(TestFileRefusedError);
    expect((testFile as Error).message).toContain(`to the workspace "${WORKSPACE_ID}" was refused`);
  });
});

describe("a run's workspace_id", () => {
  it.each([
    ["the method's tree", { files: FILES }],
    ["a published address", { method_ref: METHOD_REF }],
    ["a bundle riding extra", { extra: { mthds_contents: ["bundle"] } }],
  ])("start sends it beside %s, and nothing when it is not given", async (_topic, source) => {
    const spy = serve({ "/v1/start": acknowledged });

    await makeClient().start({ ...source, workspace_id: WORKSPACE_ID });
    await makeClient().start(source);
    await makeClient().start({ ...source, workspace_id: null });

    const [named, absent, nulled] = bodiesSentTo(spy, "/v1/start");
    expect(named).toEqual({ ...absent, workspace_id: WORKSPACE_ID });
    expect(absent).not.toHaveProperty("workspace_id");
    expect(nulled).toEqual(absent);
  });

  it("start sends it beside a saved method, whose workspace the platform holds it to", async () => {
    const spy = serve({ "/v1/start": acknowledged });

    await makeClient().start({ method_id: "mt_abc", workspace_id: WORKSPACE_ID });

    expect(bodiesSentTo(spy, "/v1/start")).toEqual([
      { method_id: "mt_abc", workspace_id: WORKSPACE_ID },
    ]);
  });

  it("execute sends it, and nothing when it is absent or null", async () => {
    const spy = serve({ "/v1/execute": executed });
    const client = asBareRunner(makeClient());

    await client.execute({ files: FILES, workspace_id: WORKSPACE_ID });
    await client.execute({ files: FILES });
    await client.execute({ files: FILES, workspace_id: null });

    const [named, absent, nulled] = bodiesSentTo(spy, "/v1/execute");
    expect(named).toEqual({ ...absent, workspace_id: WORKSPACE_ID });
    expect(absent).not.toHaveProperty("workspace_id");
    expect(nulled).toEqual(absent);
  });

  it("startAndWaitForResult sends it on the durable start", async () => {
    const spy = serve({
      "/v1/version": version("pipelex-hosted"),
      "/v1/start": () => problemResponse("request.invalid", 422),
    });
    const options = { method_ref: METHOD_REF, workspace_id: WORKSPACE_ID };

    const refused = await failureOf(() => makeClient().startAndWaitForResult(options));

    expect(refused).toBeInstanceOf(ApiResponseError);
    expect(bodiesSentTo(spy, "/v1/start")).toEqual([options]);
  });

  it("startAndWaitForResult sends it on the blocking execute too", async () => {
    const spy = serve({ "/v1/version": version("pipelex-api"), "/v1/execute": executed });
    const options = { method_ref: METHOD_REF, workspace_id: WORKSPACE_ID };

    await makeClient().startAndWaitForResult(options);

    expect(bodiesSentTo(spy, "/v1/execute")).toEqual([options]);
  });

  it.each(REFUSED)("refuses %s before anything is sent", async (_topic, value, reason) => {
    const spy = serve({});

    const options = { files: FILES, workspace_id: value as string };
    const refusals = [
      await failureOf(() => makeClient().start(options)),
      await failureOf(() => makeClient().execute(options)),
      await failureOf(() => makeClient().startAndWaitForResult(options)),
    ];

    for (const error of refusals) {
      expect(error).toBeInstanceOf(RequestArgumentError);
      expect((error as Error).message).toContain("() takes workspace_id as a workspace's id");
      expect((error as RequestArgumentError).problem.params).toEqual({
        argument: "workspace_id",
        reason,
      });
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("is nothing to run on its own, and is refused inside extra", async () => {
    const spy = serve({});

    const alone = await failureOf(() => makeClient().start({ workspace_id: WORKSPACE_ID }));
    const waited = await failureOf(() =>
      makeClient().startAndWaitForResult({ workspace_id: WORKSPACE_ID }),
    );
    const smuggled = await failureOf(() =>
      makeClient().start({ files: FILES, extra: { workspace_id: WORKSPACE_ID } }),
    );

    for (const error of [alone, waited]) {
      expect((error as RequestArgumentError).problem.params).toEqual({
        argument: "pipe_code",
        reason: "nothing_to_run",
      });
    }
    expect((smuggled as Error).message).toContain("reserved request args [workspace_id]");
    expect(spy).not.toHaveBeenCalled();
  });
});
