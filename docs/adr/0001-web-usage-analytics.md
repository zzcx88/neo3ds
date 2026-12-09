# ADR 0001: Web usage analytics with Umami Cloud Hobby and cookieless events

Status: Accepted, amended
Date: 2026-10-26

## Context

`site/` is a static GitHub Pages deployment, so there are no server logs. Collecting visits, the conversion funnel, failures, and game popularity requires client instrumentation. The site must aggregate without cookies or a consent banner.

## Decision

Use Umami Cloud Hobby ($0, 100K events/month, one site, six-month retention). Pageviews are collected automatically. The conversion flow adds `convert_start` (`mode`), `convert_done` (`game`), and `convert_fail` (`game`, `stage`). The game identifier is the public catalog romset name (`game.name`), never the user's zip file name. Privacy details are stated in Korean and English in `site/privacy.html`.

## Considered options

- **Plausible**: cookieless and EU-hosted, but custom properties are available only on Business ($19/month), so it was excluded.
- **Cloudflare Web Analytics**: free and works with a snippet and no proxy, but has no custom events, so the funnel cannot be measured.
- **GoatCounter**: free for public, non-commercial use; events carry only a name (path) and no properties, so per-game aggregation is impossible.
- **PostHog Free**: 1M events/month, but the SDK is heavy and excessive at this scale.
- **Self-hosted beacon** (Cloudflare Workers + Analytics Engine): maximum control, but three-month retention and queries and dashboards would have to be built.
- **GA4**: free, but requires a consent banner and a heavy script.

## Consequences

- Umami counts one pageview and one stored property as one event each, so keep properties to a minimum (`convert_fail` consumes three events).
- Ad-blocker users are missing from the totals; this applies to all client instrumentation.
- Retention is six months, so long-term trends are kept by exporting CSV.
- Conversion failure records only the stage (`load|romfs|art|cia`). Block-reason codes are added later if needed.
- `stats.rom` in the page is the user's zip file name and must not be used as a game identifier. The worker must send the canonical romset name (`set`).

## Amendment 2026-10-28 (#175)

The contract was widened by folding information into values instead of adding events. The property count, and therefore the billing unit, did not change.

- **Four events**: `convert_start(mode)`, `convert_done(game)`, `convert_fail(game, stage)`, `convert_save(mode)`.
  - `mode` folds in batch size: `batch:2`, `batch:3-5`, `batch:6+`.
  - `stage` folds in the failure reason: `load/bios`, `load/notromset`, `load/missing`, `load/zip`, `load/nofile`, `art/image`, `romfs/oom`, `cia/wasm`, `worker/crash`, `.../unknown`.
  - `convert_save` fires on the **download click**, not on conversion completion, to distinguish a finished conversion from one whose file was never taken.
- Reason codes are machine values carried by the worker's error; the human message stays localized. `site/vendor/conv/analytics.js` closes the code list with a whitelist, and `conv.test.mjs` pins it.
- None of the new values is a personal identifier. `site/privacy.html` KO/EN and `docs/build.md` §7.1 were updated in the same commit.

## Amendment 2026-10-30 (#189)

Added report submission as a fifth event. It has no properties, so stored properties and billing do not grow.

- **One event added**: `feedback_submit`, sent once when the report Worker successfully creates an issue. No properties.
- The report body (symptoms, log, failed game, UA) goes to a public GitHub issue, not to analytics. The game identifier remains the public catalog `set`; zip file names are replaced with catalog names in report logs (`neogeo.zip` becomes `BIOS`).
- The new event is not a personal identifier. `site/privacy.html` KO/EN and `docs/build.md` §7.1 were updated in the same commit.

## Amendment 2026-10-30 (#202)

Added a BIOS configuration profile to the report body. No event was added; this field goes only to the public issue, never to analytics.

- `bios` field: whether `neogeo.zip` exists, whether the ZIP read failed, AES/MVS chip names and regions whose CRC+size match, and `ok|missing` for `sfix.sfix` and `000-lo.lo`.
- The `neogeo.zip` file name, original entry names, and ROM bytes are not sent. Only known slot names and the three region labels leave the tab, through a whitelist.
- The profile is built from the ZIP central directory only; entries are not inflated.
- `site/privacy.html` KO/EN and `docs/build.md` §7.3 were updated in the same commit.

## Amendment 2026-10-31 (#203)

Extended the `bios` field to classify non-standard and damaged BIOS sets in the report body. Existing fields are unchanged.

- Added `mismatch` to the `sfix`/`lo` states: the name exists but the CRC or size differs.
- `mismatch`: known AES/MVS slot names present with a different CRC+size.
- `unknown`: number of entries that are neither a known slot nor UniBIOS. Entry names are not sent.
- `unibios`: whether `uni-bios*.rom` exists (not convertible at this time).
- The issue table adds mismatch/unknown/UniBIOS rows only when they have values.
- `site/privacy.html` KO/EN and `docs/build.md` §7.3 were updated in the same commit.

## Amendment 2026-11-11 (#341)

`romfs/unknown` combined our own DB/protection bugs with uncoded OOM/WASM exceptions. RomFS failures are now split by reason. The event and property count is unchanged.

- Removed the `game-db` fold from `ANALYTICS_FOLD` and added `game-db` to `REASONS`. `convert_fail` now carries `romfs/game-db` separately.
- `oom` and `wasm` keep their existing bucket values. Large allocation failures are classified by `allocBytes`/`allocCopy`; zstd `_malloc` returning 0 and uncoded WASM exceptions are classified by the adapter as `oom`/`wasm`.
- `convert_fail` is still one `game`+`stage` property and adds no personal data. `site/privacy.html` was not changed.

## Amendment 2026-12-09 (#446)

Current state of the contract. The original summary above described three events at the time of the decision; the amendments below it bring the count to five.

- Five events are defined in `site/vendor/conv/analytics.js:12-18`: `convert_start`, `convert_done`, `convert_fail`, `convert_save`, `feedback_submit`.
- Four are sent from the converter page at `site/convert.js:41` (start), `:45` (done), `:49` (fail), and `:54` (save). The fifth is sent from the report form at `site/feedback.js:106`.
- Each event carries one property except `feedback_submit`, which carries none (`site/vendor/conv/analytics.js:86-88`).
- Failure reasons are the `REASONS` set at `site/vendor/conv/analytics.js:27-40`; stage and reason are folded into one `stage` value.
- The game value is still the public catalog romset name; `gameSet` at `site/vendor/conv/analytics.js:46` rejects anything that is not a lowercase MAME set name.
- The privacy notice is `site/privacy.html`; the site description of the event contract is `docs/build.md` §7.1.
