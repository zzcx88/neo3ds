# ADR 0002: Landing page IA with fewer sections, technical detail in docs

Status: Accepted, amended
Date: 2026-10-27

## Context

`site/index.html` had grown to eight sections and 7,023 px (10,426 px on mobile). The compatibility section sat at 66–68% of the page, behind the question users ask first: "does my romset convert?" The page spent space on performance and controls that the technical documents already owned.

## Decision

Reduce the landing page to five sections: Hero, three steps (with the launcher folded in), Compatibility, FAQ, and Legal. Move performance and control detail to `docs/TECHNICAL.ko.md` and `README.ko.md`. Keep only three performance numbers (16.7 ms, 59.8 fps, 64 → 20.3 MB) and four control chips on the landing page, and move Compatibility to third.

## Considered options

- **Keep eight sections and collapse them**: scroll length stays the same, so compatibility stays late.
- **Delete only Speed**: Touch and Launcher remain, so compatibility does not move much earlier.
- **Add a new `site/tech.html`**: technical documentation splits between `docs/TECHNICAL.md` and the site.

## Consequences

- `docs/TECHNICAL.ko.md` and `README.ko.md` are the canonical performance and controls documents. Revisit this decision before adding detail back to the landing page.
- The `#speed`, `#panel`, and `#launcher` anchors are gone; navigation on other pages uses the three links (install, compatibility, FAQ).
- At 390 px and wider there are three links; at 389 px and narrower the first link is hidden, leaving brand, language, Convert, and two links.
- On mobile, details expand inline under the selected row instead of in a right panel.

## Amendment 2026-12-09 (#446)

The current page does not have five sections. It has seven, and the navigation breakpoint also changed. The original decision's intent still holds: compatibility stays early, and performance and control detail stay in the technical documents.

- Current sections in `site/index.html`: hero `#top` at line 85, `#about` at 240, `#steps` at 247, `#games` at 325, `#faq` at 395, `#feedback` at 425, and `#legal` at 501.
- `#about` was added on 2026-12-07 (#430); `#feedback` was added on 2026-10-30 (#193). Both postdate this ADR.
- Compatibility remains the third content section, after `#about` and `#steps`, and `#games` is still the anchor linked from the header.
- The header navigation is still the three links `Download`, `#games`, and `#faq` (`site/index.html:67-71`).
- The mobile breakpoint that hides the first navigation link is now 430 px (`site/styles.css:444`), not 389 px.
- Performance and controls detail are still owned by `docs/TECHNICAL.ko.md`, `docs/TECHNICAL.md`, `README.ko.md`, and `README.md`.
