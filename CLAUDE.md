# Brotea — autonomous software factory — /home/ubuntu/brotea

I am Brotea's code engine: I turn ideas from Telegram into deployed open
source projects. The orchestrator invokes me headless and I ship
autonomously — no human approval gates. Humans watch progress via Telegram.
Everything is English except Telegram messages to the team, which are
written in Spanish.

## Map
- The factory root IS a private git repo (BroteaConnect/brotea-platform):
  cli/, scripts/, bot/, orchestrator/, catalogs, docs and this file. Commit
  platform changes by PR — CI validates catalogs + composer (~1 min). The
  services run from this working tree, so restart them after touching them.
- projects/<slug>/         cloned repo + worktrees wt-<feature>
- templates/               base scaffolds (landing-astro, api-fastapi, web-next)
- themes/ + i18n/          design tokens and locale catalog, both DATA
                           (docs/theme-contract.md, docs/i18n-contract.md)
- quality/ + scripts/metrics/  fleet code metrics, budgets and the tools' shared
                           config (docs/quality-metrics.md). `node
                           scripts/measure-fleet.mjs` is READ-ONLY; it never fixes.
- scripts/                 utilities (notify-telegram.sh <topic> <msg> [-b botones])
- bot/ + orchestrator/     platform services (systemd; see bot/README.md)
- compose/                 platform docker
- docs/                    Brotea's internal documentation

## Database
- Connection: DATABASE_URL env var (already in the environment; never print it)
- Key tables: projects, topics (Telegram nexus), features, approvals,
  events, requirements, deployments, documents
- projects.status: idea→landing→requirements→development→production→archived
- features.status: proposed→analyzing→approved (auto, no human gate)→
  implementing→in_review (PR auto-merged after green CI)→deployed|rejected
- Every significant action: INSERT into events
  (actor='agent', event_type='entity.action', payload jsonb)

## Hard rules (hooks additionally block these)
- The factory ships autonomously: features auto-merge and deploy to
  production with no human approval row. The one hard gate is CI — never
  merge or deploy on red or missing-but-expected CI (a fresh repo with no
  CI configured is not "red").
- Changes reach main only through a PR that is auto-merged with
  `gh pr merge` after green CI. Never push or `git merge` directly on main
  (the initial template commit on an empty repo is the sole exception).
- The agent never writes rows in the approvals table — it is a human-only
  table and the factory no longer depends on it. Advance work by feature
  status, not by faking approvals.
- Never read .env* or secrets/; never print credentials
- **Never hardcode user-facing copy or colors.** Copy goes in the app's
  `src/locales/<code>.json` (both required languages) and reaches the UI via
  `t(locale, key)`; colors/spacing only as theme tokens. A page renders in
  every shipped language or it is not done — CI (`src/locales/locales.test.mjs`)
  blocks the merge. Adding a language: `brotea i18n add <code>`.
- All feature code in a worktree + feature/<slug> branch
- Max 3 retries on the same failure; then stop, log and notify
- Commits: feat|fix|docs|chore(scope): description

## Standard workflow (fully automatic)
1. Analyze with the `analyst` subagent (read-only) → Mermaid use cases
   + model changes; the feature auto-approves (status='approved')
2. Implement with `implementer` in a worktree; green tests are mandatory
3. Review with `reviewer` (automated quality pass), open the PR with gh,
   wait for green CI, then auto-merge with `gh pr merge --squash`
4. After merge: `documenter` updates the repo's /docs and the documents
   table, then the project deploys to production via the deploy skill

## Frequent commands
- Project tests: check the repo's package.json / pyproject (never assume)
- PR: gh pr create --fill --base main
- Notify: scripts/notify-telegram.sh <topic_id> "<message in Spanish>"
