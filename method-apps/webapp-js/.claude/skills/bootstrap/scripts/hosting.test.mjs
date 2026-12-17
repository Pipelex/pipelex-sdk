// @vitest-environment node
//
// The files that host the app, `Dockerfile`, `.dockerignore` and `mistral.json`,
// held to each other and to the tree they build. No check builds the image, so
// what these tests catch is the drift that would only show in a deployment.
//
// They sit with the bootstrap because they prove what the template ships:
// `create` runs them once over the project it made, named, and removes them with
// this skill, so a project is free to change how it is hosted.

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { URL, fileURLToPath } from "node:url";

import { TEMPLATE_NAME, mistralAppName } from "./bootstrap.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

const pkg = JSON.parse(read("package.json"));
const mistral = JSON.parse(read("mistral.json"));
const [app] = mistral.modules;
/** The Dockerfile's instructions, without its comments. */
const instructions = read("Dockerfile")
  .split("\n")
  .filter((line) => line !== "" && !line.startsWith("#"));
/** Those of the stage `mistral.json` builds, its `FROM` first. */
const runtime = instructions.slice(
  instructions.findIndex((line) => line.endsWith(` AS ${app.build.target}`)),
);

describe("the Dockerfile", () => {
  it("builds every stage on the Node major the package declares", () => {
    const major = /^>=(\d+)\./.exec(pkg.engines.node)[1];
    const stages = instructions.filter((line) => line.startsWith("FROM "));
    expect(stages.length).toBeGreaterThan(1);
    for (const stage of stages) expect(stage).toMatch(new RegExp(`^FROM node:${major}-`));
  });

  it("copies the methods into the runtime image, and only what the build holds", () => {
    const copied = runtime
      .filter((line) => line.startsWith("COPY "))
      .flatMap((line) => line.split(" ").filter((word) => word.startsWith("/app/")));
    expect(copied).toContain("/app/methods");
    // A source that is not there fails the image build, as a `public/` this app
    // does not have would.
    const built = new Set(["/app/node_modules", "/app/.next"]);
    for (const source of copied.filter((each) => !built.has(each))) {
      const rel = source.slice("/app/".length);
      expect(fs.existsSync(path.join(REPO_ROOT, rel)), rel).toBe(true);
    }
  });

  it("serves as a user that is not root", () => {
    const users = runtime.filter((line) => line.startsWith("USER "));
    expect(users).toHaveLength(1);
    expect(users[0]).toMatch(/^USER [1-9]\d*$/);
  });

  it("names no Pipelex key or base URL, which the host gives the container", () => {
    expect(instructions.join("\n")).not.toContain("PIPELEX_");
  });
});

describe(".dockerignore", () => {
  it("keeps every env file but the example out of the build", () => {
    const patterns = read(".dockerignore").split("\n");
    expect(patterns).toContain("**/.env*");
    expect(patterns.filter((line) => line.startsWith("!"))).toEqual(["!.env.example"]);
  });

  it("keeps a method snapshot, as confidential as the method, out of the build", () => {
    expect(read(".dockerignore").split("\n")).toContain("*.snapshot.json");
  });
});

describe("mistral.json", () => {
  it("names the app after the project's folder, in the characters Mistral accepts", () => {
    // The template, which still has its `create` script, carries its own package
    // name as the placeholder the bootstrap replaces.
    const folder = pkg.scripts.create ? TEMPLATE_NAME : path.basename(path.resolve(REPO_ROOT));
    expect(mistral.name).toBe(mistralAppName(folder));
    expect(mistral.name).toMatch(/^[a-z0-9-]{1,63}$/);
  });

  it("carries no deployment, which the Mistral CLI writes", () => {
    expect(mistral).not.toHaveProperty("deployment");
  });

  it("builds the Dockerfile's runtime stage and starts it on the port it exposes", () => {
    expect(mistral.modules).toHaveLength(1);
    expect(app.build.dockerfile).toBe("Dockerfile");
    expect(runtime[0]).toMatch(/^FROM .* AS runtime$/);
    expect(runtime).toContain(`EXPOSE ${app.port}`);
    expect(runtime.join("\n")).toMatch(new RegExp(`\\bPORT=${app.port}\\b`));
    const cmd = JSON.parse(runtime.at(-1).replace(/^CMD /, ""));
    expect(app.deploy.startCommand).toBe(`${cmd.join(" ")} -p ${app.port}`);
  });
});
