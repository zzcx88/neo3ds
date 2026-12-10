# Scripts

Every executable helper in the repository, what it is for, where it runs, what it needs, and how to call it. Run commands from the repository root unless the command says otherwise. `python3` is required on every OS; a bare `py` is a Windows launcher alias and is not used in this repository's docs.

OS labels: **Any** means bash + Python 3 + Node.js are enough on macOS, Linux, or Windows (Git Bash). **Windows** means the script hardcodes Windows paths, PowerShell, or `C:\devkitPro` and cannot run elsewhere.

## Engine and Azahar (Windows only)

| File | Purpose | OS | Prerequisites | Command |
|---|---|---|---|---|
| `scripts/build_engine.sh` | Build `engine/engine.elf` through devkitPro's msys2 shell. Passes extra arguments to make. | Windows | devkitPro at `C:\devkitPro` (devkitARM, libctru); Git Bash to launch the script | `bash scripts/build_engine.sh [make args...]` |
| `scripts/azahar_test.sh` | Rebuild the engine, build one game as a CXI with `NEO3DS_CXI=1`, restart Azahar on it. Writes `out/build.log`; no pass/fail judgement. | Windows | `C:\devkitPro`; `dist/converter/` with the converter exe and `tools/`; `tools/azahar/azahar-windows-msvc-2126.2/azahar.exe`; `roms/*.zip` | `bash scripts/azahar_test.sh [rom.zip]` (default `roms/kof98.zip`) |
| `scripts/azahar_bench.sh` | Rebuild a CXI for `roms/kof98.zip`, play into an attract demo and a fight, save two screenshots. | Windows | Same as `azahar_test.sh`, plus `roms/kof98.zip` | `bash scripts/azahar_bench.sh` (output: `$TEMP/claude/s/demo.png`, `fight.png`) |
| `scripts/azahar_launcher_test.ps1` | Run launcher scenarios in Azahar with automatic pass/fail, including receive errors, touch, and camera QR paths. | Windows | PowerShell, converter build, a `.neo3ds` pack, Azahar; `qrcode` for `cam-*` (installed into `out/recvtest/pydeps`) | `powershell -File scripts/azahar_launcher_test.ps1 -Pack <file.neo3ds> [-Converter <dir>] [-Scenarios ok,404,...] [-SkipBuild]` |
| `scripts/azahar_dump.ps1` | Hold L+R in Azahar so the engine writes `sdmc:/neo3ds/vdump_NN.bin`. | Windows | Azahar running, engine built with `EXTRA_CFLAGS=-DNEO3DS_VDUMP` | `powershell -File scripts/azahar_dump.ps1` |
| `scripts/azahar_keys.ps1` | Send a sequence of held key presses to the Azahar window. | Windows | Azahar running | `powershell -File scripts/azahar_keys.ps1 -Seq "M:200,wait:1500,A:150"` |
| `scripts/azahar_shot.ps1` | Capture a process window, or the whole screen, to PNG. | Windows | Azahar or another window | `powershell -File scripts/azahar_shot.ps1 [-ProcessId <id>] [-Out <png>]` |
| `scripts/azahar_wshot.ps1` | Capture only the Azahar window contents (PrintWindow), excluding windows on top. | Windows | Azahar running | `powershell -File scripts/azahar_wshot.ps1 -Out <png>` |
| `scripts/azahar_tap.ps1` | Click inside the Azahar window; a tap on the bottom screen acts as a touch. | Windows | Azahar running | `powershell -File scripts/azahar_tap.ps1 -X 640 -Y 420` |
| `scripts/vdump_png.py` | Convert an engine screen dump (`vdump_NN.bin`) to a 304×224 PNG of the game picture. | Any | Python 3, Pillow | `python3 scripts/vdump_png.py <vdump.bin> <out.png>` |

The engine build is Windows-only because `scripts/build_engine.sh:5` calls `/c/devkitPro/msys2/usr/bin/bash.exe`; CI builds the same engine in a devkitARM Docker container (`.github/workflows/pages.yml`, `.github/workflows/build-release.yml`). The Azahar scripts also depend on Windows PowerShell and `cygpath`.

## Converter and release packaging

| File | Purpose | OS | Prerequisites | Command |
|---|---|---|---|---|
| `scripts/build_unix_tools.sh` | Build `makerom` and `bannertool` from pinned upstream sources for the host RID. | Linux x86_64, macOS arm64 | Internet, git, GNU make, C/C++11 compiler, `ar`, `zip`, libyaml; `--skip-existing` keeps non-empty binaries | `bash scripts/build_unix_tools.sh [--skip-existing]` |
| `scripts/build_wasm.sh` | Build makerom, bannertool, and zstd to WASM, stage the static assets in `site/vendor/`, and generate `site/vendor/conv/version.js` from `<Version>`. | macOS, Linux | emsdk on `PATH`, git, patch, curl; `engine/engine.elf` | `bash scripts/build_wasm.sh [--skip-existing]` |
| `scripts/package_release.ps1` | Publish the Windows GUI or Unix Desktop build and zip it, optionally injecting the launcher CIA. | Windows; Linux/macOS with `pwsh` for their own RID | Engine built; tools for the target RID; for the launcher, a launcher CIA | `pwsh scripts/package_release.ps1 -Runtimes win-x64 -WithLauncher` (or `-Runtimes linux-x64,osx-arm64 -LauncherCia <cia>`) |
| `scripts/check_zip_modes.sh` | Verify release zips mark the converter and Unix tools 0755 and that they are executable after extraction. | Any (bash, `unzip`) | A built release zip | `bash scripts/check_zip_modes.sh <zip> <linux-x64\|osx-arm64>` |
| `scripts/make_art.py` | Cut a 48×48 icon and 256×128 banner from 304×224 screen grabs. | Any | Python 3, Pillow | `python3 scripts/make_art.py <out_dir> <game> <icon_src.png> <x> <y> <size> <banner_src.png> <y>` |

## Site generation

All generators are run from the repository root and write tracked files. Never edit their output by hand.

| File | Purpose | OS | Prerequisites | Command |
|---|---|---|---|---|
| `scripts/gen_gamedb.py` | Build `converter/assets/neogeo_games.json` from MAME's `src/mame/snk/neogeo.cpp`. | Any | Python 3; the MAME source file | `python3 scripts/gen_gamedb.py path/to/neogeo.cpp converter/assets/neogeo_games.json` |
| `scripts/gen_site_games.py` | Write `site/games.js`, `site/compat.html`, and `site/ko/compat.html` from the game database. | Any | Python 3; game database; `scripts/site_series_data.py` for series links | `python3 scripts/gen_site_games.py [converter/assets/neogeo_games.json] [site/games.js]` |
| `scripts/gen_site_series.py` | Write `site/series/<slug>.html` and `site/ko/series/<slug>.html` from `site_series_data.py` and the game database. | Any | Python 3; game database | `python3 scripts/gen_site_series.py` |
| `scripts/gen_site_changelog.py` | Write `site/changelog.html` and `site/ko/changelog.html` from `site/releases.json` and `site/web-updates.json`. | Any | Python 3; both JSON files | `python3 scripts/gen_site_changelog.py` |
| `scripts/gen_changelog.py` | Write the root `CHANGELOG.md` from `site/releases.json`; `--check` fails on drift. | Any | Python 3; `site/releases.json` | `python3 scripts/gen_changelog.py [--check]` |
| `scripts/gen_site_i18n.mjs` | Render the English root pages (`index`, `convert`, `download`, `privacy`, `manual`) from the Korean sources and the EN table in `site/app.js`. | Any | Node.js | `node scripts/gen_site_i18n.mjs [--check]` |
| `scripts/gen_site_seo.py` | Write `site/sitemap.xml` and check canonical, hreflang, `og:image`, and page heads; `--check` fails on drift. | Any | Python 3 | `python3 scripts/gen_site_seo.py [--check]` |
| `scripts/site_series_data.py` | Data-only series definitions imported by the site generators. Not executable. | Any | — | — (imported by `gen_site_games.py`, `gen_site_series.py`, `gen_site_seo.py`, `site_gate.sh`) |
| `scripts/site_facts_baseline.json` | Saved factual tokens compared by `check_site_facts.py`. Maintained by that script, not by hand. | Any | — | Regenerate with `python3 scripts/check_site_facts.py --save` after a reviewed copy rewrite |
| `scripts/og/og.html` | Source for `site/media/og.png` (EN) and `og-ko.png` (KO). | Any | Chrome/Chromium; a local HTTP server | `python3 -m http.server 8099` then `chrome --headless=new --window-size=1200,630 --screenshot=site/media/og.png "http://127.0.0.1:8099/scripts/og/og.html?lang=en"` |
| `scripts/make_site_media.py` | Build the landing page hero images from the real-hardware captures in `docs/images/`. | Any | Python 3, Pillow, numpy | `python3 scripts/make_site_media.py` |

`scripts/gen_site_games.py`, `gen_site_series.py`, `gen_site_changelog.py`, `gen_site_i18n.mjs`, and `gen_site_seo.py` are drift-checked: `scripts/site_gate.sh` regenerates them and runs `git diff --exit-code` on the output.

## Site and documentation checks

| File | Purpose | OS | Prerequisites | Command |
|---|---|---|---|---|
| `scripts/site_gate.sh` | **The site gate.** Runs JS syntax checks, the site Node tests, tag balance, i18n coverage, analytics tags, home/download links, series links, generator drift, changelog tabs and version checks, README↔manual control tables, `check_site_facts.py`, `check_llms_txt.py`, and the generated-file diff. | Any | bash, Python 3, Node.js | `bash scripts/site_gate.sh` |
| `scripts/check_site_facts.py` | Fail when a copy rewrite drops a number, romset name, uppercase acronym, or URL compared with the saved baseline. | Any | Python 3; `scripts/site_facts_baseline.json` | `python3 scripts/check_site_facts.py [--save\|--allow TOKEN\|--list]` |
| `scripts/check_llms_txt.py` | Check `site/llms.txt` romset counts, series links, and the link back to the site against the game database and series data. | Any | Python 3; `site/games.js` present | `python3 scripts/check_llms_txt.py` |
| `scripts/seo_baseline.py` | Record HTTP status, title, description, canonical, hreflang, JSON-LD, and sitemap membership for the four landing URLs. Fails on a broken state. | Any | Python 3, network for the deployed site | `python3 scripts/seo_baseline.py [--out f.json] [--base http://127.0.0.1:8099/site]` |
| `scripts/test_intro_device_render.mjs` | Paint-check the CSS 3D intro on both locales at several widths. Passing does not replace an iPhone check. | Any | Node.js, Playwright 1.65.0 in `out/site-browser` (see `docs/build.md` §7.1) | `node scripts/test_intro_device_render.mjs` (env: `BROWSER=chromium`, `WIDTH=320`) |

`scripts/site_gate.sh` does not run `site/vendor/conv/conv.test.mjs`; CI runs that separately after installing `adm-zip` and `zstd-codec`. It also does not run `docs/build.md` engine or Azahar checks.

## Test fixtures and local servers

| File | Purpose | OS | Prerequisites | Command |
|---|---|---|---|---|
| `scripts/recv_test_server.py` | Stand-in for the converter's LAN sender; serves a game file to the launcher and can answer wrongly on purpose. | Any | Python 3; a `.neo3ds` or CIA file | `python3 scripts/recv_test_server.py <file> [--scenario NAME] [--name NAME] [--port N] [--slow-kbps N]` |
| `scripts/recv_test_qr.py` | Render text as a QR PNG for Azahar's still-image camera, or a blank frame. | Any | Python 3, `qrcode` | `python3 scripts/recv_test_qr.py <text> <out.png> [module pixels]` / `--blank <out.png>` |
| `scripts/recv_test_pack.py` | Build damaged `.neo3ds` files for the launcher's integrity check, or check good files with the same rules. | Any | Python 3 | `python3 scripts/recv_test_pack.py <good.neo3ds> <out folder>` / `python3 scripts/recv_test_pack.py --check <file.neo3ds> ...` |
| `scripts/wasm-shim/makerom-iconv.patch` | Patch makerom's iconv use for the WASM build. | Any | Applied by `build_wasm.sh` | — (build input) |
| `scripts/wasm-shim/bannertool-codecvt.patch` | Replace bannertool's `<codecvt>` use for the WASM build. | Any | Applied by `build_wasm.sh` | — (build input) |
| `scripts/wasm-shim/oschar_wasm.c` | Manual UTF-8↔UTF-16LE shim copied into the makerom build. | Any | Used by `build_wasm.sh` | — (build input) |
| `scripts/wasm-shim/zstd_wrap.c` | Emscripten wrapper for zstd. | Any | Used by `build_wasm.sh` | — (build input) |

## Web converter tests and diff helpers

| File | Purpose | OS | Prerequisites | Command |
|---|---|---|---|---|
| `site/launcher-model.test.mjs` | Launcher row/filter/favorite model tests. | Any | Node.js | `node --test site/launcher-model.test.mjs` |
| `site/intro-motion.test.mjs` | Intro rotation, easing, and drag-limit tests. | Any | Node.js | `node --test site/intro-motion.test.mjs` |
| `site/launcher-previews.test.mjs` | Launcher preview image markup and file tests. | Any | Node.js | `node --test site/launcher-previews.test.mjs` |
| `site/intro-ready.test.mjs` | Intro readiness coordinator tests. | Any | Node.js | `node --test site/intro-ready.test.mjs` |
| `site/vendor/conv/conv.test.mjs` | Web converter module equivalence and payload tests. ROM-dependent tests skip when `roms/kof98h.zip` or `roms/kof98.zip` is absent. | Any | Node.js; `adm-zip`, `zstd-codec` installed in `site/vendor/conv`; ROMs optional | `cd site/vendor/conv && npm i --no-save adm-zip zstd-codec && node conv.test.mjs` |
| `site/vendor/conv/diff-all.sh` | Compare desktop `NEO3DS_KEEP` romfs against the web romfs for the nine sets in its loop. | Any | CLI-built `Neo3dsConverter.Cli`, Node.js, `roms/*.zip` for those sets plus `neogeo.zip`, `adm-zip` + `zstd-codec` | `bash site/vendor/conv/diff-all.sh` |
| `site/vendor/conv/romfs-diff.mjs` | Compare one kept desktop romfs directory with the web romfs byte-for-byte and block-for-block. | Any | Node.js, `zstd-codec`, ROM zips, a `NEO3DS_KEEP` directory | `node site/vendor/conv/romfs-diff.mjs <keepDir>` |
| `site/vendor/bench/codec-check.cjs` | Decode and re-encode every native `c.pak` block, then compare. | Any | Node.js, `zstd-codec`, a `NEO3DS_KEEP` directory | `KEEP=<keepDir> node site/vendor/bench/codec-check.cjs` |
| `site/vendor/bench/tile-zstd.mjs` | Measure the old 4 KB/level-19 tile and zstd baseline; not the shipped 16 KB/level-12 configuration. | Any | Node.js, `adm-zip`, `zstd-codec`, `roms/*.zip` | `node site/vendor/bench/tile-zstd.mjs [romset]` |

## `NEO3DS_KEEP`

`NEO3DS_KEEP=1` makes the converter keep the prepared RomFS instead of deleting it (`converter/Neo3dsConverter.Core/CiaBuilder.cs:228`). The directory is `<system temp>/neo3ds/<romset>-<pid>` (`%TEMP%\neo3ds` on Windows, `$TMPDIR/neo3ds` or `/tmp/neo3ds` elsewhere). `diff-all.sh`, `romfs-diff.mjs`, and `codec-check.cjs` read it.

```sh
NEO3DS_KEEP=1 dotnet converter/Neo3dsConverter.Cli/bin/Release/net10.0/neo3ds-converter.dll roms/kof98.zip out/
node site/vendor/conv/romfs-diff.mjs <system temp>/neo3ds/kof98-12345
```

Build the CLI first with `dotnet build -c Release converter/Neo3dsConverter.Cli`. The CLI output is `converter/Neo3dsConverter.Cli/bin/Release/net10.0/neo3ds-converter.dll`.
