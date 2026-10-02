# Chassis v2 — idea refinement (step 1 of 5)

Date: 2026-10-01. Input: `00-idea.md`. Feeds: step 2 (use cases).
Grounding: this repository (CLAUDE.md, README.md, docs/platform.md,
docs/factory-contract.md, orchestrator/README.md,
factory-templates/_chassis/chassis.json, schema.sql) and the audit of
2026-09-24 (`informe/01..04`, `audit.json`; audit ids are quoted as
`<scope>-<id>`). Everything not backed by a file reference is marked
**assumption**. This pipeline is headless: the questions of the role card are
answered here, not asked.

## 1. Project summary

`brotea-core` replaces the chassis that today coordinates by convention (six
loops, 23 vendored skills, prose contracts, 54 event types declared in nine code
files) with a small executable kernel of five parts: an append-only **ledger**
with a typed event registry and one `emit()`, one **runner** over `plans/*.json`
whose gates decide what "done" is, a **capability** layer that spawns every step
with only the credentials it declares, a **manifest** v3 that is the whole truth
about a project and is proved by `brotea doctor`, and a **judge** that records
typed judgments in shadow before any of them acts. The thesis of the factory
(lifecycle over generation: provenance, fleet migration by PR, autonomous
CI-gated merge) is unchanged; only its form changes, under one success
criterion: *anything that happens can be explained from the ledger, and anything
the chassis asserts can be checked by a gate* (00-idea.md, "The one success
criterion").

## 2. Key objectives

- **O1 Ledger as the only write API.** Every write of chassis state goes through
  `emit()` with a registered type, required payload keys, `subject` and
  `caused_by`, PII screening, and append-only enforced in Postgres. Reducers
  (stuck features, merged-not-deployed, blocked jobs, decision debt, timeline)
  are pure functions over rows with real fixtures. Closes decisions-g1, g3, g18,
  g19, g20, a4, a5.
- **O2 One runner, gates as verdicts.** Orchestrator, coordinator, estate and
  social orchestrators, run-jobs and the pipeline skills collapse onto one loop
  (baseline → next runnable step → project lease → run → gate → emit). Gates
  report `PASS | FAIL | NOTE | BLOCKED` with evidence; exit 0 is never "done".
  Closes orchestrator-g01/g02/g03, agents-g01, deploy-g03/g04, the double gate
  grammar (informe/03 §0).
- **O3 Least privilege by declaration.** Steps declare capabilities; the runner
  spawns with only those; deny rules and the Bash guard are generated from one
  credential definition. Closes r2-1-g01..g06, g21, g22; r2-2-g01, g04, g10.
- **O4 Manifest v3 and project isolation.** `brotea.json` v3 holds stack, bricks
  with file hashes, wires, services, jobs, front-door tools, licence,
  visibility, data controller; `brotea doctor` proves lockfile ⇔ tree; project
  code (jobs, hooks, npm scripts) never runs inside the chassis process; the
  project's CI gate is materialised by the chassis and protected by a GitHub
  ruleset. Closes composer-f07/u03, r2-2-g01/g03/g06/g07, r2-3-g02, r2-4-g01.
- **O5 Judgment as data, with floors.** TypeSafe Jev behind a versioned question
  catalog and swappable adapters; every judgment an event; shadow first;
  promotion only with calibration evidence; no judgment ever merges, deploys,
  flips consent or runs in CI (informe/02 §4, §7).
- **O6 Everything else is data.** New stack, brick, plan, question or capability
  is a JSON file plus its validator; the engine never grows (00-idea.md "Hard
  constraints"; composer-g14 is the violation to remove).
- **O7 Zero regression on a live factory.** Every step is its own PR with its
  own gate; the estate and social plans are the differential proof of the
  runner (same-day identical verdicts, informe/03 "Gate A").

## 3. Question framework, answered from the evidence

### 3.1 Business understanding

**What problem does this solve?** The chassis asserts things it cannot prove and
records things it cannot explain. Concretely: "done" is exit 0 of a headless
`claude -p` with a 500-char tail (orchestrator/src/index.js:157-176, :223;
agents-g01); the ship step can never produce `status='deployed'`
(orchestrator-g01) and no script emits `deployment.failed` (deploy-g03); the
events table is simultaneously journal and control plane for six mechanisms
with no uniqueness or atomicity (decisions-a4) and no registry (decisions-g1);
the one hard gate, green CI, is a file inside the public repo the PR edits
(r2-2-g03); the agent's environment holds every platform credential and
`printenv` passes the guard (r2-1-g02). The 2026-09-06 three-hour crash loop of
pb-inmobiliaria came from exactly the missing project lease
(docs/platform.md:153-156; orchestrator-g03). The audit found 1,565 findings
across 16 subsystems (00-idea.md header; `audit.json` stats: 997 kept after
merge) and the pattern behind most of them is the same: coordination by
convention.

**Who are the primary users and beneficiaries?**
1. The headless agent and its subagents (analyst, implementer, reviewer,
   documenter, the build-out teams in docs/factory-contract.md "Teams"): they
   get typed inputs and outputs instead of Markdown to parse (agents-g09, g10).
2. The owner and team on Telegram "Brotea Agent Lab" (docs/platform.md:14-21),
   who watch, retry (`/retry`), and decide with buttons; in v2 they also decide
   `decisions` rows (informe/01).
3. Project managers on WhatsApp (whatsapp/, docs/platform.md:129-133) whose
   front-door tools become manifest data (00-idea.md part 4).
4. The twelve project repos and their visitors, who gain licence, legal pages,
   security headers and a CI gate that cannot be edited away (r2-4, r2-5,
   r2-2-g03).
5. **Assumption:** a future second factory host (docs/factory-contract.md
   "Instantiation") is a beneficiary but not a user: the idea records
   "a second host before one exists" as a rejection.

**What business outcomes are expected?** Fewer incidents of the "looks green,
is broken" class (deploy-g02, orchestrator-g01, agents-g01); every incident
reconstructible from rows; the credential blast radius reduced from "the host"
to "the step"; reuse measurable and rising (`cross_repo_clones` from 48 to the
budget of 39 today, docs/quality-metrics.md:85-92, quality/budgets.json:7-9, and
to 24 after the `contact-form` extraction, 00-idea.md step 7); and a factory
whose next capability is a data file, not a new loop.

### 3.2 System context

**Which existing systems does it integrate with?** All of them are already in
the tree or the chassis contract; v2 changes how they are reached, not which.
Postgres control plane (`DATABASE_URL`, CLAUDE.md "Database"; moves from
Supabase to the host, 00-idea.md "Technology direction"); GitHub via `gh`
(`scripts/lib/ship-pr.mjs`, orchestrator polling); Coolify 4.1.2 API + Traefik
(chassis.json `deploy_plane`); one PocketBase per app
(`scripts/pocketbase-provision.mjs`, `~/.config/brotea/pb-<slug>.env`); Supabase
Auth as identity plane (docs/auth-architecture.md, `scripts/supabase-config.mjs`);
Telegram via grammY (`bot/`, `scripts/notify-telegram.sh`); WhatsApp via Twilio
(`whatsapp/`, webhook 127.0.0.1:8790); Brevo SMTP relay (docs/platform.md:137-141);
Umami, GlitchTip, Uptime Kuma (chassis.json `services`); requirements-api
(own repo, chassis.json); TypeSafe Jev `/v1/systemone` behind an adapter
(informe/02 §1); restic to an S3-compatible bucket (new; chassis.json
`conventions.backups` says "off-site pending").

**Primary technical constraints** (00-idea.md "Hard constraints", each verified):
- CI green on the exact head SHA is the only merge/deploy gate; the agent never
  writes `approvals` (CLAUDE.md "Hard rules"; schema.sql:75-89 is the human-only
  table; agents-x03 shows today's gate reads "latest run on main", not the SHA).
- The working tree is production for bot/, orchestrator/ and whatsapp/
  (README.md:29-46; docs/platform.md:184-186): no change may break a running
  service; restarts are explicit.
- Node 22 ESM, zero dependencies in the kernel; the orchestrator today depends on
  `bullmq` and `pg` only (orchestrator/package.json).
- English everywhere except Telegram messages, app copy and production
  identifiers (CLAUDE.md "Language"); `scripts/lang-sweep.mjs --check` is the gate.
- Never read `.env*`/`secrets/`, never print a credential, never put one in an
  event (CLAUDE.md; r2-1-g11 shows job tails reach events unredacted today).
- Platform CI has no external dependencies and no database
  (.github/workflows/ci.yml; informe/01 §0): kernel tests must run on fixtures.
- Max 3 retries on the same failure, then stop and notify (CLAUDE.md;
  orchestrator/src/index.js:76).

**Regulatory and compliance requirements.** Nothing in the tree names a
regulation. What the evidence requires regardless: a data controller identity
per project (manifest v3 field; r2-4-g14 "no copyright holder identity";
r2-5-g-landing-form-no-consent), consent recorded per contact
(bricks-uc-consent; `lead.consent_requested` already emitted by whatsapp/),
privacy and legal pages (r2-5-g-no-legal-pages; the WhatsApp consent request
links to `/privacidad`, which nothing ships), a licence in every generated
public repo (r2-4-g01) and a licence record for the vendored PP Neue Machina
fonts (r2-4-g03/g04). **Assumption:** the team and its clients are in Spain
(Europe/Madrid in chassis.json `scheduled_jobs`, Spanish copy), so GDPR-shaped
obligations apply to the leads the estate and landing forms collect; step 2
should treat "data controller", "consent" and "deletion request" as first-class
use cases, not as compliance decoration.

### 3.3 Success criteria

**How is success measured?** By the ledger and by gates only (section 6). The
single criterion of the idea becomes two invariants: (a) every state transition
of projects, features, jobs, deployments and decisions has a ledger row with
`subject` and `caused_by`; (b) every plan phase marked complete has a
`gate.evaluated` row with FAIL = 0 and BLOCKED named (informe/03 I19).

**Must-have vs nice-to-have.** Must-have is the "Floor" plus steps 1–6 of the
order of work (00-idea.md): credential envelope and guard fixes, scrubbed
per-step environment, fail-closed Dockerfiles and template lockfiles, LICENSE in
every template, the ship contract fixed, stuck-state sweeper, scanner heartbeat;
then ledger, runner with differential proof, decisions, capabilities, manifest
v3 with doctor and rulesets, judge in shadow. Nice-to-have inside scope: step 7
(composer `remove`/`plan`, typed ports, contract test, canary matrix, first
extraction). Explicitly out: the thirteen non-goals of 00-idea.md, each to be
born as a `rejection` decision row so an analyst does not re-propose it
(informe/01 `decision_kind`).

**Performance expectations.** Unchanged envelopes, now measured: scan tick 15 s
(orchestrator/src/index.js:10); job timeout 30 min (orchestrator/README.md); gate
runs must finish inside the platform job window (hourly cron :05,
docs/platform.md:198-200); deploys ~22 s with multi-stage images
(docs/platform.md:157-160); the judge call carries a timeout and degrades to
today's rule on outage (informe/02 §1.1 `--timeout`, §4 "Degradation").
**Assumption:** the Postgres queue with `FOR UPDATE SKIP LOCKED` must sustain the
current load trivially (one worker, concurrency 1, a handful of jobs per day);
throughput is not a design driver, atomicity is.

### 3.4 Risk assessment

**Key technical risks.** Breaking a live service while replacing its loop
(README.md:29-46); a reducer or registry that disagrees with the 54 existing
event shapes (decisions-g3, a1); the differential proof of the runner failing
on NOTE lines that today are invisible to verdicts (informe/03 §0 "NOTE lines
are invisible"); the Claude Agent SDK changing the failure surface the
`waitFor()` regex pins today (orchestrator-g20, r2-3-g05); Postgres migration
from Supabase to the host with the `events` table as control plane for six
mechanisms (decisions-a4). Section 5 scores each.

**Dependencies on external systems and teams.** GitHub rulesets (an org setting
outside the repo, r2-2-g03 "unverified"); Coolify API behaviour at a fixed
version (deploy-x06, r2-3-x06); Supabase Auth Pro-plan controls that `--check`
can only report (r2-0-g14); TypeSafe Jev availability and its Spanish coverage
(informe/02 §4: "not verified here"); an object-storage bucket for restic that
does not exist yet (chassis.json `backups`). One team, one host: no
cross-team dependency, but the owner's yes is needed for the decisions that
flip consent or widen judged actions (informe/02 §3 S8).

**Critical security considerations.** Credential envelope: the child inherits
`process.env` with every platform token (orchestrator/src/index.js:157-161;
r2-1-g02) and the deny list misses `~/.config/brotea` (r2-1-g03); allowlist is
unbounded through `Bash(node:*)`/`Bash(npm:*)` (.claude/settings.json;
r2-1-g04); the guard fails open without `jq` (r2-1-x01, r2-3-g11); any code on
the host can merge and push with the factory's GitHub identity (r2-2-g06); a
merged `jobs/*.mjs` or lockfile runs or targets inside the chassis with
superuser PocketBase (r2-2-g01, g07, x01); identity-plane operations write no
events and break-glass passwords never expire (r2-0-g01..g04); backups tar every
credential beside the data on the same host (deploy-g15, r2-2-g13). These are
the Floor of the order of work and precede the ledger on purpose.

## 4. System context diagram

```mermaid
C4Context
  title Brotea chassis v2 — system context (C4 level 1)

  Person(owner, "Owner / team", "Watches, retries and decides on Telegram (Spanish)")
  Person(pm, "Project manager", "Talks to a project's agent on WhatsApp")
  Person(visitor, "App visitor / lead", "Uses a generated app; submits forms")

  System_Boundary(core, "brotea-core (kernel, Node 22 ESM, zero deps)") {
    System(ledger, "Ledger", "events: registry, emit(), append-only, reducers")
    System(runner, "Runner", "plans/*.json, leases, gates PASS|FAIL|NOTE|BLOCKED, PG queue")
    System(caps, "Capabilities", "declared per step; scrubbed env; generated deny rules")
    System(manifest, "Manifest v3 + doctor", "brotea.json: stack, bricks+hashes, wires, services, jobs, tools, licence")
    System(judge, "Judge", "question catalog, adapters, shadow -> act, floors")
  }

  System_Ext(pg, "Platform Postgres (host)", "control plane + job queue (FOR UPDATE SKIP LOCKED)")
  System_Ext(sdk, "Claude Agent SDK", "agent steps with typed JSON in/out")
  System_Ext(github, "GitHub", "project repos, PRs, CI checks, rulesets")
  System_Ext(coolify, "Coolify + Traefik", "builds and runs every app from Dockerfiles")
  System_Ext(pb, "PocketBase per app", "app data, hooks, superuser per instance")
  System_Ext(supa, "Supabase Auth", "identity plane only")
  System_Ext(jev, "TypeSafe Jev", "/v1/systemone typed judgments")
  System_Ext(tg, "Telegram (grammY)", "topics, buttons -> fixed argv")
  System_Ext(twilio, "Twilio", "WhatsApp webhook")
  System_Ext(brevo, "Brevo", "SMTP relay")
  System_Ext(obs, "Observability trio", "Umami, GlitchTip, Uptime Kuma")
  System_Ext(s3, "S3-compatible bucket", "restic backups (new)")

  Rel(owner, tg, "reads, presses buttons")
  Rel(pm, twilio, "WhatsApp messages")
  Rel(visitor, coolify, "HTTPS to the app")
  Rel(tg, runner, "commands as events")
  Rel(twilio, runner, "front-door turns via manifest tools")
  Rel(runner, ledger, "emit() every step, gate and judgment")
  Rel(ledger, pg, "append-only rows")
  Rel(runner, pg, "claims jobs, holds leases")
  Rel(runner, caps, "requests capabilities per step")
  Rel(caps, sdk, "spawns agent steps with only declared secrets")
  Rel(caps, github, "github.pr(repo): PR, checks on head SHA, merge")
  Rel(caps, coolify, "coolify.deploy(slug)")
  Rel(caps, pb, "pb(slug).superuser, out of process")
  Rel(caps, supa, "identity ops, each one an event")
  Rel(caps, tg, "telegram.notify(topic)")
  Rel(caps, brevo, "transactional mail")
  Rel(manifest, github, "materialises CI gate; ruleset protects it")
  Rel(manifest, coolify, "services, env, Dockerfile from lockfile")
  Rel(judge, jev, "typed questions, versioned")
  Rel(judge, ledger, "judgment.made")
  Rel(obs, tg, "alerts to topic 19")
  Rel(coolify, github, "auto-deploy on push to main")
  Rel(runner, s3, "backup + restore drill")
```

Boundary notes for step 2: project code (jobs, hooks, npm scripts) runs only in
a child process spawned by the capability layer, never inside `brotea-core`
(00-idea.md part 4; r2-2-g01/g04). Humans never write the ledger directly: a
button press becomes an `actor='human'` event with `users.id` (informe/01 §0),
which is the only path for `decisions`.

## 5. Risk and constraints matrix

| # | Risk or constraint | Likelihood | Impact | Mitigation (owner step) |
|---|---|---|---|---|
| R1 | Replacing a loop breaks a live systemd service (tree is production, README.md:29-46) | High | High | Runner lands beside the old loops; estate and social plans run both paths the same day and must match (informe/03 Gate A); cut-over is its own PR with restart recorded as an event (step 2, 4) |
| R2 | Event registry rejects shapes already written by nine emitters (decisions-g1, g3, a1) | High | Medium | Registry is backfilled from the 54 observed types with fixtures from real rows; `emit()` starts in `warn` mode per type, `strict` per type by PR (step 1) |
| R3 | Differential proof fails on NOTE lines and project constants baked into gates (informe/03 §0, scripts/estate-gates/lib.mjs:22-27) | Medium | Medium | NOTE is a fourth level that never counts as PASS; constants move to `plans/*.json` targets; verdict diff is per assertion id (step 2) |
| R4 | Postgres move from Supabase to host loses rows or breaks the six mechanisms that read `events` as state (decisions-a4) | Medium | High | pg_dump/restore with row-count and max(id) gate; a read-only cut-over window; reducers tested on the dump before switch (step 0/1) |
| R5 | Redis → Postgres queue changes dedup and retry semantics (orchestrator/README.md jobId dedup, 3 attempts) | Medium | Medium | Job grammar and block ledger ported as pure modules (orchestrator-r01, r03) with the existing `wait-for.test.mjs` pattern; `job.*` payloads gain `project_id`, `feature_id` (orchestrator-i15) |
| R6 | Claude Agent SDK changes failure classification and limits (r2-3-g05, orchestrator-g20) | Medium | Medium | SDK version pinned in the manifest of the factory; failure class becomes a typed judgment in shadow against `waitFor()` (informe/02 S1); adapter boundary keeps `claude -p` as fallback |
| R7 | Credential scrubbing breaks a step that silently relied on an inherited token (r2-1-g21: analyze gets the deploy token today) | High | Low | Capability declarations are derived first from what each skill actually calls (grep of scripts per skill); a missing capability is `BLOCKED` with the name, never a silent skip (00-idea.md "A gate that cannot run is reported") |
| R8 | GitHub rulesets are an org setting the repo cannot test (r2-2-g03) | Medium | High | `brotea doctor` reads the ruleset through the API and reports absence as a FAIL; required check name pinned to the materialised workflow; merge reads checks of the head SHA (agents-x03) |
| R9 | Judge promoted on thin evidence or used where a floor forbids (informe/02 §7) | Low | High | Shadow by default; promotion only in a PR quoting the calibration row (n ≥ 50, precision ≥ 0.9); hard floors enforced in `route()`, tested; outage degrades to today's rule |
| R10 | Jev's Spanish coverage unverified (informe/02 §4) | Medium | Low | WhatsApp and lead questions stay shadow until the four-week agreement table exists; regex floors (`isOptOut`, `isConsentYes`) keep running first |
| R11 | Manifest v3 hashes flag every hand-edited seed as drift (composer-g05, bricks-dp-differs-classification) | High | Low | Doctor distinguishes owned files (hash must match) from seeds (owner recorded, drift is NOTE); migration fixtures from the twelve clones before the gate goes strict |
| R12 | Project isolation (child process, no docker socket) breaks jobs that today use `ctx.pb` superuser delete (r2-2-g12) | Medium | Medium | Manifest `jobs` declare their collections and verbs; the capability grants that scope; the first consumer (inmobiliaria agenda/resumen) is the differential fixture |
| R13 | Decisions backfill mislabels prose as accepted (decisions-g7) | Medium | Low | Backfill rows carry `source` file:line and status from markers only; Jev suggests, humans and gates write status (informe/01 "Jev only suggests") |
| R14 | Off-site backups need a bucket and credentials that do not exist (chassis.json `backups`) | High | Medium | Bucket provisioning is a Floor task with a restore drill gate; until then the local backup event is reported as a NOTE-level gap, not hidden |
| R15 | English-only rule vs Spanish identifiers in production (`visitas`, `plantillas`, event names in decisions-g2) | Certain | Low | Registry allows legacy types with an `alias_of`; renames are their own PR; `lang-sweep --check` exempts registered legacy names |
| C1 | CI green on the exact head SHA is the only gate; `approvals` is human-only | Constraint | — | Runner's merge step reads checks for the SHA; `approvals` is dropped from the write path and guarded at the DB role (r2-1-x05) |
| C2 | Kernel has zero dependencies; tests run with no DB in CI | Constraint | — | Reducers and registry are pure modules with fixture rows; `pg` stays in plumbing |
| C3 | Telegram copy Spanish; everything else English; production identifiers stay | Constraint | — | `lang-sweep --check` in CI; notify payloads exempt |
| C4 | No agent framework, no MCP internally, no second stack before brick contract v2, no TypeScript in scripts/ | Constraint | — | Each recorded as a `rejection` decision row (docs/build-queue.md:254-256 already rejects MCP) |

## 6. Success metrics

All are computable from the ledger or from a named gate; none from prose.

| # | Metric | Source (event or gate) | Baseline today | Target |
|---|---|---|---|---|
| M1 | Share of chassis writes that go through `emit()` with a registered type | `events` rows whose `event_type` is in the registry and have `subject` + `caused_by`; gate `node scripts/gates/run.mjs plans/core.json --only ledger` | 0 % (no registry, decisions-g1) | 100 % of new rows after step 1; legacy rows aliased |
| M2 | Unregistered or unscreened event rows | reducer `ledger.audit` (nightly) emitting `ledger.audited {unregistered, pii_hits}` | unknown; job tails unredacted (r2-1-g11) | 0 unregistered, 0 PII hits for 4 consecutive weeks |
| M3 | Append-only enforced | gate: an UPDATE/DELETE on `events` under the runtime role must fail | comment only (decisions-g19) | FAIL on the provocation = PASS of the gate |
| M4 | Differential proof of the runner | `gate.evaluated` for `plans/estate.json` and `plans/social.json` vs legacy `e*.mjs` / `f0.mjs` verdicts the same day | n/a | 100 % identical per-assertion verdicts before any legacy script is deleted (informe/03 Gate A) |
| M5 | Plan gate honesty | reducer over `plan.phase_completed` and `gate.evaluated`: FAIL = 0, BLOCKED named (I19) | prose completions (decisions-g16) | 0 phases completed with FAIL > 0 or unnamed BLOCKED |
| M6 | Stuck features | reducer `features.stuck` (status age > SLA per status) emitting `feature.stuck` | not measured (orchestrator-g02, agents-g02) | alert within one scan tick of SLA; 0 features > 24 h in `analyzing`/`implementing` without an alert |
| M7 | Merged but not deployed | reducer joining `feature.pr_merged` with `deploy.stamped`/`deployment.succeeded` | weekly metric only (deploy-g21) | detection ≤ 1 h; 0 open cases older than 24 h |
| M8 | Ship contract correctness | `deployment.succeeded`/`deployment.failed` emitted by the deploy step, `features.status='deployed'` written by one owner | never `deployed`, no `deployment.failed` (orchestrator-g01, deploy-g03) | every merged feature ends `deployed` or has a `deployment.failed` with evidence |
| M9 | Project lease violations | `lease.denied` events; gate: two concurrent provision runs on one slug, one must be denied | none; 3 h crash loop 2026-09-06 | 0 overlapping `job.started` per project; the provocation gate PASSes |
| M10 | Credential exposure surface | gate `capabilities.audit`: per step, env keys present ⊆ declared capabilities; guard provocations (`printenv`, `node -e process.env`, `git -C`, `psql -f`) blocked | all tokens inherited (r2-1-g02), 4 bypass shapes confirmed | 0 undeclared keys in any step's env; all provocation cases blocked; `guard.blocked` events exist (r2-1-g14) |
| M11 | Identity-plane audit | every grant/revoke/break-glass emits `identity.*` with actor | 0 events (r2-0-g01) | 100 % of operations; break-glass doors expire (`identity.breakglass_closed` within TTL) |
| M12 | Manifest ⇔ tree | `brotea doctor` nightly emitting `project.doctored {findings}` | no doctor (composer-u03) | 0 FAIL findings fleet-wide; drift only as NOTE on seeds |
| M13 | CI gate protection | doctor check: ruleset present, required check pinned, merge reads head-SHA checks | none (r2-2-g03, agents-x03) | 12/12 repos PASS |
| M14 | Supply chain floor | gate: every template ships `package-lock.json`, Dockerfiles use `npm ci` only, base image by digest, LICENSE present | 0/3 lockfiles, `npm ci \|\| npm install` (r2-3-g01/g02/g03), no LICENSE (r2-4-g01) | 3/3 templates PASS; 12/12 repos carry LICENSE |
| M15 | Judgment calibration | `judgment.made` joined with outcomes; weekly `judgment.calibrated {question, n, precision, agreement}` | none | each promoted question: n ≥ 50, precision ≥ 0.9, agreement with floor ≥ 0.95; 0 judgments in merge/deploy/consent/CI paths (gate over `caused_by`) |
| M16 | Decision debt | `decision_debt` metric from `decisions` rows (age, overdue review, missing gate, failing gate, drift) via measure-fleet | undefined; ~30 prose decisions (informe/01) | all backfilled with `source`; debt non-increasing week over week; non-goals present as `rejection` |
| M17 | Reuse | `cross_repo_clones` in `code_metrics` (`metrics.fleet_measured`) | 48 measured, budget 39 | ≤ 24 after `contact-form` (00-idea.md step 7); budget ratchets only down |
| M18 | Kernel size and purity | gate: kernel `package.json` has zero `dependencies`; pure-logic tests pass in CI without a DB | orchestrator has 2 deps | 0 deps in `brotea-core`; every reducer has a fixture test |
| M19 | Service continuity through the migration | `service.restarted` events and Kuma monitors (`uptime-kuma` alerts to topic 19) | not recorded | every restart is an event; 0 unplanned Kuma alerts attributable to a chassis PR |
| M20 | Backup and restore | `chassis.backup_completed {offsite: true}` and a quarterly `chassis.restore_drilled {ok}` | local only, no drill (deploy-g15) | off-site daily; drill PASS |

## 7. Hand-off to step 2

Step 2 (use cases) should derive its actors from section 3.1 and its boundaries
from section 4, and should cover at minimum: the full feature lifecycle on the
runner (intake → analyze → implement → review → merge on head SHA → deploy →
docs → `deployed`), the build-out plan lifecycle (phase, gate, BLOCKED, retry),
the human decision loop (propose → Telegram buttons → `decisions` row → gate
proves `verified`), the operator loop (stuck, blocked, retry, pause, lease),
the identity and credential operations as audited events, project isolation
(jobs and hooks out of process), doctor and fleet migration by PR, the judge in
shadow and its promotion, and the compliance surface (controller, consent,
licence, legal pages, deletion). Every use case should name the events it emits
and the gate that proves it, so that step 3 can prioritise by the metrics above
and step 4 can place each one in a kernel part.
