# Architecture Decision Records

An ADR records a decision that constrains future work, the options that were rejected, and the consequences. It is not a task list and it is not a style guide; writing rules live in `docs/agents/writing-style.md`.

## Index

| ADR | Title | Status | Date |
|---|---|---|---|
| [0001](0001-web-usage-analytics.md) | Web usage analytics: Umami Cloud Hobby with cookieless events | Accepted, amended | 2026-10-26 |
| [0002](0002-site-five-section-ia.md) | Landing page IA: fewer sections, technical detail in docs | Accepted, amended | 2026-10-27 |

## When to write one

Write an ADR when all of these are true:

1. The decision is hard to reverse or expensive to change later.
2. More than one reasonable option existed.
3. The reason will not be obvious from the code in six months.
4. The decision affects more than one file or work area.

Do not write an ADR for a bug fix, a naming choice, a library upgrade with one obvious answer, or a release note. Those belong in the issue, the commit, or `site/releases.json`.

One ADR per decision. Number files sequentially: `NNNN-short-slug.md` (`0003-...`). Use a short noun phrase for the slug.

## Format

```markdown
# ADR NNNN: Title

Status: Proposed | Accepted | Superseded by ADR-NNNN
Date: YYYY-MM-DD

## Context

What forced a decision. Facts, constraints, measurements.

## Decision

What was chosen, in one paragraph.

## Considered options

- **Option**: why it was rejected or chosen.

## Consequences

What becomes easier, what becomes harder, and what must be revisited.
```

Keep it short. Link to code or data with `file:line` when a fact is checkable.

## Amendments

Never rewrite a past decision. Add a dated section at the end:

```markdown
## Amendment YYYY-MM-DD (#issue)

Current state and what changed. Reference the code or data with `file:line`.
```

The original decision and its date stay intact. If a later ADR replaces this one, set `Status: Superseded by ADR-NNNN` at the top and add a link to the replacement; do not delete the old file.
