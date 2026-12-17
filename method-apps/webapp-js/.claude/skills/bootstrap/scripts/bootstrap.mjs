#!/usr/bin/env node
/**
 * Turn the pipelex-method-webapp-js template into a real project.
 *
 * This is the deterministic engine behind the `/bootstrap` skill. It does the
 * mechanical, error-prone part — the project's name and title, its description,
 * its version and changelog, its license — so the skill (and the human) can
 * focus on collecting good inputs and verifying the result.
 *
 * **No method prose reaches `CLAUDE.md` or `AGENTS.md`.** Every coding-agent
 * session in the project loads them as trusted instructions, and `make create`
 * derives the description, and often the title, from the method, whose author
 * may be anyone. So the description goes into `package.json`, the README and
 * `src/site.ts` only, the title never reaches either agent file, and
 * `CLAUDE.md`'s description line becomes a fixed sentence naming the method's
 * directory (`--method-dir`, a slug checked here).
 *
 * Two rules keep a rename from garbling anything, and each one is a defect the
 * gallery's version of this script shipped:
 *
 *  - **The README is rendered, not renamed.** The template's README describes
 *    the template; a blind token pass over it rewrote links and prose that were
 *    about the template, not the project. A bootstrapped project gets a README
 *    of its own, written whole from the values given here.
 *  - **The title is a string literal in `src/site.ts`, never JSX text.** The
 *    page and the layout both read it from there, so a title carrying `<`, `{`
 *    or a quote is escaped once, by `JSON.stringify`, and nothing is written
 *    inside markup.
 *
 * A project does not inherit what only the template needs. The files of that
 * kind are removed whole (`REMOVALS`: the `make create` gesture with its test
 * and its doc, the tile e2e with its fixture, and the chrome lineage), and the
 * passages of shared files that describe them sit between `template-only:begin`
 * and `template-only:end` markers, which are removed with everything between
 * them.
 *
 * Every file it writes goes through the repo's own Prettier when Prettier is
 * installed, so `make all` is green straight after a run. The script only
 * transforms files: it does NOT touch git, run `npm install`, run the checks,
 * or remove the bootstrap skill — the SKILL.md sequences those, or
 * `make create` does. Re-running on an already-bootstrapped repo requires
 * --force. Zero dependencies beyond the optional Prettier; runs on the same
 * Node 22+ the project needs.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// The template's placeholders, in their two spellings.
export const TEMPLATE_NAME = "pipelex-method-webapp-js"; // npm package name
export const TEMPLATE_TITLE = "Pipelex Method App"; // human-facing display name
// The template's home: its directory in the pipelex-sdk mono-repo.
export const TEMPLATE_URL =
  "https://github.com/Pipelex/pipelex-sdk/tree/main/method-apps/webapp-js";

// Fresh projects restart here — package.json and CHANGELOG.md must agree.
export const RESET_VERSION = "0.1.0";

// CLAUDE.md's one-line description. A project's description never replaces it:
// see `claudeDescriptionLine`.
const CLAUDE_DESCRIPTION =
  "A Next.js 16 app that runs MTHDS methods through the [Pipelex](https://pipelex.com) API with [`@pipelex/sdk`](https://www.npmjs.com/package/@pipelex/sdk), rendering each method's input form and result view from its own contract.";

// CLAUDE.md's template-only charter paragraph, stripped by --clean.
const CHARTER_MARKER = "This directory is a **template**.";

// What the template carries for itself and a project does not: `make create`
// turns the template into a project — once, which is this run. The template's
// release skill is not here: it releases the whole mono-repo and lives at its
// root, outside the directory a project is copied from.
//
// The tile e2e is template machinery of the same kind: it creates an app from
// this template in a temporary copy and scaffolds its own fixture into it, so
// in a project that already registers a method `add-method` appends a second
// entry, `MethodPage` switches to tabs, and the fixture's panel is `hidden` —
// its controls leave the accessibility tree and the spec's first `fill` times
// out, after paying for an `npm ci` and a dev-server boot. The spec proves the
// TEMPLATE, and it belongs to the template alone.
//
// The chrome lineage governs the template's relation to the gallery it was
// extracted from: which changes to the code they share owe the other a port,
// and what the extraction took. A project has no such relation, and the
// document would only send its agent to file tasks against a repository it has
// nothing to do with.
export const REMOVALS = [
  "scripts/create.mts",
  "scripts/lib/create.mts",
  "scripts/lib/create.test.mts",
  "docs/create.md",
  "e2e/resultTile.spec.ts",
  "e2e/fixtures/generate-image",
  "docs/chrome-lineage.md",
];

// The npm script of the gesture REMOVALS takes away.
const TEMPLATE_ONLY_SCRIPTS = ["create"];

// The markers around a template-only passage of a shared file. A line holding
// either one is a marker line, whatever comment syntax surrounds it.
export const TEMPLATE_ONLY_BEGIN = "template-only:begin";
export const TEMPLATE_ONLY_END = "template-only:end";

// The method's directory under `methods/`: `add-method`'s slug, the only value
// derived from a method that `CLAUDE.md` carries, so it is held to the slug's
// shape — lowercase words joined by single dashes, a letter first — and to
// nothing stricter, so every slug `add-method` scaffolds is accepted here too.
const METHOD_DIR_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

// npm package name rules (legacy-strict subset: new packages must be lowercase
// URL-safe, optionally scoped). Anything else breaks `npm install` later.
const NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

// The longest name Mistral's app hosting takes.
const MISTRAL_NAME_MAX = 63;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function warn(message) {
  console.error(`warning: ${message}`);
}

export function validateName(name) {
  if (!NAME_RE.test(name) || name.length > 214) {
    fail(
      `invalid package name ${JSON.stringify(name)}: use lowercase letters, digits, '-', '.', '_',` +
        ` optionally scoped (e.g. 'invoice-extractor' or '@acme/invoice-extractor').`,
    );
  }
}

export function validateMethodDir(methodDir) {
  if (!METHOD_DIR_RE.test(methodDir)) {
    fail(
      `invalid --method-dir ${JSON.stringify(methodDir)}: the method's directory under methods/,` +
        ` lowercase words joined by dashes (e.g. 'invoice-extractor').`,
    );
  }
}

/** Today's date in the machine's local timezone (toISOString would give UTC,
 * which can lag a day behind for anyone east of Greenwich). */
function localDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function titleFromName(name) {
  const bare = name.includes("/") ? name.split("/")[1] : name;
  return bare
    .split(/[-._]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

// ---------------------------------------------------------------------------
// License handling
// ---------------------------------------------------------------------------

const PROPRIETARY_LICENSE = `Copyright (c) {year} {holder}

All rights reserved.

This software and its associated documentation (the "Software") are the
proprietary and confidential property of {holder}. Unauthorized copying,
distribution, modification, public display, or use of the Software, in whole or
in part, via any medium, is strictly prohibited without the express prior
written permission of {holder}.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
`;

const OTHER_LICENSE = `Copyright (c) {year} {holder}

This project is licensed under the {spdx} license.

Replace this file with the full text of the {spdx} license — you can obtain it
from https://spdx.org/licenses/{spdx}.html
`;

/**
 * Resolve the license choice into the forms the call-sites need: `kind` drives
 * the LICENSE body, `npmField` is the value for package.json's `license` field
 * (npm's convention for closed-source is the literal "UNLICENSED"), and
 * `holder`/`year` fill the copyright notice.
 */
export function resolveLicense(value, holder, year) {
  const norm = (value || "mit").trim().toLowerCase();
  if (norm === "" || norm === "mit") {
    return { kind: "mit", npmField: "MIT", holder, year };
  }
  if (["proprietary", "all-rights-reserved", "all rights reserved", "unlicensed"].includes(norm)) {
    return { kind: "proprietary", npmField: "UNLICENSED", holder, year };
  }
  // Anything else is treated as a raw SPDX id (e.g. Apache-2.0). We set the
  // field and write a stub, but can't author arbitrary license text for them.
  return { kind: "other", npmField: value.trim(), holder, year };
}

// ---------------------------------------------------------------------------
// File transforms
// ---------------------------------------------------------------------------

/** Wrap a user value for use as a replace()/replaceAll() replacement: passed
 * as a string it would expand $-patterns ($&, $', $$, ...) and silently
 * corrupt the output; a callback is always taken literally. */
function literally(value) {
  return () => value;
}

/** Substitute both spellings of the template name with the new ones. */
export function applyNameTokens(text, names) {
  return text
    .replaceAll(TEMPLATE_NAME, literally(names.name))
    .replaceAll(TEMPLATE_TITLE, literally(names.title));
}

/**
 * Substitute the package name alone, for `CLAUDE.md` and `AGENTS.md`. The title
 * may be a catalog entry's name, which is method prose, and a coding agent reads
 * those two files as instructions; the package name is checked by
 * `validateName`.
 */
export function applyPackageName(text, names) {
  return text.replaceAll(TEMPLATE_NAME, literally(names.name));
}

/**
 * package.json is structured data, so transform it as data rather than text.
 * New keys (license / author / repository) are inserted right after
 * `description` to keep the file tidy, since plain assignment would append
 * them at the bottom.
 */
export function transformPackageJson(text, names, opts) {
  const pkg = JSON.parse(text);
  const inserted = {};
  inserted.license = opts.lic.npmField;
  if (opts.authorName && opts.authorEmail) {
    inserted.author = `${opts.authorName} <${opts.authorEmail}>`;
  } else if (opts.authorName) {
    inserted.author = opts.authorName;
  }
  if (opts.repoUrl) {
    inserted.repository = opts.repoUrl;
  }

  const out = {};
  for (const [key, value] of Object.entries(pkg)) {
    if (key in inserted) continue; // re-inserted in order below
    out[key] = value;
    if (key === "description") {
      Object.assign(out, inserted);
    }
  }
  out.name = names.name;
  out.version = RESET_VERSION; // fresh project, fresh semver — CHANGELOG.md is reset to match
  out.description = opts.description;
  if (out.scripts) {
    out.scripts = Object.fromEntries(
      Object.entries(out.scripts).filter(([script]) => !TEMPLATE_ONLY_SCRIPTS.includes(script)),
    );
  }
  return JSON.stringify(out, null, 2) + "\n";
}

/**
 * The name the app takes on Mistral's app hosting, from the project's folder,
 * reduced to what Mistral accepts: 1 to 63 lowercase letters, digits and
 * hyphens, where a folder or an npm name also holds a scope, dots, underscores,
 * tildes and more characters. A scope is dropped, every other character becomes
 * a hyphen, and a name left with no letter or digit becomes `method-app`.
 */
export function mistralAppName(name) {
  const bare = name.includes("/") ? name.split("/")[1] : name;
  const words = bare.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const cut = words.replace(/^-/, "").slice(0, MISTRAL_NAME_MAX).replace(/-$/, "");
  return cut || "method-app";
}

/**
 * Name the app in `mistral.json` after the project's folder, leaving everything
 * else, a saved deployment included. The folder, not the package: the package is
 * named after the method, as a Mistral workflow running it often is too, and the
 * app and the workflow need names of their own on Mistral.
 */
export function transformMistralJson(text, _names, opts) {
  return JSON.stringify({ ...JSON.parse(text), name: mistralAppName(opts.folder) }, null, 2) + "\n";
}

/**
 * Remove every template-only passage: each marker line and everything between
 * a begin and its end. A blank line left doubled by the removal is collapsed,
 * so a file Prettier does not format (the Makefile) stays tidy too.
 */
export function stripTemplateOnly(text, rel) {
  const lines = text.split(/(?<=\n)/);
  const kept = [];
  let inside = false;
  let blocks = 0;
  let collapse = false;
  for (const line of lines) {
    if (inside) {
      if (line.includes(TEMPLATE_ONLY_END)) {
        inside = false;
        collapse = true;
      }
      continue;
    }
    if (line.includes(TEMPLATE_ONLY_BEGIN)) {
      inside = true;
      blocks += 1;
      continue;
    }
    if (collapse && line.trim() === "" && (kept.length === 0 || kept.at(-1).trim() === "")) {
      collapse = false;
      continue;
    }
    collapse = false;
    kept.push(line);
  }
  if (inside) {
    warn(`${rel}: a template-only passage is never closed; left as-is.`);
    return text;
  }
  if (blocks === 0) {
    warn(`${rel}: no template-only passage found (already stripped?); skipped.`);
  }
  return kept.join("");
}

function licenseLine(lic) {
  if (lic.kind === "proprietary") {
    return "This project is proprietary — all rights reserved. See the [LICENSE](LICENSE) file.";
  }
  const label = lic.kind === "mit" ? "MIT" : lic.npmField;
  return `This project is licensed under the [${label} license](LICENSE).`;
}

/** The README's two passages that depend on where the project's method runs. */
const README = {
  intro:
    "A Next.js app that runs its methods through the [Pipelex](https://pipelex.com) API, with each method's input form and result view generated from the method's own contract.",
  keyAndDeploy: `### Where the app finds its key

**In local development**, \`npm run dev\` and \`npm run serve\` take \`PIPELEX_API_KEY\` and \`PIPELEX_BASE_URL\` from your shell first, then from the env files \`next dev\` loads (\`.env.local\` among them; \`.env.example\` lists both variables), and last from the key the Pipelex login saved, \`npx -y @pipelex/code-mcp@latest login\`, in \`~/.pipelex/.env\` or the \`.env\` of your shell's \`PIPELEX_HOME\`. An empty value counts as none. The login's key is handed to the dev server when it starts and never written into the project, its base URL only when nothing else sets one, and the dev server says when it runs on it; restart it after putting a key of your own in \`.env.local\`.

**In production**, \`npm run build\`, \`npm run start\` and any deployment read the server's own environment and env files alone, never the login's file, so give them a \`PIPELEX_API_KEY\` of their own.

## Deploy it

The \`Dockerfile\` builds and serves the app on any container host. Give the running container a \`PIPELEX_API_KEY\`, and a \`PIPELEX_BASE_URL\` when your method is on another API than the default, \`https://api.pipelex.com\`. The image holds neither. Nothing in the app signs its visitors in, so anyone who can reach it runs methods billed to its key: put the host's own sign-in in front of it.

**On Mistral**, \`mistral.json\` is ready for the [Mistral CLI](https://docs.mistral.ai/studio/apps/deploy):

1. Commit the project and push it to GitHub, then run \`mistral deploy\`. \`mistral deploy --from-disk\`, which Mistral marks experimental, uploads the directory as it is instead, with no commit and no GitHub repository.
2. In Mistral Studio, open the app's **Secrets** tab and add \`PIPELEX_API_KEY\` with the type **Secret**. The form's default type, "Config", leaves the value readable afterwards.
3. Commit and push \`mistral.json\`, into which the first deployment wrote a \`deployment\` block, then run \`mistral deploy\` again: a secret takes effect at the next deployment. \`mistral deploy\` refuses a project with uncommitted changes; with \`--from-disk\`, you can commit the file later.

Keep the \`deployment\` block: the next deployment updates the same app through it, and without it makes a new one.`,
};

/** The same two, for a project whose method runs as a Mistral workflow (`--mistral-workflow`). */
const WORKFLOW_README = {
  intro: (opts) =>
    `A Next.js app that starts the workflow \`${opts.workflow}\` on [Mistral Workflows](https://docs.mistral.ai/studio/workflows/) and shows its result, with the input form and the result view generated from the method's own contract. The method runs on the workflow's worker, and the app calls the Pipelex API for nothing while it serves.`,
  keyAndDeploy: () => `### Where the app finds its key

The app takes its variables from its server's environment, or from the env files Next.js loads. \`.env.example\` lists them, and in local development they go in \`.env.local\`:

- \`WORKFLOWS_API_KEY\`, a Mistral API key of the workspace that holds the workflow. It is not named \`MISTRAL_API_KEY\`, which Mistral's app hosting reserves.
- \`WORKFLOWS_DEPLOYMENT\`, the deployment whose worker runs the workflow. It can stay empty.
- \`STORAGE_S3_BUCKET\`, \`STORAGE_S3_REGION\`, \`AWS_ACCESS_KEY_ID\` and \`AWS_SECRET_ACCESS_KEY\`, the S3 bucket the app shares with the workflow's worker and a key that reads and writes it. A method that takes or produces a file, or writes a long text, needs them: see [\`docs/mistral-workflows.md\`](docs/mistral-workflows.md#files).

No Pipelex key is used while the app serves. \`npm run codegen\`, after an edit to the method, does call the Pipelex API, with a \`PIPELEX_API_KEY\` from your shell or from \`.env.local\`.

## Deploy it

The \`Dockerfile\` builds and serves the app on any container host. Give the running container the variables above; the image holds none of them. Nothing in the app signs its visitors in, so anyone who can reach it starts runs billed to its key: put the host's own sign-in in front of it.

**On Mistral**, \`mistral.json\` is ready for the [Mistral CLI](https://docs.mistral.ai/studio/apps/deploy):

1. Commit the project and push it to GitHub, then run \`mistral deploy\`. \`mistral deploy --from-disk\`, which Mistral marks experimental, uploads the directory as it is instead, with no commit and no GitHub repository.
2. In Mistral Studio, open the app's **Secrets** tab and add \`WORKFLOWS_API_KEY\` with the type **Secret**. The form's default type, "Config", leaves the value readable afterwards. With a bucket, add its four variables too, the two \`AWS_\` ones as secrets.
3. Commit and push \`mistral.json\`, into which the first deployment wrote a \`deployment\` block, then run \`mistral deploy\` again: a secret takes effect at the next deployment. \`mistral deploy\` refuses a project with uncommitted changes; with \`--from-disk\`, you can commit the file later.

Keep the \`deployment\` block: the next deployment updates the same app through it, and without it makes a new one.`,
};

/**
 * The project's own README, written whole. The template's README is about the
 * template, so nothing of it is kept but the one link that says where the
 * project came from.
 */
export function renderReadme(_text, names, opts) {
  return `# ${names.title}

${opts.description}

${opts.workflow ? WORKFLOW_README.intro(opts) : README.intro} It was created from the [${TEMPLATE_NAME}](${TEMPLATE_URL}) template.

## Run it

\`\`\`bash
npm install     # once
npm run dev     # http://127.0.0.1:4300, in this terminal
\`\`\`

\`npm run serve\` starts the same server in the background instead, prints its URL once the page answers, and \`npm run serve -- stop\` stops it. These commands run on every system, Windows included; with \`make\`, they are also \`make install\`, \`make dev\`, \`make serve\` and \`make stop\`. In Windows PowerShell 5.1, whose default execution policy refuses a typed \`npm\`, type \`npm.cmd\` in its place, as in \`npm.cmd run serve\`.

The server listens on loopback only, because anyone who can reach it runs methods billed to the server's key. \`APP_HOST=0.0.0.0\` in the environment opens it to your network — do that only on a network you trust — and \`APP_PORT=4301\` moves it off port 4300. \`npm run dev\` reads both from the environment, and \`make dev\` also takes them on its command line, as in \`make dev APP_HOST=0.0.0.0\`.

${opts.workflow ? WORKFLOW_README.keyAndDeploy(opts) : README.keyAndDeploy}

## Work on it

- **Add a method** with \`npm run add-method -- <method>\`, or \`make add-method METHOD=<method>\`. It writes the method's directory under \`methods/\`, its generated types, its Server Actions, its form and its registry entry. See [\`docs/add-method.md\`](docs/add-method.md).
- **After editing a method's \`.mthds\` files or its \`method.json\`**, run \`npm run codegen\` and commit the regenerated \`src/generated/\` tree with the edit.
- **Before committing**, run \`npm run all\`, or \`make all\`: lint, formatting, types, the offline codegen check, the unit tests and the production build.

## Documentation

- [\`docs/add-method.md\`](docs/add-method.md) — adding a method, and removing one.
- [\`docs/mistral-workflows.md\`](docs/mistral-workflows.md) — a method that runs as a workflow on Mistral.
- [\`docs/codegen.md\`](docs/codegen.md) — the generated types and the checks that keep them current.
- [\`docs/input-form.md\`](docs/input-form.md) — how the input form and the result view are rendered from a method's contract.
- [\`docs/errors.md\`](docs/errors.md) — what a person reads when something fails, and where a failed run's reason comes from.
- [\`CLAUDE.md\`](CLAUDE.md) — the project guide for coding agents.

## License

${licenseLine(opts.lic)} Runtime dependencies are distributed under their own licenses via npm.
`;
}

/**
 * Remove CLAUDE.md's template-only paragraph (the charter) when --clean is
 * passed: a bootstrapped project is no longer a template, and keeping the
 * paragraph would steer every future agent session toward template-maintainer
 * behavior instead of building the user's app.
 */
export function stripTemplateParagraph(text) {
  const start = text.indexOf(CHARTER_MARKER);
  if (start === -1) {
    warn("CLAUDE.md: template charter paragraph not found (already stripped?); skipped.");
    return text;
  }
  // Match the paragraph end on LF or CRLF (Windows clones with core.autocrlf
  // check out CRLF working trees, where indexOf("\n\n") would miss).
  const end = /\r?\n\r?\n/.exec(text.slice(start));
  if (!end) {
    warn("CLAUDE.md: template charter paragraph has no end boundary; left as-is.");
    return text;
  }
  return text.slice(0, start) + text.slice(start + end.index + end[0].length);
}

/**
 * `CLAUDE.md`'s description line in a project: a fixed sentence naming the
 * directory of the method the app was created for, or the template's own line
 * when no directory is given. Never the project's description: every
 * coding-agent session in the project loads `CLAUDE.md` as instructions, and a
 * description derived from a method is its author's text.
 */
export function claudeDescriptionLine(methodDir, workflow = null) {
  if (!methodDir) return CLAUDE_DESCRIPTION;
  if (workflow) {
    return (
      `A Next.js 16 app, created for the MTHDS method in [\`methods/${methodDir}/\`](methods/${methodDir}/),` +
      " which runs as a workflow on Mistral rather than through the [Pipelex](https://pipelex.com) API:" +
      " see [`docs/mistral-workflows.md`](docs/mistral-workflows.md). Each method's input form and" +
      " result view are rendered from its own contract."
    );
  }
  return (
    `A Next.js 16 app, created for the MTHDS method in [\`methods/${methodDir}/\`](methods/${methodDir}/),` +
    " that runs its methods through the [Pipelex](https://pipelex.com) API with" +
    " [`@pipelex/sdk`](https://www.npmjs.com/package/@pipelex/sdk), rendering each method's" +
    " input form and result view from its own contract."
  );
}

export function transformClaudeMd(text, names, opts) {
  text = stripTemplateOnly(text, "CLAUDE.md");
  if (text.includes(CLAUDE_DESCRIPTION)) {
    text = text.replace(
      CLAUDE_DESCRIPTION,
      literally(claudeDescriptionLine(opts.methodDir, opts.workflow)),
    );
  } else {
    warn("CLAUDE.md: template description line not found; left as-is.");
  }
  if (opts.clean) {
    text = stripTemplateParagraph(text);
  }
  return applyPackageName(text, names);
}

// `title: "…"` and `description: "…"` in src/site.ts — a double-quoted string
// literal after the key, possibly on the next line.
const SITE_TITLE = /(\btitle:\s*)"(?:[^"\\\n]|\\.)*"/;
const SITE_DESCRIPTION = /(\bdescription:\s*)"(?:[^"\\\n]|\\.)*"/;

/**
 * Write the app's identity into `src/site.ts` as string literals. The page
 * heading, the browser title and the meta description all read them, so this
 * is the only place the title lands and nothing is ever written as JSX text.
 */
export function transformSite(text, names, opts) {
  // Only the object is rewritten — the doc comment above it names both keys too.
  const at = text.indexOf("export const SITE");
  if (at === -1) {
    warn("src/site.ts: `export const SITE` not found; left as-is.");
    return text;
  }
  let body = text.slice(at);
  for (const [pattern, value, label] of [
    [SITE_TITLE, names.title, "title"],
    [SITE_DESCRIPTION, opts.description, "description"],
  ]) {
    if (pattern.test(body)) {
      body = body.replace(pattern, (_match, key) => `${key}${JSON.stringify(value)}`);
    } else {
      warn(`src/site.ts: the ${label} string was not found; left as-is.`);
    }
  }
  return text.slice(0, at) + body;
}

export function transformLicense(text, opts) {
  const lic = opts.lic;
  if (lic.kind === "mit") {
    if (!text.includes("Permission is hereby granted")) {
      warn(
        "LICENSE does not look like the MIT text (license changed on a previous run?) —" +
          " package.json will say MIT; fix LICENSE manually.",
      );
    }
    // Keep the MIT text; only refresh the copyright line when we have a
    // holder to put there (don't silently bump the template holder's year).
    if (lic.holder) {
      const line = /Copyright \(c\) \d{4} .*/;
      if (line.test(text)) {
        text = text.replace(line, literally(`Copyright (c) ${lic.year} ${lic.holder}`));
      } else {
        warn("LICENSE: copyright line not found; left as-is.");
      }
    } else {
      warn("LICENSE copyright line left untouched — pass --license-holder to claim it.");
    }
    return text;
  }
  const holder = lic.holder || "<COPYRIGHT HOLDER>";
  if (!lic.holder) {
    warn("no --license-holder given; LICENSE gets a placeholder holder.");
  }
  if (lic.kind === "proprietary") {
    return PROPRIETARY_LICENSE.replaceAll("{year}", literally(String(lic.year))).replaceAll(
      "{holder}",
      literally(holder),
    );
  }
  warn(
    `LICENSE becomes a stub for '${lic.npmField}' (used verbatim — SPDX ids are case-sensitive,` +
      ` e.g. Apache-2.0). Replace it with the full license text.`,
  );
  return OTHER_LICENSE.replaceAll("{year}", literally(String(lic.year)))
    .replaceAll("{holder}", literally(holder))
    .replaceAll("{spdx}", literally(lic.npmField));
}

/**
 * The template's changelog chronicles the template, not the user's project.
 * Start the new project's history at the reset version (matching the
 * package.json reset) in the `## [vX.Y.Z] - date` format.
 */
export function resetChangelog(_text, opts) {
  return `# Changelog

## [v${RESET_VERSION}] - ${opts.date}

### Added

- Initial project, created from the [${TEMPLATE_NAME}](${TEMPLATE_URL}) template
`;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export const TARGETS = [
  { rel: "package.json", transform: transformPackageJson },
  { rel: "mistral.json", transform: transformMistralJson },
  { rel: "README.md", transform: renderReadme },
  { rel: "CLAUDE.md", transform: transformClaudeMd },
  // AGENTS.md carries the template name in its heading only; its rules are
  // generic to any project built from this template, but for the one about
  // `make create`, which is the template's alone. Like CLAUDE.md, it is read by
  // coding agents as instructions, so only the checked package name goes in.
  {
    rel: "AGENTS.md",
    transform: (text, names) => applyPackageName(stripTemplateOnly(text, "AGENTS.md"), names),
  },
  { rel: "Makefile", transform: (text) => stripTemplateOnly(text, "Makefile") },
  { rel: "docs/ci.md", transform: (text) => stripTemplateOnly(text, "docs/ci.md") },
  { rel: "docs/input-form.md", transform: (text) => stripTemplateOnly(text, "docs/input-form.md") },
  { rel: "LICENSE", transform: (text, _names, opts) => transformLicense(text, opts) },
  { rel: "CHANGELOG.md", transform: (text, _names, opts) => resetChangelog(text, opts) },
  { rel: "src/site.ts", transform: transformSite },
];

/**
 * Format a file's new content through the repo's own Prettier, so the checks
 * pass without a `make format`. Prettier is a dev dependency, resolved from this
 * script's own location; when it is missing the content is kept as-is and the
 * caller is told once. A file Prettier has no parser for (LICENSE) is left alone.
 */
let prettierModule;
async function loadPrettier() {
  if (prettierModule === undefined) {
    try {
      prettierModule = await import("prettier");
    } catch {
      warn("prettier is not installed — files are written unformatted; run `make format`.");
      prettierModule = null;
    }
  }
  return prettierModule;
}

async function formatted(filePath, content) {
  const prettier = await loadPrettier();
  if (!prettier) return content;
  const info = await prettier.getFileInfo(filePath);
  if (info.ignored || info.inferredParser === null) return content;
  const options = await prettier.resolveConfig(filePath);
  return prettier.format(content, { ...options, filepath: filePath });
}

export async function run(root, names, opts) {
  // Guard: confirm this actually is the unbootstrapped template before we
  // start rewriting things — in a wrong directory or an already-bootstrapped
  // repo, proceeding would clobber that project's version, changelog and
  // identity. --force is the explicit opt-in for confirmed re-runs.
  const pkgPath = path.join(root, "package.json");
  if (!fs.existsSync(pkgPath)) {
    fail(`no package.json found in ${root} — run this from the project root.`);
  }
  const pkgText = fs.readFileSync(pkgPath, "utf8");
  if (JSON.parse(pkgText).name !== TEMPLATE_NAME) {
    if (!opts.force) {
      fail(
        `package.json's name is not "${TEMPLATE_NAME}" — this doesn't look like the` +
          ` un-bootstrapped template. Pass --force only if you really mean to re-bootstrap this` +
          ` repo (the changelog and the README will be rewritten again).`,
      );
    }
    warn(`package.json's name is not "${TEMPLATE_NAME}"; proceeding (--force).`);
  }

  console.log(`Bootstrapping template -> ${JSON.stringify(names.title)}`);
  console.log(
    `  name=${names.name}  title=${names.title}  mistral=${mistralAppName(opts.folder)}  license=${opts.lic.npmField}`,
  );
  if (opts.dryRun) {
    console.log("  (dry run — no files will be modified)");
  }
  console.log("");
  console.log("Edits:");

  // Transform and format everything first, write second: a transform or a
  // formatter that throws (e.g. on a hand-mangled package.json) must not leave
  // a half-applied tree.
  const edits = [];
  for (const target of TARGETS) {
    const filePath = path.join(root, target.rel);
    if (!fs.existsSync(filePath)) {
      warn(`${target.rel}: not found, skipped.`);
      continue;
    }
    const original = fs.readFileSync(filePath, "utf8");
    const updated = await formatted(filePath, target.transform(original, names, opts));
    if (updated === original) continue;
    edits.push({ rel: target.rel, filePath, updated });
  }
  const removals = REMOVALS.filter((rel) => fs.existsSync(path.join(root, rel)));

  for (const edit of edits) {
    if (opts.dryRun) {
      console.log(`  edit    ${edit.rel}`);
    } else {
      fs.writeFileSync(edit.filePath, edit.updated, "utf8");
      console.log(`  edited  ${edit.rel}`);
    }
  }
  for (const rel of removals) {
    // A directory is shown with its trailing slash, a file without.
    const shown = fs.statSync(path.join(root, rel)).isDirectory() ? `${rel}/` : rel;
    if (opts.dryRun) {
      console.log(`  remove  ${shown}`);
    } else {
      fs.rmSync(path.join(root, rel), { recursive: true, force: true });
      console.log(`  removed ${shown}`);
    }
  }
  if (edits.length === 0 && removals.length === 0) {
    console.log("  (no content changes)");
  }
  console.log("");
  console.log(
    `Done. ${edits.length} file(s) ${opts.dryRun ? "would be " : ""}edited, ` +
      `${removals.length} template-only path(s) ${opts.dryRun ? "would be " : ""}removed.`,
  );
  if (!opts.dryRun) {
    // One command per line, run one after the other: Windows PowerShell 5.1 has
    // no `&&` to chain them, and refuses a typed `npm` under its default
    // execution policy, where `npm.cmd` runs in every Windows shell.
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    console.log(
      "\nNext: sync the lock file (npm ci in CI validates its name/version), then run the gates:",
    );
    console.log(`  ${npm} install --package-lock-only`);
    console.log(`  ${npm} run all`);
    console.log("Then review with `git status` and `git diff` before committing.");
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const FLAGS = {
  "--name": "name",
  "--title": "title",
  "--description": "description",
  "--method-dir": "methodDir",
  "--mistral-workflow": "workflow",
  "--author-name": "authorName",
  "--author-email": "authorEmail",
  "--repo-url": "repoUrl",
  "--license": "license",
  "--license-holder": "licenseHolder",
  "--license-year": "licenseYear",
  "--root": "root",
};
const SWITCHES = { "--clean": "clean", "--dry-run": "dryRun", "--force": "force" };

export function parseArgs(argv) {
  const args = { clean: false, dryRun: false, force: false, root: "." };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg in SWITCHES) {
      args[SWITCHES[arg]] = true;
    } else if (arg in FLAGS) {
      const value = argv[i + 1];
      // A value starting with "--" almost certainly means the real value was
      // dropped and the next flag would be swallowed (e.g. --dry-run becoming
      // a description — and the run turning real). Fail loudly instead.
      if (value === undefined || value.startsWith("--")) fail(`missing value for ${arg}`);
      args[FLAGS[arg]] = value;
      i += 1;
    } else {
      fail(`unknown argument ${JSON.stringify(arg)}`);
    }
  }
  if (!args.name) fail("--name is required (npm package name, e.g. 'invoice-extractor')");
  if (!args.description) fail("--description is required (one-line project description)");
  return args;
}

export async function main(argv) {
  const args = parseArgs(argv);
  const name = args.name.trim();
  validateName(name);
  const title = (args.title || titleFromName(name)).trim();
  if (!title) fail("--title is empty");
  const description = args.description.trim();
  if (!description) fail("--description is empty");
  const methodDir = args.methodDir === undefined ? null : args.methodDir.trim();
  if (methodDir !== null) validateMethodDir(methodDir);
  const names = { name, title };

  const rawYear = (args.licenseYear || "").trim();
  if (args.licenseYear !== undefined && !/^\d{4}$/.test(rawYear)) {
    fail(`invalid --license-year ${JSON.stringify(args.licenseYear)} (expected e.g. 2026)`);
  }
  const year = rawYear ? Number.parseInt(rawYear, 10) : new Date().getFullYear();
  const lic = resolveLicense(args.license, (args.licenseHolder || "").trim() || null, year);

  const authorName = (args.authorName || "").trim() || null;
  const authorEmail = (args.authorEmail || "").trim() || null;
  // A bare "<email>" author field is malformed npm metadata; name-only is fine.
  if (authorEmail && !authorName) {
    fail("--author-email given without --author-name — provide the author's name too.");
  }

  const opts = {
    description,
    methodDir,
    workflow: (args.workflow || "").trim() || null,
    authorName,
    authorEmail,
    repoUrl: (args.repoUrl || "").trim().replace(/\/+$/, "") || null,
    lic,
    clean: args.clean,
    force: args.force,
    dryRun: args.dryRun,
    date: localDate(),
  };
  const root = path.resolve(args.root);
  // The app on Mistral is named after the project's folder (transformMistralJson).
  opts.folder = path.basename(root);
  await run(root, names, opts);
}

// Only execute when invoked directly (`node bootstrap.mjs ...`) — importing
// the module (e.g. from the anchor-drift test) must not run the CLI.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
