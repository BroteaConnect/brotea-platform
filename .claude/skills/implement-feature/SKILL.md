---
name: implement-feature
description: Implements an approved feature in an isolated worktree — code, tests, PR — then auto-merges it once CI is green. Use when /implement-feature <feature_id> arrives.
disable-model-invocation: true
---

# Implement feature $ARGUMENTS

## Precondition
Read the feature from the DB. If status ≠ 'approved', report and stop.
Features reach 'approved' automatically from analyze-feature; there is no
human approval gate.
Set status='implementing' and insert event feature.implementation_started.

## Steps
1. Create the worktree: projects/<slug>/wt-<feature> on branch
   feature/<slug-feature>, from up-to-date main.
2. Launch the `implementer` subagent with the approved analysis package
   (projects/<slug>/analysis/<feature_id>.md) and the worktree path. When the
   package carries a **Design** section the feature touches UI: the
   implementer reads the design-engineering skills first
   (docs/design-engineering.md says which, and where the chassis overrides
   them).
3. Run the project's test suite (check package.json / pyproject — never
   assume the command). Green tests are mandatory. Max 3 retries on the
   same failure; then stop, insert event feature.implementation_blocked
   and notify the topic. Never merge on red tests.
4. Launch the `reviewer` subagent on the diff; address its findings. The
   review is an automated quality pass, not a human gate.
5. Commit with conventional commits and open the PR:
   `gh pr create --fill --base main`.
6. Wait for CI to go green on the PR (`gh pr checks <pr> --watch` or
   `gh run watch`). Then auto-merge — no human review is required:
   `gh pr merge <pr> --squash --delete-branch`. If CI fails, do NOT merge:
   stop, insert event feature.implementation_blocked and notify the topic.

## Output
- Update features: status='in_review', pr_url. (The orchestrator detects
  the merged PR and runs the ship step: docs + production deploy.)
- Insert event feature.pr_opened with branch, pr_url and test summary, and
  event feature.pr_merged once the auto-merge succeeds.
- Notify the project's topic (telegram skill), in Spanish, with the PR
  link, stating it was merged automatically after green CI and will ship.

## Never
- Never work directly on main; the worktree is mandatory. Changes reach
  main only through the PR auto-merge, never via a direct push or
  `git merge` on main.
- Never merge on red or missing CI.
- Never modify platform code (bot/, orchestrator/, scripts/, .claude/,
  compose/): your writable scope is the feature's worktree, the feature
  row and events.
