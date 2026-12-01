# Agent instructions — pipelex-sdk

The guide for AI coding agents at this repository's root is [`CLAUDE.md`](CLAUDE.md), and each package directory carries its own `CLAUDE.md` for work inside it. Everything there applies regardless of which agent you are. The rules that cause real damage when missed:

- **A template's files belong to the person's project.** `starter-js/`, `starter-python/` and `method-apps/webapp-js/` ship whole to every project made from them, so nothing that serves only this repository's maintainers may live in one, and a template's own skills are never run here.
- **A template works on its own**: nothing in it may reach above its directory, and it installs its SDK from the registry, never from this tree.
- **Never bump a version by hand**: the root `VERSION` and each package's manifest move only in a release.
- **Before pushing, run `make -C <directory> agent-check`** for every directory a change touches, **and the root's `make local-test`**, which runs the macOS-only tests CI never runs.
- **In this public repository, the full test suites run in CI, never on your machine.** Run only `make local-test` and the tests you are writing or debugging locally, one file or one test at a time; never a directory's whole suite (`agent-test`, `test`, `all`). Push, open the pull request as a draft, and let its CI run the suites; its green run is the validation, and a release pull request into `main` runs every package's. This supersedes any package's or template's instruction to run its whole suite, as [`CLAUDE.md`](CLAUDE.md) explains.
