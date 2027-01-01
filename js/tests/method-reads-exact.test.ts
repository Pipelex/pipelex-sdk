/**
 * A method's `input_data` and `pipe_output` keep an integer past `Number.MAX_SAFE_INTEGER` exact
 * on every route that answers a method, read as a `bigint` holding its digits, and a draft's
 * inputs read back go to `writeDraft` and `createMethod` digit for digit.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PipelexApiClient } from "../src/client.js";
import { stringifyExactJson } from "../src/exact-json.js";
import type { MethodData } from "../src/product-models.js";
import { ownMethod } from "./helpers/method-reads.js";

const METHOD_ID = "mt_receipts01";
const TOKEN = "2026-10-08T09:00:00.123456+00:00";
const DIGEST = `sha256:${"5f".repeat(32)}`;
const FILES = { "main.mthds": 'domain = "receipts"\n' };

/** Form inputs holding integers past the safe range beside an ordinary integer and a float. */
const BIG_INPUTS_TEXT =
  '{"total":3,"n":12345678901234567891,"nested":{"list":[-98765432109876543210]},"rate":3.5}';

/** A legacy output spec holding an integer past the safe range. */
const BIG_OUTPUT_TEXT = '{"number":12345678901234567891}';

/** The members of a version's summary as the platform serializes them. */
const VERSION_MEMBERS =
  `"version":3,"tree_digest":"${DIGEST}","crate_fingerprint":null,"runner_version":"0.80.0",` +
  '"description":null,"published_at":"2026-10-08T09:00:00+00:00","published_by":"user_1"';

/** The members of a method as the platform serializes them. */
const METHOD_MEMBERS =
  `"method_id":"${METHOD_ID}","org_id":"org_1","created_by_user_id":"user_1","name":"Receipts",` +
  `"input_data":${BIG_INPUTS_TEXT},"pipe_output":${BIG_OUTPUT_TEXT},` +
  `"created_at":"2026-10-01T09:00:00+00:00","updated_at":"${TOKEN}","draft_digest":"${DIGEST}",` +
  `"latest_version":3,"latest_published":{${VERSION_MEMBERS}}`;

const METHOD_TEXT = `{${METHOD_MEMBERS}}`;
const METHOD_DETAIL_TEXT = `{${METHOD_MEMBERS},"files":[]}`;

function makeClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: "http://localhost:8081", apiKey: "test-token" });
}

/** Mock `fetch` with one JSON answer per call, each the text given, as the server spelled it. */
function mockAnswers(...bodies: string[]) {
  const spy = vi.spyOn(globalThis, "fetch");
  for (const body of bodies) {
    spy.mockResolvedValueOnce(
      new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }),
    );
  }
  return spy;
}

/** The body of the fetch call at `index`, as the text the client sent. */
function sentBody(spy: ReturnType<typeof mockAnswers>, index: number): string {
  return String(spy.mock.calls[index]?.[1]?.body);
}

async function publish(client: PipelexApiClient): Promise<MethodData> {
  return (await client.publishMethod(METHOD_ID, { expected_draft_updated_at: TOKEN })).method;
}

async function copy(client: PipelexApiClient): Promise<MethodData> {
  const result = await client.copyMethod(METHOD_ID, { destination_org_id: "org_2" });
  if (result.outcome !== "copied") throw new Error(`expected a copy, got ${result.outcome}`);
  return result.method;
}

async function addFile(client: PipelexApiClient): Promise<MethodData> {
  const input = { file_id: "file_logo01", path: "assets/logo.png" };
  return (await client.copyFileIntoDraft(METHOD_ID, input)).method;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a method's input_data and pipe_output", () => {
  const reads: Array<[string, string, (client: PipelexApiClient) => Promise<MethodData>]> = [
    [
      "getMethod",
      METHOD_DETAIL_TEXT,
      async (client) => ownMethod(await client.getMethod(METHOD_ID)),
    ],
    [
      "createMethod",
      METHOD_TEXT,
      (client) => client.createMethod({ name: "Receipts", files: FILES }),
    ],
    ["writeDraft", METHOD_TEXT, (client) => client.writeDraft(METHOD_ID, { files: FILES })],
    ["renameMethod", METHOD_TEXT, (client) => client.renameMethod(METHOD_ID, { name: "Receipts" })],
    ["setMethodLayoutsOff", METHOD_TEXT, (client) => client.setMethodLayoutsOff(METHOD_ID, [])],
    [
      "publishMethod, published",
      `{"outcome":"published","version":{${VERSION_MEMBERS}},"method":${METHOD_TEXT}}`,
      publish,
    ],
    [
      "publishMethod, refused",
      '{"outcome":"refused","reason":"invalid","message":"no","validation":{"is_valid":false},' +
        `"method":${METHOD_TEXT}}`,
      publish,
    ],
    [
      "copyMethod",
      `{"outcome":"copied","method":${METHOD_TEXT},"examples_copied":0,"stored_files_copied":0}`,
      copy,
    ],
    [
      "copyFileIntoDraft",
      `{"blob":"copied","file":{"path":"assets/logo.png","sha256":"${"5f".repeat(32)}","size":3},` +
        `"method":${METHOD_TEXT}}`,
      addFile,
    ],
  ];

  it.each(reads)("are read exactly by %s", async (_name, answer, read) => {
    mockAnswers(answer);

    const method = await read(makeClient());

    expect(method.input_data?.n).toBe(12345678901234567891n);
    expect(method.input_data?.total).toBe(3);
    expect(stringifyExactJson(method.input_data)).toBe(BIG_INPUTS_TEXT);
    expect(stringifyExactJson(method.pipe_output)).toBe(BIG_OUTPUT_TEXT);
  });

  it("are read exactly by getMethodVersion, should a version's answer carry them", async () => {
    mockAnswers(
      `{${VERSION_MEMBERS},"method_id":"${METHOD_ID}","files":[],"input_data":${BIG_INPUTS_TEXT}}`,
    );

    const version = await makeClient().getMethodVersion(METHOD_ID, 3);

    expect(stringifyExactJson((version as unknown as MethodData).input_data)).toBe(BIG_INPUTS_TEXT);
  });

  it("go back through writeDraft digit for digit, as getMethod read them", async () => {
    const spy = mockAnswers(METHOD_DETAIL_TEXT, METHOD_TEXT);
    const client = makeClient();

    const method = ownMethod(await client.getMethod(METHOD_ID));
    await client.writeDraft(METHOD_ID, {
      files: FILES,
      input_data: method.input_data,
      expected_updated_at: method.updated_at,
    });

    expect(sentBody(spy, 1)).toContain(`"input_data":${BIG_INPUTS_TEXT}`);
  });

  it("go to createMethod digit for digit, as getMethod read them", async () => {
    const spy = mockAnswers(METHOD_DETAIL_TEXT, METHOD_TEXT);
    const client = makeClient();

    const method = ownMethod(await client.getMethod(METHOD_ID));
    await client.createMethod({ name: "Copy", files: FILES, input_data: method.input_data });

    expect(sentBody(spy, 1)).toContain(`"input_data":${BIG_INPUTS_TEXT}`);
  });
});
