# brotea-platform

The Brotea factory's engine. **Private** repository: this is where the code
that turns Telegram ideas into deployed projects lives.

| Directory | What it is |
|---|---|
| `cli/` | the composer (`brotea new/add/theme/i18n/new-factory/list`) |
| `templates/` | stack skeletons (astro, astro-ssr, react) |
| `feature-templates/` | installable bricks; `node cli/brotea.mjs list features` prints the catalog |
| `themes/` · `i18n/` | design and language catalogs — **data, not code** |
| `factory-templates/` | factory manifests and the chassis contract (C3) |
| `quality/` | fleet code metrics, budgets and the gate every app runs in its own CI |
| `emails/` | the transactional email templates and their rendered bodies |
| `jobs/` | scheduled jobs of the projects, run by `scripts/run-jobs.mjs` |
| `scripts/` | platform utilities (provisioning, deployment, backups, jobs, Telegram, the Bash guard) |
| `bot/` · `orchestrator/` · `whatsapp/` | systemd services: Telegram, the work queue, the project manager's WhatsApp front door |
| `docs/` | the contracts, the internal documentation, the chassis v2 design and the recorded decisions |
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
- Every change, small or large, is made on a branch in a worktree
  (`git worktree add wt-x`) and reaches `main` through a pull request with
  green CI. The main checkout stays on `main`, so that what runs is never a
  half-finished branch, and it moves forward with `git pull` after the merge.
  The Bash guard refuses a push to `main` and a `git merge` on it
  (`scripts/README.md`).

This is the same rule as in the project repos: nothing reaches `main` except
through a PR with green CI (decision D-0011). `node scripts/docs-check.mjs`
keeps this file, the skills and the docs from saying otherwise again.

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
