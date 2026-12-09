# Build, test, release

Release packaging runs on OS-specific GitHub runners. Day-to-day work splits by target:

- `site/`, the web converter, the report Worker, and the Desktop converter build on macOS and Linux.
- The engine build and the Azahar loop are Windows-only: `scripts/build_engine.sh` and `scripts/azahar_test.sh` hardcode `/c/devkitPro`, and the Azahar helpers use PowerShell and `cygpath`. CI builds the engine in a devkitARM Docker container instead.
- The Windows GUI converter (`Neo3dsConverter`) is Windows-only.

Never commit build products or ROMs. `.gitignore` covers `engine/*.elf`, `converter/**/bin/`, `converter/**/obj/`, `dist/`, `out/`, `tools/`, `roms/`, `site/vendor` build products, and `docs/PROGRESS.md`.

Version bumps, note writing, and code↔doc pairing rules live in [docs/agents/docs-sync.md](agents/docs-sync.md). This file covers how to build, test, and package.

## 1. Engine build

Requires devkitPro (devkitARM, libctru) at `C:\devkitPro` on Windows.

```sh
bash scripts/build_engine.sh
```

- Output: `engine/engine.elf`.
- Extra make arguments pass through: `bash scripts/build_engine.sh clean`.
- The script calls devkitPro's msys2 bash directly because Git Bash has no `make` on `PATH`.
- On Linux, CI builds the same target inside the pinned devkitARM Docker image (`.github/workflows/build-release.yml`, `.github/workflows/pages.yml`).

## 2. Converter build

Requires the .NET 10 SDK. There is no solution file at the repository root, so `dotnet build -c Release` alone fails. Name the project:

```sh
dotnet build -c Release converter/Neo3dsConverter
dotnet build -c Release converter/Neo3dsConverter.Desktop
dotnet build -c Release converter/Neo3dsConverter.Cli
```

Before any of them, build the engine (§1). The projects copy `engine/engine.elf` into their output `tools/` directory. The external tools are git-excluded and must be supplied from a release zip:

- `tools/makerom/makerom.exe` ([makerom](https://github.com/3DSGuy/Project_CTR))
- `tools/bannertool/windows-x86_64/bannertool.exe` ([bannertool](https://github.com/diasurgical/bannertool))

### Windows GUI

```sh
dotnet build -c Release converter/Neo3dsConverter
dotnet test converter/Neo3dsConverter.WinForms.Tests -c Release
```

- Output: `converter/Neo3dsConverter/bin/Release/net10.0-windows/` with the exe and `tools/` (`engine.elf`, `neo3ds.rsf`, `makerom.exe`, `bannertool.exe`).
- WinForms tests run on Windows only; `net10.0-windows` does not run on Linux or macOS.
- Keep the exe and its `tools/` folder together.

### Linux and macOS Desktop

The Desktop project has the same `engine/engine.elf` prerequisite plus `tools/linux-x64/` or `tools/osx-arm64/` makerom and bannertool. Build them with `bash scripts/build_unix_tools.sh` or copy them from a release zip.

```sh
dotnet build -c Release converter/Neo3dsConverter.Desktop
dotnet test converter/Neo3dsConverter.Desktop.Tests -c Release
dotnet test converter/Neo3dsConverter.Core.Tests -c Release
```

- Output: `converter/Neo3dsConverter.Desktop/bin/Release/net10.0/neo3ds-converter`. With no arguments it opens a window; with arguments it runs as the command line.
- Tests use the same runtime payload (`engine/engine.elf` + `tools/`).

### CLI

```sh
dotnet build -c Release converter/Neo3dsConverter.Cli
```

- Output: `converter/Neo3dsConverter.Cli/bin/Release/net10.0/neo3ds-converter.dll`.
- `site/vendor/conv/diff-all.sh` and the `NEO3DS_KEEP` workflow use this binary.

CI (`.github/workflows/desktop.yml`) builds and tests Core and Desktop on Windows, Linux, and macOS, adds the WinForms build and tests on Windows, runs a no-ROM help/version smoke test, and checks that SkiaSharp resolves to 4.153.1.

## 3. Building a CIA manually

```sh
Neo3dsConverter.exe <game.zip> [out-dir] [--title "Name"] [--icon pic.png] [--banner pic.png] [--set romset] [--system aes|mvs] [--region eu|jp|us] [--pack] [--lang ko|en]
Neo3dsConverter.exe <game.zip> [game2.zip ...] [out-dir] [--system aes|mvs] [--region eu|jp|us] [--pack] [--lang ko|en]
Neo3dsConverter.exe --launcher [out-dir]
```

On Linux and macOS the same options use `./neo3ds-converter`.

- Put the game ROM zip and `neogeo.zip` in the same folder; keep MAME names for the zips.
- The Title ID is derived from the zip file name, so rebuilding the same zip overwrites the previous install.
- `--title`, `--icon`, `--banner`, and `--set` work with a single zip only; combining them with several zips is an error.
- Without `out-dir`, results are written next to the zip. `--launcher` defaults to `~/Downloads`, or `~/Documents` when that is missing (`OutputFolder.DefaultDir`).
- With two or more results, files move into `neo3ds-batch-YYYYMMDD-HHMMSS` inside the output folder. A second run in the same second gets `-2`, `-3`, and so on. The `OK` line shows the final path; the last line is `DIR <folder>`. Duplicate romset names get a `-2` suffix (#404, #407).
- A GUI batch conversion leaves one core free so the window and log stay responsive. A single conversion and the CLI use every core (`ParallelLimit`, #403).
- If `neogeo.zip` lacks the chosen `--system` BIOS, the converter builds with the available one and warns with the missing chip names (`BiosChoice`, #418).
- `--pack` writes a `.neo3ds` launcher file instead of a CIA.
- `NEO3DS_CXI=1` also writes a CXI next to the CIA for Azahar.
- `NEO3DS_DEBUG=1` prints the raw exception and stack trace on failure; normally the CLI and GUI show only the two plain-language sentences from `FailureText` (Core). The GUI keeps the raw text in its log (`FailureText.Raw`); the CLI prints it only with `NEO3DS_DEBUG=1` (#328, #329).

## 4. Azahar test loop

Requires local, git-excluded files: `tools/azahar/azahar-windows-msvc-2126.2/azahar.exe` and `roms/*.zip`. The whole loop is Windows-only. If the task runs on macOS or Linux, state that in the PR body; `.github/PULL_REQUEST_TEMPLATE.md:25` explicitly allows it.

```sh
bash scripts/azahar_test.sh [rom.zip]   # default roms/kof98.zip
```

1. Rebuild the engine (`out/build.log`), copy `engine.elf` to `dist/converter/tools/`.
2. Build the CXI with `NEO3DS_CXI=1` into `out/` (`out/<romset>.cxi`, e.g. `out/kof98.cxi`).
3. Stop Azahar and relaunch it with the CXI.

Before the first run, copy a converter build (exe + `tools/`) into `dist/converter/`. The script uses `dist/converter/Neo3dsConverter.exe`.

Regression capture:

```sh
bash scripts/azahar_bench.sh
```

It saves an attract-demo screenshot and a fight screenshot to `$TEMP/claude/s/` (`demo.png`, `fight.png`). It always drives `roms/kof98.zip` and `out/kof98.cxi`.

Launcher scenarios (#256):

```sh
powershell -File scripts/azahar_launcher_test.ps1 -Pack <file.neo3ds> [-Converter <converter folder, default dist/converter>] [-Scenarios ok,404,cam-ok,...] [-SkipBuild]
```

`NEO3DS_RECV_TEST` builds the launcher (`engine/engine_recv.elf`). That build reads `3ds/neo3ds/recv_url.txt` from the Azahar SD folder and uses the address there instead of a camera QR; it reads characters from `recv_key.txt` as buttons, so the window does not need focus. `scripts/recv_test_server.py` serves normal and broken responses; the `cam-*` scenarios show QR images from `scripts/recv_test_qr.py` to Azahar's still-image camera (the `qrcode` package is installed into `out/recvtest/pydeps` with pip). Results go to `out/recvtest/results.txt` plus one screenshot per scenario. `badurl`, `b-bad`, `badpack`, and `touch` print one line per case, so there are more result lines than scenarios. `touch` writes coordinates through `recv_key.txt` and judges the launcher list and game screen from `recv_ui.txt`. Even after a failure the script removes the test file and restores `launcher.txt`, `receive.log`, `qt-config.ini`, and the `keys`, `states`, `saves`, and `snaps` folders. If the process is killed, the copies in `out/recvtest/settings-copy` and the game folder in `games.keep` are used to restore on the next run.

The default build already includes `Y` receive, so test hardware with the default build. Do not put the `NEO3DS_RECV_TEST` build on hardware: it checks button files ten times a second on the SD card and writes a state file on every cursor move, which drops frames.

Engine test flags are enabled with `EXTRA_CFLAGS=-D<flag>`; flags with a value use `-D<flag>=<value>`. All are off in the default build.

| Flag | Purpose |
|---|---|
| `NEO3DS_RECV_TEST` | Azahar launcher hooks (buttons, touch, address, space). Never on hardware. |
| `NEO3DS_AUTOPICK` | Start the first game after two seconds in the launcher. |
| `NEO3DS_AUTOPLAY` | Insert coin, press start, attack, and move right at fixed frames. |
| `NEO3DS_DIAG_START` | Start on the Diagnostics screen. |
| `NEO3DS_KEYCONFIG_AT=<frame>` | Open key config on that frame. |
| `NEO3DS_KEYCONFIG_ROW=<row>` | Initial cursor row in key config. |
| `NEO3DS_SERVICE_AT=<frame>` | Hold the MVS test button for 15 frames from that frame. |
| `NEO3DS_STATE_TEST` | Save at frame 1500, load at 1800, compare state hashes at 2100 → `sdmc:/neo3ds/statetest.txt`. |
| `NEO3DS_BENCH` | L+R: draw the current frame 30 times with the old and new zoom-row code and print the times. |
| `NEO3DS_VDUMP` | L+R: save video state → `sdmc:/neo3ds/vdump_<n>.bin`. |
| `NEO3DS_AUTODUMP=<period>` | Same dump every `<period>` frames. |
| `NEO3DS_YMLOG=<frame>` | Save a sound log on that frame → `sdmc:/neo3ds/ymlog.txt` (for MAME comparison). |
| `NEO3DS_CORE_LOG` | gngeo core diagnostic output. |

### What to run and when

| Test | What it does | What it cannot do |
|---|---|---|
| `azahar_test.sh` | Builds the engine and runs one game as a standalone CXI. | No pass/fail judgement; a person watches the screen. Does not run the launcher. |
| `azahar_launcher_test.ps1` | Runs launcher scenarios with automatic pass/fail. Covers error paths that are hard to produce on hardware (404, broken file, write failure, low space) and touch buttons (`touch`: coordinates drive the list and game screen). | Real touch accuracy, the real camera, real performance. |
| Real hardware | The final judgement. | Rare error paths are hard to cover exhaustively. |

| Situation | Run |
|---|---|
| Adding a feature | Add its scenario to `azahar_launcher_test.ps1`. |
| Hardware available, normal work | Build and run only the new scenario, then check on hardware. If you changed shared code (`ui.c`, `main.c`, `sdfiles.c`), add the affected features to the hardware checklist. |
| Hardware available, after a large change | Run the full scenario set when asked, then check on hardware. |
| No hardware, engine change | Run `azahar_test.sh` and the full launcher scenario set. If touch, the frame loop, the camera, or performance is affected, write `실기 확인 필요` in the PR body and merge after a hardware result. |
| Before a release | Run the full scenario set once and check on hardware. |
| Site or converter only | Run that area's gate (`AGENTS.md`, `docs/agents/docs-sync.md`). |

Record both what you ran and what you did not run in the PR body.

## 5. Real-device test

1. Copy the `.cia` to the SD card, or send it from the offline converter's **[Send to 3DS]** on the same network.
2. On the 3DS, open FBI → SD → pick the file → Install CIA. A QR sent to FBI installs directly.
3. Start it from the HOME menu and check FPS, sound, and controls.
4. The Diagnostics screen on the bottom shows core time and memory.

After changing launcher receive, also record these in the related issue:

- Camera recognition: distance, time, failure count for one address and for six addresses.
- SD write and transfer: KB/s on screen, stalls, hash of the received file.
- HOME and sleep: messages while the camera or transfer is active, and retry after returning.
- Low space: rejection before receiving, and whether existing games survive.

Send conditions: the PC and 3DS must be on the same router. Allow the converter through the firewall; with a VPN on, pick the real LAN address. The 3DS connects to 2.4 GHz Wi-Fi only. Build 2 to 6 CIAs or 2 to 6 packs and send them with one QR; CIA and pack files cannot be mixed in one batch.

## 6. Game database

Download MAME's `src/mame/snk/neogeo.cpp`, then:

```sh
python3 scripts/gen_gamedb.py neogeo.cpp converter/assets/neogeo_games.json
python3 scripts/gen_site_games.py
python3 scripts/gen_site_series.py
```

Update `site/llms.txt` if the romset counts or series links change, then run `bash scripts/site_gate.sh`. The pairing rules and shared-file warning are in [docs/agents/docs-sync.md](agents/docs-sync.md).

## 7. Release

A release has two outputs: the web converter deployment (the main release) and the offline converter packages (three platforms, each with GUI and command line).

Version, note style, and same-commit rules are in [docs/agents/docs-sync.md](agents/docs-sync.md). The operational sequence:

1. Run the launcher scenarios and a hardware check (§4).
2. Bump `<Version>` in `converter/Directory.Build.props` and add the top `site/releases.json` entry (version, date, KO/EN bullets).
3. Run `python3 scripts/gen_site_changelog.py` and `python3 scripts/gen_changelog.py`; commit their output with the bump.
4. `bash scripts/site_gate.sh` must pass. It compares the top release to `<Version>` and runs `python3 scripts/gen_changelog.py --check`.
5. Tag `v<Version>`; the tag must equal `<Version>`.
6. Push the tag and let the Release workflow build the packages.
7. Verify the four assets on the release page.

### 7.1 Web converter (Pages)

A push to `main` that touches the paths listed in `.github/workflows/pages.yml` triggers it:

1. `build` runs on Ubuntu: builds `engine.elf` in the pinned devkitARM Docker image, builds the three WASM tools with emsdk 4.0.10, runs `bash scripts/build_wasm.sh`, `bash scripts/site_gate.sh`, `node conv.test.mjs` (with `adm-zip` and `zstd-codec`), and `node --test worker/test/*.test.mjs`.
2. `deploy` publishes `site/` to GitHub Pages.
3. Check one conversion on https://zzcx88.github.io/neo3ds/convert.html.

Pull requests run `bash scripts/site_gate.sh` and the Worker tests only.

The deployed site is static. English is the default at the root; Korean is under `/ko/` (#141). The Korean pages are the hand-written sources for `index`, `convert`, `download`, `privacy`, and `manual`; the root English versions are generated from them.

- `index.html` — project intro and the three offline converter downloads. `ko/index.html` — Korean source.
- `convert.html` — web converter (per-game CIA, `.neo3ds` pack, batch). `ko/convert.html` — Korean source.
- `download.html` — launcher CIA QR, updates, SD install, per-game CIA install. `ko/download.html` — Korean source.
- `compat.html` — the whole game database as a static, crawlable table. `ko/compat.html` — Korean version. Both generated.
- `privacy.html` — analytics and privacy. `ko/privacy.html` — Korean source.
- `manual.html` — 3DS manual: launcher, controls, bottom screen, key config, save paths. `ko/manual.html` — Korean source. Its control table must match the README; `site_gate.sh` compares them (#162).
- `changelog.html` — two CSS-only tabs. The default tab is the offline converter/launcher/engine timeline from `site/releases.json`; the second tab is the web converter update log from `site/web-updates.json` (dated KO/EN summary plus bullets, newest first, no version). Both locales are generated (#389, #398).
- `series/<slug>.html` and `ko/series/<slug>.html` — one landing page per series, generated from `scripts/site_series_data.py` and the game database (#186). Both home pages must link every series (#198).
- `llms.txt` — hand-written summary for AI search. `scripts/check_llms_txt.py` compares its romset counts and series links with the database (#351).
- `sitemap.xml`, `media/og.png` (EN card), `media/og-ko.png` (KO card), `media/favicon.svg` — indexing and sharing (#130). When the card art changes, bump `?v=N` in the `og:image` URL; scrapers cache by URL (#213).
- `vendor/` — the three WASM tools, `engine.elf`, and `neogeo_games.json` (staged by CI, git-excluded).

`index.html`, `convert.html`, `download.html`, `compat.html`, `manual.html`, and `changelog.html` carry the Umami Cloud tracker (`data-domains="zzcx88.github.io"`). The converter sends exactly five events:

- `convert_start` (`mode`; batch size folded into the value as `batch:3-5`)
- `convert_done` (`game`)
- `convert_fail` (`game` and `stage`, e.g. `load/bios`; romfs failures split into `romfs/oom`, `romfs/wasm`, `romfs/game-db`)
- `convert_save` (`mode`, fires on the download click, not on conversion completion)
- `feedback_submit` (no property)

The only game identifier is the public catalog romset name (`set`); a user's zip file name is never sent (#125, #175, #189, #341; [ADR 0001](adr/0001-web-usage-analytics.md)).

Generated pages are never edited by hand. Edit the Korean source or the data, run the generators, and commit the output:

```sh
python3 scripts/gen_site_games.py
python3 scripts/gen_site_series.py
python3 scripts/gen_site_changelog.py
node scripts/gen_site_i18n.mjs
python3 scripts/gen_site_seo.py
```

The OG cards render `scripts/og/og.html` at 1200×630 from the repository root:

```sh
python3 -m http.server 8099
chrome --headless=new --window-size=1200,630 --screenshot=site/media/og.png "http://127.0.0.1:8099/scripts/og/og.html?lang=en"
chrome --headless=new --window-size=1200,630 --screenshot=site/media/og-ko.png "http://127.0.0.1:8099/scripts/og/og.html?lang=ko"
```

CI runs the same generators and fails when the committed output differs.

`bash scripts/site_gate.sh` is the only site gate. It runs:

- `node --check` on site JS and module files, plus the four site Node tests.
- HTML tag balance for both locales of the seven root pages.
- i18n coverage: every Korean `data-i18n` key exists in the EN table; no `data-i18n` or Korean text remains on root English pages or English series pages.
- Umami tags on the analytics-carrying pages.
- Home-page download links and install-page sections.
- Series links on both home pages.
- Generator drift for games, series, changelog, English pages, sitemap, and `CHANGELOG.md`.
- `site/web-updates.json` dates, order, and both changelog tabs.
- Top `site/releases.json` version equals `<Version>`; the intro demo shows `v<Version>`.
- README control tables equal `site/manual.html` in both languages.
- `python3 scripts/check_site_facts.py` and `python3 scripts/check_llms_txt.py`.
- `git diff --exit-code` on all generated files.

`check_site_facts.py` fails when a copy edit drops a number, romset name, uppercase acronym, or URL. Approve one intended token with `--allow <token>`, or rewrite the baseline with `--save` only in the reviewed rewrite commit (#347).

Manual deployment: Actions → Pages → Run workflow. Local preview: `bash scripts/build_wasm.sh` (needs §1 engine + emsdk), then serve `site/`.

The 3D intro model has a real-paint browser check (#394). Syntax and rotation-math tests cannot see a body background hiding a button or screen. Keep installs and captures under `out/`; never commit them.

```sh
npm install --prefix out/site-browser --no-save --package-lock=false playwright@1.65.0
node out/site-browser/node_modules/playwright/cli.js install webkit chromium
node scripts/test_intro_device_render.mjs
BROWSER=chromium node scripts/test_intro_device_render.mjs
WIDTH=320 node scripts/test_intro_device_render.mjs
BROWSER=chromium WIDTH=1440 node scripts/test_intro_device_render.mjs
```

The check opens and closes its own local server. The default browser is desktop WebKit. It checks both locales at several rotation angles, including the bottom screen and the cross, L/R, and ABXY paint. L/R at extreme angles behind the top shell and hinge is checked separately from a body background occlusion. Do not change the top shell, hinge, or rotation range to make the check pass. **Passing does not replace a real iPhone check**: after changing the demo, recheck auto-entrance, the initial tilt, occlusion/flicker during manual rotation, and button taps on an iPhone, then record the model, iOS, browser, and result in the issue. #394 is closed; reopen or file a new issue if a real-device problem remains.

Search baseline: `python3 scripts/seo_baseline.py` records the four landing URLs (`/`, `/ko/`, `/convert.html`, `/ko/convert.html`) in the same JSON format before and after a deploy (#377). It checks HTTP status, title, description, canonical, hreflang, JSON-LD, and sitemap membership, and exits 1 on a mismatch. It needs the network, so it is not part of `site_gate.sh`. Search Console and Umami values require an account and are written by a person in [docs/SEO-BASELINE.md](SEO-BASELINE.md).

### 7.2 Offline converter package (three platforms, GUI and CLI)

Pushing a tag (`v1.2.3`) triggers `.github/workflows/build-release.yml`, which builds three packages and attaches them to a GitHub Release (#55 restored it, #102 added the GUI).

0. Run `azahar_launcher_test.ps1` with all scenarios and check hardware (§4, "What to run and when").
1. Add the top `site/releases.json` entry (version, date, KO/EN bullets), run `python3 scripts/gen_site_changelog.py` and `python3 scripts/gen_changelog.py`, and commit them with the `<Version>` bump. A top release behind `<Version>` or a stale `CHANGELOG.md` fails `site_gate.sh` and blocks Pages.
2. Bump `<Version>` and make the tag (`v<Version>`) match it. CI fails when they differ.
3. `git tag vX.Y.Z && git push origin vX.Y.Z`
4. Watch Actions → Release: `engine` builds `engine.elf` in the devkitARM Docker image → `package-windows` and the `package-unix` matrix (ubuntu-latest and macos-15) → `release` creates the GitHub Release and attaches four files.
5. Verify all four files on the release page.

Assets (fixed names; README and site `latest/download` links depend on them):

- `neo3ds-converter.zip` — Windows GUI (exe + `tools/` + launcher CIA)
- `neo3ds-converter-linux-x64.zip` — Linux Desktop single binary (window without arguments, CLI with them) + launcher CIA
- `neo3ds-converter-osx-arm64.zip` — macOS `.app` bundle + launcher CIA
- `neo3ds-launcher.cia` — separate asset, built once on Windows and injected into all three packages

The macOS `.app` is ad-hoc signed on the macOS runner (`codesign --force --deep --sign -`) and re-zipped with `ditto` (#164). It is not notarized; first-run guidance is in the README.

Unix zip entries for the converter, `makerom`, and `bannertool` (flat and RID copies) must be 0755 so they run after extraction. The converter's chmod path is only a read-only-media fallback (#179). CI runs `bash scripts/check_zip_modes.sh <zip> <runtime>` after packaging and again after the macOS `ditto` re-zip; run the same command locally when needed.

Windows tools bootstrap from the latest release zip (first-time manual placement is in §2). Linux and macOS tools are built by CI with `scripts/build_unix_tools.sh` from pinned upstream tags.

Not supported: Intel Mac, linux-arm64. Linux uses X11/XWayland; native Wayland is unsupported.

Rollback: delete the broken GitHub Release, bump `<Version>`, and cut a new tag. Never overwrite an existing tag.

Desktop CI (`.github/workflows/desktop.yml`) runs on `converter/**` changes: build and headless tests on all three OSes, Core tests with tool-execution permissions, a no-ROM smoke test, WinForms build/tests on Windows, and the SkiaSharp 4.153.1 unification check.

Manual run: Actions → Release → Run workflow builds the same artifacts without creating a Release (download them from Artifacts). Local packaging:

```sh
pwsh scripts/package_release.ps1 -Runtimes win-x64 -WithLauncher
```

Prerequisites: §1 engine and §2 tools. For Unix targets, build their tools on the matching host first with `bash scripts/build_unix_tools.sh`.

### 7.3 Anonymous report Worker (Cloudflare)

The problem-report form on the home page POSTs to a Cloudflare Worker (`worker/`). The Worker creates a GitHub issue with `needs-triage` (#188). Reporters need no account, and zip file names and ROM data are never sent. For BIOS, it sends a configuration profile instead of a file: presence and read failure, AES/MVS chip names and region, `sfix`/`lo` `ok`/`missing`/`mismatch`, mismatch slots, unknown entry count, and UniBIOS detection (#202, #203). `privacy.html` carries the privacy notice (#192). Issue titles, types, and body labels are English regardless of page language (#231); the reporter's symptoms, game name, and CFW string are quoted verbatim.

First-time setup:

1. `npx wrangler login`
2. Create a fine-grained PAT for this repository only with `Issues: Read/Write`.
3. `cd worker && npx wrangler secret put GITHUB_TOKEN`
4. `worker/wrangler.toml` already binds a KV namespace `RATE` for the durable per-IP limit. To replace it, run `npx wrangler kv namespace create RATE` and paste the new id. Without KV the Worker would fall back to an in-memory per-isolate counter (5 per hour, approximate).
5. `npx wrangler deploy` and note the printed `https://neo3ds-report.<account>.workers.dev`.
6. Put that URL in the `<meta name="neo3ds-report-endpoint">` tag in `site/ko/index.html`, run `node scripts/gen_site_i18n.mjs`, and commit the Korean source with the English output.
7. After Pages deploys, send one report from the home page and confirm the issue.

Production token expiry: **2027-01-28**. Issue a new token on 2027-01-14 (two weeks before), replace it with `npx wrangler secret put GITHUB_TOKEN`, verify one live report, then revoke the old token.

An empty endpoint makes the form show only "reports are unavailable right now" and send nothing.

Local verification:

```bash
node --test worker/test/*.test.mjs      # validation, body, handler contract; GitHub calls are stubbed
npx wrangler dev                        # local KV/memory
curl -X POST http://127.0.0.1:8787/ -H 'Origin: http://localhost:8788' \
  -H 'Content-Type: application/json' \
  -d '{"type":"site-bug","summary":"test report","log":"","website":""}'
```

With a real `GITHUB_TOKEN` in `wrangler dev`, the request creates a real issue. Close the spam issue afterwards and do not keep a test token.
