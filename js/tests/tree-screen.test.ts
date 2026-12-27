/**
 * What the client keeps home of a method's tree: a file that looks like a secret is never sent, by
 * any call that sends a `directory`, `contents` or `tree`, inline, by hash or on a retry, and the
 * caller is given its tree path and why, on the answer or on the error. A bundle or the root
 * manifest that looks like a secret refuses the call before anything of the tree is sent. Against a fetch that
 * plays the API and its storage.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { listMethodTree } from "mthds";
import type { MethodTreeSource } from "mthds/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PipelexApiClient } from "../src/client.js";
import { ApiResponseError, RequestArgumentError, SecretFileRefusedError } from "../src/errors.js";
import { contentsTreeSource, treeDigestOf } from "../src/method-trees.js";
import { screenTree, withheldFilesOf } from "../src/tree-screen.js";
import { fake } from "./helpers/fake-secrets.js";
import { problemDocument } from "./helpers/problems.js";

const BASE_URL = "http://localhost:8081";
const STORAGE = "https://app-bucket.s3.amazonaws.com";
const MAIN = 'domain = "receipts"\nmain_pipe = "review_receipt"\n';

/** The method: its bundle, a file it reads, and two that look like secrets, by name and by text. */
const METHOD: Record<string, string> = {
  "credentials.json": '{"password": "held-by-credentials-json"}',
  "main.mthds": MAIN,
  "notes/setup.txt": `Paste this when asked:\n${fake.pem}`,
  "notice.html": "<p>{{ notice }}</p>",
};
const SENT = ["main.mthds", "notice.html"];
const WITHHELD = [
  { path: "credentials.json", reason: "it is named like a credentials file" },
  { path: "notes/setup.txt", reason: "it holds a private key block (PEM)" },
];

const SIGNATURE = {
  is_valid: true,
  pipe_ref: "receipts.review_receipt",
  input_form: { "receipts.review_receipt": { fields: [] } },
};
const EXECUTE_ANSWER = {
  pipeline_run_id: "run-1",
  created_at: "t0",
  state: "COMPLETED",
  main_stuff_name: "result",
  pipe_output: {
    working_memory: {
      root: { result: { concept: "native.Text", content: { text: "ok" } } },
      aliases: { main_stuff: "result" },
    },
    pipeline_run_id: "run-1",
  },
};
const ANSWERS: Record<string, [number, unknown]> = {
  "/v1/execute": [200, EXECUTE_ANSWER],
  "/v1/start": [202, { pipeline_run_id: "run-1", state: "STARTED", created_at: "t0" }],
  "/v1/validate": [200, { is_valid: true, pending_signatures: [], is_runnable: true }],
  "/v1/resolve": [200, { is_valid: true, files: {} }],
  "/v1/codegen": [200, { is_valid: true, files: {} }],
  "/v1/pipe-io": [200, SIGNATURE],
  "/v1/methods": [201, { method_id: "mt_1", name: "Receipts" }],
  "/v1/methods/mt_1/draft": [200, { method_id: "mt_1", name: "Receipts" }],
};
const NO_PIPE_SELECTED = problemDocument("request.pipe_not_found", 422);
const NO_START: Record<string, [number, unknown]> = { "/v1/start": [404, { detail: "Not Found" }] };

interface Sent {
  readonly path: string;
  readonly text: string;
}

/**
 * Play the API, `answers` overriding its routes and, under `STORAGE`, its storage's, and record every
 * byte that left. `onRequest` sees each request's path before it is answered.
 */
function playApi(
  answers: Record<string, [number, unknown]> = {},
  onRequest?: (path: string) => void,
): Sent[] {
  const sent: Sent[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      const path = url.startsWith(BASE_URL) ? new URL(url).pathname : url;
      const body = init.body;
      const text =
        typeof body === "string"
          ? body
          : body == null
            ? ""
            : new TextDecoder("latin1").decode(await new Response(body).arrayBuffer());
      sent.push({ path, text });
      onRequest?.(path);
      if (!url.startsWith(BASE_URL)) {
        return new Response(null, { status: answers[STORAGE]?.[0] ?? 200 });
      }
      if (path === "/v1/version") {
        return Response.json({ protocol_version: "1", runner_version: "0.90.0", blob_store: true });
      }
      if (path === "/v1/blobs/missing") {
        const { blobs } = JSON.parse(text) as { blobs: { sha256: string }[] };
        const missing = blobs.map((blob) => ({
          ...blob,
          upload: { method: "PUT", url: `${STORAGE}/blobs/${blob.sha256}`, headers: {} },
        }));
        return Response.json({ missing });
      }
      const [status, answer] = answers[path] ?? ANSWERS[path] ?? [404, { detail: "Not Found" }];
      return Response.json(answer, { status });
    },
  );
  return sent;
}

/** The body of the last request on `path`. */
function bodySent(sent: readonly Sent[], path: string): Record<string, unknown> {
  const text = sent.filter((request) => request.path === path).at(-1)!.text;
  return JSON.parse(text) as Record<string, unknown>;
}

/** Nothing that left holds a secret of `METHOD`, or the hash of a file holding one. */
function expectNoSecretSent(sent: readonly Sent[]): void {
  const hidden = [
    "held-by-credentials-json",
    "PRIVATE KEY",
    ...WITHHELD.map(({ path }) => createHash("sha256").update(METHOD[path]!).digest("hex")),
  ];
  for (const { text } of sent) {
    for (const secret of hidden) expect(text).not.toContain(secret);
  }
}

function newClient(): PipelexApiClient {
  return new PipelexApiClient({ baseUrl: BASE_URL, apiKey: "test-key" });
}

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tree-screen-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function write(files: Record<string, string>): string {
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, ...path.split("/"));
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
  return root;
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

type TreeForm =
  { tree: MethodTreeSource } | { contents: Record<string, string> } | { directory: string };

interface TreeCall {
  readonly name: string;
  /** The route the call sends the tree on. */
  readonly path: string;
  readonly send: (client: PipelexApiClient, form: TreeForm) => Promise<object>;
  /** Answers the call needs beyond the default ones. */
  readonly answers?: Record<string, [number, unknown]>;
}

/** Every call that sends a method's tree. */
const CALLS: TreeCall[] = [
  { name: "validate", path: "/v1/validate", send: (c, form) => c.validate(form) },
  { name: "execute", path: "/v1/execute", send: (c, form) => c.execute(form) },
  { name: "start", path: "/v1/start", send: (c, form) => c.start(form) },
  {
    name: "startAndWaitForResult",
    path: "/v1/execute",
    send: (c, form) => c.startAndWaitForResult(form),
    answers: NO_START,
  },
  { name: "resolve", path: "/v1/resolve", send: (c, form) => c.resolve(form) },
  {
    name: "codegen",
    path: "/v1/codegen",
    send: (c, form) => c.codegen({ ...form, kind: "types", target: "ts-zod" }),
  },
  { name: "pipeIo", path: "/v1/pipe-io", send: (c, form) => c.pipeIo(form) },
  {
    name: "prepareInputs",
    path: "/v1/pipe-io",
    send: (c, form) => c.prepareInputs({ ...form, inputs: {} }),
  },
  {
    name: "createMethod",
    path: "/v1/methods",
    send: (c, form) => c.createMethod({ name: "Receipts", ...form }),
  },
  {
    name: "writeDraft",
    path: "/v1/methods/mt_1/draft",
    send: (c, form) => c.writeDraft("mt_1", form),
  },
];

describe("a tree holding files that look like secrets", () => {
  it.each(CALLS)(
    "is sent without them by $name, which names them",
    async ({ path, send, answers }) => {
      const sent = playApi(answers);

      const answer = await send(newClient(), { tree: await listMethodTree(write(METHOD)) });

      expect(Object.keys(bodySent(sent, path).files as object)).toEqual(SENT);
      expectNoSecretSent(sent);
      expect(answer).toMatchObject({ withheldFiles: WITHHELD });
    },
  );

  it.each([
    { name: "directory", form: (): TreeForm => ({ directory: write(METHOD) }) },
    { name: "contents", form: (): TreeForm => ({ contents: METHOD }) },
  ])("is sent without them given as $name", async ({ form }) => {
    const sent = playApi();

    const verdict = await newClient().validate(form());

    expect(Object.keys(bodySent(sent, "/v1/validate").files as object)).toEqual(SENT);
    expectNoSecretSent(sent);
    expect(withheldFilesOf(verdict)).toEqual(WITHHELD);
  });

  it("names, uploads and digests only the files kept when it travels by hash", async () => {
    const sent = playApi();
    const kept = { "main.mthds": MAIN, "data.csv": "x".repeat(300 * 1024) };
    const tree = await listMethodTree(write({ ...METHOD, ...kept }));

    const verdict = await newClient().validate({ tree });

    const names = ["data.csv", ...SENT];
    const listed = tree.files.filter((file) => names.includes(file.path));
    const asked = bodySent(sent, "/v1/blobs/missing") as { digest: string; blobs: unknown[] };
    expect(asked.digest).toBe(await treeDigestOf(listed));
    expect(asked.digest).not.toBe(tree.digest);
    expect(asked.blobs).toHaveLength(names.length);
    expect(sent.filter((request) => request.path.startsWith(STORAGE))).toHaveLength(names.length);
    expect(Object.keys(bodySent(sent, "/v1/validate").files as object)).toEqual(names);
    expectNoSecretSent(sent);
    expect(withheldFilesOf(verdict)).toEqual(WITHHELD);
  });

  it("names them on the error a call throws, since a missing file may be why it failed", async () => {
    playApi({ "/v1/start": [422, { type: "about:blank", detail: "notes/setup.txt is missing" }] });

    const err: unknown = await newClient()
      .start({ contents: METHOD })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(ApiResponseError);
    expect(withheldFilesOf(err)).toEqual(WITHHELD);
  });

  it("names them when the inputs cannot be prepared for want of one", async () => {
    playApi({ "/v1/pipe-io": [200, { is_valid: false, errors: [], message: "not loaded" }] });

    const err: unknown = await newClient()
      .prepareInputs({ contents: METHOD, inputs: {} })
      .catch((thrown: unknown) => thrown);

    expect((err as Error).name).toBe("MethodLoadError");
    expect(withheldFilesOf(err)).toEqual(WITHHELD);
  });

  it("names them when no pipe of the method can be selected", async () => {
    playApi({ "/v1/pipe-io": [422, NO_PIPE_SELECTED] });

    const err: unknown = await newClient()
      .prepareInputs({ contents: METHOD, inputs: {} })
      .catch((thrown: unknown) => thrown);

    expect((err as Error).name).toBe("InputPreparationError");
    expect(withheldFilesOf(err)).toEqual(WITHHELD);
  });

  it("names them to a waiting caller whose tree could not be uploaded", async () => {
    playApi({ [STORAGE]: [403, null] });
    const contents = { ...METHOD, "data.csv": "a,b\n".repeat(100_000) };

    const err: unknown = await newClient()
      .startAndWaitForResult({ contents })
      .catch((thrown: unknown) => thrown);

    expect((err as Error).name).toBe("MethodFileTransferError");
    expect(withheldFilesOf(err)).toEqual(WITHHELD);
  });

  it("names none an API's answer claims, the list being the client's own", async () => {
    const claimed = [{ path: "ghost.pem", reason: "the API says so" }];
    playApi({
      "/v1/validate": [
        200,
        { is_valid: true, pending_signatures: [], is_runnable: true, withheldFiles: claimed },
      ],
    });

    const verdict = await newClient().validate({ contents: { "main.mthds": MAIN } });

    expect(verdict).not.toHaveProperty("withheldFiles");
    expect(withheldFilesOf(verdict)).toEqual([]);
  });

  it("names them on the acknowledgement a waiting caller is given, before the run ends", async () => {
    playApi({
      "/v1/runs/run-1/status": [200, { pipeline_run_id: "run-1", status: "FAILED" }],
      "/v1/runs/run-1/results": [409, { type: "about:blank", detail: "the run failed" }],
    });
    let acknowledged: unknown;

    const err: unknown = await newClient()
      .startAndWaitForResult({ contents: METHOD }, { onStarted: (ack) => (acknowledged = ack) })
      .catch((thrown: unknown) => thrown);

    expect(withheldFilesOf(acknowledged)).toEqual(WITHHELD);
    expect(err).toBeInstanceOf(Error);
    expect(withheldFilesOf(err)).toEqual(WITHHELD);
  });
});

describe("a tree a call cannot do without a file of", () => {
  it.each([
    { what: "a bundle", path: "steps/score.mthds" },
    { what: "the root manifest", path: "METHODS.toml" },
  ])("is refused when $what looks like a secret, naming it, and not sent", async ({ path }) => {
    const sent = playApi();
    const tree = await listMethodTree(write({ ...METHOD, [path]: `# ${fake.anthropic}\n` }));

    const err = await newClient()
      .validate({ tree })
      .catch((thrown: unknown) => thrown as SecretFileRefusedError);

    expect(err).toBeInstanceOf(SecretFileRefusedError);
    expect(err).toBeInstanceOf(RequestArgumentError);
    const refusal = err as SecretFileRefusedError;
    expect(refusal.message).toContain(`'${path}' (it holds an Anthropic API key)`);
    expect(refusal.message).toContain("The request was not sent.");
    expect(refusal.message).not.toContain(fake.anthropic);
    expect(refusal.problem.params).toEqual({ argument: "tree", reason: "holds_a_secret" });
    // The file that refuses the tree leads, and the ones that would have been left out follow.
    expect(refusal.files).toEqual([{ path, reason: "it holds an Anthropic API key" }, ...WITHHELD]);
    expect(sent).toEqual([]);
  });

  it("is refused when every file of it looks like a secret", async () => {
    const sent = playApi();

    const err: unknown = await newClient()
      .createMethod({ name: "Keys", contents: { "credentials.json": "{}" } })
      .catch((thrown: unknown) => thrown);

    expect(err).toBeInstanceOf(SecretFileRefusedError);
    expect((err as Error).message).toContain("every file of the method's tree looks like a secret");
    expect((err as Error).message).toContain("The method was not saved.");
    expect(sent).toEqual([]);
  });

  it("leaves out a METHODS.toml below the root, which no validation reads", async () => {
    playApi();

    const verdict = await newClient().validate({
      contents: { "main.mthds": MAIN, "vendored/METHODS.toml": `# ${fake.anthropic}\n` },
    });

    expect(withheldFilesOf(verdict).map((file) => file.path)).toEqual(["vendored/METHODS.toml"]);
  });
});

describe("what the screen leaves alone", () => {
  it("adds nothing to the answer of a tree sent whole, and keeps its digest", async () => {
    playApi();
    const tree = await listMethodTree(write({ "main.mthds": MAIN }));

    const verdict = await newClient().validate({ tree });
    const screened = await screenTree(tree);

    expect(verdict).not.toHaveProperty("withheldFiles");
    expect(withheldFilesOf(verdict)).toEqual([]);
    expect(screened).toMatchObject({ refused: false, tree: { digest: tree.digest }, withheld: [] });
  });

  it.each(["contents", "tree"] as const)(
    "sends the bytes it searched when a buffer of the %s given is written over",
    async (form) => {
      const notes = new TextEncoder().encode("x".repeat(fake.pem.length));
      const contents = { "main.mthds": new TextEncoder().encode(MAIN), "notes.txt": notes };
      const listed = await listMethodTree(
        write({ "main.mthds": MAIN, "notes.txt": decode(notes) }),
      );
      const tree: MethodTreeSource = {
        files: listed.files,
        digest: listed.digest,
        readFile: async (path) => contents[path as keyof typeof contents],
      };
      const sent = playApi({}, (path) => {
        if (path === "/v1/version") notes.set(new TextEncoder().encode(fake.pem));
      });

      await newClient().validate(form === "tree" ? { tree } : { contents });

      expect(decode(notes)).toBe(fake.pem);
      expect(bodySent(sent, "/v1/validate").files).toEqual({
        "main.mthds": MAIN,
        "notes.txt": "x".repeat(fake.pem.length),
      });
    },
  );

  it("lists the contents it was given, whatever becomes of their buffers", async () => {
    const buffer = new TextEncoder().encode("first");
    const listing = contentsTreeSource({ "notes.txt": buffer }, "validate", {
      unsent: "nothing was sent",
    });
    buffer.set(new TextEncoder().encode("after"));

    const tree = await listing;

    expect(decode(await tree.readFile("notes.txt"))).toBe("first");
    expect(tree.files[0]!.sha256).toBe(createHash("sha256").update("first").digest("hex"));
  });

  it("sends a files map as given, each entry being one its caller wrote", async () => {
    const sent = playApi();

    const verdict = await newClient().validate({ files: METHOD });

    expect(bodySent(sent, "/v1/validate").files).toEqual(METHOD);
    expect(verdict).not.toHaveProperty("withheldFiles");
  });

  it("reads each file once, and a tree it already screened not at all", async () => {
    playApi();
    const listed = await listMethodTree(write(METHOD));
    const reads: string[] = [];
    const tree: MethodTreeSource = {
      files: listed.files,
      digest: listed.digest,
      readFile: (path) => {
        reads.push(path);
        return listed.readFile(path);
      },
    };

    const screened = await screenTree(tree);
    if (screened.refused) throw new Error("the tree was refused");
    const verdict = await newClient().validate({ tree: screened.tree });

    expect(reads).toEqual(Object.keys(METHOD));
    expect(await screenTree(screened.tree)).toEqual({
      refused: false,
      tree: screened.tree,
      withheld: [],
    });
    expect(verdict).not.toHaveProperty("withheldFiles");
  });
});
