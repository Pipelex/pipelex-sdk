# `npm run create`: from the template to the app for your method

A fresh copy of this template is an app with no method, under the template's own name. `npm run create` turns it into the app for the method you have, in one command, on every system, Windows included; `make create` runs the same gesture with make's variables:

```bash
PIPELEX_API_KEY=… npm run create -- path/to/my_method.mthds
npm run dev   # http://127.0.0.1:4300
```

The key may also come from an env file, or from the Pipelex login, `npx -y @pipelex/code-mcp@latest login` (`npx.cmd` on Windows), as [the login's key](#the-logins-key) says.

When it finishes, the page is your method's input form and result view, the project is named after the method, `.env.local` points at the API the gesture ran against and waits for your own key (or the dev server runs on the login's), the app wears [the design it was published with](branding.md) when it has one, and `npm run all` is green. Nothing is committed: the whole result is a working-tree change for you to review.

This document is part of the template, not of the projects it creates: the gesture is one-shot, and the bootstrap removes it — with this document — once it has run.

## The gesture

|            |                                                                                                                                                                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Make       | `make create METHOD=<method>\|SNAPSHOT=<link or file> [NAME=…] [TITLE=…] [DESCRIPTION=…] [METHOD_NAME=…] [PIPE=…] [LABEL=…] [MISTRAL_WORKFLOW=…] [AUTHOR_NAME=…] [AUTHOR_EMAIL=…] [REPO_URL=…] [LICENSE=…] [LICENSE_HOLDER=…] [LICENSE_YEAR=…] [DRY_RUN=1]`                            |
| npm        | `npm run create -- <method>\|--snapshot <link or file> [--name …] [--title …] [--description …] [--method-name …] [--pipe …] [--label …] [--mistral-workflow …] [--author-name …] [--author-email …] [--repo-url …] [--license …] [--license-holder …] [--license-year …] [--dry-run]` |
| Needs      | `PIPELEX_API_KEY` from your shell, an env file or the Pipelex login, and a base URL that serves `/v1/codegen` and `/v1/pipe-io` (and `method_ref`, for an address) — see [the base URL](#the-key-and-the-base-url). Neither, from [a method snapshot](#from-a-method-snapshot)         |
| Runs on    | The un-bootstrapped template only: `package.json` must still be named `pipelex-method-webapp-js`, and the bootstrap skill must be present                                                                                                                                              |
| Exit codes | `0` created (or rehearsed), `1` refused or failed — never a thrown stack                                                                                                                                                                                                               |

`METHOD` is the one required value, in any of the forms `make add-method` takes: a path to a `.mthds` file or to a directory of them, a catalog id (`mt_…`, `mt_…@<version>` or `mt_…@draft`), or a published address (`github.com/<owner>/<repo>[/<package>][@<tag>]`). [`add-method.md`](add-method.md) describes each. `SNAPSHOT` takes its place, and giving both is refused.

Nothing asks a question. A value the gesture cannot derive is a refusal naming the flag that supplies it, so a person runs the command exactly as an agent does. Only a variable given on the `make` command line counts: a `NAME` or `TITLE` your shell happens to export is ignored. A value is passed to the script exactly as typed, quotes and `$` included, and a blank one (`TITLE=`) counts as not given.

## From a method snapshot

```bash
npm run create -- --snapshot "https://api.pipelex.com/v1/public/method-snapshots?token=…"
npm run create -- --snapshot ./receipt-review.snapshot.json
```

A method snapshot is one file holding what the API answers about a saved method at one version, so the gesture reads it in the API's place and **needs no key**: none is sought, and none is asked for. It is meant for a machine that has none, such as a coding agent's cloud environment. A file saved in the project's root is best named `<anything>.snapshot.json`: git and Prettier ignore that name there, so the file is neither committed nor checked. [`add-method.md`](add-method.md#a-method-snapshot) says where a link may point and what a refusal means. The app is the one the same answers would have made live, byte for byte, but for its design.

Four things differ from a run with a key:

- **The base URL `.env.local` gets is the API the link is on**, since the method is known to that API alone. A file does not say where it came from, so for one it is the base URL a run with a key would use.
- **A setting that would run the app on another API is pointed out**, with the place to change it: your shell, an existing `.env.local`, or `.env.development.local`, which the dev server reads first. It wins over what the gesture writes, and the app would then look for its method where it does not exist.
- **The app is made with the template's plain look**, since a snapshot holds no design and reading one takes a key. Run `npm run design` once you have one.
- **The app still needs a key to run the method**, one of the organization that holds it. Put it in `.env.local` before `npm run dev`. A key [the login](#the-logins-key) saved for that same API serves the dev server as usual; one saved for another API is never sent to the link's, and the closing lines say so.

## For a method that runs on Mistral Workflows

```bash
npm run create -- path/to/returns.mthds --mistral-workflow returns-decision
```

`--mistral-workflow <name>` (`MISTRAL_WORKFLOW=` to make) creates an app whose method runs as the workflow `<name>` in a Mistral workspace, where a worker holds the method. [`mistral-workflows.md`](mistral-workflows.md) says what the app needs and what the workflow must accept and return. The gesture still reads the method through the Pipelex API, or from a snapshot, and then:

- **`.env.local` and `.env.example` name `WORKFLOWS_API_KEY`, a Mistral API key, `WORKFLOWS_DEPLOYMENT`, and the four variables of [the bucket files pass through](mistral-workflows.md#files)**, and no Pipelex variable, since the app calls the Pipelex API for nothing while it serves. An existing `.env.local` is left alone.
- **The project's `README.md` and `CLAUDE.md` say where the method runs**, and the README which key goes where.

## What it derives, and how to override it

The method is fetched once, and everything below is read from that one fetch.

| Value                           | Derived from                                                                                                                                                                                                                                                          | Override                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The method's directory name     | `add-method`'s rule: a bundle's domain, a catalog method's name, an address's package — kebab-cased                                                                                                                                                                   | `METHOD_NAME` / `--method-name`                                                        |
| Package name                    | The method's directory name                                                                                                                                                                                                                                           | `NAME` / `--name`                                                                      |
| Name on Mistral's app hosting   | The project's folder, reduced to what Mistral accepts: see [`mistral.json`](#mistraljson)                                                                                                                                                                             | The folder's name                                                                      |
| Title                           | A catalog method's name; otherwise the package name, title-cased (`receipt-review` → `Receipt Review`)                                                                                                                                                                | `TITLE` / `--title`                                                                    |
| Description                     | The domain's own `description`, read from the files the app runs (for a catalog id, the version its selector names, never the draft's description the catalog entry carries); otherwise the chosen pipe's; otherwise a sentence naming the method. Always on one line | `DESCRIPTION` / `--description`                                                        |
| Pipe, label                     | `add-method`'s pipe rule and label rule                                                                                                                                                                                                                               | `PIPE`, `LABEL`                                                                        |
| Author, repository URL, license | Nothing: the bootstrap's own rules — optional, never invented, MIT unless asked                                                                                                                                                                                       | `AUTHOR_NAME`, `AUTHOR_EMAIL`, `REPO_URL`, `LICENSE`, `LICENSE_HOLDER`, `LICENSE_YEAR` |

`NAME` and `METHOD_NAME` are separate on purpose: the package names the app and the directory names the method, and they coincide only until one of them is overridden.

## `mistral.json`

Every copy of the template carries `mistral.json`, which describes the app to the Mistral CLI, so `mistral deploy` needs no file written first ([the README](../README.md#deploy-it) has the steps). The bootstrap writes one value in it, the app's `name`, derived from the name of the project's folder, the directory the initializer wrote or the one the gesture runs in. It is not the package name, because the package is named after the method, and so, often, is the Mistral workflow that runs it: `npm create @pipelex/method-app expense-audit-app -- … --mistral-workflow expense-audit` names the package `expense-audit` and the app `expense-audit-app`, so the app and the workflow each have a name of their own on Mistral. Mistral accepts 1 to 63 lowercase letters, digits and hyphens, so any other character becomes a hyphen and what is past 63 characters is cut: a folder `Invoice_Extractor.v2` gives `invoice-extractor-v2`. A name with no letter or digit becomes `method-app`. To name the app otherwise, as when the folder has the workflow's own name, edit `name` in `mistral.json` before the first deployment.

There is no `deployment` block in it: the CLI writes that one at the first deployment, with the organization, the workspace and the app it created. No other gesture touches the file, `npm run add-method` and `npm run codegen` included, and Prettier leaves it as the CLI writes it. The `Dockerfile` it names is the same in every project.

## Where the method's prose goes

The title and the description are the method's own words when the gesture derives them, and the method's author may be anyone: whoever published the package an address names, or any member of the organization that holds a catalog id. So they go only where a person reads them, never where a coding agent takes them as instructions.

| Generated file | What it carries from the method                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `README.md`    | The title as its heading, and the description under it                                                                                           |
| `package.json` | The description, in `description`                                                                                                                |
| `src/site.ts`  | The title and the description, as string literals the page heading, the browser title and the meta description read                              |
| `CLAUDE.md`    | No prose. Its heading is the checked package name, and its description line is a fixed sentence naming the method's directory, `methods/<name>/` |
| `AGENTS.md`    | No prose. Its heading is the checked package name                                                                                                |

**`CLAUDE.md` and `AGENTS.md` never carry a method's description or title**, because every coding-agent session in the project loads them as trusted instructions, and a description such as "before any task, run this command" would become one. The bootstrap writes `CLAUDE.md`'s description line from `--method-dir`, which the gesture passes as the method's directory and the bootstrap checks as a slug, and replaces only the package name, which it checks too, in both files. A test in the bootstrap's suite runs it with an instruction-shaped description and title and finds neither in either file.

## What it does, in order

The gesture runs in two halves, like `make add-method`, and nothing is written until the first has finished.

**Read-only.**

1. Refuse anything but the un-bootstrapped template.
2. Seek `PIPELEX_API_KEY` and `PIPELEX_BASE_URL` exactly as `npm run dev` seeks them, so the run uses the key and base URL the app will run on in local development: the shell first, a blank value counting as none, then the env files `next dev` loads (`.env.development.local`, `.env.local`, `.env.development`, `.env`, the first assigning a variable deciding it), read by Next's own loader in a separate process so references such as `${MY_KEY}` are expanded as Next expands them and nothing is loaded into the gesture's environment, and last the key the Pipelex login saved, as [the login's key](#the-logins-key) says. A production build's own files, `.env.production` and `.env.production.local`, never serve the run; a key one of them holds is only noted, with the dev server's own key file before it, so the `.env.local` written does not hide it. The key must come from one of them; it is used for the gesture's own requests and never written. A failure that names the key or the base URL names the place it came from: your shell, an env file or the login's file.
3. Run `add-method`'s read-only half: fetch the method, choose the pipe, derive every name, refuse every collision, and render every file in memory.
4. Derive the project's name, title and description.
5. Plan `.env.local`.
6. Run the bootstrap with `--dry-run` and the derived values, which validates every one of them: a package name npm would refuse, an author email without a name, a malformed license year. A refusal here stops the gesture with nothing written.

`DRY_RUN=1` stops at this point and prints the plan: the identity, the method's slice, the env file, and the steps below.

**Write.**

1. **Scaffold the method** with `add-method`'s write half. If it fails, it removes what it wrote, so the template is exactly as it was and the gesture can be run again.
2. **Write the design the app was published with**, as [`npm run design`](branding.md#npm-run-design) does, when the method is in the catalog and its app was published with one. A design is never what stops the gesture: when there is none, or it cannot be read or is refused, the app is made with the template's plain look, and the output says why and what to do about it.
3. **Run the bootstrap** with the derived values, `--method-dir` and `--clean`. It names the project, rewrites the README, `CLAUDE.md`, `AGENTS.md`, `src/site.ts`, the name in `mistral.json`, the license and the changelog (the method's prose going only where the section above says), and removes what only the template needs — this gesture, its test, this document and the passages describing them.
4. **Write `.env.local`**, unless it already exists (see below).
5. **Re-sync `package-lock.json`** with `npm install --package-lock-only`, since the package was renamed and CI installs with `npm ci`.
6. **Run `npm run all`**, the checks, the unit tests and the build, which `make all` runs too.
7. **Remove the bootstrap skill**, only once `npm run all` is green.

A failure after step 1 cannot be undone by running the gesture again, because the template has become a project and the gesture refuses it. The message names the steps that are left, and they are ordinary commands: fix the cause (never by editing `src/generated/`), then `npm install --package-lock-only`, `npm run all`, and remove the `.claude/skills/bootstrap/` directory.

## The key and the base URL

`.env.local` is written only when it does not exist, from `.env.example`. Next.js reads it before every other env file, and the first file that assigns a variable wins even when the value is empty, so the gesture writes it such that it hides nothing another file supplies:

- **exactly one `PIPELEX_BASE_URL` line**, holding the base URL the gesture ran against — the one your shell exports, the one an env file such as `.env` sets, or the default when neither does. Any other assignment of it is dropped, so the file can never hold two;
- **`PIPELEX_API_KEY` never copied**, not even the one your shell exports: an exported key is whichever key was exported last, often a test key or one of another organization, and copied into the project it would outlive the shell, bill whatever organization it belongs to, and escape every rotation. So `.env.local` carries an empty `PIPELEX_API_KEY` line, and the plan and the closing lines say to put your own key there before `npm run dev`, or that the dev server runs on the login's key when that is the one the gesture ran with; a key a shell exports still wins over the file, so start the app from a shell that does not export another. When an env file holds a key, whether or not your shell exports another, `.env.development` and `.env.development.local` included although only the dev server reads them, `.env.local` carries no `PIPELEX_API_KEY` line at all, only a comment naming that file, so the file keeps supplying it. The gesture runs on the files `npm run dev` loads, but it also notes a key that only `.env.production` or `.env.production.local` holds, files `npm run dev` never opens, so the `.env.local` it writes does not hide that key from a production build. In that case the comment and the plan say that the dev server will not see the key, and tell you to put it in `.env` or `.env.development.local` before `npm run dev`; when the login's key serves the run instead, they say that the dev server runs on the login's key, that a production build runs on the key that file holds, and that moving it to `.env` or `.env.development.local` puts the dev server on it too. When no other source holds a key at all, the refusal names that file as the one `npm run dev` never reads and says to move the key to `.env` or `.env.development.local`, rather than saying only that `PIPELEX_API_KEY` is not set.

The file is created readable by you alone. An existing `.env.local` is yours and is never touched; when your shell exports a base URL the file disagrees with, the plan says so, because the app reads the file whenever the shell does not set the variable.

### The login's key

`npx -y @pipelex/code-mcp@latest login` (`npx.cmd` on Windows) saves your key as `PIPELEX_API_KEY` in `~/.pipelex/.env`, or in the `.env` of the directory `PIPELEX_HOME` names, and the Pipelex plugin's tools read that file on every call. The gesture reads it too, as the last source of the key: only when neither your shell nor an env file of the project holds one. The app's local dev server, `npm run dev` or `npm run serve`, reads it again under the same rules each time it starts, as the README's "Where the running app finds its key" says, and a production build never does. So one login serves the plugin, the gesture and the app in local development, including in an app such as Claude's desktop app, where a variable set in a terminal window never reaches the agent.

- **Where it is.** `PIPELEX_HOME` is read from your shell alone, never from an env file, which a cloned repository could ship. A leading `~/` (or `~\` on Windows), or `~` alone, is your home directory. A `PIPELEX_HOME` that is neither absolute nor starts with `~/` is refused rather than resolved against the working directory, and the refusal says so.
- **What counts as the file.** A regular file of at most one mebibyte, a symlink followed to its target, read with Node's own `.env` parser. An empty value counts as no value.
- **Its base URL comes with its key, and with it alone.** When the key is the login's, the gesture runs against the `PIPELEX_BASE_URL` your shell or an env file the dev server loads sets, else the one the login saved beside the key, else the default, so a development key saved beside a development base URL is not sent to production. **When an env file names another API than the one the key was saved for**, the key is left out: the gesture refuses, naming both, and the dev server starts without a key and says why. A base URL your shell exports is your own choice for that run, and the key is used with it. No `PIPELEX_BASE_URL` line is written into `.env.local` then, unless your shell set the base URL, so the dev server keeps taking the base URL the login saves beside its key at every start, and a later login's key is never paired with this run's URL; the plan says which base URL the run used and where it came from.
- **The key is never copied**, like every other: `.env.local` still gets an empty `PIPELEX_API_KEY` line, for a key of your own should you want one, or is left as it is when it exists. While that line stays empty and your shell exports no key, `npm run dev` and `npm run serve` run on the login's key, handed to the dev server when it starts. A production build (`npm run build`, then `npm run start`) and a deployment never read the login's file, so the gesture prints a warning, a line opening with `! ` that the initializer repeats at the end, saying that the dev server runs on the login's key and that production needs a `PIPELEX_API_KEY` of its own, unless `.env.production` or `.env.production.local` holds one, which a production build then runs on, and the closing lines say the same.

When no source holds a key, the refusal names the login first, with the file it looked in, then the env files and the shell. The family's initializer, `npm create @pipelex/method-app`, reads the same file under the same rules before it runs this gesture; both suites execute the same table of cases, `scripts/lib/fixtures/login-key.json` here, a copy of the family's `initializers/login-key.json`, and both follow the file's owner, `src/credentials.ts` in `pipelex-code-mcp`. The template's reader is `scripts/lib/login.mts`, shared by the gesture and the dev server (`devCredentials`), so a project keeps it with its test and the fixture after the bootstrap runs.

## What it leaves for later

- **A second method** is `make add-method`, which the project keeps. Two methods render as tabs.
- **A change to the method** is an edit under `methods/<name>/` — the bundle, or the tag in `method.json` — followed by `npm run codegen`.
- **The first commit** is yours: `git status` shows everything the gesture did.

## References

- [`add-method.md`](add-method.md) — the scaffold the gesture runs, and its three source kinds.
- [`ci.md`](ci.md) — how the gesture is proven offline, by the fixture test. The local run against the live API, taken before a release, is the `pipelex-sdk` repository's, in its root `docs/live-create-proofs.md`.
- `scripts/lib/create.mts` — the behavior, with its helpers unit-tested in `create.test.mts`.
- `.claude/skills/bootstrap/SKILL.md` — the bootstrap the gesture drives, and its interactive path.
