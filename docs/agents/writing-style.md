# Writing style

Copy rules for the site, README, patch notes, issue reports, and PR bodies. They exist so a reader can trust every sentence: no invented facts, no unmeasured numbers, no English claim that the Korean page contradicts.

## Facts before prose

- Write plain factual prose. Say what the product or the change does; leave out praise, urgency, and marketing adjectives.
- Every number, color, font, coordinate, and performance figure must come from code, a measurement, or a tracked data file. Sources: `engine/source/ui.h` (palette), `engine/source/ui.c` (layout coordinates), the diagnostics screen, `docs/TECHNICAL.md` (measurements), and `converter/assets/neogeo_games.json`.
- If no measurement exists, measure it or omit it. Do not borrow a number from another device, another build, or another page.
- The New 3DS sentence is the model: "the CIA asks for 804 MHz and the L2 cache" is a fact; "runs better on New 3DS" is not, because the repository has no hardware record for it (#416, #432).
- Do not invent colors, fonts, or UI values to describe a design. Read them from the code that draws the screen.
- Keep proper nouns, romset names, chip names, years, sizes, URLs, and issue numbers exactly as they are. A copy edit that drops one of them fails `python3 scripts/check_site_facts.py` (#347).

## Compatibility and performance claims

- The compatibility table lists real-device results only. Direct checks and user reports both count; a user report is labeled as one.
- A romset that converts but has not run on hardware is marked "estimated" or "not tried on hardware" (the Korean pages use 추정/미확인 wording). Never upgrade it to "confirmed" or "full speed" without a device result.
- Performance numbers state the device, the build, and how they were measured. Unmeasured speed claims are forbidden.
- Emulator slowdown that copies the original arcade board says so; do not present it as a defect or as full speed.

## Language pairs

- Korean and English are updated in the same commit: `README.md`↔`README.ko.md`, `docs/TECHNICAL.md`↔`docs/TECHNICAL.ko.md`.
- The site keeps one translation table in `site/app.js`; every `data-i18n` key on a Korean source page must exist in the English table. `scripts/site_gate.sh` fails on a missing key.
- English site copy is the default locale at the root and is generated from the Korean source pages. Change the Korean source, then run the generator; never edit the English page by hand.
- Both languages carry the same facts, the same numbers, and the same caveats. If one language needs a shorter sentence, cut words, not meaning.
- Use American spelling in English copy: `honored`, `summarizes`, `gray` (#422).

## Sentence rules

Korean:

- Drop the comma after a connective ending (`-고,`, `-지만,`, `-며,`). It adds a pause the sentence does not need (#422).
- Name the subject when the sentence could read as a different actor. The New 3DS sentence names the CIA, not the engine or the console (#416, #432).
- Write real particles. Replace `은(는)`, `이(가)`, and `과(와)` with the form the sentence needs.
- Prefer a subject–predicate sentence over a dash or an arrow that chains cause and effect. Split it into two sentences when needed (#422).
- Keep the site's vocabulary stable: `패치노트`, `문제 신고`, `해적판`, `보호 방식`, `해독`, `게임 zip`, `분할 롬셋` (#422).
- Do not end patch-note bullets with `~습니다.`; use the abbreviated forms below.

English:

- Prefer a plain subject and verb. Replace "It can be switched" with the actor ("The system can be switched"), and "only takes the launcher" with the object ("only the launcher has to be updated") (#422).
- Avoid em-dash parentheticals in site copy. Use a comma, a full stop, or a separate sentence (#422).
- Use the same term for the same object across pages. Do not alternate `romset`/`ROM set`, `bootleg`/`bootleg set`, or `report`/`feedback` in the same release.
- Write dates as ISO `YYYY-MM-DD` in data files; write them as the site displays them in prose.

## Patch notes

`site/releases.json` and the `d` field of `site/web-updates.json` are bullet lists, not paragraphs (#398).

- A short noun-phrase title (`t`) stays on its own line.
- One bullet per line. A bullet is one fact or one behavior change.
- No final period. No `원인:`-style labels.
- Behavior changes end in a noun: `~수정`, `~추가`, `~표시`, `~지원`. Facts and background end in `~함`/`~됨`.
- Keep measurements, measurement tools, reinstall conditions, and issue numbers. Put the issue number at the end of the last bullet.
- English uses the same density: noun phrases and past participles, no sentence filler.
- `scripts/gen_site_changelog.py` rejects an empty bullet and a `~습니다.` ending in `check_points`; `scripts/site_gate.sh` then fails.

Example:

```json
{
  "t": "Launcher receive screen",
  "d": "- 파일 2개 이상이면 이름·크기·여유 공간을 먼저 표시\n- 받기 전에 공간 부족을 거부 (#261)"
}
```

## Generated copy

- Never hand-edit a generated page. Edit the Korean source or the JSON data, run the generator, and commit the generated file in the same commit.
- Do not hand-edit `CHANGELOG.md`, `site/games.js`, `site/compat.html`, `site/ko/compat.html`, `site/changelog.html`, `site/ko/changelog.html`, the series pages, `site/sitemap.xml`, or the root English pages.
- When a copy rewrite intentionally changes a tracked fact token, approve only that token with `python3 scripts/check_site_facts.py --allow <token>`. Use `--save` only in the reviewed rewrite commit.

## Issue and PR prose

- Lead with the user-visible change. Then state the problem, the change, the risks, and the verification.
- In a PR body, list every command you ran and its result, including the ones you could not run and why. Use `.github/PULL_REQUEST_TEMPLATE.md`.
- Link the issue with `관련 이슈 #N` or `Closes #N`.
- Do not add a `Co-authored-by` footer.

## Review checklist

1. Does every claim have a source in code, data, or a recorded measurement?
2. Are Korean and English saying the same thing?
3. Did any number, romset, chip, year, or URL change without a reason?
4. Are untested compatibility and performance claims still marked as such?
5. Does `bash scripts/site_gate.sh` pass?
