# Docs and data sync

Rules for keeping code, data, generated pages, and both languages in step. These rules are enforced by `bash scripts/site_gate.sh` and CI; a release that skips them fails the gate.

## Same-commit pairs

| Changed | Also change in the same commit |
|---|---|
| `README.md` | `README.ko.md` |
| `docs/TECHNICAL.md` | `docs/TECHNICAL.ko.md` |
| `converter/assets/README.txt` (shipped in release zips) | Both the KO and EN install sections when the GUI or install steps change |
| `site/ko/index.html`, `site/ko/convert.html`, `site/ko/download.html`, `site/ko/privacy.html`, or `site/ko/manual.html`; or the EN table in `site/app.js` | `node scripts/gen_site_i18n.mjs` → root English pages |
| `converter/assets/neogeo_games.json` | `python3 scripts/gen_site_games.py`, `python3 scripts/gen_site_series.py`, and the counts/links in `site/llms.txt` |
| Number of hardware-verified romsets | README compatibility table and the matching site copy, in the same commit |
| `scripts/site_series_data.py` | `python3 scripts/gen_site_series.py` and the series links on both home pages |
| README controls table | `site/ko/manual.html` controls table (`site_gate.sh` compares them) |
| `site/releases.json` | `python3 scripts/gen_site_changelog.py` and `python3 scripts/gen_changelog.py` |
| `site/web-updates.json` | `python3 scripts/gen_site_changelog.py` |
| `<Version>` in `converter/Directory.Build.props` | Top `site/releases.json` entry plus both changelog generators |

Generated files, never hand-edited: `CHANGELOG.md`, `site/games.js`, `site/compat.html`, `site/ko/compat.html`, `site/changelog.html`, `site/ko/changelog.html`, `site/series/`, `site/ko/series/`, `site/index.html`, `site/convert.html`, `site/download.html`, `site/privacy.html`, `site/manual.html`, `site/sitemap.xml`, and `site/vendor/conv/version.js` (git-excluded, written by `scripts/build_wasm.sh`).

`bash scripts/site_gate.sh` regenerates the site outputs, runs `node scripts/gen_site_i18n.mjs --check` and `python3 scripts/gen_site_seo.py --check`, then runs `git diff --exit-code` on the generated files. A stale generated file fails the gate instead of reaching `main`.

## Shared files

`converter/assets/neogeo_games.json`, `site/games.js`, and the README compatibility table are shared surfaces. Declare a change to any of them in the issue before editing, so parallel work does not collide.

A game-database change is not done when the JSON changes:

1. `python3 scripts/gen_gamedb.py path/to/neogeo.cpp converter/assets/neogeo_games.json`
2. `python3 scripts/gen_site_games.py`
3. `python3 scripts/gen_site_series.py`
4. Update `site/llms.txt` counts or series links if the change affects them.
5. `bash scripts/site_gate.sh`

`check_llms_txt.py` fails when `site/llms.txt` disagrees with the game database or the series pages (#351).

## Versioning

`converter/Directory.Build.props` `<Version>` is the single source of truth. The Windows GUI, the Desktop build, the CLI, Core metadata, and `site/vendor/conv/version.js` all derive from it. `build_wasm.sh` generates `version.js`; it is git-excluded.

- **MAJOR**: existing use breaks (saved settings, command-line options, or data formats become incompatible), or the supported hardware line grows in a way that changes the product.
- **MINOR**: a new feature, a new game on the same hardware, or a visible performance gain.
- **PATCH**: fixes only.

Never edit a published tag. A broken release is rolled back by deleting the GitHub Release and cutting a new tag from a higher `<Version>`.

## Release rules

The step-by-step package flow lives in `docs/build.md` §7.2. The rules that must not be missed:

1. Run the full launcher scenarios and a real-device check first (`docs/build.md` §4).
2. Bump `<Version>` and add the top `site/releases.json` entry (version, date, KO/EN bullets).
3. Run `python3 scripts/gen_site_changelog.py` and `python3 scripts/gen_changelog.py` and include their output in the same commit as the bump.
4. `bash scripts/site_gate.sh` must pass. It compares the top release to `<Version>`, checks the web-update data and tabs, and runs `python3 scripts/gen_changelog.py --check`.
5. Tag `v<Version>`; the tag must equal `<Version>` or the Release workflow fails.
6. Push the tag. The workflow builds the engine, packages Windows and Unix builds, creates the GitHub Release, and attaches the four fixed filenames.
7. Verify all four assets on the release page.

Release assets and their contents are listed in `docs/build.md` §7.2. Renaming an asset breaks the README and site `latest/download` links.

## Patch-note style

The rules and the example live in `docs/agents/writing-style.md` (patch notes). The data files are `site/releases.json` and `site/web-updates.json`; the generator is `scripts/gen_site_changelog.py`; its `check_points` rejects empty bullets and `~습니다.` endings (#398). `bash scripts/site_gate.sh` fails if the old sentence style returns.

## Web converter update log

`site/web-updates.json` records changes users of the web converter can feel: the convert page, progress, result, and failure guidance. Add the entry in the same commit as the change.

- One date entry, newest first, ISO `YYYY-MM-DD`.
- KO and EN one-line summaries plus the bullet list.
- Run `python3 scripts/gen_site_changelog.py` and commit the generated changelog pages.
- Do not bump `<Version>` for a web-only change.
- Do not add engine, launcher, offline converter, home, download, documentation, or SEO-only changes (#389).

The changelog page has two CSS-only tabs: the offline converter/launcher/engine timeline from `site/releases.json` opens by default, and the web converter updates from `site/web-updates.json` are the second tab. Both locales are generated.

## Copy and design facts

- Site colors, fonts, and coordinates come from the code that draws them: `engine/source/ui.h` (palette), `engine/source/ui.c` (layout), and the diagnostics screen. Do not invent values.
- Compatibility entries come from real-device results only. Mark untested sets as not tried on hardware; never upgrade them without a device run.
- Measured performance only; see `docs/agents/writing-style.md`.
- `python3 scripts/check_site_facts.py` compares the prose against `scripts/site_facts_baseline.json` and fails when a meaningful number, romset, uppercase acronym, or URL disappears (#347). Use `--allow <token>` for one intended change; use `--save` only in the reviewed rewrite commit.
- `bash scripts/site_gate.sh` is the only site gate. It does not test the offline converter, engine, or web converter module equivalence; those have their own commands in `docs/build.md` and `docs/agents/scripts.md`.

## Documentation-only changes

Keep a documentation change inside `docs/`, `site/`, and the READMEs. Update both languages in the same commit. Do not mix an unrelated code change into a docs commit; revert it and open its own issue.
