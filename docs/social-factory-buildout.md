# Social publishing factory — build-out plan (2026-08-04)

Product family: apps that plan a content calendar and publish to **YouTube,
Facebook, Instagram and TikTok**, with **LinkedIn as a human handoff**.

This started as three proposals. After the decisions below it is one roadmap:
ship the calendar and the human handoff first (weeks), then own the platform
authorization asset behind a shared chassis gateway (months, review-bound). The
"buy it from an aggregator" option is kept as a costed hedge in Appendix A.

## Decisions taken (2026-08-04, human)

1. **LinkedIn: out of v1, manual handoff only.** Its API Terms of Use §3.1(26)
   prohibit automating posting, and a rejected app is burned permanently. The
   gateway never requests LinkedIn write scopes in v1.
2. **One deployed app per client, one shared gateway.** Coherent with the
   factory premise: each client gets a repo, a domain and a PocketBase; the
   chassis concentrates platform credentials and audits in one service.
3. **Meta's recurring obligations are accepted** — annual Data Protection
   Assessment (SOC 2 / ISO 27001 evidence + external pen test). This is the
   price of owning the asset and it unblocks real Instagram/Facebook publishing.
4. **Roadmap = calendar-first, then gateway**, as a single line of work sharing
   one data model. Aggregators stay on the shelf.

---

## 0. The gate reality (why the roadmap is shaped like this)

Writing adapters is not the hard part. Every network gates *publishing itself*
behind a one-time, org-level review, and two of them make the pre-review mode
useless as a product:

| Network | Server-side "publish at"? | Before review | Gate |
|---|---|---|---|
| YouTube | **Yes** (`status.publishAt`) | uploads forced **private** | audit; `videos.insert` = 1600 units ⇒ ~6 uploads/day on the default 10k/day quota |
| Facebook Pages | **Yes** (`scheduled_publish_time`) | dev-mode only, app-role users | Business Verification + **Access Verification** + App Review + annual DPA |
| Instagram | No — container → publish | dev-mode only | same Meta chain; ~50 published posts / 24 h / account |
| TikTok | No | `SELF_ONLY`, ~5 users/24 h, target accounts must be private | Content Posting audit (weeks) |
| LinkedIn | No | dev tier ≈500 calls/app/day, expires after 12 months | Community Management access; rejection is permanent — **out of scope by decision 1** |

Three consequences that drive the whole design:

1. **Our scheduler is the reliability floor.** Instagram and TikTok have no
   server-side scheduling. "Publish at 19:30" means *we* must be awake and
   correct at 19:30.
2. **Degraded modes are not shippable.** Forced-private (YouTube) and
   `SELF_ONLY` (TikTok) are not a soft launch.
3. **Development mode is the honest early-access lane.** Meta dev-mode apps can
   post to Pages/IG accounts whose owners hold a role on the app. That is a real
   product for Brotea's own channels and a handful of pilot customers, and it
   exercises every adapter *before* review — see F2.

Source: platform-API research pass, 2026-08-03/04 (YouTube Data API v3, Meta
Graph v26.0, TikTok Content Posting API, LinkedIn Posts API
`Linkedin-Version: 202607`).

---

## 1. Chassis analysis

### Inherited for free (verified in-repo, 2026-08-03/04)

| Need | Chassis answer | Evidence |
|---|---|---|
| App skeleton + CI + Docker | `templates/{astro,react,landing-astro}`, multi-stage Dockerfile, green = `npm run build` / `npm test` | `templates/`, `docs/platform.md` |
| Deploy, TLS, domain, proof | Coolify 4.1.2 + `*.brotea.dev` + Traefik/LE; `scripts/stamp-and-deploy.mjs`; `/version.json` | `docs/platform.md` |
| Per-app backend (auth, collections, files, realtime) | `db` brick → one PocketBase per app at `pb-<slug>.brotea.dev` | `feature-templates/db/feature.json`, `scripts/pocketbase-provision.mjs` |
| Declarative additive schema | `scripts/pb-schema.mjs <slug> pb/schema.json` | `docs/web-factory-buildout.md` (F5) |
| Fleet scheduling | `scripts/run-jobs.mjs` — one hourly cron for the whole fleet; job = `when` + `run(ctx)`, `ctx = {pb, notify, event, log, now, slug}`; at-most-once per window, per-job isolation, 3-failure breaker, grace window, alert to topic 19 | `docs/platform.md`, `scripts/run-jobs.mjs` |
| Config injection | C1: `services[]` + `env[].build` → Dockerfile `ARG` → Coolify build arg, via `scripts/provision-services.mjs` | `docs/feature-service-contract.md` |
| Observability | Umami, GlitchTip (alerts → Telegram), Uptime Kuma per app | `factory-templates/_chassis/chassis.json` |
| Human-in-the-loop channel | Telegram topic per project + `notify-telegram.sh -b` inline buttons | `docs/platform.md` |
| Provenance + fleet migrations | `brotea.json` schema-2 lockfile (C2) → versioned template migrations as auto-PRs | `docs/feature-service-contract.md` |
| Bilingual + brand tokens, CI-gated | i18n catalog, theme tokens | `docs/i18n-contract.md`, `docs/theme-contract.md` |
| Backups | nightly `backup-chassis.mjs` (every PocketBase + credential files) | `docs/platform.md` |
| Factory as versioned artifact | `brotea new-factory <type> <target>` + canary gate (C3) | `docs/factory-contract.md`, `cli/brotea.mjs:700` |

The **Telegram plane is the asset competitors lack**. A content calendar needs a
human loop (approve this, LinkedIn slot ready, re-auth expired, TikTok draft
waiting on your phone). We already have a per-project topic with buttons. Most
tools bolt on email for this; F1 turns it into the product's spine.

### Gaps this vertical must close

1. **No server-side runtime in any app stack.** Every Dockerfile is
   `node:22-alpine build → nginx:alpine`, and the quality gate asserts
   `/usr/share/nginx/html/index.html`. PocketBase runs as a *docker-image* app
   with only `/pb_data` persisted, so `pb_hooks/` is **not** mounted — no custom
   routes, no PB cron. OAuth callbacks, token refresh, signed uploads and
   webhooks all need server-side HTTP. → **F4** (gateway), **F5** (stack).
2. **Adding a server stack means editing the CLI.** No stack manifest exists:
   stacks are found by directory existence and `stackKind` is a two-way
   astro/react string sniff (`cli/brotea.mjs:280`, consumed at `:327`, `:537`,
   `:611`, `:619`). That collides with `docs/template-factory.md` principle 3 —
   *"the engine never grows; adding a stack or feature is data."* → **F5**.
3. **Publish clock is hourly and runs on the wrong machine.** `run-jobs.mjs`
   fires at `:05`; finest `when` is `{daily:'HH:MM'}` — a 19:30 slot is off by
   up to ~55 min. And jobs run from the **factory host's main checkout**, not
   the deployed app. → **F1** (15-min cards), **F4** (gateway owns the clock).
4. **No per-end-user token store, no encryption at rest.** Credentials are
   service-level files in `~/.config/brotea/*.env` (0600). No user token vault,
   no refresh scheduler, no revocation handling; PocketBase fields are plaintext
   at rest; every `PUBLIC_*` value is inlined into the browser bundle by
   construction. Infisical is named in two READMEs and deployed nowhere. → **F4**.
5. **No app-facing queue.** `brotea-redis`/BullMQ exists but is
   orchestrator-private. → **F4**.
6. **No media pipeline.** No ffmpeg, no per-network variants, no object storage.
   Host: 6 cores, ~6.6 GB RAM free, 77 GB disk, 31 containers. → **F6**.
7. **One inbound HTTP surface fleet-wide.** `requirements-api`: 6 fixed routes,
   query-string shared secrets, no HMAC. OAuth redirect URIs must be few and
   stable. → **F4** (`social.brotea.dev` owns all callbacks).
8. **No multi-tenant model in generated apps.** PocketBase gives auth; nothing
   models brand / role / approval. → **F0**.
9. **Housekeeping this vertical will trip over:** `schema.sql` is a stale
   2026-07-14 draft (missing `factories`, `code_metrics`,
   `projects.factory_id`); `feature.json` cannot declare npm deps, migrations,
   tests, CI or jobs; `new-factory` copies whole component dirs with no
   subsetting; `quality/` and `jobs/` are absent from the web manifest's
   `components`. → **F7**.

---

## 2. Prior art, briefly

**Open source.** *Postiz* (`gitroomhq/postiz-app`, ~32.6k★, v2.21.x, AGPL-3.0)
and *Mixpost* (`inovector/mixpost`, Lite MIT / Pro proprietary ~$299 one-time)
both solve the calendar and the adapters — but self-hosting either means
**registering your own developer app per network** (`TIKTOK_CLIENT_ID`,
`LINKEDIN_CLIENT_ID`, …). They hand you the code and *all* of §0's review
burden, which is exactly the part that costs months. AGPL also constrains
hosting Postiz for customers. Neither is adoptable as-is; both are worth reading.

**What we steal from them:** post → **per-network variant as separate rows**
(never one blob with a list of networks); **draft/handoff as a first-class
terminal state**; multi-level approval; and a calendar that renders *attempts*,
not intentions. All three are already in F0's data model.

**Commercial unified APIs** (Ayrshare Business from ~$499/mo, Blotato $29/mo,
Upload-Post ~$105/50 accounts, Zernio $1–6/profile) sell the authorization asset
itself. Kept as Appendix A's hedge; not the plan.

---

## 3. Roadmap

F3 is calendar time, not engineering time, and **starts on day one in parallel**
with F0/F1.

### F0 — Shared data model + calendar app template (no platform APIs)
The editorial half of the product, on today's stacks: `brotea new <slug> astro`
+ `db` brick, `pb/schema.json` per §4.1, calendar UI, composer with per-network
variants, asset library, approval state. Bilingual and token-themed as always.
**Done when:** a canary app deploys, an operator can plan a week for 4 networks,
and `pb-schema.mjs` applies the schema idempotently twice in a row.

### F1 — The human publish loop (this is proposal "C", and it is shippable)
`jobs/publish.mjs` in the app's repo: at each due slot, push a ready-to-post
card to the project's Telegram topic — copy, hashtags, media, and
`✅ Publicado` / `⏭ Saltar` / `🕑 +1h` buttons — then write the outcome back to
the variant row and an `events` row. Bump the fleet cron to 15-minute
resolution (§4.5) so slot times are credible.
**Done when:** a real slot fires within 15 min, both buttons round-trip to
PocketBase, and a failed job alerts topic 19 without duplicating cards.

### F2 — First real adapters, in development mode
Publish for real, legally, before any review: Meta dev-mode (Pages + IG accounts
whose owners hold an app role) and YouTube uploads to our own channel
(`publishAt`, accepting forced-private until F3 clears). Adapters live in
`social-gateway`'s codebase from the start but run as a **single-tenant CLI**
against credentials in `~/.config/brotea/social-gateway.env` — no OAuth, no
vault yet. This is what produces the screencasts and the compliant-UX evidence
F3 demands.
**Done when:** one scheduled post per network lands on a real account, driven by
F1's clock, with an attempt row for every call.

### F3 — Platform paperwork (parallel, review-bound, owns the schedule)
Google Cloud project + YouTube audit + quota increase; Meta Business
Verification → **Access Verification** (the sleeper gate: fails as a misleading
`code 100`) → App Review (~20 days per round) → DPA; TikTok Content Posting
audit + domain verification for `PULL_FROM_URL`.
**Done when:** public posting is allowed on YouTube, Facebook, Instagram and
TikTok, and the DPA renewal is a calendar item with an owner.

### F4 — `social-gateway` chassis service (the asset)
One Coolify app on `social.brotea.dev` (§4.2): OAuth start/callback for 4
networks, encrypted per-user token vault, refresh scheduler, BullMQ publish
workers with per-network backoff, exactly-once per slot via a unique
idempotency key, HMAC-verified webhook ingress, minute-resolution clock, own
Postgres + Redis. Apps reach it through the `social-calendar` brick (§4.3) and
authenticate with their **PocketBase user token** — never a shared secret in the
browser bundle (§4.4).
**Done when:** the F0 canary connects an account through OAuth, schedules to all
four networks, survives a forced token expiry, and a killed worker mid-publish
produces exactly one network post.

### F5 — `worker`/`api` stack as *data* (the engine's last growth)
Introduce `templates/<stack>/stack.json` and replace the `stackKind` sniff with
a manifest lookup (§4.6), so the gateway's own stack — and every future
server-side stack — is data, not CLI code. Keep a fallback for the three
existing dirs; the composer canary must stay green.
**Done when:** a `node-server` stack scaffolds, builds, deploys and passes the
quality gate with **zero** new `if (stack === …)` branches.

### F6 — Media pipeline
S3-compatible object storage (also fixes "backups are not off-site yet"),
per-network variant rendering on a separate worker (never on the factory host —
6 cores / 6.6 GB), signed URLs with **no 3xx** for TikTok `PULL_FROM_URL`, and
Instagram's URL-pull vs Facebook/LinkedIn binary-chunk split.
**Done when:** one source video publishes to YouTube, Instagram and TikTok from
three generated variants, with checksums recorded.

### F7 — The `social` factory (C3)
`factory-templates/social/brotea-factory.json` + canary + `factories` row +
`projects.factory_id`, and the §1.9 housekeeping the manifest exposes.
**Done when:** `new-factory social <target>` yields a host that scaffolds a
calendar app which publishes to a test account end-to-end.

### Shape of the schedule

| Phase | Engineering | Blocked by |
|---|---|---|
| F0 | ~1 week | — |
| F1 | ~3–5 days | F0 |
| F2 | ~1 week | F1 + app roles on real accounts |
| F3 | ~0 (paperwork) | Meta ~20 days/round, TikTok weeks; **starts day 1** |
| F4 | ~3–4 weeks | F2 (adapters proven), F3 for public posting |
| F5 | ~3–5 days | — (do it before F4 deploys, or pay CLI debt) |
| F6 | ~1 week | F4 |
| F7 | ~3 days | F4–F6 |

First customer value at F1 (days). First real automated posting at F2 (weeks,
limited accounts). Fully public, multi-tenant automation lands with F3+F4 —
realistically 2–4 months, and the reviews, not the code, set the date.

---

## 4. Technical design

### 4.1 Data model — two owners, one seam

**The app's PocketBase owns editorial data** (the customer's content). Applied
with `node scripts/pb-schema.mjs <slug> pb/schema.json`; relations reference
targets by name:

```json
{ "collections": [
  { "name": "brands", "fields": [
      { "name": "name", "type": "text" },
      { "name": "timezone", "type": "text" },
      { "name": "default_locale", "type": "text" } ] },
  { "name": "assets", "fields": [
      { "name": "brand", "type": "relation", "collection": "brands" },
      { "name": "file", "type": "file" },
      { "name": "kind", "type": "select" },
      { "name": "alt_text", "type": "text" },
      { "name": "checksum", "type": "text" } ] },
  { "name": "posts", "fields": [
      { "name": "brand", "type": "relation", "collection": "brands" },
      { "name": "title", "type": "text" },
      { "name": "body", "type": "editor" },
      { "name": "slot_at", "type": "date" },
      { "name": "status", "type": "select" },
      { "name": "approved_by", "type": "relation", "collection": "users" } ] },
  { "name": "variants", "fields": [
      { "name": "post", "type": "relation", "collection": "posts" },
      { "name": "network", "type": "select" },
      { "name": "body", "type": "text" },
      { "name": "media", "type": "relation", "collection": "assets" },
      { "name": "first_comment", "type": "text" },
      { "name": "state", "type": "select" },
      { "name": "gateway_job_id", "type": "text" },
      { "name": "network_url", "type": "url" },
      { "name": "telegram_message_id", "type": "number" },
      { "name": "last_error", "type": "text" } ] } ] }
```

`variants.network ∈ {youtube, facebook, instagram, tiktok, linkedin}` and
`variants.state ∈ {draft, scheduled, queued, published, failed, handoff,
skipped}`. **`handoff` is terminal-by-design, not a failure**: it is LinkedIn's
only compliant path (decision 1) and TikTok's honest pre-audit path.
`posts.status` is the editorial roll-up; the truth of *what actually happened*
is always the variant row.

**The gateway owns credentials and delivery** in its own Postgres — customer
tokens never touch the app's PocketBase (gap 4):

| Table | Purpose | Key columns |
|---|---|---|
| `workspaces` | one row per generated app | `id`, `project_slug`, `pb_url`, `status` |
| `accounts` | a connected social account | `workspace_id`, `network`, `external_id`, `handle`, `scopes[]`, `status`, `token_ciphertext`, `token_expires_at`, `refresh_expires_at`, `revoked_at` |
| `publish_jobs` | one intended delivery | `workspace_id`, `account_id`, `scheduled_at`, **`idempotency_key`**, `payload jsonb`, `state`, `attempt_count`, `next_attempt_at`, `network_post_id` |
| `publish_attempts` | one HTTP call | `job_id`, `started_at`, `http_status`, `error_code`, `error_body`, `outcome` |
| `media` | source + per-network variants | `workspace_id`, `variant_of`, `network`, `mime`, `bytes`, `duration_s`, `checksum`, `url_expires_at` |

**Exactly-once comes from `UNIQUE (workspace_id, idempotency_key)`**, with the
key derived from `variant.id + slot_at`. It does **not** come from the jobs
runner: `run-jobs.mjs`'s at-most-once guard is a read-then-write on `events` and
is not atomic. Two clocks that both think they should publish must collide on a
database constraint, not on a convention.

Platform-DB side, per CLAUDE.md: every meaningful transition writes an `events`
row (`actor='agent'`) — `social.account_connected`, `social.published`,
`social.publish_failed`, `social.handoff_sent`, `social.token_expiring`.

### 4.2 Gateway surface

```
POST   /workspaces                        internal (provision) → {workspace_id}
GET    /oauth/:network/start?return=…     302 to the network
GET    /oauth/:network/callback           stores token, 302 back to the app
GET    /accounts                          scoped to the caller's workspace
DELETE /accounts/:id                      disconnect + revoke upstream
POST   /publish                           {idempotency_key, account_id, scheduled_at, payload}
GET    /publish/:id                       state + attempts
DELETE /publish/:id                       cancel while still schedulable
POST   /media                             signed direct upload
GET    /media/:id/:network                variant URL — 200 only, never 3xx (TikTok)
POST   /webhooks/:network                 HMAC-verified ingress
GET    /health  /version.json
```

Only `/webhooks/*` and `/oauth/*/callback` are open to the internet; both are
signature- or state-verified. Redirect URIs are registered once per network
against `social.brotea.dev` — never per app (gap 7).

### 4.3 The `social-calendar` brick (C1)

```json
{
  "name": "social-calendar",
  "version": "1.0.0",
  "requires": ["db"],
  "provides": ["social"],
  "stacks": ["astro", "react"],
  "services": [
    { "name": "social-gateway", "resource": "workspace",
      "env": [
        { "key": "PUBLIC_SOCIAL_API", "from": "url", "build": true },
        { "key": "PUBLIC_SOCIAL_WORKSPACE", "from": "workspace_id", "build": true }
      ] } ],
  "wire": { "astro": [ { "file": "src/layouts/Layout.astro", "inserts": [
    { "anchor": "<!-- brotea:head -->",
      "line": "    <meta name=\"social-api\" content={import.meta.env.PUBLIC_SOCIAL_API} />" } ] } ] }
}
```

`scripts/provision-services.mjs` learns one more resource: `social-gateway` /
`workspace` → `POST /workspaces` → `{url, workspace_id}`. Same shape as the
Umami/GlitchTip provisioning it already does.

### 4.4 How a static app talks to the gateway without holding a secret

The app is static by construction, so anything injected as `PUBLIC_*` is public.
Therefore: **`PUBLIC_SOCIAL_WORKSPACE` is an identifier, not a credential.**
Authorization is the app user's PocketBase JWT — the browser sends it as
`Authorization: Bearer <pb token>`, and the gateway validates it against that
workspace's `pb_url` (`/api/collections/users/auth-refresh`) before touching
anything. One consequence worth stating: PocketBase auth rules on `variants`
are the customer's access control, and the gateway trusts them.

Platform secrets (client IDs/secrets, the vault key) live only in
`~/.config/brotea/social-gateway.env` (0600, never printed) and in Coolify's
runtime env for that one app. **No platform secret may ever become a `PUBLIC_*`
build arg.**

### 4.5 The publish clock

- **F1 (now):** `run-jobs.mjs` cron `5,20,35,50 * * * *` plus a `when` shape
  `{ every: '15m' }` / `{ at: 'HH:MM' }`. Slot precision ±15 min, which a human
  handoff card can absorb.
- **F4 (target):** the gateway runs its own minute loop over
  `publish_jobs.next_attempt_at`. `run-jobs.mjs` stays what it is — the fleet's
  digest/agenda cron — and stops being the publish clock. Timezones follow
  `brands.timezone`, not the runner's hard-coded `TZ='Europe/Madrid'`.
- Per-account **publish caps** (not rate limits) are the real throughput
  ceiling: ~50 IG posts/24 h, ~6 YouTube uploads/day at default quota. The
  scheduler must refuse to over-book a slot rather than fail at send time.

### 4.6 `stack.json` — the engine's last growth (F5)

```json
{ "name": "api-node", "kind": "node-server", "runtime": "node:22",
  "build": { "install": "npm ci", "test": "npm test", "build": "npm run build" },
  "dockerfile": "Dockerfile",
  "i18n_runtime": [],
  "verify": { "path": "/health", "expect": 200 },
  "quality": { "asserts": ["dist/server.js"] } }
```

`stackKind()` (`cli/brotea.mjs:280`) becomes `readStack(name).kind`, with the
existing astro/react/landing-astro dirs getting generated manifests so nothing
changes for them. Consumers to update: `:327` (`I18N_RUNTIME`), `:537`, `:611`
(feature `stacks` filter), `:619`. The quality gate's hard-coded
`/usr/share/nginx/html/index.html` assertion moves into `quality.asserts`.

---

## 5. Configuration checklist

**Platform accounts (one-time, factory-level — F3):**

- Google Cloud project, YouTube Data API v3 enabled, OAuth consent screen out
  of *Testing* (in Testing, refresh tokens die after 7 days; also a 100
  refresh-token cap per user per client), publishing audit, quota increase.
  Analytics later needs a separately approved "Analytics & Reporting" use case
  for 36-month retention.
- Meta Business Manager, Business Verification, app with
  `pages_manage_posts`, `pages_read_engagement`, `instagram_content_publish`,
  `instagram_basic`; Access Verification; App Review; annual DPA. Prefer
  **business integration system-user tokens** (non-expiring) over user tokens
  for Pages.
- TikTok developer app: Login Kit + Content Posting API, Content Posting audit,
  domain verification for `PULL_FROM_URL`. Tokens: 24 h access, refresh valid
  365 days absolute — a dormant account past that is a re-consent, not a bug.
- LinkedIn: **nothing requested in v1** (decision 1). Revisit only with MDP
  partnership.

**Chassis additions:**

| Item | Where |
|---|---|
| `social-gateway` service (+ Postgres, Redis) | `factory-templates/_chassis/chassis.json`, Coolify project `brotea-platform`, `social.brotea.dev` |
| `~/.config/brotea/social-gateway.env` (0600) | client IDs/secrets per network, vault key, gateway admin token |
| Object storage bucket | F6; also the off-site backup target `docs/platform.md` still lacks |
| Kuma monitor + GlitchTip project + Umami site | standard C1 provisioning, no new work |
| `social_*` visibility | gateway DB; `events` rows on the platform DB for audit |
| Nightly backup coverage | add the gateway Postgres to `backup-chassis.mjs`'s dynamic discovery |

---

## Appendix A — the aggregator hedge (not the plan)

If a customer needs public Instagram+TikTok automation *before* F3 clears, a
unified API can be dropped behind the same `social-calendar` brick: keep §4.1
and §4.3 unchanged, and let a thin relay map `workspace_id` → vendor profile.
That is a ~1–2 week detour, reversible, and it costs:

| Provider | Price signal (2026) | Notes |
|---|---|---|
| Ayrshare Business | from ~$499/mo; ~$599 for 30 profiles, then $8.99 → $3.49 → $2.49/profile | explicit multi-tenant client profiles, white-label, "no need for your own API keys or approvals from the social networks"; **exception: X/Twitter needs your own OAuth 1.0a credentials since 2026-03-31** |
| Blotato | $29/mo flat, "no app review queues" | cheap; does not state who owns the platform app |
| Upload-Post | ~$105/mo for 50 accounts | best mid-scale price |
| Zernio (ex-getlate.dev) | free ≤2, $6 (3–10), $3 (11–100), $1 (101–2000) | best low end |
| Post for Me | not published | listed among the unified options |

**Do not commit without settling this:** one 2026 industry write-up states that
third-party APIs *"don't let you publish public videos under their own audited
app"* — they are either "pre-audited platforms you're effectively renting" or
wrappers that fall back to draft mode. Ayrshare's Business copy implies the
opposite. Get it in writing from a vendor SE before a customer is promised
public TikTok posting.

## Appendix B — verified vs. unverified

**Verified first-hand in this repo/host:** everything in §1 (paths cited); host
capacity; `pb_hooks/` not mounted; `pb-schema.mjs` shape; `stackKind` and its
call sites; `templates/api-fastapi` is a health-check skeleton;
`cmdNewFactory` copy behaviour; `factories` table contents.

**Verified from vendor/platform documentation (2026-08-04):** the §0 gate
table; Postiz AGPL-3.0 + its per-provider self-host env vars; Mixpost Lite MIT /
Pro proprietary; Ayrshare pricing and its "no approvals" claim plus the
X/Twitter exception; Blotato / Upload-Post / Zernio price ladders; TikTok
pre-audit `SELF_ONLY`.

**Unverified — confirm before it is load-bearing:** whether any aggregator
publishes **public** TikTok video under its own audited app; Post for Me
pricing; current Meta App Review turnaround (the ~20-day figure is 2026
reporting, not measured); exact Meta dev-mode publishing limits for
role-assigned accounts (F2 depends on this — test it in F2's first day, not on
the strength of documentation).
