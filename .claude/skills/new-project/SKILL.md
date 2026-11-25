---
name: new-project
description: Full autonomous onboarding of a new Brotea project — GitHub repo from template, DB registration, Telegram notification, and an automatic production deploy. Use when /new-project <slug> "<idea>" arrives.
disable-model-invocation: true
---

# New project $ARGUMENTS

Arguments: `<slug> "<idea>" [stack] [admin-email]`. Slug must be kebab-case,
unique. `stack` is optional and defaults to `astro`. Take `astro-ssr` only
when the project needs a server (sessions, API routes, per-visitor pages).

What a new project is made of is not written in this file: ask the composer.
`node cli/brotea.mjs defaults` prints the features a project is created with
unless the request asks for something else. It answers `landing` (a public
page with the requirements form) until the project chat's leaf bears fruit,
and `auth,chat` from then on: the project is born with sign-in and its chat,
where its admin asks for features (decision D-0055,
`docs/chat-contract.md`). To create one project with the chat before it is
the default, pass `--features auth,chat` yourself.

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
     --force --features "$(node cli/brotea.mjs defaults)"`
   (writes the base + `brotea.json`; `--force` merges into the repo without
   touching `.git`). That `brotea.json` is what later lets `/add-feature`
   install bricks, and what lets a theme, locale or quality migration reach the
   project at all.

   - A **landing** is the `astro` stack plus the `landing` brick. It used to
     be its own stack, which is why seven projects were scaffolded outside the
     composer and two of them have no lockfile at all. As a brick it gets the
     layout, the nav, the theme, the quality gate and the lockfile, and it can
     take `newsletter`, `roadmap` or `db` later without being rebuilt.
   - A project **born with the chat** is the `astro` stack plus `auth` and
     `chat` (`db` comes with `auth`). Its public page is the bare home of the
     template; the chat is at `/chat`, behind sign-in. A landing can be added
     to it later like any other brick.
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
3b. Only for a project that carries `auth`, and only if the request names the
   e-mail of who administers it: grant them the role in this app with
   `node scripts/auth-grant.mjs <email> --app <slug> --role admin`. Never
   guess an address, and never grant one that arrived any other way than in
   the request itself. With nobody named the project is still usable: staff
   are admin in every app, and an admin can be granted later with the same
   command.
4. Deploy to production automatically: run the `deploy` skill —
   `/deploy <slug> production`. The deploy skill provisions the Coolify
   application on first use (resolve-or-create) and ships it. Its step 2
   provisions the project's services under a rule that holds for a first
   deploy too: at most once per deploy, never while another session might
   be running it for the same project, and never twice in a row. No human
   approval is required — the factory ships autonomously. If the deploy is
   blocked (e.g. CI red, or its provisioning step failed), report it in the
   summary and do not start it over; the project row and repo still stand.

## Output
- Insert event project.created with slug, repo_url, template and topic_id
  in payload.
- The deploy skill records the deployment and advances projects.status to
  'production' on success.
- Notify the project's topic (telegram skill), in Spanish, with the repo
  link and the live URL (https://<slug>.brotea.dev). For a project born with
  the chat, give the address of the chat as well
  (https://<slug>.brotea.dev/chat) and say who was granted admin, or that
  nobody was.

## Never
- Never overwrite an existing repo or projects row.
- Never print the Telegram or Coolify token or any credential.
