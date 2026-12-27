# The `.mthds` hook bundle

`dist-hooks/check.mjs` is the post-edit hook that checks a `.mthds` file after a coding agent edits it. It is built from `src/hooks/` by `npm run build:hook` and vendored by `pipelex-plugins`, which runs it after edits in Claude Code, Codex and Mistral Vibe (see [`architecture.md`](./architecture.md#hook-bundle-dist-hookscheckmjs) for how it is built and distributed). This page covers which file the hook checks on each platform, and in particular how it finds the file a Codex patch wrote.

## What the hook does with a file

Each file goes through three stages: a local lint that blocks on any diagnostic, a local format that rewrites the file when its layout changes, and a validation by the hosted API (`POST /v1/validate`) that blocks on an invalid verdict and adds a non-blocking note about pending pipe signatures. The hook fails open: when the engine cannot load, when `PIPELEX_API_KEY` is unset or the API cannot be reached, the stage that could not run passes silently and the others stand. When several files are checked, one block among them wins and the notes are joined, and each file is read when its turn comes, so an edit made to it while an earlier file was being validated is checked rather than overwritten. The hook always exits 0, since its verdict is on stdout.

An invalid verdict blocks with the server's Markdown rendering of it, which the hook always asks for, forwarded verbatim. When the server sends none, the hook words the block itself: the file that failed, the verdict's message, then one line for each fault the verdict lists in `errors[]`, each an MTHDS problem item named by its code, its sentence and where it happened, with its suggested fix, when it carries one, on a line of its own. The place and the fix are worded by the `mthds` package's `formatLocation` and `formatSuggestedFix`, as every MTHDS client words them, and a fix of a safety the hook does not know is shown as unsafe:

```text
Validation failed for /work/methods/greeting/greeting.mthds:

The method does not validate.

- `method.input_undeclared`: Pipe 'greet_visitor' reads names its inputs do not declare: visitor. (pipe 'greet_visitor', file 'greeting.mthds')
- `method.model_unknown`: The llm model 'gpt-5.1' is not one the runtime knows. (pipe 'greet_visitor')
  - Suggested fix (safe, rename-model): Use the model 'gpt-5' in place of 'gpt-5.1'.
```

The hook reads each item member by member, with the SDK's `readProblemItems`, as every verdict of the SDK is read ([`errors.md`](./errors.md#a-verdicts-problem-items)): an entry with no string `code` or `detail` names no fault and is skipped, and a `location` or a `suggested_fix` the standard's own check refuses is left out of its item, so a malformed member never costs the agent the fault it belongs to. The verdict, never its wording, decides the block: an invalid verdict whose faults cannot be read still blocks, with its message. The older `validation_errors[]` list is not read.

The validation sends the method's tree around the file, the tree a run of the method would send: the edited file's directory listed by the `mthds` package's lister under the MTHDS standard's membership rule, so it is rooted at the nearest `METHODS.toml` at or above that directory, else at the directory itself, and holds every file the rule keeps — every bundle of the method, and every file a step reads, such as the template a `PipeDocGen` step names in `template_file`, under its tree path — while hidden entries, `node_modules`, `__pycache__`, what a `.gitignore` inside the tree keeps out and a run's inputs file never travel ([`method-trees.md`](./method-trees.md#the-four-forms-of-a-tree)), and neither does a file that looks like a secret ([below](#secrets-stay-home)). A method that fills a template thus validates as it would load from disk, its template checked by the dry run, and a step whose template file the tree does not hold makes the verdict say so, which blocks until the file is written. The client sends the tree inline when small and by hash otherwise, uploading the files the API lacks. The whole validation runs under one ten-second deadline, the version handshake, the blob route, the uploads and the validation request together, and the deadline stops whichever of them is under way when it runs out. Validation passes silently, as when the API cannot be reached, when that deadline runs out, when the tree holds a symbolic link or a directory the lister cannot read, when the edited file is not in its own tree because the rule keeps it out, when a file of the tree changes between its listing and its reading, when a file of the tree fails to upload, and past the hook's own caps: 100 files, 5 MiB for one of them or 12 MiB in all, each checked while the tree is listed, before any file is read.

### How the format is written

When the format changes nothing, the file is not written at all. When it changes the layout, the hook does not write into the user's file: it writes the formatted text to a temporary file in the same directory, gives it the original's owner and group, flushes it to disk, gives it the original's permission bits, then renames it over the original (`src/hooks/format-write.ts`). A rename within one directory is atomic, so a hook stopped at any moment, by the agent's hook timeout or by the plugin wrapper's kill, leaves either the original file or the formatted one, never a truncated one. The temporary file is named after the original with a leading dot and a random suffix, such as `.main.mthds.4242.1a2b3c4d5e6f.tmp`, so the tree the validation sends, which leaves hidden entries out, never holds it, and it is removed on every failure. A symbolic link is followed, so the file it points to is replaced and the link stays a link, and a file the user cannot write is refused, as an in-place write refused it. The path is resolved to the name the directory stores, so on a case-insensitive filesystem the file keeps its name's case whatever case the agent wrote the path in.

A rename puts a new file at the original's name, so it keeps only what the hook gives the new file. Where that would change the file for the user, the hook writes the formatted text into the original in place instead, as it did before it renamed, which keeps everything the file carries at the cost of the atomicity: when the file has several hard links, since its other names would keep the old content, and on macOS and Linux when the new file cannot take the original's owner and group, because the file belongs to another user or to a group the user is not in and only root may give a file away. Running the hook as root thus formats a user's file without making it root's. The hook writes in place rather than skipping the format because these files are rare and the in-place write is the behaviour they always had.

Extended attributes and access control lists are neither copied nor looked for. Node has no interface to read them, so finding them would cost a separate program run on every format, and on macOS nearly every file carries the `com.apple.provenance` attribute, so the mere presence of one says nothing. An ACL the file inherits from its directory reaches the new file in the same way, since the new file is created in that directory; what a format loses is an attribute or an ACL entry set on the file itself, such as a Finder tag on macOS or a `setfacl` entry on Linux.

On Windows the same holds for the file's security descriptor: the renamed file keeps the one the temporary file was created with, made of the entries inherited from the directory. A file whose permissions only come from its folder, as in nearly every project tree, keeps the same permissions; a file given its own explicit entries, with `icacls` or the Security tab, loses them. Writing in place would keep them, but finding them would mean running `icacls` on every format, and the case is rare enough that the hook keeps the atomic rename there too. Windows has no POSIX owner to restore.

On Windows, a rename over an existing file also fails while another process holds that file open, as an antivirus scanner, a search indexer or an editor briefly does after a save. The hook retries such a refusal (`EPERM`, `EACCES` or `EBUSY`) a few times over about half a second. Before each retry it reads the file again, and when the file no longer holds the text the hook formatted, a newer save landed while the file was held: the hook keeps that save, removes the temporary file and prints a warning that the format was not written. When the file is still held after the last retry, or cannot be read to make that check, it removes the temporary file, prints a warning that the format could not be written, and goes on to the validation with the original file left exactly as it was.

## Secrets stay home

When a `PIPELEX_API_KEY` is set, and before the validation sends anything, the hook reads every file of the tree once, after the format write-back, and screens it with the workshop's secret guard, the rule pipelex-code-mcp applies to every tree it sends, in a copy (`src/secret-guard.ts`), which screens every tree the client sends too ([method-trees.md](./method-trees.md#secret-files-stay-home)), and that is ahead of pipelex-code-mcp's `src/capabilities/secret-guard.ts` on the SSH key names, the PEM private key block and the environment files below, until the workshop takes them up. The bytes screened are the bytes sent, never read again. The screen is needed because the listing reads only the `.gitignore` files inside the tree, so a repository's own `.gitignore` above the method's directory protects nothing in it, and the hook sends every file of the tree, not only its bundles. A `.env` never travels in any case, since the membership rule keeps out every name starting with a dot. With no key, the hook neither reads nor sends any file of the tree.

A file looks like a secret when its name, matched on its last segment ignoring case, is a known secret file's, whatever it holds: a `.key` file that is no zip archive (a Keynote deck is one), a key or certificate store (`.p12`, `.pfx`, `.jks`, `.keystore`), a PuTTY `.ppk`, a KeePass `.kdbx`, an SSH private key under exactly its default name (`id_rsa`, `id_dsa`, `id_ecdsa` or `id_ed25519`, with the `_sk` of a hardware-backed key, while its public `.pub` half and a file such as `id_rsa_utils.py` go), a `credentials` or `credentials.json` file, an OAuth `client_secret…json` export, or an environment file (`.env`, `.env.*`, `.envrc`), which the hook's own listing never holds. It also looks like one when its bytes hold a well-known key format, in any encoding, UTF-16 included: a PEM private key block, its header followed by a key's body where a key writes it, at the start of a line soon after the header, as a key file writes it, an encrypted legacy key after its `Proc-Type` and `DEK-Info` lines and a key escaped into JSON after a `\n`, or directly on the header's line, as a key flattened onto one line writes it, so a prompt that names the header in prose goes, even with a long path or link after it in the sentence; an AWS access key id, a GitHub, GitLab, Slack or npm token, a Stripe live key, a Google, Anthropic, OpenAI or Hugging Face API key, or a Pipelex API key. Each format is the prefix its provider puts on its keys so that scanners find them, with enough of the key after it that prose naming the prefix does not match. A `.pem` file is judged by what it holds, since one is as often a public certificate, and a service-account export is found by the private key block inside it. The rule is a tripwire for the well-known shapes, never a promise that a tree holds no secret: a password written in prose goes through it.

What the hook does with such a file depends on whether every validation reads it:

| The file | What the hook does |
| --- | --- |
| Neither a bundle nor the manifest, such as a key file beside the method, a data file, a template or a Python module | It stays home, and the method is validated without it. When the validation returns a verdict, the verdict decides as usual, and a note after the verdict's text names each file kept home: non-blocking beside a valid verdict, and inside the block of an invalid one. When it returns none, because the API cannot be reached, answers with an error or runs past the deadline, the validation passes silently as it always does then, and no note is shown, though the file was never sent. |
| A `.mthds` bundle, or the `METHODS.toml` manifest at the tree's root | Nothing is sent, not even the version handshake, because every validation reads the method's bundles and its manifest, so no tree without one is the method. A non-blocking note names the method by its tree's root and every file of the tree that looks like a secret, the bundles and the manifest first, in place of a verdict. |

Leaving a file out rather than refusing the tree keeps the hook validating in the common case of a key file that merely sits beside a method, which no step reads and whose absence changes nothing in the verdict. A file a step does read, a `PipeDocGen` step's template or a `PipeFunc` step's module, is one the step cannot load without, so the verdict comes back invalid and blocks. The note, placed after that verdict's errors, says the hook kept the file home, so the agent reads the error as the hook's doing, and the fix it points to is the one the method needs anyway, since a run sends the same tree: move the secret out of the file.

A note names each file by its absolute path and what matched, **never the matched text**, since the hook's output is shown to a model and may be logged. Each path, and the root a refusal names, is written as a Markdown code span that no name can break out of: a control character in it, a line break included, is shown as an escape such as `\n`, and the span is fenced by more backticks than any run inside the path, so a file's name cannot add a line of its own to what the agent reads. The path is under the tree's root as the caller reached it, through a link above the root when that is how the edited file was named, and under the root's real path when a link points into the tree, since the caller's path then spells no way to the root. A note names the first ten files and counts the rest, and it never takes more than a share of the hook's output, so a verdict's errors keep their place and every character the note leaves them. Several files of one tree checked in one call, as a Codex patch may write, name the tree's note once, and a note is kept when another file's check blocks, since what stayed home matters whatever that check found. The reported case, a method directory holding its bundle, the template the bundle's `PipeDocGen` step fills, a `key.pem`, a `secrets.yaml` holding keys and a `service-account.json` export, sends the bundle and the template, and the valid verdict comes with this note:

> The .mthds hook kept these files of the method's tree on this machine, since each looks like a secret, and validated the method without them:
> - `/work/methods/foo/key.pem` (it holds a private key block (PEM))
> - `/work/methods/foo/secrets.yaml` (it holds an AWS access key id and an Anthropic API key)
> - `/work/methods/foo/service-account.json` (it holds a private key block (PEM))
>
> If a step reads one of them, as its template or its Python module, the validation reports that file missing until the secret is moved out of it. A key belongs in the environment, never in a method: a method's files leave this machine for the Pipelex API, which keeps them in the organization's storage, where every member can read them. Move the secret out of the file, or keep the file out of the method's tree with a `.gitignore` line inside the tree, since one above the tree's root is not read, or with a name starting with a dot. A file kept home for its name alone that holds no key can be renamed.

The manifest's `exclude` keeps a file out of the tree as well. A file kept out by any of these ways is never read by the hook, and so never named.

## Which file it checks

| Platform | Where the edited file comes from |
| --- | --- |
| Claude Code | `tool_input.file_path` of the `PostToolUse` payload. |
| Mistral Vibe | The `post_tool` payload's `tool_output.file`, `tool_output.path`, `tool_input.file_path` or `tool_input.path`, resolved against the payload's `cwd`, when `tool_status` is `success`. |
| Codex | The patch in `tool_input.command`, which may name several files, read as described below. |

A file that no longer exists is not checked.

## Codex: the patch

Codex edits files with patches in its own envelope: `*** Begin Patch`, one section per file, `*** End Patch`. A section opens with `*** Add File: <path>`, `*** Update File: <path>` (optionally followed by `*** Move to: <path>`) or `*** Delete File: <path>`, and its `+` lines are the lines it adds, which the patch program writes verbatim.

The hook reads the envelope as sections and applies them in order to find the `.mthds` files the patch leaves on disk: an added or updated file is one, a moved file is replaced by its destination, and a deleted file is dropped. A relative path resolves against the session directory, which is the payload's `cwd` when it is absolute, and the hook's own working directory otherwise (Codex starts the hook in that same directory).

A patch made with Codex's `apply_patch` tool arrives with `tool_name: "apply_patch"`, and its paths are relative to the session directory by construction. Every file it leaves on disk is checked.

## Codex: a patch run through the shell

A Codex model can also run the patch program from a shell script, for instance `cd sub; apply_patch <<'EOF' … EOF`. Codex reports that as `tool_name: "Bash"`, with the whole script in `tool_input.command`, and the patch's relative paths are then relative to wherever the script had moved when `apply_patch` ran. The payload carries nothing else: the directory Codex's `exec_command` may have been given as `workdir` is not in it.

So for a `Bash` payload, the hook reads the script as a POSIX shell script (the dialect bash and zsh share for everything read here), follows its working directory from the session directory, and places each patch section at the directory of the `apply_patch` command that reads it.

### What reads the patch

A section is placed only where a patch command reads it: the words of an `apply_patch` command (including a quoted argument spanning several lines) and the heredocs it opens, and the text of a command feeding one through a pipeline (`cat <<'EOF' | apply_patch`) or through a substitution in its words (`apply_patch "$(cat <<'EOF' … EOF\n)"`). A patch fed by a substitution is placed at the patch command's directory, whatever the substitution does inside. `apply_patch` is recognised by name or by path, and after assignments or `command`; `applypatch` is the same program.

A section held by any other command is not placed. That includes a patch kept in a variable, written to a file for later, run through `bash -c`, `eval` or a function, or fed to a patch command that sits inside a subshell or a group, because what reads it later is not something the reading follows. Its relative paths are unplaced, and its absolute paths go through the content check below, since the script may never have applied the patch.

### How the directory is followed

| Construct | How it is read |
| --- | --- |
| `cd DIR`, with one operand that is a literal word, optionally after `-L`, `-P` or `--` | The directory becomes `DIR`, resolved against the current one, assuming the `cd` succeeds. An absolute `DIR` makes an unknown directory known again. |
| `cd` with no operand, `cd -`, an operand starting with `~`, an operand holding `$`, a backtick or a glob character, several operands, or an unknown option | The directory becomes unknown. |
| `pushd`, `popd`, `eval`, `source`, `.`, and any function definition | The directory becomes unknown. |
| `( … )`, `$( … )`, `<( … )` and `>( … )`, the last two also as a redirection's target (`done < <(find …)`) | A scope: a `cd` inside it ends at the closing parenthesis. |
| A list sent to the background with `&`, and every member of a pipeline but the last | A subshell in bash and zsh alike, so a `cd` inside it ends with it. |
| A pipeline's last member | The directory becomes unknown when it moves, because zsh runs that member in the current shell and bash does not. |
| `{ … }` and the separators `&&`, `;` and newline | Followed in order, assuming each command succeeds. |
| `!` before a pipeline | Inverts its status, so a negated `cd` fails on the path the reading follows. |
| `\|\|`, the branches of `if` and `case`, and the passes of `for`, `select`, `while` and `until` loops | Where only one of several paths runs, the directory after is kept when every path leaves it the same, and becomes unknown otherwise. What runs only when a list that moved the shell failed, after `\|\|`, in `elif` and `else`, in an `until` loop's body or after a `while` loop, starts from an unknown directory, since the list may have failed anywhere; when it does not move the shell itself, such as `exit 1`, it leaves the directory to the path that succeeded. A loop whose passes start in different directories is read from an unknown one. |
| Heredoc bodies, quoted strings, comments, and the expression of a `[[ … ]]` | Never read as commands. |
| An unterminated quote, substitution, backtick or compound command, a heredoc inside backticks, an unbalanced `)`, or a closing word such as `fi` with nothing to close | The script is unparsed, and every relative path in it is unplaced. |

A relative path under an unknown directory, or anywhere in an unparsed script, is not resolved at all: the hook does not fall back to the session directory, because an unknown directory means the script moved somewhere the hook cannot follow, which is exactly when the session directory is the wrong guess. An absolute path resolves wherever the script ran. When one script applies several patches, in heredocs or as quoted arguments, each is read on its own, so a patch deleting a file in one directory never hides another patch's edit of a same-named file, and a file any of them leaves on disk is a target.

### The content check

The reading can be wrong, and a script run with `exec_command`'s `workdir` looks like one run in the session directory. So before checking a file that a `Bash` patch named by a relative path, or by an absolute path in text no patch command reads, the hook confirms the file carries the lines the patch added, in order. Each line is compared with its trailing whitespace trimmed, and blank lines are skipped. Only added lines count, because they are the only lines the patch program writes verbatim: it matches a patch's context lines loosely, so comparing them would reject the right file. When several patches in the script wrote the file, the lines of any one of them confirm it.

The lines are compared as the patch program received them. In a quoted heredoc (`<<'EOF'`), that is the script's text. In quotes, the shell removes the quotes a line closes and reopens, as `'\''` does to write an apostrophe in a single-quoted patch, and in double quotes or an unquoted heredoc it removes backslash escapes too, so `\"` in a double-quoted patch is compared as `"`. A line holding a `$` or backtick expansion is left out of the comparison, since the hook cannot know what it expanded to. When a line ends in other quoting than it began in, or in a backslash that joins it to the next line, the lines after it are read in quoting the hook does not follow, so none of that patch's lines is compared.

A file in another directory than the one the patch wrote almost never holds the lines the patch just added, so it is skipped rather than checked and reformatted. A section that adds no line, a pure deletion or a bare rename, gives the hook nothing to compare, so its file is not checked either.

An absolute path that a patch command reads names its file for certain, but the reading does not know whether the script reached that command: it reads a branch that did not run, or a function nobody called, like any other. So the hook checks such a file unless it lacks the lines the patch added, which shows the script did not write it. A section that adds no line shows nothing, so its file is checked.

### The note

When a relative `.mthds` path from a `Bash` patch goes unchecked, because it is unplaced, because the file there does not carry the patch's added lines, or because no file exists where it resolves (unless the patch itself deleted or moved it), the hook names it in one non-blocking note, sent as additional context:

> The .mthds hook did not check `broken.mthds`: it could not confirm which file this shell command patched. Name the file by its absolute path, or edit it with the apply_patch tool, and the hook will check it.

An absolute path that fails the content check is dropped without a note: its file does not hold the lines of a patch the script only stored or never reached, so the script did not write it.

The note never blocks, and a block from another file in the same call wins over it. It is sent even when the engine that runs the checks cannot load. It exists because a missing file or an unknown directory is something the agent can fix, unlike a missing API key, and without it the agent would read the hook's silence as a clean check. It is never sent for the `apply_patch` tool, whose paths are anchored reliably.

### Known limits

- **A near-copy can still be checked.** A same-named file elsewhere that already holds every line the patch added passes the content check. It takes a copy of the method in two places and a patch run in the other one.
- **Another hook may run first.** A user's own `PostToolUse` hook that reformats `.mthds` files on `Bash` before this one would make the added lines differ from the file, and the hook would skip the file, with the note for a relative path and without one for an absolute path.
- **An unreached patch that only removes lines is checked.** An absolute path in such a patch, in a branch the script did not take or a function it never called, is checked, since the patch added nothing that could show it did not run.
- **A delete in another branch can hide the note.** When one branch of a script writes a relative path and another deletes it, and no file exists where the hook resolved the path, the hook takes the absence for the delete's doing and sends no note.
- **A header path holding an expansion is not read.** `*** Update File: $FILE` in an unquoted heredoc names no `.mthds` file as written, so the hook neither checks the file nor names it.
- **Every member of a pipeline is read as feeding its patch command.** In `apply_patch <<REAL | cat <<OTHER`, the text of `OTHER` is read as a patch the command applied, although a pipeline's data flows only to the right.
- **`CDPATH`, login profiles and failing commands are ignored.** A `cd` is assumed to succeed and to go where its operand says, and so is a command before `&&`, so `[[ -d build ]] && cd build` is read as moving into `build`. The content check catches the cases where it did not.
- **A heredoc opened with `<<-` and indented patch lines.** The shell strips leading tabs from such a body, but a patch header is read only at the start of a line, so a tab-indented header is not seen.
- **Only POSIX shells are read.** A PowerShell script is read as a POSIX one; the content check keeps a misreading from checking the wrong file.
- **A patch Codex applies itself fires no hook.** Codex intercepts a script that is exactly `apply_patch <<'EOF' … EOF`, alone or after one `cd <dir> &&`, and applies the patch in process without any `PostToolUse` event, so nothing in the bundle sees it.
