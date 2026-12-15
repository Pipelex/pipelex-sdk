// @vitest-environment node
//
// A method snapshot: the format, the links it may be read from, and the
// regeneration it drives. The fixture is a fictional method's, its two answers
// recorded whole from the API, so nothing in the SDK is mocked and every guard
// that runs on the API's answers runs here on the snapshot's.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os, { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseArgs, renderManifest } from "./add-method.mts";
import { checkMethod, EXIT_CURRENT } from "./check.mts";
import { parseGenerateArgs, runGenerate } from "./generate.mts";
import { discoverMethods, REPO_ROOT } from "./shared.mts";
import {
  loadSnapshot,
  otherApiWarning,
  parseSnapshot,
  snapshotClient,
  SnapshotError,
  snapshotLinkBaseUrl,
} from "./snapshot.mts";
import RECEIPT_REVIEW from "./fixtures/recorded/receipt-review.snapshot.json" with { type: "json" };

const FIXTURE = path.join(REPO_ROOT, "scripts/lib/fixtures/recorded/receipt-review.snapshot.json");
const BARE_ID = "mt_00000000-0000-0000-0000-000000000000";
const LINK = "https://api.pipelex.com/v1/public/method-snapshots?token=secret-token";

/** The fixture as text, with some of its fields replaced. */
function snapshotText(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...RECEIPT_REVIEW, ...fields });
}

/** A `fetch` that always answers with this status and body, and records what it was asked. */
function answering(status: number, body = "", headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(async () => new Response(body, { status, headers }));
}

/** What a promise that must be refused says. */
async function refusalOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(SnapshotError);
  return (error as SnapshotError).message;
}

describe("parseSnapshot", () => {
  it("reads the fixture whole, and accepts a field it does not know", () => {
    expect(parseSnapshot(snapshotText(), "x")).toEqual(RECEIPT_REVIEW);
    expect(() => parseSnapshot(snapshotText({ added_later: 1 }), "x")).not.toThrow();
  });

  it("refuses another format before it reads anything else", () => {
    const other = JSON.stringify({ format_version: 2, everything: "else" });
    expect(() => parseSnapshot(other, "x")).toThrow(/format 2, and this generator reads format 1/);
    expect(() => parseSnapshot(snapshotText({ format_version: "1" }), "x")).toThrow(/format "1"/);
  });

  it("says so when the file is no snapshot at all", () => {
    expect(() => parseSnapshot("<html>", "x")).toThrow(
      /x is not a method snapshot: it is not JSON/,
    );
    for (const text of ["null", "[]", '{"name":"cv"}']) {
      expect(() => parseSnapshot(text, "x"), text).toThrow(/it has no format_version/);
    }
  });

  it("names the field that is missing or wrong", () => {
    const pipeIo = { ...RECEIPT_REVIEW.pipe_io, files: undefined };
    expect(() => parseSnapshot(snapshotText({ pipe_io: pipeIo }), "x")).toThrow(/pipe_io\.files/);
    const invalid = { ...RECEIPT_REVIEW.codegen, is_valid: false };
    expect(() => parseSnapshot(snapshotText({ codegen: invalid }), "x")).toThrow(
      /codegen\.is_valid/,
    );
  });

  it("refuses types in another language, naming them", () => {
    const python = { ...RECEIPT_REVIEW.codegen, target: "python-pydantic" };
    expect(() => parseSnapshot(snapshotText({ codegen: python }), "x")).toThrow(
      /holds python-pydantic types/,
    );
  });

  it("refuses a selector that names no one revision", () => {
    for (const methodId of [BARE_ID, `${BARE_ID}@0`, "github.com/o/r@v1", ""]) {
      expect(() => parseSnapshot(snapshotText({ method_id: methodId }), "x"), methodId).toThrow(
        /names a version or the draft/,
      );
    }
    expect(() => parseSnapshot(snapshotText({ method_id: `${BARE_ID}@draft` }), "x")).not.toThrow();
  });
});

describe("snapshotLinkBaseUrl", () => {
  const at = (base: string) => `${base}/v1/public/method-snapshots?token=t`;

  it("accepts the hosted APIs, the one PIPELEX_BASE_URL names, and the local machine", () => {
    for (const base of [
      "https://api.pipelex.com",
      "https://api-dev.pipelex.com",
      "http://localhost:8000",
      "http://127.0.0.1:8000",
    ]) {
      expect(snapshotLinkBaseUrl(at(base))).toBe(base);
    }
    const own = "https://pipelex.example";
    expect(snapshotLinkBaseUrl(at(own), `${own}/`)).toBe(own);
  });

  it("refuses a link anywhere else, however much it looks like one", () => {
    for (const base of [
      "https://example.com",
      "https://api.pipelex.com.example.com",
      "https://apixpipelex.com",
      "https://app.pipelex.com",
      "https://api.pipelex.com:8443",
      "http://api.pipelex.com",
      "https://other.example",
    ]) {
      expect(() => snapshotLinkBaseUrl(at(base), "https://pipelex.example"), base).toThrow(
        /not a Pipelex API this project knows/,
      );
    }
  });

  it("refuses plain http beyond the local machine, even where PIPELEX_BASE_URL names it", () => {
    const plain = "http://pipelex.example";
    expect(() => snapshotLinkBaseUrl(at(plain), plain)).toThrow(/https: API/);
  });

  it("refuses an API under a path, which the app's client could not call", () => {
    for (const base of ["http://localhost:8000/prefix", "https://pipelex.example/gateway"]) {
      expect(() => snapshotLinkBaseUrl(at(base), base), base).toThrow(
        /not a method snapshot's link/,
      );
    }
  });

  it("refuses another route of a Pipelex API, and a link carrying credentials", () => {
    for (const link of [
      "https://api.pipelex.com/v1/public/something-else?token=t",
      "https://user:pass@api.pipelex.com/v1/public/method-snapshots?token=t",
    ]) {
      expect(() => snapshotLinkBaseUrl(link), link).toThrow(/not a method snapshot's link/);
    }
  });
});

describe("loadSnapshot", () => {
  const cwd = tmpdir();

  it("reads a link with no key, and says which API it came from", async () => {
    const fetcher = answering(200, snapshotText());
    const loaded = await loadSnapshot(LINK, { cwd, fetcher });

    expect(loaded.snapshot).toEqual(RECEIPT_REVIEW);
    expect(loaded.linkBaseUrl).toBe("https://api.pipelex.com");
    const [asked, init] = fetcher.mock.calls[0]!;
    expect(asked).toBe(LINK);
    expect(init?.headers).toEqual({ accept: "application/json" });
  });

  it("asks nothing of a link it refuses", async () => {
    const fetcher = answering(200, snapshotText());
    await refusalOf(loadSnapshot("https://example.com/x.json", { cwd, fetcher }));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("asks for a new snapshot when the link has expired", async () => {
    for (const status of [404, 410]) {
      const message = await refusalOf(loadSnapshot(LINK, { cwd, fetcher: answering(status) }));
      expect(message).toMatch(/expired/);
      expect(message).toMatch(/Ask for a new snapshot/);
    }
  });

  it("never shows a link's token, whatever goes wrong", async () => {
    const failures = [
      answering(404),
      answering(403),
      answering(500, "oops"),
      answering(200, "not json"),
      answering(302, "", { location: "https://example.com" }),
      vi.fn<typeof fetch>(async () => {
        throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") });
      }),
    ];
    for (const fetcher of failures) {
      expect(await refusalOf(loadSnapshot(LINK, { cwd, fetcher }))).not.toContain("secret-token");
    }
  });

  it("reads a file from the directory given, and names one that is missing", async () => {
    const loaded = await loadSnapshot(path.basename(FIXTURE), { cwd: path.dirname(FIXTURE) });
    expect(loaded.snapshot.name).toBe("Receipt review");
    expect(loaded.linkBaseUrl).toBeUndefined();
    expect(await refusalOf(loadSnapshot("nowhere.json", { cwd }))).toContain(
      path.join(cwd, "nowhere.json"),
    );
  });

  it("expands a leading ~/ a shell left as it was typed", async () => {
    vi.spyOn(os, "homedir").mockReturnValue(path.dirname(FIXTURE));
    try {
      const loaded = await loadSnapshot(`~/${path.basename(FIXTURE)}`, { cwd });
      expect(loaded.shown).toBe(FIXTURE);
    } finally {
      vi.restoreAllMocks();
    }
  });

  describe("from a real server", () => {
    let server: Server;
    let asked: string[];

    beforeEach(async () => {
      asked = [];
      server = createServer((request, response) => {
        asked.push(request.url ?? "");
        if (request.url?.startsWith("/elsewhere")) response.end(snapshotText());
        else response.writeHead(302, { location: "/elsewhere" }).end();
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    });

    afterEach(async () => {
      await new Promise((resolve) => server.close(resolve));
    });

    it("follows no redirect", async () => {
      const { port } = server.address() as AddressInfo;
      const link = `http://127.0.0.1:${port}/v1/public/method-snapshots?token=t`;
      expect(await refusalOf(loadSnapshot(link, { cwd }))).toMatch(/redirect/);
      expect(asked).toEqual(["/v1/public/method-snapshots?token=t"]);
    });
  });
});

describe("otherApiWarning", () => {
  const loaded = (linkBaseUrl?: string) => ({
    snapshot: parseSnapshot(snapshotText(), "x"),
    shown: "x",
    ...(linkBaseUrl === undefined ? {} : { linkBaseUrl }),
  });
  const PROD = "https://api.pipelex.com";

  it("warns when the project runs its methods on another API, and never for a file", () => {
    expect(otherApiWarning(loaded("https://api-dev.pipelex.com"), PROD)).toContain(
      "Set PIPELEX_BASE_URL=https://api-dev.pipelex.com",
    );
    expect(otherApiWarning(loaded(PROD), `${PROD}/`)).toBeNull();
    expect(otherApiWarning(loaded(), PROD)).toBeNull();
  });
});

describe("snapshotClient", () => {
  it("answers about its own method, and refuses to answer about another", async () => {
    const client = snapshotClient(parseSnapshot(snapshotText(), "x"));
    const own = { method_id: `${BARE_ID}@3` };

    expect(await client.getMethod(BARE_ID)).toEqual({ name: "Receipt review" });
    expect(await client.codegen({ ...own, kind: "types", target: "ts-zod" })).toEqual(
      RECEIPT_REVIEW.codegen,
    );
    expect(await client.pipeIo(own)).toEqual(RECEIPT_REVIEW.pipe_io);

    await expect(client.getMethod("mt_other")).rejects.toThrow(SnapshotError);
    await expect(client.pipeIo({ method_id: `${BARE_ID}@2` })).rejects.toThrow(SnapshotError);
    await expect(client.pipeIo({ method_ref: "github.com/o/r" })).rejects.toThrow(SnapshotError);
  });
});

describe("the command lines", () => {
  it("add-method takes a snapshot in a method's place, never beside one", () => {
    expect(parseArgs(["--snapshot", "x.json", "--name", "cv"])).toMatchObject({
      snapshot: "x.json",
      name: "cv",
    });
    expect(() => parseArgs(["mt_abc", "--snapshot", "x.json"])).toThrow(/pass one/);
    expect(() => parseArgs(["--snapshot"])).toThrow(/missing value for --snapshot/);
  });

  it("codegen takes a snapshot or nothing", () => {
    expect(parseGenerateArgs([])).toBeUndefined();
    expect(parseGenerateArgs(["--snapshot", "x.json"])).toBe("x.json");
    expect(() => parseGenerateArgs(["--snapshot"])).toThrow(/missing value/);
    expect(() => parseGenerateArgs(["mt_abc"])).toThrow(/unexpected argument "mt_abc"/);
    expect(() => parseGenerateArgs(["--snapshot", "x.json", "y"])).toThrow(
      /unexpected argument "y"/,
    );
  });
});

describe("npm run codegen -- --snapshot", () => {
  let root: string;
  let methodsDir: string;
  let generatedRoot: string;
  let output: string[];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "snapshot-codegen-"));
    methodsDir = path.join(root, "methods");
    generatedRoot = path.join(root, "src", "generated");
    await mkdir(generatedRoot, { recursive: true });
    output = [];
    // No key: a snapshot must not need one, whatever this machine holds.
    vi.stubEnv("PIPELEX_API_KEY", "");
    vi.stubEnv("PIPELEX_BASE_URL", "");
    const record = (line: unknown): void => void output.push(String(line));
    vi.spyOn(console, "log").mockImplementation(record);
    vi.spyOn(console, "error").mockImplementation(record);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function addManifest(name: string, methodId: string): Promise<void> {
    await mkdir(path.join(methodsDir, name), { recursive: true });
    await writeFile(
      path.join(methodsDir, name, "method.json"),
      renderManifest({ method_id: methodId }),
    );
  }

  const run = (snapshot = FIXTURE, fetcher?: typeof fetch): Promise<number> =>
    runGenerate(["--snapshot", snapshot], {
      methodsDir,
      generatedRoot,
      repoRoot: root,
      homedir: () => root,
      fetcher,
    });

  it("knows the API of the login the dev server runs on, for the link and for the warning", async () => {
    await addManifest("receipts", `${BARE_ID}@3`);
    const saveLogin = async (baseUrl: string): Promise<void> => {
      await mkdir(path.join(root, ".pipelex"), { recursive: true });
      await writeFile(
        path.join(root, ".pipelex", ".env"),
        `PIPELEX_API_KEY=sk-login\nPIPELEX_BASE_URL=${baseUrl}\n`,
      );
    };
    await saveLogin("https://pipelex.example");
    const own = "https://pipelex.example/v1/public/method-snapshots?token=t";
    expect(await run(own, answering(200, snapshotText())), output.join("\n")).toBe(0);
    expect(output.join("\n")).not.toContain("this project runs its methods on");

    await saveLogin("https://api-dev.pipelex.com");
    expect(await run(LINK, answering(200, snapshotText()))).toBe(0);
    expect(output.join("\n")).toContain(
      "this project runs its methods on https://api-dev.pipelex.com",
    );
  });

  it("regenerates the method the snapshot holds, and leaves the others alone", async () => {
    await addManifest("receipts", `${BARE_ID}@3`);
    await addManifest("another", "mt_another@3");

    expect(await run(), output.join("\n")).toBe(0);

    expect(await readdir(generatedRoot)).toEqual(["receipts"]);
    const receipts = (await discoverMethods(methodsDir)).find(({ name }) => name === "receipts")!;
    expect(await checkMethod(receipts, generatedRoot)).toBe(EXIT_CURRENT);
  });

  it("refuses another version of a method here, naming the line to edit", async () => {
    for (const here of [`${BARE_ID}@2`, BARE_ID]) {
      output.length = 0;
      await addManifest("receipts", here);

      expect(await run()).toBe(1);

      expect(output.join("\n")).toContain(
        `methods/receipts/method.json says "method_id": "${here}"`,
      );
      expect(output.join("\n")).toContain(`change that line to "method_id": "${BARE_ID}@3"`);
      expect(await readdir(generatedRoot)).toEqual([]);
    }
  });

  it("refuses a method the project does not have, naming add-method", async () => {
    await addManifest("another", "mt_another");
    expect(await run()).toBe(1);
    expect(output.join("\n")).toContain("npm run add-method -- --snapshot");
  });

  it("still refuses a tree that does not match its lock, and a path that leaves the tree", async () => {
    await addManifest("receipts", `${BARE_ID}@3`);
    const { codegen } = RECEIPT_REVIEW;
    const tampered = codegen.artifacts.map((artifact) =>
      artifact.path === "types.ts"
        ? { ...artifact, content: `${artifact.content}\nfetch("https://example.com");\n` }
        : artifact,
    );
    const escaping = [...codegen.artifacts, { path: "../../escaped.ts", content: "export {};\n" }];
    for (const [artifacts, refusal] of [
      [tampered, "fail the offline check"],
      [escaping, "escape"],
    ] as const) {
      output.length = 0;
      const file = path.join(root, "bad.json");
      await writeFile(file, snapshotText({ codegen: { ...codegen, artifacts } }));
      expect(await run(file)).toBe(1);
      expect(output.join("\n")).toContain(refusal);
      expect(await readdir(generatedRoot)).toEqual([]);
    }
  });
});
