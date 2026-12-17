#!/usr/bin/env node
/**
 * Check that the templates an initializer serves pin the Pipelex packages npm
 * serves today.
 *
 * A JavaScript template declares `@pipelex/sdk` and `@pipelex/mthds-form` as
 * pre-1.0 caret ranges, and npm reads the leading `0` of `^0.75.1` as the
 * major, so a range never reaches the next minor: only the root's `/bump-sdk`
 * and `/bump-mthds-form` move it. An app the initializer writes installs what
 * the template pins, while the contracts its codegen writes come from today's
 * engine, so a template left several minors behind writes apps that fail their
 * own typecheck. This check refuses that before a release publishes the
 * initializer: each package a template served by `method-apps/initializers/js`
 * declares must have a range that admits the version npm's `latest` tag names,
 * and a lockfile that locks a version in that range.
 *
 *   node scripts/template-pins.mjs              check every template the initializer serves
 *   node scripts/template-pins.mjs --release    the same, only when the release ships the method apps
 *
 * `--release` is how a release pull request runs it: a release that holds the
 * method apps back publishes no initializer, so their pins are not its concern.
 * The method apps ship when the initializer's manifest carries `VERSION`.
 *
 * A package released in the same release as the initializer is not on npm yet
 * when this runs, so the templates pin the one before it, and the next
 * `/bump-sdk` moves them (`docs/release-model.md`, "A breaking SDK change
 * reaches the templates one release later").
 *
 * It exits 0 when every pin holds, 1 when one is behind, and 2 when it cannot
 * check: a missing manifest or lockfile, a range it cannot read, or a registry
 * that does not answer.
 *
 * Zero dependencies; runs on the Node the templates already need.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The method-app family's directory, and its JavaScript initializer's table of templates. */
export const FAMILY_DIR = "method-apps";
export const INITIALIZER_DIR = "method-apps/initializers/js";

/** The Pipelex packages a template installs from npm and only a bump moves. */
export const PINNED_PACKAGES = ["@pipelex/sdk", "@pipelex/mthds-form"];

const DEFAULT_REGISTRY = "https://registry.npmjs.org";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const CARET = /^\^(\d+\.\d+\.\d+)$/;

/** A refusal to check at all, exit 2. */
export class PinsError extends Error {}

function parseVersion(text) {
  const match = SEMVER.exec(text);
  return match ? match.slice(1, 4).map(Number) : null;
}

/**
 * Whether the caret range `^floor` admits `version`, as npm reads it: the
 * first non-zero part of the floor is fixed, and the version is at or above
 * the floor. A prerelease is outside it, as npm holds a prerelease to be
 * outside every range whose floor names none.
 */
export function caretAdmits(floor, version) {
  const low = parseVersion(floor);
  const v = parseVersion(version);
  if (low === null || v === null || version.includes("-")) return false;
  const fixed = low[0] !== 0 ? 1 : low[1] !== 0 ? 2 : 3;
  for (let i = 0; i < fixed; i += 1) if (v[i] !== low[i]) return false;
  for (let i = 0; i < 3; i += 1) {
    if (v[i] > low[i]) return true;
    if (v[i] < low[i]) return false;
  }
  return true;
}

/** The templates the JavaScript initializer serves, as directories from the root. */
export function servedTemplates(root) {
  const table = path.join(root, INITIALIZER_DIR, "templates.json");
  if (!fs.existsSync(table)) throw new PinsError(`${INITIALIZER_DIR}/templates.json is missing.`);
  const { templates } = JSON.parse(fs.readFileSync(table, "utf8"));
  return Object.keys(templates ?? {}).map((name) => `${FAMILY_DIR}/${name}`);
}

/** Does this release ship the method apps? Their initializer then carries `VERSION`. */
export function releaseShipsInitializer(root) {
  const version = fs.readFileSync(path.join(root, "VERSION"), "utf8").trim();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, INITIALIZER_DIR, "package.json"), "utf8"));
  return manifest.version === version;
}

/** The range and the locked version of each pinned package a template declares. */
export function templatePins(root, dir) {
  const read = (file) => {
    const full = path.join(root, dir, file);
    if (!fs.existsSync(full)) throw new PinsError(`${dir}/${file} is missing.`);
    return JSON.parse(fs.readFileSync(full, "utf8"));
  };
  const manifest = read("package.json");
  const lock = read("package-lock.json");
  const declared = { ...manifest.devDependencies, ...manifest.dependencies };
  const pins = [];
  for (const name of PINNED_PACKAGES) {
    const range = declared[name];
    if (range === undefined) continue;
    const locked = lock.packages?.[`node_modules/${name}`]?.version;
    if (locked === undefined) {
      throw new PinsError(`${dir}/package-lock.json locks no ${name}, which ${dir}/package.json declares.`);
    }
    const floor = CARET.exec(range)?.[1];
    if (floor === undefined) {
      throw new PinsError(
        `${dir}/package.json declares ${name} as ${JSON.stringify(range)}, and a template pins a Pipelex package as ^X.Y.Z.`,
      );
    }
    pins.push({ dir, name, range, floor, locked });
  }
  return pins;
}

/** The version npm's `latest` tag names for a package. */
export async function latestFromRegistry(name, { registry = DEFAULT_REGISTRY, fetchImpl = fetch } = {}) {
  const url = `${registry.replace(/\/+$/, "")}/${name.replace("/", "%2f")}/latest`;
  let response;
  try {
    response = await fetchImpl(url, { headers: { accept: "application/json" } });
  } catch (err) {
    throw new PinsError(`the registry did not answer for ${name} (${url}): ${err.message}`);
  }
  if (!response.ok) throw new PinsError(`the registry answered ${response.status} for ${name} (${url}).`);
  // A proxy's sign-in page answers 200 too, and is no JSON.
  const version = await response.json().then((body) => body?.version, () => undefined);
  if (typeof version !== "string" || parseVersion(version) === null) {
    throw new PinsError(`the registry named no version for ${name}'s latest (${url}).`);
  }
  return version;
}

/**
 * Check every pin of every served template against `latest(name)`. Returns
 * `{ pins, problems }`, each pin carrying the latest version it was held to.
 */
export async function checkTemplatePins(root, latest) {
  const pins = servedTemplates(root).flatMap((dir) => templatePins(root, dir));
  const latestOf = new Map();
  for (const { name } of pins) if (!latestOf.has(name)) latestOf.set(name, await latest(name));
  const problems = [];
  for (const pin of pins) {
    pin.latest = latestOf.get(pin.name);
    if (!caretAdmits(pin.floor, pin.latest)) {
      problems.push(
        `${pin.dir} pins ${pin.name} ${pin.range} (locked ${pin.locked}), which does not admit ${pin.latest}, the version npm serves as latest: ` +
          `every app the initializer writes would install the older one. Move the templates with the root's ` +
          `${pin.name === "@pipelex/sdk" ? "/bump-sdk" : "/bump-mthds-form"} before releasing.`,
      );
    } else if (!caretAdmits(pin.floor, pin.locked)) {
      problems.push(`${pin.dir}/package-lock.json locks ${pin.name} ${pin.locked}, outside its range ${pin.range}.`);
    }
  }
  return { pins, problems };
}

export async function main(argv, { root = ROOT, latest } = {}) {
  const usage = "usage: node scripts/template-pins.mjs [--release]";
  if (argv.some((arg) => arg !== "--release")) {
    console.error(usage);
    return 2;
  }
  const release = argv.includes("--release");
  const registry = process.env.npm_config_registry || process.env.NPM_CONFIG_REGISTRY || DEFAULT_REGISTRY;
  const ask = latest ?? ((name) => latestFromRegistry(name, { registry }));
  try {
    if (release && !releaseShipsInitializer(root)) {
      console.log("The release holds the method apps back, so it publishes no initializer: the templates' pins are not checked.");
      return 0;
    }
    const { pins, problems } = await checkTemplatePins(root, ask);
    if (problems.length === 0) {
      const listed = pins.map((pin) => `${pin.dir} ${pin.name} ${pin.range} (latest ${pin.latest})`).join("; ");
      console.log(`Every template the initializer serves admits the latest Pipelex packages: ${listed}.`);
      return 0;
    }
    for (const problem of problems) console.error(problem);
    return 1;
  } catch (err) {
    if (err instanceof PinsError) {
      console.error(`error: ${err.message}`);
      return 2;
    }
    throw err;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
