# neo3ds — agent instructions

neo3ds turns Neo Geo (MAME) romsets into Nintendo 3DS CIAs and runs them with a 3DS engine. Release packaging runs on OS-specific GitHub runners. The site, web converter, report Worker, and Desktop converter build on macOS and Linux; the engine build and Azahar loop are Windows-only (`C:\devkitPro`).

Shared records live in GitHub issues. `docs/PROGRESS.md` is an optional, gitignored local log: read it if present, skip it otherwise. Build, test, and release procedure is canonical in `docs/build.md`; read it before those tasks.

## Layout

- `engine/source/` — 3DS engine (devkitARM/libctru). Source map: `engine/README.md`.
- `converter/` — C# converter: Core, Windows GUI, Linux/macOS Desktop, CLI, tests.
- `converter/assets/` — game database and RSF.
- `site/` — static intro site and web converter. English at the root; Korean sources under `site/ko/`.
- `site/vendor/conv/` — web converter logic (ES modules ported from C#, plus its Web Worker).
- `worker/` — Cloudflare Worker that turns a site report into a GitHub issue.
- `scripts/` — build, site generation, and Azahar test scripts. Index: `docs/agents/scripts.md`.
- `docs/TECHNICAL.md` — architecture and measurements. `CHANGELOG.md` — generated release history.
- Local, git-excluded: `tools/` (makerom, bannertool, Azahar), `roms/`, `dist/`, `out/`.

## Start and finish

1. Read `AGENTS.md`, the related issue, `docs/build.md` when building/testing/releasing, then `docs/PROGRESS.md` if it exists.
2. `git pull --ff-only` and `git status`. Do not start with a dirty tree.
3. Leave another person's changes or stash alone; ask the author.
4. Create an issue before starting work. Claim it with an assignee and a start comment; never take an issue another person already owns.
5. For multi-session or multi-file work, post a plan comment first: scope, files, acceptance, verification.
6. Declare changes to shared surfaces in the issue before editing: `converter/assets/neogeo_games.json`, `site/games.js`, the README compatibility table.
7. Finish with an optional `docs/PROGRESS.md` update and an issue result comment: changed files, verification, follow-ups. Close the issue after the comment.

## Branches, commits, PRs

- Small docs-only or single-file fixes may be pushed directly to `main`. Feature and multi-file changes use a branch and a PR.
- Branch name: `feat|fix|docs/<issue>-<short-slug>`. One issue per branch.
- Commit: `:emoji: area: summary` (gitmoji) with `관련 이슈 #N` in the body. Split unrelated changes into separate commits.
- Do not add a `Co-authored-by` footer.
- PR: summary, verification commands and results, related issue. Fill `.github/PULL_REQUEST_TEMPLATE.md`. Squash merge is required; delete the branch after merge.
- Register audit findings as issues. On start, set the assignee and comment; on completion, comment the result and close.
- Before pushing, run `git status` and check for unrelated files, stash leftovers, binaries, ROMs, and BIOS files.

## Verification gates

- Site: `bash scripts/site_gate.sh` is **the** site gate. It runs the site Node tests, generator drift, i18n, changelog/version, control-table, `check_site_facts.py`, and `check_llms_txt.py` checks.
- Converter: `dotnet build -c Release converter/Neo3dsConverter` (Windows), `converter/Neo3dsConverter.Desktop` (Linux/macOS), or `converter/Neo3dsConverter.Cli`. There is no root solution, so a bare `dotnet build -c Release` fails. Tests: `dotnet test converter/Neo3dsConverter.Core.Tests -c Release`; Desktop and WinForms tests use the same form (WinForms is Windows only).
- Engine: Windows only. `bash scripts/build_engine.sh`; behavior changes follow `docs/build.md` §4. Without hardware, run `bash scripts/azahar_test.sh` and the full `scripts/azahar_launcher_test.ps1` scenarios; `azahar_test.sh` does not exercise the launcher. If touch, the frame loop, the camera, or performance is affected, write `실기 확인 필요` in the PR and merge after a hardware result. If no Windows machine is available, state that in the PR body (the PR template allows it).
- Web converter modules: install `adm-zip` and `zstd-codec` in `site/vendor/conv`, then `node site/vendor/conv/conv.test.mjs`. ROM-dependent tests skip without `roms/`.
- Report Worker: `node --test worker/test/*.test.mjs`.
- Scripts: `bash -n scripts/*.sh` and `python3 -m py_compile scripts/*.py`.
- Record what you ran and did not run in the PR body.

## Forbidden

- Commit build products, binaries, ROMs, BIOS files, Azahar keys, `engine/*.elf`, `dist/`, `out/`, or `tools/`.
- Claim compatibility without a real-device result; mark untested sets as not tried on hardware.
- Publish a performance number that was not measured.
- Hand-edit a generated site page or `CHANGELOG.md`; edit the source/data and regenerate.
- Rewrite or overwrite a published tag. Roll back by deleting the Release and cutting a higher version.
- Treat a tool's line-number prefix (e.g. `36:`) as code; confirm bytes with `od -c`.
- Leave an unrelated change in the tree: revert it and open its own issue.

## Docs map

| Document | Read it when |
|---|---|
| `docs/build.md` | Building, testing, packaging, releasing |
| `docs/agents/scripts.md` | Running or changing any script |
| `docs/agents/writing-style.md` | Writing site copy, README, issue/PR prose, or patch notes |
| `docs/agents/docs-sync.md` | Changing data, generated pages, versions, releases, or the web update log |
| `docs/agents/domain.md` | Naming a domain concept or changing a documented decision |
| `docs/agents/issue-tracker.md` | Creating, claiming, commenting on, or closing an issue |
| `docs/agents/triage-labels.md` | Applying or interpreting labels |
| `docs/adr/README.md` | Writing or amending an ADR; index of decisions |
| `GLOSSARY.md` | Choosing a domain term |
| `CONTRIBUTING.md` | Human-facing summary of the contribution flow |
| `docs/TECHNICAL.md` | Architecture, measurements, and performance detail |
| `engine/README.md` | Engine source layout |
| `CHANGELOG.md` | Release history |
