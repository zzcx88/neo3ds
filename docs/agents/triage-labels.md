# Triage labels

Labels that exist in `zzcx88/neo3ds`. Keep this file in step with `gh label list --limit 100`. Creating or deleting a label is a maintainer action; propose it in an issue instead.

## Type labels

| Label | Meaning | Applied by |
|---|---|---|
| `bug` | Something is broken: conversion failure, crash, wrong picture or sound. | `bug_report.yml` automatically |
| `enhancement` | New feature or behavior change. | `feature_request.yml` automatically |
| `documentation` | Docs, comments, or writing fixes. | Manually |
| `accessibility` | A barrier for people with disabilities. Combine with `bug` when it is also a defect. | Manually |

Choose one primary type (`bug`, `enhancement`, or `documentation`) and add `accessibility` as a cross-cutting label when it applies. The issue templates set `bug` or `enhancement` and `needs-triage`; blank issues are enabled, so a manually created issue starts with no labels.

## State and triage labels

| Label | Meaning | Next action |
|---|---|---|
| `needs-triage` | A maintainer has not evaluated the issue yet. | Read it, reproduce if possible, then move it to one of the states below. |
| `needs-info` | Waiting on the reporter for reproduction steps, a game name, or a log. | Remove it when the information arrives and return to `needs-triage`. |
| `ready-for-agent` | Fully specified and safe for an unattended agent. | Claim it, implement, verify, comment, close. |
| `ready-for-human` | Needs human judgment, hardware, credentials, or a release decision. | A person implements or approves it. |

`ready-for-agent` requires all of: scope, target files or area, acceptance criteria, and a verification command. If any of those is missing, it is not ready.

Only one of `needs-triage`, `needs-info`, `ready-for-agent`, or `ready-for-human` should be present at a time. Remove the old state when applying the new one.

## Close reasons and discovery labels

| Label | Meaning |
|---|---|
| `wontfix` | The project will not action this. Comment why before closing. |
| `duplicate` | Already tracked elsewhere. Link the original and close. |
| `invalid` | Not a real issue, or not about this project. Comment why before closing. |
| `question` | A usage question. Answer it, then convert it to a bug/feature or close it. |
| `good first issue` | Small, self-contained, and safe for a newcomer. |
| `help wanted` | The maintainers want outside help. |

`good first issue` and `help wanted` are discoverability labels; they do not replace a state label.

## Applying

```sh
gh issue edit 123 --add-label "bug" --add-label "needs-triage"
gh issue edit 123 --remove-label "needs-triage" --add-label "ready-for-agent"
gh issue edit 123 --add-label "wontfix"
gh issue close 123 --comment "Not reproducible with the current build; closing."
```

The web report Worker creates issues with `needs-triage` only. Do not add a second state label to those until someone reads the report.
