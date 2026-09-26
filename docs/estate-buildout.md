# Estate agency — build-out plan (2026-09-06)

Project 14, slug `inmobiliaria`. Two repos, three Coolify apps, one PocketBase:

| Piece | Repo | Deployed |
|---|---|---|
| Public site (Astro, `landing` brick) | `BroteaConnect/inmobiliaria` | https://inmobiliaria.brotea.dev |
| CRM (React SPA) | `BroteaConnect/inmobiliaria-crm` | https://crm-inmobiliaria.brotea.dev |
| PocketBase (`leads`, `propiedades`, `propietarios`, `actividades`, `settings`) | schema in the landing repo, `pb/schema.json` | https://pb-inmobiliaria.brotea.dev |
| Scheduled jobs (agenda 09:00, digest 20:00) | landing repo, `jobs/` | `scripts/run-jobs.mjs`, hourly cron |
| WhatsApp front door (the manager's agent) | platform, `whatsapp/` | `brotea-whatsapp.service`, Twilio sender `+15554760953` |

Sources of record, both dated 2026-09-06 and both the owner's: the
**Cartera Viva** page (what is missing to be functional, eleven automations in
three waves) and the **Repertorio de Mensajes** page (thirty templates, three
new collections, fifteen use cases, three deliveries). This plan is those two
pages turned into phases with runnable gates. Where this document and a page
disagree, the page is the intent and this document is the contract.

## Decisions taken (2026-09-06, owner)

1. **The public site is refactored in parallel with the CRM.** Different
   repositories, different apps; the orchestrator may run E3 beside E1/E2.
2. **The CRM's UX pass comes before its new screens.** Templates, campaigns
   and visits are born under the conventions E2 fixes, not retrofitted.
3. **No real campaign to leads without two things:** the consent campaign
   (CU-15) has run, and the owner has said yes in the project topic (331).
   Everything else in this plan is autonomous.
4. **Campaigns wait for a second Twilio sender.** Until it exists, campaign
   paths are exercised against a test lead through the current number. A
   campaign that lowers the number's quality must never mute the manager's
   assistant.

---

## 0. What exists (baseline, 2026-09-06)

- 228 leads (215 `nutriendo`, imported with free-text `criterios`; 12 with
  consent), 265 properties (12 published, 253 drafts, 262 with an owner),
  38 activities in total.
- The manager's agent answers on WhatsApp with eight tools
  (`whatsapp/src/tools.js`); writes are confirm-first in the prompt and
  unverified in production (T15 F1 open).
- Email goes out through the chassis (`api.brotea.dev/send-email`, Brevo) and
  delivery comes back by webhook into `actividades.estado_envio`.
- The CRM declares integration ports (`messaging`, `drafting`, `campaigns`,
  `reports`, `maps`) whose `live` adapters return `null`.
- Design engineering: the fleet measured 14 hardcoded curves in each of the
  two apps on 2026-09-03 (`docs/design-engineering.md`, T14).

---

## Phases

Gate scripts live in `scripts/estate-gates/<phase>.mjs` and print one
`PASS`/`FAIL` line per assertion. A phase is done when its script exits 0
against **merged main and the deployed apps**, never against a worktree.

### E0 — Baseline and the first real write

**Why:** a plan whose gates cannot run is a wish. E0 writes the gate runner and
closes the one thing T15 left open: a confirmed write from the manager's phone.

**Done when:**
- `node scripts/estate-gates/e0.mjs` passes: both apps answer 200 and their
  `/version.json` equals `origin/main`; PocketBase answers with the five
  baseline collections; `brotea-whatsapp` is active, the sender is `ONLINE`
  with the webhook on `wa.brotea.dev`; at least one `whatsapp.replied` event.
- Events `lead.note_added`, `lead.contact_logged` and `lead.stage_changed`
  exist with `via = whatsapp`, and each has a matching `actividades` row or
  `leads.etapa` value in PocketBase (the F1 gate, G7–G9).

> **Progress 2026-09-06:** E0 ✔ — `e0.mjs` passes 11/11 against merged main
> and the deployed apps. Both apps were redeployed at `origin/main` (landing
> `4fa3574`, CRM `1bc2d73`; deployments 61/62), and the three F1 writes
> happened from the manager's phone on the lead "Prueba E2E": a note
> (`u0p70m44d6ab9ds`, 13:37 UTC), a logged call that moved
> `ultimo_contacto`, and a stage change to `contactado` — each proved by its
> `events` row *and* the PocketBase row it names (platform PR
> [#96](https://github.com/BroteaConnect/brotea-platform/pull/96) shipped the
> gate; feature 70). Gate evidence: `PASS  E0: 11/11 assertions` at 17:26
> UTC. Incident recorded as `estate.incident`: `pb-inmobiliaria` crash-looped
> 14:30–17:26 UTC (SIGKILL two seconds after every start, no OOM, no docker
> kill event) after two concurrent `provision-services` runs — a headless
> `implement-70` job raced this build-out because feature 70 had been inserted
> as `approved`, the platform orchestrator's trigger. The container was
> recreated from its own inspect data; the old one is kept as `-crashed`.
> Rules carried forward: estate `features` rows are inserted as
> `implementing`; `provision-services` never runs for this project while
> another session might (check `events` for a `job.started` in the last 30
> minutes) and never twice in a row; E1 applies the schema with
> `pb-schema.mjs` only, no `pb-hooks` or `auth-provision`. Gap noted: the
> writes are confirm-first in the prompt; the confirmation step itself is
> still unmeasured (a gate for E4).

### E1 — The data model the automations stand on

**Why:** eight of the eleven automations need visits as data or a responsible
agent per lead, and every campaign needs consent and a preferred channel.

**Done when:**
- `pb/schema.json` in the landing repo declares: `visitas` (lead, propiedad,
  agente, cuando, resultado, notas); `leads.asignado` (relation to users),
  `leads.canal_preferido` (email|whatsapp), `leads.idioma` (es|en);
  `propietarios.email` kept, `propietarios.consentimiento`; `plantillas`,
  `campanas`, `envios` as the Repertorio's model; `actividades.campana`.
- `node scripts/pb-schema.mjs inmobiliaria` applied twice prints the same
  summary and drops no field and no rule (`e1.mjs` snapshots rules before
  and after, as `f0.mjs` does for the social model).
- The CRM's `api.ts` types cover every new field; `node --test` in the CRM
  passes; the landing's `locales.test` passes.

> **Progress 2026-09-07:** E1 ✔ — the model the automations stand on is
> merged and live. Landing PR
> [#35](https://github.com/BroteaConnect/inmobiliaria/pull/35) (`d58717c`)
> added `visitas`, `plantillas`, `campanas`, `envios`, `leads.asignado`,
> `leads.canal_preferido`, `leads.idioma`, `propietarios.consentimiento`
> (+ `consentimiento_en`) and `actividades.campana`, in an order where every
> relation targets an earlier collection; `envios.delete` compiles to
> nobody and `users` is untouched (E4 opens `list`/`view` for the agent
> picker in its own commit). CRM PR
> [#40](https://github.com/BroteaConnect/inmobiliaria-crm/pull/40)
> (`77f7e5c`) typed all of it in `src/crm/api.ts`, with `CanalMensaje`
> kept apart from `Canal`. Platform PR
> [#98](https://github.com/BroteaConnect/brotea-platform/pull/98) shipped
> `e1.mjs`, taught `e0.mjs` to print one FAIL per PocketBase gate instead
> of going quiet, and fixed the `envios.estado` taxonomy in the
> messaging-adapter agent. Docs: landing
> [#36](https://github.com/BroteaConnect/inmobiliaria/pull/36), CRM
> [#41](https://github.com/BroteaConnect/inmobiliaria-crm/pull/41), both
> redeployed after the merge (landing `ea38dc0`, CRM `7f93fe0`; deployments
> 67/68) without `provision-services`. `e2.mjs` ships here too; its baseline
> on the same day read `motion_hardcoded=14`, `copy_dashes=5`, literal
> durations in `kit.css` and `crm.css`, no review PR.
> Gate evidence: `PASS  E1: 26/26 assertions` by `estate-verifier` on
> merged main and the live instance; `pb-schema.mjs` from merged main
> applied twice printed ten `=` lines and `SCHEMA OK` both times with row
> counts unchanged (users 3, propietarios 202, propiedades 265, leads 228,
> actividades 39, settings 6, the four new collections 0); E0 regression
> `11/11`. Both apps served merged main (`/version.json` = `d58717c` /
> `77f7e5c`). Second incident recorded as `estate.incident` (17:36–17:39
> UTC): `pb-hooks.mjs`, run by `provision-services` during the CRM deploy,
> issued `docker restart` on the Coolify-managed container and Coolify's
> sentinel fought it until `max_restart_count`; fixed with
> `GET /applications/<uuid>/start`. Rule carried forward: deploys of this
> project skip `provision-services` (nothing new to provision) until
> `pb-hooks.mjs` restarts through the Coolify API. Gap noted: the template key
> is unique only by a CRM read-before-write, not by the schema; the
> anonymous web form can technically send `leads.asignado` (accepted in the
> analysis, to be locked when the form gate can carry it).

### E2 — The CRM feels finished (`crm-ux`)

**Why:** the CRM is what agents use eight hours a day, and it was measured
with 14 hardcoded curves and no motion vocabulary. New screens must inherit
conventions, not invent them.

**Done when:**
- Kanban, Propiedades, Importar, Ajustes and Login pass the `quick` review of
  `make-interfaces-feel-better` with zero `HIGH` (the report is in the PR).
- `node scripts/measure-fleet.mjs --slug inmobiliaria-crm` reports
  `transition_all = 0`, `motion_hardcoded = 0`, `motion_unreduced = 0`,
  `copy_dashes = 0`.
- No hex, no `cubic-bezier(`, no bare `ms` in `src/**/*.css` (the gate greps).
- Both locales render every screen (`locales.test.mjs`), and the PR carries
  before/after screenshots of each screen at 390px and 1280px.
- Deployed: `/version.json` on crm-inmobiliaria.brotea.dev equals the merge.

> **Progress 2026-09-08:** E2 ✔ — the CRM feels finished, in tokens only.
> CRM PR [#42](https://github.com/BroteaConnect/inmobiliaria-crm/pull/42)
> (`327ae21`, deployed `ad91331`) polished Kanban, Propiedades, Importar,
> Ajustes and Login under `make-interfaces-feel-better`, `emil-design-eng`
> and the chassis adapter: every literal duration in `kit.css` and `crm.css`
> became a theme token, copy dashes went to zero, and the PR body carries the
> quick review (HIGH: 0) with 20 before/after screenshots at 390px and
> 1280px. Gate evidence: `PASS  E2: 6/6 assertions` on 2026-09-09
> (`transition_all=0, motion_hardcoded=0, motion_unreduced=0, copy_dashes=0`
> over 33 files; no hex, curve or bare duration outside a token declaration
> in 8 CSS files; deployed `ad91331` = origin/main). Gap noted: the new
> screens of E4/E5 (visits, templates, campaigns) will be judged by the same
> gate; `envio.simulado` is still missing from the CRM locales (E4 closes
> it with the visits screen).

> **Addendum 2026-09-11:** the CRM's interactive primitives come from the
> platform's `ui` brick (Radix Primitives, theme tokens, no Tailwind: the
> answer to the owner's "can the admin panels use shadcn?"; platform PRs
> [#103](https://github.com/BroteaConnect/brotea-platform/pull/103),
> [#104](https://github.com/BroteaConnect/brotea-platform/pull/104),
> [#105](https://github.com/BroteaConnect/brotea-platform/pull/105); CRM PR
> [#44](https://github.com/BroteaConnect/inmobiliaria-crm/pull/44), docs
> [#45](https://github.com/BroteaConnect/inmobiliaria-crm/pull/45), deployed
> `f67d965`; feature 74). Compositor as `Dialog`, property filters as
> `Select`, outcomes as toasts, `SidePanel` on the kit's `Sheet` so every
> overlay shares one layering model — the quick review's HIGH was the native
> `showModal()` panel painting over the kit's portals. Two review passes,
> `HIGH: 0` after fixes. E2's gates still hold (`5/6` was G4 reading only the
> newest reviewed PR; fixed in
> [#106](https://github.com/BroteaConnect/brotea-platform/pull/106)). The
> E4/E5 screens are born on the kit, not retrofitted.

### E3 — The public site earns its visitors (`landing-refactor`, parallel)

**Why:** the site is the top of the funnel and every lead's first impression.
It predates the `landing` brick 2.0 and has no indexable property page.

**Done when:**
- `docs/design-read.md` exists in the landing repo (the Design Read from
  `design-taste-frontend`), and the pre-flight in the PR has no open box.
- Each published property has its own route (`/[lang]/propiedad/<id>`) with
  title, description, gallery, price, `og:` tags and JSON-LD `RealEstateListing`.
- The catalog filters by town, price range and rooms without a reload; the
  lead form and the wa.me links still post/open (the F3 form gate in CI).
- `astro check` and `astro build` pass; both languages render every route.
- Lighthouse mobile on the home and one property page: performance ≥ 90,
  accessibility ≥ 90 (the gate runs the vendored puppeteer with Lighthouse
  or records "not runnable" by name).
- Deployed and `/version.json` equals the merge.

> **Progress 2026-09-23:** E3 ✔ — the public site earns its visitors. Four
> landing PRs: [#37](https://github.com/BroteaConnect/inmobiliaria/pull/37)
> the Design Read, [#38](https://github.com/BroteaConnect/inmobiliaria/pull/38)
> one indexable SSR route per published property with `og:` tags and JSON-LD
> `RealEstateListing` (drafts and unknown ids 404),
> [#39](https://github.com/BroteaConnect/inmobiliaria/pull/39) a desktop
> layout, and [#40](https://github.com/BroteaConnect/inmobiliaria/pull/40)
> (`65dd7ed`, deployed `a5241df`) the catalogue filtering by URL — town,
> price range and rooms over the cards the browser already holds, the URL
> rewritten with `replaceState`, no reload and no request (the Umami tag
> carries `data-exclude-search`/`data-exclude-hash`, which is what took the
> post-change request count from 1 to 0) — plus the last literal durations and
> colours out of Nav and the catalogue and the dashes out of five locale
> values. Reviewer: zero HIGH; two MEDIUM (a zero bound emptied the
> catalogue; an unmatched URL value left the form lying) fixed before the PR.
> Gate evidence: `PASS  E3: 14/14 assertions` by `estate-verifier` on
> origin/main `a5241df` = deployed (`/?municipio=Madrid&hab=2` renders 5
> matching cards on first paint, 5 qualify; a change rewrites to
> `/?municipio=Madrid&hab=1` with 0 requests; polish
> `transition_all=0, motion_hardcoded=0, motion_unreduced=0, copy_dashes=0`
> over 20 files; `astro check` and `astro build` green; 12/12 property
> routes). Regression sweep: E0 11/11, E1 22/22 run (G2 skipped by
> `--no-apply`, the sweep does not write the live instance), E2 6/6.
> G6 Lighthouse recorded **not runnable** by name (no `lighthouse` module on
> the host): no score exists for this phase. The build gate had disagreed with
> CI once because the host's `node_modules` predated #38 — `e3.mjs` now
> installs from origin/main's lockfile when the host lacks a declared
> dependency, so a gate can no longer red on the host's state. Gap noted: the
> catalogue is still client-rendered (first paint shows a loading line; the
> Design Read's "server-rendered first screen" row is not yet true and stays
> a candidate for a later PR); the wa.me door on the property page renders an
> empty href until `settings` carries `contacto.whatsapp`.

### E4 — Wave 1 of Cartera Viva

**Why:** these eight turn the data that already exists into work every morning.

**Done when, each as its own `features` row and PR:**
- One WhatsApp contact per agent, `leads.asignado` set on creation and
  editable in the CRM; the agent's tools filter by the caller's leads when
  asked "mis leads".
- Visits as data: create from the CRM and from the bot; `visita.confirmacion`
  goes out; the 09:00 agenda lists today's visits.
- An unknown sender who is not an agent becomes a lead with `origen =
  whatsapp` and a consent request, and the responsible agent is told.
- Voice notes: an inbound audio is transcribed and handled as text.
- The matcher job: criteria normalised to `zona`, `precio_max`,
  `habitaciones`; a published property produces the shortlist message to the
  responsible agent; a "sí" sends `propiedad.encaja` and logs the contact.
- New lead in five minutes: a web/QR/WhatsApp lead notifies the on-duty
  agent with a drafted reply and "1 to send".
- Visit briefing one hour before, and visit close-out two hours after, with
  the reply (text or voice) turning into note, stage and next step.
- `e4.mjs` proves each with a real row: a visit created from the bot exists
  in `visitas`; a matcher run against the live data returns ≥ 1 candidate
  for a published property; an inbound from a test number created a lead.

> **Progress 2026-09-23 (E4 open, 8/9 runnable):** the gate came first —
> [#108](https://github.com/BroteaConnect/brotea-platform/pull/108) (baseline
> 2/10), hardened in [#114](https://github.com/BroteaConnect/brotea-platform/pull/114)
> and [#115](https://github.com/BroteaConnect/brotea-platform/pull/115). Then,
> each its own row and PR: visits as data — the bot books and confirms visits
> (platform [#110](https://github.com/BroteaConnect/brotea-platform/pull/110)
> agent contacts, [#112](https://github.com/BroteaConnect/brotea-platform/pull/112)
> `create_visit`/`confirm_visit`/`mine`), the 09:00 agenda lists today's
> visits and the `users` rule opens for the agent picker (landing
> [#42](https://github.com/BroteaConnect/inmobiliaria/pull/42); E1 gate follows
> in [#111](https://github.com/BroteaConnect/brotea-platform/pull/111)), the CRM
> creates visits and edits the owner (CRM
> [#48](https://github.com/BroteaConnect/inmobiliaria-crm/pull/48), docs
> [#49](https://github.com/BroteaConnect/inmobiliaria-crm/pull/49)); an owner per
> lead — the chassis assigns web leads to the on-duty agent (requirements-api
> [#10](https://github.com/BroteaConnect/brotea-requirements-api/pull/10),
> `settings.agentes.guardia`); the matcher (landing
> [#43](https://github.com/BroteaConnect/inmobiliaria/pull/43)); an unknown
> sender becomes a lead with a consent request (platform
> [#113](https://github.com/BroteaConnect/brotea-platform/pull/113)); voice notes
> through Groq behind `GROQ_API_KEY` (platform
> [#116](https://github.com/BroteaConnect/brotea-platform/pull/116)). Gate
> evidence on 2026-09-23: `E4: 8/9 assertions` — G1 visit `3y1232j6qwazdjj`
> booked from the console as the agent contact, agenda `0 visit(s) today`;
> G2 `2 candidate(s)` for a Madrid listing (12 scored); G3 lead
> `2e42eklbqjkrlap` with `origen = whatsapp` and its consent request; G5 one
> active agent contact and web lead `fi2luedavpyxawj` assigned by rule
> `agentes.guardia`; G4 **not runnable** by name (`GROQ_API_KEY` missing from
> the service env — the code and tests are on main). Regression: E0 11/11,
> E2 6/6, E3 8/8. **Open:** G1's `visita.confirmacion` — Twilio refuses
> free-form text outside the lead's own 24-hour window (63016), so a
> confirmation can only be rehearsed after the owner writes to the sender
> (asked in topic 331); every proactive message the plan lists (confirmations
> to cold leads, "new lead in five minutes" to the agent, briefings,
> close-outs, the matcher's "sí") needs E5's Content templates — until then
> the deliverable proactive channel is Telegram. Gap noted: the service env
> carries no `TELEGRAM_BOT_TOKEN`, so the agent's own Telegram notices fail
> in production (incident recorded, alerts topic told); the historical leads
> name Dubai buildings, not a municipio, so the matcher stays nearly silent
> until the importer maps them; the `users` rule now lists colleagues'
> names to every signed-in operator (by design).

### E5 — The message repository, deliveries 1 and 2

**Why:** the Repertorio. Delivery 1 is individual sends with real tracking;
delivery 2 is campaigns.

**Done when (delivery 1):**
- The 30 templates exist as `plantillas` rows in draft, bilingual, with
  declared variables; Ajustes → Plantillas edits and versions them.
- The chassis exposes `/send-whatsapp` (free text inside 24 h, Content SID
  outside) and `/twilio-status` (signed callbacks); `/send-email` and
  `/brevo-webhook` write `envios`.
- A WhatsApp template can be submitted to Twilio Content and its approval
  state read back into the row.
- "Enviar plantilla" on the lead card and `send_template` in the bot send
  through the chassis; the activity and the `envios` row reach `entregado`.
- BAJA/STOP in WhatsApp or the email footer switches consent off and
  confirms in one line.

**Done when (delivery 2):**
- `campanas` with saved segments, batch runner (`jobs/campanas.mjs`) that
  respects cadence and hours, pause/resume.
- The consent campaign (CU-15) has run against the imported leads, in
  batches of 30 per day, and answers switch consent on with text and date.
- A lead's reply is linked to its campaign and the responsible agent is
  told; visit triggers and the acknowledgement template fire on their events.
- A campaign report reaches the manager on WhatsApp and the team on Telegram.
- `e5.mjs` proves: one real send to the test lead reached `entregado` on
  both channels; a BAJA from the test lead flipped consent; a campaign of
  one recipient completed with its report.

### E6 — Waves 2 and 3

**Why:** what only makes sense once the first waves have a month of data.

**Done when, each as its own `features` row:**
- Draft writer: three drafts a week proposed bilingual, published on "sí".
- Weekly reactivation of dormant leads with the matcher's stock.
- Monthly owner report (`propietario.informe`), agent-approved.
- "Nobody answered in two hours" alert.
- Poster with QR and `origen = cartel` attribution.
- Friday business summary to the manager.
- Feature progress returns to the chat that asked (T15 F3).
- `e6.mjs`: each has produced at least one real row or message.

> **Progress 2026-09-24 (E6 opened early, E5 still open at 20/22):** the
> owner chose to start E6 before E5 closes; E5's G4 and G9 wait only on
> people (the jobs' `OUTBOUND_SECRET`, `negocio.razonSocial`, Meta's approval
> of the Content templates, `TELEGRAM_BOT_TOKEN` and `GROQ_API_KEY` in the
> service env, the owner's yes and the second sender for CU-15). The gate came
> first: [#129](https://github.com/BroteaConnect/brotea-platform/pull/129)
> (baseline `E6: 1/16`, only G0), refined in
> [#131](https://github.com/BroteaConnect/brotea-platform/pull/131). Then,
> each its own row and PR: the poster with a QR and `origen = cartel`
> (landing [#49](https://github.com/BroteaConnect/inmobiliaria/pull/49));
> feature progress returns to the WhatsApp chat that asked, T15 F3
> (platform [#130](https://github.com/BroteaConnect/brotea-platform/pull/130),
> `brotea-whatsapp` restarted); four jobs — the two-hour unanswered alert,
> the Friday business summary, the Monday reactivation proposal and the
> monthly owner-report drafts, all to the team's topic and none to a lead or
> an owner (landing [#50](https://github.com/BroteaConnect/inmobiliaria/pull/50),
> docs [#51](https://github.com/BroteaConnect/inmobiliaria/pull/51)). Gate
> evidence on 2026-09-24: `E6: 8/16` — G2 green on the deployed site (poster
> 200 in es/en with a 379-module QR; lead `964ydl9rso1fbfb`, a labelled
> rehearsal submitted headless through the QR URL, has `origen = cartel`);
> the three job rehearsals green from origin/main (`unanswered: 0`,
> `weekly-summary: 0 new lead(s)`, `reactivation: 42 dormant lead(s)`).
> **Waiting on the calendar, not on code:** the first real Friday summary
> (2026-09-25 18:00), reactivation proposal (2026-09-28 10:00), owner-report
> drafts (2026-10-01), and the first real unanswered alert; G4 waits for the
> first feature a contact asks for on WhatsApp. **Blocked:** reactivation
> sends (decision 3), owner-report sends (incident 2371 and Meta), the draft
> writer (a Content template and a model credential for the jobs).
> Regression: E0 11/11, E1 22/23 (G2 skipped by `--no-apply`), E2 6/6,
> E3 14/14, E4 8/9 (known G1 confirmation; G4 not runnable), E5 18/21 (G4
> and G9 as before; G5 now reads a later email, `gmmwexazxxic7ts` from
> 21:56, that is still `enviado` with no delivery webhook). Gap noted: the
> older `agenda` and `matcher` messages print the on-duty agent's login email
> as their name; the new jobs strip it (`safeName`).

> **Progress 2026-09-26 (feature 106, "continue with the pending tasks"):**
> a sweep: verify first, then fix only what was red for a code reason. This
> gate output replaces both earlier E5 counts, 20/22 and 18/21: **`E5:
> 17/26`**, **`E6: 9/16`**, both run against merged main before the fixes below.
> - **Meta approved the E4 templates.** Twilio reports `visita.confirmacion`,
>   `lead.nuevo`, `visita.briefing`, `visita.cierre` and `propiedad.encaja` as
>   `approved`, but their rows still said `pending`, which is the 5 G7 reds.
>   `/content/sync` had no caller, and `content.synced` had never been
>   written. Fix: the chassis now reads the states back itself, 30 s after
>   boot and hourly (`CONTENT_SYNC_MINUTES`), in chassis
>   [#16](https://github.com/BroteaConnect/brotea-requirements-api/pull/16).
>   G7 turns green once the chassis is redeployed. This also lifts "Meta's
>   approval" off E5 G4 and G8 and off E4 G1: they now wait on a real send
>   inside the flow, not on Meta.
> - **E5 G5, verdict "never called".** Brevo's webhook works and its ids
>   match: the 2026-09-23 15:00 `delivered` event moved `aq6mpfz1f7t8zcu` to
>   `entregado`. For `gmmwexazxxic7ts` (21:56) Brevo never called back at all.
>   There is no chassis fix to make. It needs a person to look at Brevo's
>   transactional logs; the stored `BREVO_API_KEY` is dead.
> - **E5 G11:** the landing served `814560f` while main was at `7699ae7` (the
>   jobs-only #52 had never shipped). Landing
>   [#53](https://github.com/BroteaConnect/inmobiliaria/pull/53) fixes the
>   stale `PUBLIC_OUTBOUND_SECRET` wording in `docs/architecture.md`, and its
>   ship redeploys the landing.
> - **The CRM bundle holds no secret.** `origin/main:src/crm/api.ts` no longer
>   reads `PUBLIC_OUTBOUND_SECRET`. The served bundle (3 chunks, 514 KB) holds
>   neither `OUTBOUND_SECRET` nor a `secret=` query.
> - **E6 G3 ✔:** the first real Friday summary (week 2026-W39) went out on
>   2026-09-25 at 16:05 UTC. **G4 is still red.** Feature 106 came in on
>   Telegram, not WhatsApp, so it cannot turn G4 green on its own.
> - **Unchanged and not code:** E5 G4 (a real WhatsApp send to a test lead),
>   G9/G10 (the jobs' secret, incident 2371; the owner's yes; the second
>   sender), E6 G1, G5, G6 and G7 as in the 2026-09-24 block. Feature 105
>   owns the draft writer.

---

## Team

| Agent | Role | Writes code |
|---|---|---|
| `estate-orchestrator` | owns this plan; baseline → dispatch → verify → close | no |
| `estate-verifier` | runs the gates against merged main and the deployed apps | no |
| `crm-ux` | the CRM's interface, under the design skills and the chassis adapter | CRM |
| `landing-refactor` | the public site | landing |
| `messaging-adapter` | Twilio Content, Messages API, Brevo: request shapes, callbacks, errors | chassis, `whatsapp/` |
| `analyst` · `implementer` · `reviewer` · `documenter` | per feature, as everywhere in the factory | yes |

## Closing a phase

Append `> **Progress YYYY-MM-DD:** E<n> ✔ — …` with PR links and the decisive
gate output; `documenter` on the repo that changed; an `events` row
`estate.phase_completed`; a Spanish note to the project topic (331) saying
what the manager can now do from the phone, in two lines; the team topic (17)
gets the phase close. Event first, Telegram last.
