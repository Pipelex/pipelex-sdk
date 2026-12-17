// The templates' pins of the Pipelex packages: what the release check reads,
// what it accepts, and what it refuses. Run with `node --test` — the root has
// no dependencies, and no test here reaches the registry.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  INITIALIZER_DIR,
  PinsError,
  ROOT,
  caretAdmits,
  checkTemplatePins,
  latestFromRegistry,
  main,
  servedTemplates,
  templatePins,
} from "./template-pins.mjs";

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/**
 * A throwaway repository holding the initializer, serving `webapp-js`, and that
 * template with the given ranges and locked versions.
 */
function repository({ version = "0.90.0", initializer = "0.90.0", deps, locked }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "template-pins-"));
  roots.push(root);
  const write = (rel, value) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  };
  write("VERSION", `${version}\n`);
  write(`${INITIALIZER_DIR}/package.json`, { name: "@pipelex/create-method-app", version: initializer });
  write(`${INITIALIZER_DIR}/templates.json`, { ecosystem: "js", default: "webapp-js", templates: { "webapp-js": {} } });
  write("method-apps/webapp-js/package.json", { name: "t", version: initializer, dependencies: deps });
  write("method-apps/webapp-js/package-lock.json", {
    packages: Object.fromEntries(Object.entries(locked).map(([name, v]) => [`node_modules/${name}`, { version: v }])),
  });
  return root;
}

const registry = (versions) => async (name) => {
  if (!(name in versions)) throw new PinsError(`no ${name}`);
  return versions[name];
};

describe("caretAdmits", () => {
  it("reads a pre-1.0 caret as fixing the minor", () => {
    assert.equal(caretAdmits("0.75.1", "0.75.9"), true);
    assert.equal(caretAdmits("0.75.1", "0.75.1"), true);
    assert.equal(caretAdmits("0.75.1", "0.75.0"), false);
    assert.equal(caretAdmits("0.75.1", "0.89.1"), false);
  });

  it("reads a 1.x caret as fixing the major, and a 0.0.x caret as fixing the patch", () => {
    assert.equal(caretAdmits("1.2.3", "1.9.0"), true);
    assert.equal(caretAdmits("1.2.3", "2.0.0"), false);
    assert.equal(caretAdmits("0.0.3", "0.0.3"), true);
    assert.equal(caretAdmits("0.0.3", "0.0.4"), false);
  });

  it("leaves a prerelease outside the range, as npm does", () => {
    assert.equal(caretAdmits("0.89.1", "0.89.2-sprint.gabc"), false);
  });
});

describe("checkTemplatePins", () => {
  it("refuses the pin that shipped create-method-app 0.89.2: SDK ^0.75.1 and form ^0.44.0 against 0.89.1 and 0.56.0", async () => {
    const root = repository({
      deps: { "@pipelex/sdk": "^0.75.1", "@pipelex/mthds-form": "^0.44.0", next: "^16.0.0" },
      locked: { "@pipelex/sdk": "0.75.1", "@pipelex/mthds-form": "0.44.0" },
    });
    const { problems } = await checkTemplatePins(
      root,
      registry({ "@pipelex/sdk": "0.89.1", "@pipelex/mthds-form": "0.56.0" }),
    );
    assert.equal(problems.length, 2);
    assert.match(problems[0], /@pipelex\/sdk \^0\.75\.1 \(locked 0\.75\.1\), which does not admit 0\.89\.1.*\/bump-sdk/);
    assert.match(problems[1], /@pipelex\/mthds-form \^0\.44\.0.*\/bump-mthds-form/);
  });

  it("accepts ranges that admit latest, a patch behind included", async () => {
    const root = repository({
      deps: { "@pipelex/sdk": "^0.89.0", "@pipelex/mthds-form": "^0.56.0" },
      locked: { "@pipelex/sdk": "0.89.0", "@pipelex/mthds-form": "0.56.0" },
    });
    const { pins, problems } = await checkTemplatePins(
      root,
      registry({ "@pipelex/sdk": "0.89.1", "@pipelex/mthds-form": "0.56.0" }),
    );
    assert.deepEqual(problems, []);
    assert.deepEqual(
      pins.map((pin) => [pin.name, pin.latest]),
      [
        ["@pipelex/sdk", "0.89.1"],
        ["@pipelex/mthds-form", "0.56.0"],
      ],
    );
  });

  it("refuses a lock outside the range", async () => {
    const root = repository({ deps: { "@pipelex/sdk": "^0.89.1" }, locked: { "@pipelex/sdk": "0.75.1" } });
    const { problems } = await checkTemplatePins(root, registry({ "@pipelex/sdk": "0.89.1" }));
    assert.match(problems[0], /locks @pipelex\/sdk 0\.75\.1, outside its range \^0\.89\.1/);
  });

  it("cannot check a range that is not a caret, or a package the lock does not hold", () => {
    const tilde = repository({ deps: { "@pipelex/sdk": "~0.89.1" }, locked: { "@pipelex/sdk": "0.89.1" } });
    assert.throws(() => templatePins(tilde, "method-apps/webapp-js"), /pins a Pipelex package as \^X\.Y\.Z/);
    const unlocked = repository({ deps: { "@pipelex/sdk": "^0.89.1" }, locked: {} });
    assert.throws(() => templatePins(unlocked, "method-apps/webapp-js"), /locks no @pipelex\/sdk/);
  });
});

describe("main", () => {
  const stale = () =>
    repository({
      version: "0.90.0",
      initializer: "0.89.2",
      deps: { "@pipelex/sdk": "^0.75.1" },
      locked: { "@pipelex/sdk": "0.75.1" },
    });

  it("skips a release that holds the method apps back, and checks when it ships them", async () => {
    const latest = registry({ "@pipelex/sdk": "0.89.1" });
    assert.equal(await main(["--release"], { root: stale(), latest }), 0);
    assert.equal(await main([], { root: stale(), latest }), 1);
    const shipping = repository({ deps: { "@pipelex/sdk": "^0.75.1" }, locked: { "@pipelex/sdk": "0.75.1" } });
    assert.equal(await main(["--release"], { root: shipping, latest }), 1);
    const current = repository({ deps: { "@pipelex/sdk": "^0.89.1" }, locked: { "@pipelex/sdk": "0.89.1" } });
    assert.equal(await main(["--release"], { root: current, latest }), 0);
  });

  it("exits 2 when the registry does not answer, and on an unknown argument", async () => {
    const root = repository({ deps: { "@pipelex/sdk": "^0.89.1" }, locked: { "@pipelex/sdk": "0.89.1" } });
    assert.equal(await main([], { root, latest: registry({}) }), 2);
    assert.equal(await main(["--all"], { root, latest: registry({}) }), 2);
  });
});

describe("latestFromRegistry", () => {
  it("asks the registry for the scoped package's latest version", async () => {
    let asked;
    const fetchImpl = async (url) => {
      asked = url;
      return { ok: true, json: async () => ({ version: "0.89.1" }) };
    };
    assert.equal(await latestFromRegistry("@pipelex/sdk", { registry: "https://r.example/", fetchImpl }), "0.89.1");
    assert.equal(asked, "https://r.example/@pipelex%2fsdk/latest");
  });

  it("refuses an answer that is not a version", async () => {
    const missing = async () => ({ ok: false, status: 404 });
    await assert.rejects(latestFromRegistry("@pipelex/sdk", { fetchImpl: missing }), /answered 404/);
    const signInPage = async () => new Response("<html>proxy sign-in</html>");
    await assert.rejects(latestFromRegistry("@pipelex/sdk", { fetchImpl: signInPage }), (err) => {
      assert.ok(err instanceof PinsError);
      assert.match(err.message, /named no version/);
      return true;
    });
  });
});

describe("this repository", () => {
  it("serves its initializer's templates, each declaring the Pipelex packages as a caret range with a lock in it", () => {
    const dirs = servedTemplates(ROOT);
    assert.ok(dirs.includes("method-apps/webapp-js"));
    for (const dir of dirs) {
      for (const pin of templatePins(ROOT, dir)) assert.ok(caretAdmits(pin.floor, pin.locked), `${dir} ${pin.name}`);
    }
  });
});
