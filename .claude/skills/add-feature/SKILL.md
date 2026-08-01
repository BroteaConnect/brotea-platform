---
name: add-feature
description: Installs a feature from the template factory into a project using the brotea CLI, then rides the autonomous pipeline (worktree → build → PR → auto-merge). Use when /add-feature <feature_id> arrives for a feature whose source='template'.
disable-model-invocation: true
---

# Add feature $ARGUMENTS

Installs a pre-built feature template (no design work — the template *is* the
design) with the factory CLI and ships it. This replaces analyze+implement for
`source='template'` features.

## Precondition
Read the feature from the DB. Proceed only if `status='proposed'` AND
`source='template'` AND `template_name` is set; otherwise report and stop.
Read its project (join projects): get `slug` and the repo path
`projects/<slug>/`. The project must be factory-scaffolded — it must have a
`projects/<slug>/brotea.json`; read `stack` from it. If there is no
`brotea.json`, stop and report (the project predates the factory / uses a
non-factory stack).
Verify the template supports the stack: `node cli/brotea.mjs list features`
must show `<template_name>` with the project's stack in its `[stacks]`.
Set `status='implementing'` and insert event `feature.template_install_started`
with template_name and stack.

## Steps
1. Create the worktree from up-to-date main:
   `projects/<slug>/wt-<template_name>` on branch `feature/<slug>-<template_name>`.
2. Install the template with the CLI (this does the copy + wiring + env +
   brotea.json update, idempotently):
   `node cli/brotea.mjs add <template_name> --app projects/<slug>/wt-<template_name>`
   If the CLI prints `= ... already installed (skip)`, the feature is already
   present — stop, log `feature.template_already_installed`, and report (no
   empty PR).
3. Install deps and build — green is mandatory (this is what CI runs):
   `npm install` then `npm run build` in the worktree. Max 3 retries on the
   same failure; then stop, insert `feature.implementation_blocked`, notify.
4. Commit with a conventional commit
   (`feat(<slug>): add <template_name> from template factory`).
5. Open the PR: `gh pr create --fill --base main`.
6. Wait for CI to go green (`gh pr checks <pr> --watch`), then auto-merge — no
   human review: `gh pr merge <pr> --squash --delete-branch`. On red CI do NOT
   merge: stop, insert `feature.implementation_blocked`, notify.

## Output
- Update features: `status='in_review'`, `pr_url`. (The orchestrator's ship
  step then runs docs + production deploy on the merged PR.)
- Insert event `feature.pr_opened` (branch, pr_url, template_name) and
  `feature.pr_merged` after the auto-merge.
- Notify the project's topic (telegram skill), in Spanish, with the PR link,
  stating the template was installed and merged automatically after green CI.

## Never
- Never hand-edit what the CLI wires — the CLI is the source of truth for
  composition; only fix genuine build errors in the worktree.
- Never work directly on main; the worktree is mandatory. Changes reach main
  only through the PR auto-merge.
- Never merge on red or missing CI.
- Never modify the factory itself (cli/, templates/, feature-templates/) from
  this skill — that is platform code; your writable scope is the worktree, the
  feature row and events.
