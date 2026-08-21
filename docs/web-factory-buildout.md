# Web factory build-out plan (2026-07-28)

Goal: equip the web factory with everything integrable — and in doing so,
forge the **three contracts every future factory inherits**. The web
factory is where each pattern is proven once; other factories inherit the
pattern, not the code.

## The three contracts (the actual "common base")

- **C1 — Service contract.** How a feature-brick declares a platform
  service (`services` key in `feature.json`) and how the deploy skill
  provisions it via API (create Umami site → website-id, GlitchTip
  project → DSN, Uptime Kuma monitor, Listmonk list) and injects config
  at build time (Dockerfile `ARG` + `PUBLIC_*` env). This standard also
  kills the known dead-forms bug class (`PUBLIC_REQUIREMENTS_ENDPOINT`
  never injected).
- **C2 — Provenance contract.** `brotea.json` extended to a lockfile
  (template + version + answers per feature) → enables drift reporting
  (`scripts/measure-fleet.mjs`) and fleet-wide migration PRs
  (`scripts/fleet-sync.mjs`, CI-gated, auto-merged).
- **C3 — Factory contract.** `factory-templates/_chassis/` +
  `brotea-factory.json` + `factories` table + canary gate.

## Capacity reality (checked 2026-07-28)

12 GB RAM (8.6 available), 76 GB disk free, 6 cores; 11 app containers +
Coolify stack running. Chassis phase 1 budget ≈ 1.5–2 GB (Uptime Kuma
~100 MB, Umami ~300 MB with its Postgres, GlitchTip ~700 MB–1 GB with
Postgres+Redis+worker). Fits. Heavy services (Medusa, Novu, Postal) are
explicitly deferred and gated on need.

## Phases

### F0 — Contracts on paper + in the CLI (no infra)
Write the `services` manifest schema and the env-injection standard
(build-time `ARG` in the Dockerfile template + `PUBLIC_*` convention);
extend `brotea.json` to lockfile form. Update `cli/brotea.mjs`
validation. Done when: newsletter + roadmap manifests migrate cleanly
and `brotea new` still builds green.

### F1 — Minimal chassis (3 light services, Coolify)
Deploy in order: **Uptime Kuma** (instant value: monitors for the 11
apps already running; later feeds the canary gate), **Umami**,
**GlitchTip**. Each: `*.brotea.dev` subdomain, API token stored per the
platform env pattern, service registered in docs/platform.md + events.
Done when: monitors green for existing apps, a test site in Umami, a
test event in GlitchTip.

> **Progress 2026-07-28:** F0 ✔ F1 ✔ (Kuma + Umami + GlitchTip live,
> provisioning APIs validated). F2 ✔ — `analytics` shipped end-to-end on
> rafael-news, then **fleet-rolled to all 9 remaining production apps**
> (9/9 PR→CI→merge→deploy→verified; features 22-31, event 802). That
> rollout doubled as the F3 fleet-retrofit rehearsal.
>
> **Progress 2026-07-29:** `error-tracking` ✔ fleet-wide — GlitchTip
> project per app, catcher live on all 10 production apps. An ingest
> test caught that 1.0.0 was silently broken (GlitchTip's store API
> 422s without `event_id`), so the fix shipped as the factory's **first
> versioned template migration** (1.0.0 → 1.0.1): auto-PRs on all 10
> repos, CI-gated merge, deploy, served-file verified (10/10; features
> 32-41, event 805). Gap noted: legacy projects have no `brotea.json`
> lockfile yet (C2 provenance lives only in the DB); backfill when F4
> touches the fleet next.
>
> **Progress 2026-07-29 (F3 forms):** contact forms are live fleet-wide.
> Audit showed 5/7 form apps already shipped the endpoint; borja and
> landing were missing both the Dockerfile ARG and the Coolify build-time
> env — fixed via PRs #5/#5, deployed, verified in served HTML, plus an
> end-to-end submission test (requirement 8 → event 806 → Telegram topic
> notify). **Email decision (user, 2026-07-29): deferred** — submissions
> go to the requirements table + the project's Telegram topic only; no
> SMTP (GlitchTip stays on consolemail://). `templates/landing-astro`
> fixed at the root: compiled default endpoint (`||`, never `??`), its
> own Dockerfile with a grep gate that fails any build shipping a dead
> form, and `npm test` = plain `astro build`. Event 807.
>
> **Progress 2026-07-29 (pre-F4 blockers):** all four closed. (1) C1 is
> now deploy-side code: `scripts/provision-services.mjs` reads the repo's
> `brotea.json`, provisions Umami/GlitchTip, sets build-time envs and
> ensures a Kuma monitor (`scripts/kuma-monitor.mjs`, socket.io, works
> from the host); the deploy skill runs it on every deploy. Verified as a
> clean no-op against rafael-news. (2) GlitchTip alerts reach Telegram:
> `POST /glitchtip-webhook` relay in requirements-api (PR #4, secret-
> gated) + a 'telegram-relay' alert rule on all 10 projects; E2E verified
> (event 809). (3) Kuma monitor auto-provisioning is part of (1).
> (4) C2 lockfiles backfilled: all 10 legacy apps carry a schema-2
> `brotea.json` on main. Also: the whole fleet now builds via multi-stage
> Dockerfile — nixpacks retired (images 1–1.8 GB → 92–325 MB, deploys
> ~100 s → 22 s; event 808). Next: F4 factory extraction, unblocked.
>
> **Update 2026-07-29 (email):** the F3 email deferral is lifted — the
> team chose an external relay (Brevo). GlitchTip now sends real email
> (invites, resets, email alerts) via smtp+tls; verified with
> sendtestemail (event 812). The Listmonk/newsletter decision remains
> open for when a project actually needs double-opt-in.
>
> **Update 2026-07-29 (themes):** the factory has a theme system —
> composer 0.3.0, `themes/` catalog (brotea, midnight, terracota),
> semantic token contract in `docs/theme-contract.md`. Themes are data
> (one JSON per theme, CSS generated), templates consume tokens only,
> the lockfile records theme+version, and restyles ride the standard
> fleet-migration machinery. Canary verified on both stacks including a
> one-command theme switch. Goes into `factory-templates/web/` at F4.
>
> **Update 2026-07-29 (brand):** the default theme is the REAL brand —
> `brotea` v2.0.0 maps the Brotea Design System (claude.ai/design, Madre
> V4): Electric Violet on bone, Glow Yellow CTAs on Dark Eggplant, PP
> Neue Machina fonts vendored in the theme (composer ships them to each
> app's public/fonts/). **Fleet-rolled to all 10 apps** (10/10 PR → CI →
> merge → deploy → verified; event 815): light-mode-only retrofit —
> classic palette values mapped to tokens, custom designs keep their
> layout, every app now serves the brand font. Dark mode ships when an
> app gets a full retheme.

### F2 — First service-backed brick end-to-end: `analytics` (proves C1)
Anchor-free astro variant (roadmap-style) so it retrofits pre-factory
landing-astro apps. Deploy skill: create Umami website via API → inject
id/URL via Dockerfile ARG → redeploy. Prove on one live app
(hola-mundo or rafael-news). Then `error-tracking` (GlitchTip DSN) and
`uptime` (deploy-side only, no code). Done when: real pageviews and a
captured error visible.

### F3 — Resurrect the forms + email (first fleet retrofit)
Generalize the requirements-api pattern into a `contact-form` brick and
fix endpoint injection across ALL deployed landing apps — this is the
first mini fleet-migration, a rehearsal for C2. Newsletter gets a real
backend: deploy **Listmonk**. **Open decision:** SMTP for Listmonk —
Postal self-hosted (DNS/SPF/DKIM/rDNS work, VPS-IP deliverability risk)
vs external relay free tier (SES/Brevo) vs defer double-opt-in. Done
when: a form submission lands in the DB and a subscriber completes
opt-in.

> **Progress 2026-07-29 (F4 ✔):** the factory is an instantiable artifact.
> `factory-templates/web/brotea-factory.json` (manifest referencing the live
> layout — single source of truth) + `factory-templates/_chassis/chassis.json`
> (host services contract) + `docs/factory-contract.md` (C3 prose).
> Composer 0.4.0 adds `brotea new-factory <type> <target>`. DB: `factories`
> table, this machine registered as **factory #1** (`brotea-web-1`), all 11
> projects linked via `projects.factory_id`. **Canary passed end-to-end**:
> instance instantiated → `f4-canary` scaffolded FROM the instance (astro +
> brotea 2.0.0 + analytics + error-tracking) → repo → CI green → Coolify →
> C1 provisioning run with the instance's own scripts → deployed →
> verified live at https://f4-canary.brotea.dev (site, brand fonts, umami,
> errors; event 816). The app stays deployed as the factory's standing
> canary. Gap noted: provision-services does not yet create the GlitchTip
> telegram-relay alert (done manually).

### F4 — Extract the factory (proves C3)
Fold the setup into `factory-templates/web/` + `_chassis/` contract;
create `factories` table + `projects.factory_id`; register this machine
as factory #1; `brotea new-factory` verb; re-run the canary (scaffold →
CI green → deployed URL) from the extracted template. Done when: a demo
app ships end-to-end from `factory-templates/web/`, not from the legacy
layout. Everything after lands in the extracted factory.

> **Progress 2026-07-29 (F5, first brick ✔):** stateful apps are real.
> `scripts/pocketbase-provision.mjs` gives any app its own PocketBase on
> Coolify (docker-image app pb-<slug> + persistent volume + domain +
> headless superuser; validated: auth, collection create, record
> round-trip, SSE realtime). New `db` brick (v1.0.0): C1 service
> pocketbase/instance → PUBLIC_PB_URL build env, dependency-free client
> (src/lib/pb.ts) and a pb-url meta tag. Canary: `brotea add db` on
> f4-canary → PR #1 → CI → merge → deploy → verified live (event 817).
> glitchtip-provision now also wires the telegram-relay alert (gap from
> F4 closed). Next F5 items (search, blog, cms) on demand — the
> inmobiliaria build will drive them.
>
> **Progress 2026-07-29 (first real product ✔):** the **inmobiliaria**
> system shipped from the factory in one pass — project 14, two apps
> (escaparate astro + CRM react) + shared PocketBase, E2E verified
> (anonymous lead → Telegram notify → visible in the CRM; anonymous reads
> blocked). New reusable engineering it forged: `scripts/pb-schema.mjs`
> (declarative, additive PocketBase schema), `service_slugs` lockfile
> aliasing for shared instances (C1 addendum), per-project agent skills
> (`.claude/skills/` in both repos: pb-schema, demo-data, crm-dev) so
> future updates need zero re-discovery, and a dependency-free CSV import
> wizard pattern. Events 818/820, features 42-43.

### F5 — Stateful per-app features (inside the extracted factory)
`auth`+`db` via **PocketBase** per app (teaches multi-container apps in
Coolify — a pattern many factories need); `search` via a shared
**Meilisearch** (per-app API keys/indexes); `blog` (astro content
collections, zero backend — can slot in any time); `cms` via **Payload**
evaluated after PocketBase collections prove insufficient. Deferred
until demanded: `store` (Medusa), `notifications` (Novu), `booking`
(Cal.com embed).

### F6 — Fleet lifecycle at scale (proves C2) ✅
Reporting what each app has installed, from the lockfiles, and shipping a
versioned migration as auto-PRs across the fleet, CI-gated. Done when: one
template version bump reaches every app with zero manual steps.

> **Done, in two halves and by two tools.** The migration half is
> `scripts/fleet-sync.mjs`: it opens one PR per project and merges on green,
> and it took all twelve repos to gate 1.4.1 that way (2026-08-15). The
> reporting half is `scripts/measure-fleet.mjs`, whose `conformance()` compares
> each lockfile against the catalog — `theme_behind`, `i18n_runtime_behind`,
> `composer_behind`, and, since 2026-08-21, `features_behind`.
>
> Both were long attributed to a `brotea audit` command that was never
> written, and the bricks were the half nobody was measuring: the day it was
> added it found `inmobiliaria-crm` on `auth@1.1.0` with the catalog at 1.3.0,
> plus `f4-canary` and `inmobiliaria` behind on `db`. There is no
> `brotea audit`; there never will be. The capability is those two scripts.

## Sequencing rationale

Contracts before services (F0<F1) so nothing is deployed without an
integration story. One brick proven end-to-end (F2) before writing ten.
Extraction (F4) as soon as C1 is proven and before heavy features, so
Wave-C work lands in its final home. Fleet migrations last (F6) because
they need provenance (F0) + retrofit experience (F3).

## Standing risks

- RAM headroom shrinks with each chassis service — check `free -h`
  before each deploy; move to a second server/runner when factories
  multiply.
- AGPL services (Listmonk) stay isolated as network services, never
  embedded.
- Email deliverability from a VPS IP is the one genuinely hard ops
  problem in the plan (F3 decision).
- The orchestrator races the session: all schema changes and inserts
  idempotent, as usual.
