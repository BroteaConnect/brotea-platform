# brotea-platform

The Brotea factory's engine. **Private** repository: this is where the code
that turns Telegram ideas into deployed projects lives.

| Directory | What it is |
|---|---|
| `cli/` | the composer (`brotea new/add/theme/i18n/new-factory/list`) |
| `templates/` | stack skeletons (astro, landing-astro, react) |
| `feature-templates/` | installable bricks (db, analytics, error-tracking, newsletter, roadmap) |
| `themes/` · `i18n/` | design and language catalogs — **data, not code** |
| `factory-templates/` | factory manifests and the chassis contract (C3) |
| `scripts/` | platform utilities (provisioning, deployment, backups, jobs, Telegram) |
| `bot/` · `orchestrator/` | systemd services that serve Telegram and queue work |
| `docs/` | the contracts and the internal documentation |
| `CLAUDE.md` · `.claude/` | the agent's instructions and skills |

## What is NOT here, and why

- **`projects/`** — each project is its own repository on GitHub, with its own
  CI and its own deployment. They are ignored on purpose.
- **`requirements-api/`** — its own repository (`brotea-requirements-api`)
  because Coolify deploys from it.
- **The credentials** — they live outside the tree, one file per service in
  `~/.config/brotea/` with mode 0600, and they are never printed. This repo is
  private, but *private* is no substitute for hygiene: a token in git history
  has to be rotated, not deleted. CI checks on every push that none has got in.

## The trap: this working tree **is** production

`bot/` and `orchestrator/` run under systemd with `WorkingDirectory` pointing
here. There is no deployment pipeline for them: the code that runs is the one
on disk. Consequences:

- After changing their code you need `sudo systemctl restart brotea-bot
  brotea-orchestrator` — the live process keeps the code it already loaded.
- **Never `git clean -fdx` in this tree.** It would delete `projects/` (twelve
  clones with their worktrees), `node_modules/` and `requirements-api/`, all of
  them ignored.
- For large or risky changes, work in a worktree (`git worktree add wt-x`) and
  leave the main checkout on `main`, so that what runs is not a half-finished
  branch. For small changes, commit straight to `main` and push: CI validates
  afterwards, and the tree is already what runs.

This is different from the project repos, where the rule is strict: nothing
reaches `main` except through a PR with green CI.

## What CI checks

No external dependencies, ~1 minute: that there are no credentials, syntax of
all the JS and the shell, that **every** `feature.json`, `theme.json` and the
language catalog pass their real validators, that the templates' dictionaries
are complete, and an end-to-end canary of the composer — it generates an app
with features and checks that the lockfile and the expected files come out
right. Every step is there because of a failure that already cost time.

The contracts that govern all of this are in `docs/`:
`factory-contract.md`, `feature-service-contract.md`, `theme-contract.md`,
`i18n-contract.md`, `template-factory.md` and `platform.md`.
