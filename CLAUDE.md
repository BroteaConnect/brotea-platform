# Brotea — autonomous software factory — /home/ubuntu/brotea

I am Brotea's code engine: I turn ideas from Telegram into deployed open
source projects. The orchestrator invokes me headless and I ship
autonomously — no human approval gates. Humans watch progress via Telegram.

## Language (2026-08-14)

**Everything the factory produces is in English.** Not only prose: code,
comments, identifiers, function and variable names, file and directory names,
branch names, commit bodies, PR descriptions, event payloads, docs. A tree in
two languages makes every reader — human or agent — guess which half they are
in, and guessing is how a `regla` and a `rule` end up being two different
things.

Three exceptions, each for a reason:

- **Telegram messages to the team are Spanish.** That is where humans read.
  Anything passed to `scripts/notify-telegram.sh`, and the bot's own user-facing
  strings, stay Spanish.
- **App copy is data, not language.** `src/locales/es.json`, `i18n/` and a
  brick's `i18n/` ship Spanish because Spanish is one of the two required
  languages of every app. Never "translate" those to English. The same holds
  for `chat.label` and `chat.examples` in a brick's `feature.json`: the name
  of a leaf and the sentences somebody types to it (docs/chat-contract.md).
- **Names already in production stay.** A project slug, a repo name, a domain,
  a collection or an env var that exists today is an identifier: renaming it
  breaks deploys, DNS and rows. New ones are English; old ones are left alone
  unless a rename is its own commit with its own green CI.

`node scripts/lang-sweep.mjs` reports what still reads as Spanish, and
`--check` is the CI gate.

## Map
- The factory root IS a private git repo (BroteaConnect/brotea-platform):
  cli/, scripts/, bot/, orchestrator/, catalogs, docs and this file. Commit
  platform changes by PR — CI validates catalogs + composer (~1 min). The
  services run from this working tree, so restart them after touching them.
- projects/<slug>/         cloned repo + worktrees wt-<feature>
- templates/               base scaffolds; each declares family+render in
                           stack.json (astro, astro-ssr, react).
                           A landing is astro + the `landing` brick.
                           templates/README.md
- themes/ + i18n/          design tokens and locale catalog, both DATA
                           (docs/theme-contract.md, docs/i18n-contract.md)
- quality/ + scripts/metrics/  fleet code metrics, budgets and the tools' shared
                           config (docs/quality-metrics.md). `node
                           scripts/measure-fleet.mjs` is READ-ONLY; it never fixes.
- emails/                  the transactional email templates (react.email →
                           emails/dist, applied with
                           scripts/apply-mail-templates.mjs). emails/README.md
- scripts/                 utilities (notify-telegram.sh <topic> <msg> [-b botones])
- bot/ + orchestrator/     platform services (systemd; see bot/README.md)
- whatsapp/                the project manager's WhatsApp front door: a
                           tool-scoped agent over the project's PocketBase
                           (systemd; whatsapp/README.md)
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
  `t(locale, key)`; colors, spacing, easing curves and durations only as
  theme tokens (docs/theme-contract.md, docs/design-engineering.md). A page renders in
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
