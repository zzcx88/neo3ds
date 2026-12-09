# Issue tracker: GitHub

Issues, plans, and audit findings for `zzcx88/neo3ds` live as GitHub issues. Use the `gh` CLI; inside a clone it infers the repository from `git remote -v`.

## Operations

- **Create**: `gh issue create --title "..." --body-file -` with a heredoc for multi-line bodies.
- **Read**: `gh issue view <number> --json number,title,body,labels,comments,assignees,state`.
- **List**: `gh issue list --state open --limit 100`. Add `--label` filters; default output is enough for scanning.
- **Comment**: `gh issue comment <number> --body "..."`.
- **Assign**: `gh issue edit <number> --add-assignee @me`.
- **Label**: `gh issue edit <number> --add-label "bug"` / `--remove-label "needs-triage"`. See `docs/agents/triage-labels.md`.
- **Close**: `gh issue close <number> --comment "..."`. Close only after a result comment.

Sub-issues are optional. Link a child with `gh issue create --parent <parent> ...` or `gh issue edit <child> --parent <parent>`; the older API form is `gh api --method POST repos/zzcx88/neo3ds/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`. Without sub-issues, put `Part of #<parent>` at the top of the child body.

Blocking is recorded with GitHub's native dependencies: `gh api --method POST repos/zzcx88/neo3ds/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the database id (`gh api repos/zzcx88/neo3ds/issues/<n> --jq .id`), not `#number` or `node_id`. If dependencies are unavailable, put `Blocked by: #<n>` at the top of the child body.

GitHub shares one number space across issues and PRs. Resolve a bare `#42` with `gh pr view 42`, then `gh issue view 42` if that fails.

## Workflow

1. Search open issues before starting: `gh issue list --state open`.
2. If no issue exists, create one. A code change without an issue is not ready to start.
3. Claim it: set the assignee and leave a start comment. Never work on an issue that already has another assignee.
4. For work that spans sessions or files, leave a plan comment first: scope, files, acceptance, verification command.
5. Before touching a shared file (`converter/assets/neogeo_games.json`, `site/games.js`, the README compatibility table), declare it in the issue.
6. On completion, comment with changed files, verification command and result, and follow-ups; then close it.

Shared records belong only in issue comments. `docs/PROGRESS.md` is an optional local log and is gitignored; it is not visible to other members.

## Pull requests

Pull requests are reviewed changes, not feature requests. Feature proposals go to issues. A PR body follows `.github/PULL_REQUEST_TEMPLATE.md`: summary, related issue, verification commands and results, checklist.

- Use `gh pr view <number> --comments` and `gh pr diff <number>`.
- Reference the issue with `관련 이슈 #N` or `Closes #N`.
- Squash merge and delete the branch after merge.
- Review findings become issues with their own assignee and result comment.

## Security

Do not open a public issue for a leaked token, a secret, or an exploitable path. Follow `SECURITY.md`. A public issue is fine for a bug that does not expose credentials.
