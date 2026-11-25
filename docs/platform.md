# Platform state

This file has no "last updated" date on purpose. It is edited one section at a
time, and the date its title carried said 2026-07-28 over sections written in
November. Most sections and entries carry their own date, and
`git log -- docs/platform.md` has the rest.

## Environment variables (persisted in ~/.bashrc and ~/.profile)
DATABASE_URL (Supabase), TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID,
COOLIFY_API_TOKEN. Never print them.

## Services
- brotea-bot.service — systemd, long-polling grammY bot, env from
  /etc/brotea/bot.env (root 0600). Logs: journalctl -u brotea-bot.
- brotea-orchestrator.service — systemd, the work queue. Its entry is under
  "Automation".
- brotea-whatsapp.service — systemd, the WhatsApp front door. Its entry is
  under "Automation".
- These three are the units this repo holds, each beside the code it starts
  (`bot/`, `orchestrator/`, `whatsapp/`), and that is where this list was read
  on 2026-11-25. Which of them is running is a question for the host, and it
  was not asked that day: `systemctl list-units 'brotea-*' --type=service`.
- brotea-redis is a container, not a unit. Its entry is under "Automation" too.
- Coolify 4.1.2 — http://localhost:8000, API /api/v1 (Bearer token).
  Server uuid: l28ktf74sdnjqoi4f5y198xw (localhost).
  Traefik proxy on 80/443 (coolify-proxy).

## Telegram
Supergroup "Brotea Agent Lab" (TELEGRAM_CHAT_ID env). Department topics:
projects=15, documentation=16, tools=17, deployments=18, alerts=19
(also in the topics table). One topic per project (topics.project_id).
Bot UX (since 2026-07-28, see bot/README.md): natural language via @mention
(button-confirmed), reply-to-bot edits features, inline buttons on
announcements and /status; /approve removed (autonomous flow). Alerts can attach
buttons: notify-telegram.sh -b "🔁 Reintentar|retry:<job_id>".

## Domains / DNS
VPS IPv4: 51.255.162.24. Wildcard *.brotea.dev → 51.255.162.24 configured
2026-07-15; Let's Encrypt via coolify-proxy (Traefik). Production deploys
are autonomous since 2026-07-21: no approvals row — the only gate is green CI.

## Platform chassis services (Coolify project brotea-platform)
- uptime-kuma 2.4: service uuid pv5vhghfx2ow6xv8jkbw1tce (app
  ajt8dyw19pzyh1aq2um1ltjm), https://uptime.brotea.dev. Deployed
  2026-07-28 (web-factory build-out F1). 14 monitors: all production
  app URLs + api.brotea.dev + the chassis itself; Telegram alerts →
  alerts topic (19), single notification id=2. Admin creds in
  ~/.config/brotea/uptime-kuma.env (0600; never print). Manage via
  socket.io only (no REST) — see memory/uptime-kuma-headless-ops.
  Coolify 4.1.2 can't set service-app domains via API: update
  service_applications.fqdn in the coolify-db postgres, then restart.
- umami: service uuid eieuy4m75no2hnlbwh1zr85y (app
  f8sqc51e3amj0e2q8t9ulnen), https://analytics.brotea.dev. Deployed
  2026-07-28 (F1). REST API validated for C1 provisioning (login →
  POST /api/websites → website_id). Login brotea-admin, creds in
  ~/.config/brotea/umami.env; default admin password rotated to a
  random throwaway. Health: /api/heartbeat.
- glitchtip: service uuid y1262no83zvc4m26cup9t7sd (web app
  fmmrt2cyuiwgo2r5clszusjm + worker + migrate + postgres + redis),
  https://errors.brotea.dev. Deployed 2026-07-28 (F1). Superuser
  brotea.xyz@gmail.com + all-scopes API token in
  ~/.config/brotea/glitchtip.env. Org `brotea`, team `factory`; C1
  provisioning validated (POST teams/{org}/{team}/projects → keys →
  DSN). EMAIL_URL was consolemail:// that day and is the Brevo relay since
  2026-07-29, when the F3 SMTP decision was made ("Outbound email" under
  "Automation" and docs/web-factory-buildout.md, compared on 2026-11-25; the
  variable itself was not read). User registration closed. Health: /_health/.

## Deployed apps (Coolify)

The list is generated, not kept here (2026-11-25). Kept by hand it named three
apps while "Automation" counted eleven. Each question has its own command:

- What Coolify runs, the `pb-<slug>` PocketBase instances and requirements-api
  included (the words after the path keep only those fields):

  ```
  node scripts/coolify-api.mjs GET /applications name fqdn status uuid
  ```

- What the factory has on record, and its latest deploys:

  ```
  scripts/db.sh -c "SELECT slug, status, repo_url FROM projects ORDER BY id"
  scripts/db.sh -c "SELECT p.slug, d.env, d.status, d.url, d.commit_sha, d.finished_at
    FROM deployments d JOIN projects p ON p.id = d.project_id
    ORDER BY d.id DESC LIMIT 20"
  ```

- What an app is really serving: `<url>/version.json`, the commit its bundle
  was built from (the deploy skill, step 5).

This was written without access to the host. The first command was run against
a stand-in for the API and the two queries against `schema.sql`, so their form
is checked and their answers are not (2026-11-25).

What those commands cannot tell:

- arbol-madre, https://app.brotea.dev (production, 2026-07-28), is Brotea's
  living homepage (tree of projects, data from api.brotea.dev/garden); final
  destination brotea.dev once the OVH apex A record moves to the VPS.
- f4-canary, https://f4-canary.brotea.dev, is the factory's standing canary
  (C3), shipped from factory-templates/web on 2026-07-29. Repo
  BroteaConnect/f4-canary. Not in the projects table on purpose (infra, not a
  client project).
- Where project apps are going: decision D-0047 (accepted 2026-11-12)
  publishes them to Cloudflare, and Coolify stops building and serving an app
  once it is cut over. Nothing in this repo deploys to Cloudflare yet
  (2026-11-25): the deploy skill and `scripts/stamp-and-deploy.mjs` speak to
  Coolify only, and the decisions that say how, D-0048 to D-0054, are still
  proposed.

## Databases: backups are part of creating one (2026-08-07)

`rafael-news-db` is the fleet's first project database. It ran **without any
backup for a day**, and in that window a test-data cleanup ran
`DELETE FROM audit_log;` and wiped the real audit trail of the portal's first
owner — sign-up and first sign-in, gone, unrecoverable.

Two independent mistakes lined up: one deleted, the other made it permanent.
Both are now closed:

- **Daily backup at 04:00**, 7 local copies / 14 days retention, registered in
  `scheduled_database_backups` and visible at `GET /databases/<uuid>/backups`.
  Verified by forcing a run (`DatabaseBackupJob::dispatchSync`) — the dump is on
  disk under `/data/coolify/backups/databases/…` (root-owned; `sudo` to read).
  **A row in that table is not a backup**: force one and look at the file.
- **The Bash guard blocks `DELETE` without `WHERE`**, statement by statement.
  Whole-command matching would not have caught it: that cleanup was
  `DELETE … WHERE …; DELETE … WHERE …; DELETE FROM audit_log;`, so "the command
  mentions WHERE" was true. `scripts/metrics/guard.test.mjs` pins the exact
  command that caused the loss. Since 2026-11-12 the rule also reaches SQL
  that arrives in a file: `psql -f` is judged by the statements the file
  holds, and blocked when the guard cannot read it (rules in
  `scripts/lib/guard.mjs`, described in `scripts/README.md`).

**When creating a database for a project, schedule its backup in the same
sitting.** The gap between "there is data" and "there is a backup" is where this
kind of loss lives.

## Apps with their own server (SSR/API) — three traps (2026-08-06)

Migrating `rafael-news` from static nginx (port 80) to an Astro node server
(4321) cost **three minutes of downtime**. All three traps are now handled by
`scripts/stamp-and-deploy.mjs` (pre-flight in `scripts/lib/routing.mjs`, with
tests), but they bite anyone touching Coolify by hand:

1. **Coolify does not regenerate the Traefik labels when the port changes.**
   `ports_exposes` accepted 4321 while `custom_labels` still carried
   `loadbalancer.server.port=80`. Container healthy, deployment green,
   **502 on the site** — the failure mode that looks like everything worked.
2. **`localhost` inside the container resolves to `::1` first.** A node server
   bound to `0.0.0.0` (IPv4) refuses that connection, so the healthcheck fails
   with "connection refused" against a perfectly running app and Coolify rolls
   the deploy back. Use `health_check_host=127.0.0.1`. (The `curl: not found`
   in the log is noise: Coolify falls back to wget, and wget does run.)
3. **The image cache defeats the build stamp.** Coolify keys images by commit
   SHA — *"No build configuration changed & image found… Build step skipped"* —
   and a changed build variable does not invalidate it. Deploying a commit
   whose image was already built (e.g. by the auto-deploy on push) keeps the
   **old** `PUBLIC_BUILD_COMMIT` baked in, so `/version.json` lies. Deploy with
   `&force=true`.

Also worth knowing: **push to main does auto-deploy**, so the documenter's own
merge can trigger a build behind your back — its image is the one trap 3 finds.
And the health check earns its keep: in the first failed attempt it is what
kept the old container serving instead of promoting a broken one.

## Factory registry (since 2026-07-29, C3)
- factories table: this machine is factory #1 (brotea-web-1, type web,
  v1.0.0, layout /home/ubuntu/brotea); projects.factory_id links every
  project to its factory. Manifest: factory-templates/web/brotea-factory.json;
  chassis contract: factory-templates/_chassis/chassis.json;
  instantiate with `node cli/brotea.mjs new-factory web <target>`.
- Read in the repo on 2026-11-25: `schema.sql` records neither `factories` nor
  `projects.factory_id`, and no code here reads or writes them. Decision
  D-0044 keeps a registry row out of chassis v2 until a second host exists.
  Whether the table and its row are still in the live database was not
  checked.

## Automation (since 2026-07-15)
- WhatsApp front door (since 2026-09-04): `whatsapp/`, brotea-whatsapp.service,
  env /etc/brotea/whatsapp.env. The project manager talks to a tool-scoped
  agent over the project's PocketBase; contacts in `whatsapp_contacts`,
  conversation in `whatsapp_messages`. Twilio webhook on port 8790, public
  through the Coolify proxy as wa.brotea.dev
  (`whatsapp/proxy/wa.brotea.dev.yaml`). The service listens on 127.0.0.1 by
  default and on 10.0.0.1 (docker0) on the host, the address the proxy
  reaches. As whatsapp/README.md describes it, read on 2026-11-25; not
  checked on the host.
- requirements-api: https://api.brotea.dev (Coolify app g12nbqndot1teg7eafq8xegg,
  repo BroteaConnect/brotea-requirements-api). All landing forms post to it
  (F3, 2026-07-29); notifies each project's Telegram topic.
- Outbound email (since 2026-07-29): Brevo SMTP relay
  (smtp-relay.brevo.com:587, creds in ~/.config/brotea/brevo.env, sender
  no-reply@brotea.dev). GlitchTip consumes it via EMAIL_URL with the
  smtp+tls:// scheme — django-environ rejects submission:// and the
  service crash-loops. Test tool: scripts/smtp-test.mjs <from> <to>.
- Error alerts (since 2026-07-29): each GlitchTip project has a
  'telegram-relay' alert rule (1 event / 5 min) whose webhook recipient
  posts to https://api.brotea.dev/glitchtip-webhook?project=<slug>&secret=…
  (secret: GLITCHTIP_WEBHOOK_SECRET in ~/.config/brotea/glitchtip.env and
  in the requirements-api Coolify envs). The relay logs event
  error.alerted and notifies the project's Telegram topic. New projects:
  POST /api/0/projects/brotea/<slug>/alerts/ with that recipient.
- C1 deploy-side (since 2026-07-29): scripts/provision-services.mjs
  <slug> <domain> <app-uuid> reads the repo's brotea.json, provisions
  Umami/GlitchTip, sets build-time envs and ensures a Kuma monitor
  (scripts/kuma-monitor.mjs). The deploy skill runs it on every deploy.
  **Never run it concurrently for one project, nor twice in a row**: two
  overlapping runs crash-looped pb-inmobiliaria for three hours on
  2026-09-06 (event `estate.incident`; a headless implement job raced a
  build-out). Check `events` for a `job.started` in the last 30 min first.
- Build packs: the whole fleet and requirements-api build via multi-stage
  Dockerfile since 2026-07-29 (11 apps on that day; for today's fleet see
  "Deployed apps") — nixpacks retired (images were 1–1.8 GB and deploys
  ~100 s; now 92–325 MB and ~22 s). When converting an ex-static app, set
  application_settings.is_static=false and
  applications.publish_directory=NULL first (see memory).
- brotea-redis: compose/docker-compose.yml, password in /etc/brotea/redis.env.
- brotea-orchestrator.service: scans DB → BullMQ → claude -p headless.
  Pipeline: /idea → new-project; proposed → analyze (a template brick →
  add-feature); approved, which the analysis sets itself, → implement; a
  merged PR → docs and the production deploy. No step waits for a person.
  Env: /etc/brotea/orchestrator.env. Logs: journalctl -u brotea-orchestrator.

## Platform under version control (since 2026-08-01)
- The factory root is a **private** repo: BroteaConnect/brotea-platform. Before
  this, cli/, scripts/, orchestrator/ were in no repository at all and bot/ had
  no remote — no history, no revert, and a disk failure lost the factory.
- One monorepo, not one repo per component: a real change crosses several at
  once (the i18n contract touched cli + i18n + templates + feature-templates +
  docs + CLAUDE.md) and the C3 manifest already treats them as one unit.
- Out of the repo on purpose: projects/ (own repos), requirements-api/ (own
  repo, Coolify deploys from it), credentials, and
  **.claude/settings.local.json** — the harness records approved commands
  verbatim, so it accumulates inline credentials (that is how the platform DB
  connection string first reached a commit; caught by the new CI scan).
- CI: `.github/workflows/ci.yml` is the list of what it checks, and every step
  there carries the failure that put it there. It began as five (credential
  scan, syntax, the catalogs through their real validators, template
  dictionaries, a composer canary) and has grown: the version gate, the
  language sweep, the test suites, composed apps that are installed and built.
  A run takes a minute and a half to two minutes (1 min 19 s to 2 min 5 s over
  runs 295 to 302), on GitHub's own checkout and setup-node actions and no
  third-party one. The workflow and those runs were read on 2026-11-25.
- **This working tree is production** for bot/, orchestrator/ and whatsapp/
  (systemd WorkingDirectory, read in the three unit files on 2026-11-25):
  restart after changes, never `git clean -fdx` here (it would delete every
  project clone under projects/, all gitignored).

## i18n (since 2026-07-31)
- Every app the factory builds is bilingual from creation (en+es minimum,
  policy in i18n/locales.json). Copy is data in the app's repo
  (src/locales/<code>.json), compiled at build time; default language at /,
  the rest at /<code>/. Adding a language is `brotea i18n add <code>` — data
  only, RTL included. CI gate lives in the app
  (src/locales/locales.test.mjs). Contract: docs/i18n-contract.md.
- Legacy apps built before this keep their single language; retrofitting is a
  normal feature PR per app (extract strings → dictionaries → [...lang] pages).

## Scheduled jobs (since 2026-07-30)
- scripts/run-jobs.mjs, hourly cron at :05 (ubuntu crontab, same
  ~/.config/brotea/backup.env; log /home/ubuntu/backups/jobs.log). ONE cron
  entry for the whole fleet: a project gets scheduled automation by dropping
  a module in its own repo at jobs/*.mjs — nothing to wire per project.
- Job contract (a plain ES module, no dependencies):
    export const when = { daily: '09:00' }   // or { hourly: true }, + dow / grace
    export async function run(ctx)           // ctx = { pb, notify, event, log, now, slug }
  ctx.pb is an authenticated superuser PocketBase client shaped like the
  official SDK (pb.collection(x).getFullList()), from
  ~/.config/brotea/pb-<slug>.env; ctx.notify(text) sends HTML to the
  project's own Telegram topic (topics table, resolved by projects.slug);
  ctx.event(type, payload) inserts into events. `export const job = {...}`
  is also accepted.
- The header of scripts/run-jobs.mjs is the whole contract, and it holds more
  than the lines above (read on 2026-11-25): ctx.env, the project's job
  secrets from ~/.config/brotea/jobs-<slug>.env, never printed; ctx.alert(text)
  for the alerts topic (19); and ctx.dryRun. `--dry-run` is not a sandbox: it
  silences event, notify and alert, turns proposeFeature into a rehearsal, and
  does nothing else. ctx.pb is still a live superuser client, so a job that
  writes or sends checks ctx.dryRun itself.
- The factory has jobs of its own: `jobs/*.mjs` in this repo run in the same
  hourly pass under the slug `_platform` and report to the tools topic (17),
  not to a project's. `node scripts/run-jobs.mjs --list --slug _platform`
  names them (read in the runner on 2026-11-25; the command was not run).
- Since 2026-11-12 a project's job may also hand the factory something to
  build: ctx.proposeFeature({ request, title, description }) writes a
  `features` row with status 'proposed' for the job's own project, the row
  the bot and the WhatsApp front door write, with its 'feature.proposed'
  event, at most once per `request` however often the job runs
  (scripts/lib/job-features.mjs). `{ rehearse: true }` and --dry-run write
  nothing. First consumer: the `chat` brick's jobs/chat-intake.mjs, which
  turns what a project's admin plants in the chat into features
  (docs/chat-contract.md).
- Guarantees the chassis gives so job code stays dumb: at most one run per
  due window (guard = a scheduled_job.ran row, NOT a state file); failures
  isolated per job + scheduled_job.failed + alert to topic 19 + non-zero
  exit; a job that failed 3 times today is skipped without further alerts
  (max-3-retries rule); a daily job missed while the host was down only runs
  inside its grace window (6 h default) — a 09:00 agenda at 23:00 is noise.
  Event namespace is scheduled_job.* on purpose: the orchestrator already
  writes its own job.ran/job.failed rows.
- Only main checkouts are scanned (projects/<slug>/jobs), never a worktree:
  what runs in production is what was merged. Use
  `--jobs-dir <worktree>/jobs --slug <slug> --dry-run --force` to test first;
  `--list` explains what is due and why.
- First consumer: inmobiliaria (agenda 09:00, resumen 20:00 — see that
  repo's docs/jobs.md and its `jobs` skill).

## Backups (since 2026-07-29)
- scripts/backup-chassis.mjs, nightly cron 04:00 (ubuntu crontab; env in
  ~/.config/brotea/backup.env, values single-quoted — unquoted sourcing
  breaks on special chars). Targets discovered dynamically: every
  PocketBase (safe API backup), postgres-*/postgresql-* service DBs,
  coolify-db, platform DB (pg_dump 17 — server is PG 17), Kuma sqlite,
  credential files. Destination /home/ubuntu/backups/<date>, 7-day
  retention, integrity-verified on first run, Telegram alert (topic 19)
  on failure, chassis.backup_completed event on success.
- Still NOT off-site (2026-11-25, read in the script: it writes to the local
  disk and nowhere else). How it goes off-site is decided, D-0013 of
  2026-10-14: restic to an S3-compatible bucket, the credential tarball
  encrypted with a key kept off the host, and a monthly restore drill. None of
  it is built: the decision's row is `accepted`, not `implemented`, and its
  gate, `scripts/decision-gates/d0013.mjs`, is not written. A copy made
  outside this repo's scripts would not show here, and the host was not
  checked.

## Events and gates: several today, one of each in chassis v2 (2026-11-12)

Two things the factory does in more than one way, written down so that
nobody adds another way while the single one is built.

**Events.** `events` is written from nine places in this repository, and none
of them checks the type or the payload:

| Writer | Actor | Used by |
|---|---|---|
| `bot/src/db.js` | `bot` | the Telegram front door |
| `orchestrator/src/index.js` (`logEvent`) | `orchestrator` | the job queue |
| `whatsapp/src/db.js` | `whatsapp` | the WhatsApp front door |
| `scripts/run-jobs.mjs` (`ctx.event`) | `agent` | scheduled jobs |
| `scripts/stamp-and-deploy.mjs` | `agent` | deploys |
| `scripts/backup-chassis.mjs` | `agent` | backups |
| `scripts/delete-project.sh` | `agent` | project deletion |
| `scripts/guard.mjs` | `guard` | blocked commands |
| `scripts/db.sh -c "INSERT INTO events …"` | `agent` | the skills and CLAUDE.md, by hand |

Searched again on 2026-11-25, and still nine, with two things the table did not
say. The runner of scheduled jobs writes a second statement since the project
chat arrived: `ctx.proposeFeature` records `feature.proposed` in the statement
that creates the feature (`scripts/lib/job-features.mjs`), not through
`ctx.event`. And one writer lives outside this repository: the relay in
requirements-api logs `error.alerted` ("Error alerts", under "Automation").
Its code was not read.

The one writer is decision D-0002: `events/registry.json` lists every type
with its required keys, `core/ledger`'s `emit()` validates against it and
refuses personal data, and `scripts/log-event.mjs` is the same call for skills
and shell. It lands in Phase 1 of `docs/chassis-v2/03`. Until then, do not add
another writer: call the one nearest to the code, keep the type in the
`entity.action` form, and for a type that chassis v2 already names
(`docs/chassis-v2/04` §1) use its payload keys.

**Gates.** A gate reports in one of three grammars, and none of them can say
"this could not run":

| Where | How it reports |
|---|---|
| `scripts/estate-gates/e*.mjs` | `PASS  [id] …` or `FAIL  [id] …` per assertion and a summary line, through `lib.mjs` |
| `scripts/social-gates/f0.mjs` | `PASS  [Gn] …` or `FAIL  [Gn] …` per assertion, with its own counters |
| `docs/build-queue.md` | `**Done when:**` lines that the coordinator turns into commands |

The one grammar is decision D-0003: `scripts/lib/gate-report.mjs` with
`PASS | FAIL | NOTE | BLOCKED` and evidence, where `NOTE` never counts as
`PASS` and `BLOCKED` names what could not run, written as `gate.evaluated` by
a generic runner over `plans/*.json`. It lands in Phase 2; the existing gates
are wrapped, not rewritten, until the differential proof passes.

## Known gaps
- mermaid renders need: mmdc -p scripts/puppeteer-config.json.
- Rotate credentials that transited chat: Supabase password, bot token,
  Coolify API token (a fragment leaked again 2026-07-29 in a shell error
  while debugging backup.env), Kuma/Umami/team/Brevo passwords, CRM demo
  password. Scoped DB role for the agent still pending. Both are decision
  D-0012 since 2026-10-14: the owner does it on the host (the inventory of
  secrets, each rotation and its propagation, then the `brotea_runtime` role),
  and the decision was to be looked at again by 2026-10-21. On 2026-11-25 its
  row is still `accepted`, with no evidence linked, and its gate,
  `scripts/decision-gates/d0012.mjs`, is not written. So the repo cannot say
  whether any of it has been done on the host, and the host was not checked.
