# Domain docs

How agents should use this repository's domain vocabulary and decisions. This is a single-context repository: one `GLOSSARY.md`, one `docs/adr/` directory.

## Before exploring, read

1. `GLOSSARY.md` at the repository root.
2. `docs/adr/README.md` and every ADR that touches the area you are about to change.
3. `docs/build.md` when the task involves building, testing, or releasing.

If a file is absent, continue silently. Do not create a glossary or an ADR just because a skill expects one; create it when a term or a decision is actually settled.

## Where the domain lives

| Path | What it owns |
|---|---|
| `converter/Neo3dsConverter.Core/` | Conversion, RomFS, CIA, protection, failure text. The accuracy baseline for everything else. |
| `converter/Neo3dsConverter/` | Windows GUI (WinForms). |
| `converter/Neo3dsConverter.Desktop/` | Linux/macOS GUI and CLI (Avalonia). |
| `converter/Neo3dsConverter.Cli/` | Cross-platform CLI used by scripts and diff tests. |
| `site/vendor/conv/` | ES-module port of the converter used by the web page and its worker. |
| `engine/source/` | 3DS engine: loader, launcher, receive screen, video, audio, saves. |
| `worker/` | Cloudflare Worker that turns a site report into a GitHub issue. |

The terms that cause the most confusion are `romset name`, `zip name`, and `game title`; `blocked` versus `failed`; `batch conversion` versus `transfer batch`; and `system` (AES versus MVS). Use the definitions in `GLOSSARY.md` rather than a synonym.

## Use the glossary's vocabulary

- In an issue title, a hypothesis, a test name, or a refactor proposal, use the term as defined in `GLOSSARY.md`. Do not drift to the synonyms its `_Avoid_` lines reject.
- If the concept you need is missing, decide whether you are inventing language the project does not use or you found a real gap. Note the gap for a glossary update; do not silently introduce a second name.
- Korean UI terms in parentheses in the glossary are the strings users see. When you change user-facing text, change the glossary too if the concept changes.

## Flag ADR conflicts

An ADR records a decision and its date; it is not a suggestion. If your change contradicts one, say so in the issue or PR before implementing:

> Contradicts ADR-0002 (site IA), but worth reopening because…

Amend the ADR in place with a new dated section; never rewrite the old decision. See `docs/adr/README.md`.
