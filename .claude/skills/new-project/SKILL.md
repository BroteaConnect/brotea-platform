---
name: new-project
description: Full autonomous onboarding of a new Brotea project — GitHub repo from template, DB registration, Telegram notification, and an automatic production deploy of the landing. Use when /new-project <slug> "<idea>" arrives.
disable-model-invocation: true
---

# New project $ARGUMENTS

Arguments: `<slug> "<idea>" [stack]`. Slug must be kebab-case, unique.
`stack` is optional and defaults to `astro`; a landing is that stack plus the
`landing` brick, which is what a new project gets unless it asks for something
else. Take `astro-ssr` only when the project needs a server (sessions, API
routes, per-visitor pages).

## Precondition
Query projects for the slug. If it already exists, report and stop.
Verify the chosen stack exists under templates/ (default: `astro`). Check the
catalog with `node cli/brotea.mjs list stacks`, which also prints each stack's
family and whether it renders static or on a server.

## Steps
1. Create the public GitHub repo with gh (`gh repo create
   BroteaConnect/<slug> --public`; the organisation is BroteaConnect for
   every repo of the factory, decision D-0014), then clone it to
   projects/<slug>/. Then scaffold the base:
   Every project goes through the composer — there is no longer a stack that
   bypasses it:
     `node cli/brotea.mjs new <slug> --stack <stack> --dir projects/<slug>
     --force --features a,b`
   (writes the base + `brotea.json`; `--force` merges into the repo without
   touching `.git`). That `brotea.json` is what later lets `/add-feature`
   install bricks, and what lets a theme, locale or quality migration reach the
   project at all.

   - A **landing** is `--stack astro --features landing`. It used to be its own
     stack, which is why seven projects were scaffolded outside the composer
     and two of them have no lockfile at all. As a brick it gets the layout,
     the nav, the theme, the quality gate and the lockfile, and it can take
     `newsletter`, `roadmap` or `db` later without being rebuilt.
   - An **app** is `--stack astro` or `--stack react`, plus whichever bricks it
     needs.
2. Insert into projects (slug, name, status='idea', repo_url). Then ensure
   the project has its own Telegram topic: read topics for this project_id;
   if no row exists, create the forum topic via the bot API
   (`curl -s "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/createForumTopic"
   -F "chat_id=${TELEGRAM_CHAT_ID}" -F "name=<slug>"` — never print the
   token), insert the row into topics (topic_id, project_id, title=<slug>)
   and log event topic.created. Never invent a topic_id: it must come from
   the API response or an existing topics row. If topic creation fails,
   fall back to the alerts topic for the notification and report the
   failure in the summary.
3. Customize the scaffold: replace the `__PROJECT_NAME__` /
   `__PROJECT_DESCRIPTION__` / `__PROJECT_SLUG__` placeholders with the real
   name and the idea, and point any requirements form at the project slug.
   Commit as `chore(<slug>): bootstrap from template` and push (initial commit
   on main is the one exception to the worktree rule — the repo is empty).
4. Deploy the landing to production automatically: run the `deploy` skill —
   `/deploy <slug> production`. The deploy skill provisions the Coolify
   application on first use (resolve-or-create) and ships it. No human
   approval is required — the factory ships autonomously. If the deploy is
   blocked (e.g. CI red), report it in the summary; the project row and
   repo still stand.

## Output
- Insert event project.created with slug, repo_url, template and topic_id
  in payload.
- The deploy skill records the deployment and advances projects.status to
  'production' on success.
- Notify the project's topic (telegram skill), in Spanish, with the repo
  link and the live landing URL (https://<slug>.brotea.dev).

## Never
- Never overwrite an existing repo or projects row.
- Never print the Telegram or Coolify token or any credential.
