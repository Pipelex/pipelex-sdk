// @vitest-environment node
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { ApiResponseError } from "@pipelex/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  hasReadableSize,
  readFirstMethod,
  runDesign,
  wearDesign,
  type DesignDeps,
} from "./design.mts";
import { FORM_LAYOUT, RESULT_LAYOUT, sampleExport, sampleLogo } from "./fixtures/design/sample.mts";
import PIPE_IO from "./fixtures/recorded/receipt-review.pipe-io.json" with { type: "json" };

// The disk, with one write that can be made to fail: a run interrupted there.
const disk = vi.hoisted(() => ({ failsAt: null as string | null }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const guard = (target: unknown) => {
    if (disk.failsAt !== null && path.basename(String(target)) === disk.failsAt) {
      throw new Error(`the disk is full at ${disk.failsAt}`);
    }
  };
  return {
    ...real,
    writeFile: async (...args: Parameters<typeof real.writeFile>) => {
      guard(args[0]);
      return real.writeFile(...args);
    },
    rename: async (...args: Parameters<typeof real.rename>) => {
      guard(args[1]);
      return real.rename(...args);
    },
  };
});

const METHOD_ID = "mt_00000000-0000-0000-0000-000000000000";
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 48"/>');
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

const STORED_ENTRY = `{ id: "receipt-review", label: "Receipts", Component: Form, catalogId: manifest.method_id },`;
const registry = (entries: string) => `import manifest from "@methods/receipt-review/method.json";
export interface RegisteredMethod { id: string }
export const METHODS: readonly RegisteredMethod[] = [
  ${entries}
  // add-method:tabs
];
`;

let root: string;

async function put(file: string, content: string): Promise<void> {
  const target = path.join(root, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}
const read = (name: string) => readFile(path.join(root, "src/design", name), "utf-8");
const designFiles = async () => (await readdir(path.join(root, "src/design"))).sort();

/** The contracts the project holds, describing the recorded method's pipe under `ref` too. */
const contracts = (ref = "receipt_review.review_receipts") => {
  const of = (record: Record<string, unknown>) =>
    JSON.stringify({ ...record, [ref]: record["receipt_review.review_receipts"] });
  return `import type { InputForm } from "@pipelex/mthds-form";
export const PIPE_IO_CONTRACTS = ${of(PIPE_IO.pipe_io_contracts)};
export const INPUT_FORM = ${of(PIPE_IO.input_form)} as unknown as InputForm;
export const OUTPUT_FORM = ${of(PIPE_IO.output_form)};
`;
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "design-"));
  await put("src/methods.ts", registry(STORED_ENTRY));
  await put("methods/receipt-review/method.json", JSON.stringify({ method_id: `${METHOD_ID}@3` }));
  await put("src/generated/receipt-review/contracts.ts", contracts());
});

afterEach(async () => {
  vi.restoreAllMocks();
  disk.failsAt = null;
  await rm(root, { recursive: true, force: true });
});

const available = (design: unknown) => ({
  status: "available",
  method_id: METHOD_ID,
  app_id: "app_1",
  method_version: 3,
  published_at: "2026-12-18T10:00:00Z",
  design_export: design,
});

/** The command's deps, with the API answering `answer`, or throwing it when it is an error. */
function api(answer: unknown, logo: Buffer = SVG) {
  const getMethodAppDesignExport = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const fetchArtifact = vi.fn(
    async (_uri: string, _options: object) => new Response(new Uint8Array(logo)),
  );
  return {
    repoRoot: root,
    baseUrl: "https://api.example",
    client: { getMethodAppDesignExport, fetchArtifact } as unknown as DesignDeps["client"],
    getMethodAppDesignExport,
    fetchArtifact,
  };
}

function refusal(status: number, code: string): ApiResponseError {
  const body = {
    type: `https://mthds.ai/errors/${code}`,
    title: code,
    status,
    code,
    detail: code,
    domain: "input",
    retry: "no",
    next_step: { kind: "none", detail: code },
    request_id: "req_1",
  };
  return new ApiResponseError(code, "https://api.example", status, "", JSON.stringify(body));
}

describe("wearDesign", () => {
  it("writes the stylesheet, the shell, the logo and the two layouts, and says so", async () => {
    const design = sampleExport();
    design.logos = { light: sampleLogo(sha256(SVG)), dark: null, tile_in_dark: false };
    design.layouts = { composer: FORM_LAYOUT, result: RESULT_LAYOUT };
    const deps = api(available(design));
    const outcome = await wearDesign(deps);

    expect(outcome.status, outcome.lines.join("\n")).toBe("worn");
    // The id is asked for without the version the project holds.
    expect(deps.getMethodAppDesignExport).toHaveBeenCalledWith(METHOD_ID);
    expect(await designFiles()).toEqual([
      "Shell.tsx",
      "design.css",
      "design.ts",
      "form-layout.json",
      "logo-light.svg",
      "result-layout.json",
      "written.json",
    ]);
    expect(await read("design.css")).toContain("html[data-design]");
    expect(JSON.parse(await read("form-layout.json"))).toEqual(FORM_LAYOUT);
    expect(await read("logo-light.svg")).toBe(SVG.toString());
    expect(JSON.parse(await read("written.json"))).toMatchObject({
      method_id: METHOD_ID,
      method_version: 3,
      published_at: "2026-12-18T10:00:00Z",
    });
  });

  it("replaces what it wrote, and removes what the new design has no use for", async () => {
    const first = sampleExport();
    first.logos = { light: sampleLogo(sha256(SVG)), dark: null, tile_in_dark: false };
    await wearDesign(api(available(first)));
    const second = sampleExport();
    second.brand_name = "Second Press";
    const outcome = await wearDesign(api(available(second)));

    expect(await read("design.ts")).toContain("Second Press");
    expect(await designFiles()).not.toContain("logo-light.svg");
    expect(outcome.lines.join("\n")).toContain("Removed from src/design/: logo-light.svg.");
  });

  it("leaves an edited file alone, names it, and replaces it only when told to", async () => {
    await wearDesign(api(available(sampleExport())));
    await put("src/design/Shell.tsx", "// mine\n");
    const outcome = await wearDesign(api(available(sampleExport())));
    expect(await read("Shell.tsx")).toBe("// mine\n");
    expect(outcome.lines.join("\n")).toMatch(
      /Left as edited in src\/design\/: Shell\.tsx\..*--overwrite/,
    );

    // Still known as edited on the run after, then replaced on request.
    await wearDesign(api(available(sampleExport())));
    expect(await read("Shell.tsx")).toBe("// mine\n");
    await wearDesign(api(available(sampleExport())), { overwrite: true });
    expect(await read("Shell.tsx")).toContain('data-app-shell="masthead"');
  });

  it("takes a file it never wrote for an edited one", async () => {
    await put("src/design/design.css", ".mine{}\n");
    await wearDesign(api(available(sampleExport())));
    expect(await read("design.css")).toBe(".mine{}\n");
  });

  it("does not take a checkout's line endings for an edit", async () => {
    await wearDesign(api(available(sampleExport())));
    await put("src/design/Shell.tsx", (await read("Shell.tsx")).replaceAll("\n", "\r\n"));
    const outcome = await wearDesign(api(available(sampleExport())));
    expect(outcome.lines.join("\n")).not.toContain("Left as edited");
  });

  it("keeps the logo an edited design.ts still names", async () => {
    const first = sampleExport();
    first.logos = { light: sampleLogo(sha256(SVG)), dark: null, tile_in_dark: false };
    await wearDesign(api(available(first)));
    await put("src/design/design.ts", `${await read("design.ts")}// mine\n`);
    await wearDesign(api(available(sampleExport())));
    expect(await designFiles()).toContain("logo-light.svg");
  });

  describe("interrupted while it writes", () => {
    /** A design with a logo, worn; then one without, whose writing stops at `name`. */
    async function interruptedAt(name: string): Promise<void> {
      const first = sampleExport();
      first.logos = { light: sampleLogo(sha256(SVG)), dark: null, tile_in_dark: false };
      await wearDesign(api(available(first)));
      const second = sampleExport();
      second.shell.id = "split";
      for (const tree of ["compose", "run"]) {
        second.shell[tree].attrs["data-app-shell"] = "split";
      }
      disk.failsAt = name;
      await expect(wearDesign(api(available(second)))).rejects.toThrow("the disk is full");
      disk.failsAt = null;
    }

    it("leaves no file naming one that is gone", async () => {
      await interruptedAt("design.ts");
      expect(await read("design.ts")).toContain("./logo-light.svg");
      expect(await designFiles()).toContain("logo-light.svg");
      expect((await designFiles()).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    });

    it.each(["design.css", "design.ts", "written.json"])(
      "knows its own files on the next run, of a later design, when stopped at %s",
      async (name) => {
        await interruptedAt(name);
        const { status, lines } = await wearDesign(api(available(sampleExport())));
        expect(status).toBe("worn");
        expect(lines.join("\n")).not.toContain("Left as edited");
        expect(await read("Shell.tsx")).toContain('data-app-shell="masthead"');
        expect(await designFiles()).toEqual([
          "Shell.tsx",
          "design.css",
          "design.ts",
          "written.json",
        ]);
        expect(JSON.parse(await read("written.json"))).not.toHaveProperty("writing");
      },
    );

    it("still knows a person's edit from a file of its own", async () => {
      await interruptedAt("design.ts");
      await put("src/design/Shell.tsx", "// mine\n");
      const { lines } = await wearDesign(api(available(sampleExport())));
      expect(lines.join("\n")).toContain("Left as edited in src/design/: Shell.tsx.");
      expect(await read("Shell.tsx")).toBe("// mine\n");
    });
  });

  it("touches no file that a tampered record names outside the design's own", async () => {
    await wearDesign(api(available(sampleExport())));
    const written = JSON.parse(await read("written.json"));
    written.files["../methods.ts"] = "0".repeat(64);
    await put("src/design/written.json", JSON.stringify(written));
    await wearDesign(api(available(sampleExport())), { overwrite: true });
    expect(existsSync(path.join(root, "src/methods.ts"))).toBe(true);
  });

  it.skipIf(process.platform === "win32")("writes through no symbolic link", async () => {
    const outside = await mkdtemp(path.join(tmpdir(), "outside-"));
    await symlink(outside, path.join(root, "src/design"));
    const outcome = await wearDesign(api(available(sampleExport())));
    expect(outcome.status).toBe("failed");
    expect(outcome.lines[0]).toContain("src/design is a symbolic link");
    expect(await readdir(outside)).toEqual([]);
    await rm(outside, { recursive: true });
  });

  it("leaves the plain page in place of a layout that does not fit, and says why", async () => {
    const design = sampleExport();
    const form = structuredClone(FORM_LAYOUT);
    form.elements.a.props.path = "/inputs/invoices";
    design.layouts = { composer: form, result: RESULT_LAYOUT };
    const { status, lines } = await wearDesign(api(available(design)));
    expect(status).toBe("worn");
    expect(lines.join("\n")).toMatch(
      /The designed form does not fit .*plain one is shown: .*invoices/,
    );
    expect(await designFiles()).not.toContain("form-layout.json");
    expect(await read("design.ts")).toContain("form: null");
    expect(await designFiles()).toContain("result-layout.json");
  });

  it("checks a layout against the pipe the method's form runs, when the form says which", async () => {
    await put("src/generated/receipt-review/contracts.ts", contracts("receipt_review.other"));
    const named = (code: string) =>
      put(
        "src/components/ReceiptReviewForm.tsx",
        `const DESCRIPTOR = requireInputForm(INPUT_FORM, "receipt_review", "${code}");`,
      );
    const design = sampleExport();
    design.layouts = { composer: FORM_LAYOUT, result: null };
    await named("other");
    const fits = await wearDesign(api(available(design)));
    expect(fits.lines.join("\n")).not.toContain("does not fit");
    await named("missing");
    const misfits = await wearDesign(api(available(design)));
    expect(misfits.lines.join("\n")).toContain("does not fit");
  });

  it.each([
    [
      "bytes that are not the ones described",
      sampleLogo("0".repeat(64)),
      "not the ones it describes",
    ],
    ["bytes of another type", sampleLogo(sha256(SVG), "image/png"), "not image/png"],
  ])("writes nothing for a logo with %s", async (_, light, reason) => {
    const design = sampleExport();
    design.logos = { light, dark: null, tile_in_dark: false };
    const { status, lines } = await wearDesign(api(available(design)));
    expect(status).toBe("failed");
    expect(lines[0]).toContain(reason);
    expect(existsSync(path.join(root, "src/design"))).toBe(false);
  });

  it.each([
    ["http://localhost:8081", true],
    ["http://127.0.0.1:8081", true],
    ["https://localhost:8081", false],
    ["https://api.example", false],
    ["http://api.example", false],
  ])("asks %s for a logo, taking a plain http link: %s", async (baseUrl, allowHttp) => {
    const design = sampleExport();
    design.logos = { light: sampleLogo(sha256(SVG)), dark: null, tile_in_dark: false };
    const deps = { ...api(available(design)), baseUrl };
    await wearDesign(deps);
    expect(deps.fetchArtifact.mock.calls[0]![1]).toMatchObject({ allowHttp });
  });

  it("leaves out a logo the app could not be built with, and wears the rest", async () => {
    const unsized = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const design = sampleExport();
    design.logos = { light: sampleLogo(sha256(unsized)), dark: null, tile_in_dark: false };
    design.layouts = { composer: FORM_LAYOUT, result: null };
    const { status, lines } = await wearDesign(api(available(design), unsized));
    expect(status).toBe("worn");
    expect(lines.join("\n")).toMatch(/The logo was left out, .*name: its SVG file gives no size/);
    expect(await read("design.ts")).toContain("logos: null");
    expect(await read("design.ts")).toContain('brandName: "Example Press"');
    expect(await designFiles()).not.toContain("logo-light.svg");
    expect(await designFiles()).toContain("form-layout.json");
  });

  it("writes nothing of a refused export", async () => {
    const design = sampleExport();
    design.shell.compose.children[0].tag = "script";
    const { status, lines } = await wearDesign(api(available(design)));
    expect(status).toBe("failed");
    expect(lines[0]).toMatch(/was refused, and nothing of it was written.*plain look/);
    expect(existsSync(path.join(root, "src/design"))).toBe(false);
  });

  const nothing = { method_id: METHOD_ID, method_version: null, published_at: null };
  it.each([
    ["no app", { ...nothing, status: "no_app" }, "plain", "has no published app"],
    ["no design", { ...nothing, status: "not_exported" }, "plain", "published without its design"],
    ["a later schema", available({ schema_version: 2 }), "failed", "in version 2 of its format"],
    ["an unknown method", refusal(404, "pipelex.catalog.not_found"), "failed", "does not know"],
    ["one being erased", refusal(409, "pipelex.catalog.being_deleted"), "failed", "being deleted"],
    [
      "a key that may only run",
      refusal(403, "auth.forbidden"),
      "failed",
      "may run methods but not",
    ],
    ["an API without the route", refusal(404, "request.not_found"), "failed", "does not serve"],
    ["an API out of reach", new Error("no route to host"), "failed", "could not be read"],
  ] as const)("keeps the plain look for %s, saying why and what to do", async (...given) => {
    const [, answer, status, reason] = given;
    const outcome = await wearDesign(api(answer));
    expect(outcome.status).toBe(status);
    expect(outcome.lines[0]).toContain(reason);
    expect(outcome.lines[0]).toContain("so the app keeps the template's plain look.");
    expect(outcome.lines.length).toBeGreaterThan(1);
    expect(existsSync(path.join(root, "src/design"))).toBe(false);
  });

  it("says a design already worn is kept when the next one cannot be read", async () => {
    await wearDesign(api(available(sampleExport())));
    const { lines } = await wearDesign(api(new Error("down")));
    expect(lines[0]).toContain("so the app keeps the design it already wears.");
  });

  it("does not say an app whose own design.ts decides wears the published design", async () => {
    await wearDesign(api(available(sampleExport())));
    await put("src/design/design.ts", "export const DESIGN = null;\n");
    const { status, lines } = await wearDesign(api(available(sampleExport())));
    expect(status).toBe("worn");
    expect(lines[0]).toMatch(
      /^The command wrote the design .*own src\/design\/design\.ts, .*decides what the app wears\.$/,
    );
    expect(lines.join("\n")).not.toContain("The app wears the design");

    const failed = await wearDesign(api(new Error("down")));
    expect(failed.lines[0]).toContain("so the app keeps the look it has.");
  });

  it.each([
    [{ method_ref: "github.com/example/methods/receipts" }, "published package address"],
    [null, "bundle kept in this project"],
  ])("asks nothing of the API for a method the catalog does not hold", async (manifest, reason) => {
    await put("src/methods.ts", registry(`{ id: "receipt-review", label: "R", Component: Form },`));
    if (manifest === null) await rm(path.join(root, "methods/receipt-review/method.json"));
    else await put("methods/receipt-review/method.json", JSON.stringify(manifest));
    const deps = api(available(sampleExport()));
    const { status, lines } = await wearDesign(deps);
    expect(status).toBe("plain");
    expect(lines[0]).toContain(reason);
    expect(deps.getMethodAppDesignExport).not.toHaveBeenCalled();
  });

  it("says a key is missing", async () => {
    const { status, lines } = await wearDesign({ ...api(null), client: null });
    expect(status).toBe("failed");
    expect(lines.join("\n")).toMatch(/needs an API key[^]*PIPELEX_API_KEY in \.env\.local/);
  });
});

// Each verdict was taken from a build of Next 16 importing the same file.
describe("hasReadableSize", () => {
  it.each([
    ['viewBox="0 0 200 48"', true],
    ['viewBox="-10 -2.5 200.5 48"', true],
    ['width="100%" height="100%" viewBox="0 0 200 48"', true],
    ['width="200" height="48"', true],
    ['width="200px" height="48.5px" viewBox="0,0,200,48"', true],
    ['data-name="a > b" viewBox="0 0 200 48"', true],
    ["", false],
    ['width="100%" height="100%"', false],
    ['width="200" viewBox="0 0 200 48"', false],
    ['width="auto" height="auto" viewBox="0 0 200 48"', false],
    ['viewBox="0,0,200,48"', false],
    ['viewBox="0 0\n200 48"', false],
    ['viewbox="0 0 200 48"', false],
    ['stroke-width="2" data-viewBox="0 0 200 48"', false],
  ])("reads <svg %s> as %s", (attributes, readable) => {
    const tag = `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>`;
    expect(hasReadableSize(`<?xml version="1.0"?>\n${tag}<g/></svg>`)).toBe(readable);
  });

  it("reads the tag the build reads, the first one, though a comment holds it", () => {
    expect(hasReadableSize('<!-- <svg > --><svg viewBox="0 0 200 48"/>')).toBe(false);
    expect(hasReadableSize("no picture")).toBe(false);
  });
});

describe("readFirstMethod", () => {
  it("reads a catalog id written in the registry, and the first entry alone", async () => {
    const first = `{ id: "a", catalogId: "${METHOD_ID.replace("mt_0", "mt_1")}@2", Component: A },`;
    await put("src/methods.ts", registry(`${first} ${STORED_ENTRY}`));
    expect(await readFirstMethod(root)).toEqual({
      slug: "a",
      methodId: METHOD_ID.replace("mt_0", "mt_1"),
    });
  });

  it("stops at an app with no method", async () => {
    await put("src/methods.ts", registry(""));
    await expect(readFirstMethod(root)).rejects.toThrow("has no method yet");
  });
});

describe("runDesign", () => {
  it("exits 0 when there is no design to wear, 1 when one could not be had", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runDesign([], api({ status: "no_app", method_id: METHOD_ID }))).toBe(0);
    expect(error).not.toHaveBeenCalled();
    expect(await runDesign([], api(new Error("down")))).toBe(1);
    expect(await runDesign(["--nope"], api(null))).toBe(1);
    expect(error.mock.calls.at(-1)![0]).toContain("usage: npm run design [-- --overwrite]");
  });
});
