# Chassis v2 — system metamodel and feature baseline

Date: 2026-10-14. Input: 00–05 and the connector standard (07).
Status: **baseline**, adopted by the owner on 2026-10-14 as decision D-0000
(`docs/decisions/`); no code lands without quoting the requirement it
satisfies and shipping the gate that proves it. Method: systems-engineering
V, in the spirit of NPR 7123.1 — mission → stakeholders → concept of
operations → system hierarchy → metamodel → requirements with a verification
method each → verification plan → failure modes. Every requirement has an id, a "shall", a verification
method (T test, A analysis, I inspection, D demonstration), the gate that
proves it, a trace to the use cases (02), metrics (01) and audit ids, and a
"today" column (exists | partial | new).

## 0. Mission and success criterion

**Mission.** Turn an idea stated in chat into a deployed, observable,
reusable and verifiable product with no human gate except green CI, and keep
doing so for a fleet of products without the factory drifting.

**Success criterion (the one invariant everything else serves).** Anything
that happens in the factory can be explained by reading the ledger, and
anything the chassis asserts can be checked by a gate.

**Margins.** The factory is one operator (the owner) plus agents on one VPS
(D-0016). Every design choice below is sized for that envelope; a second
host, a second operator or a paying tenant is an explicit mode change
recorded as a new decision, not a free extension.

## 1. Stakeholders and what each shall be able to do

| Stakeholder | Shall be able to | Through |
|---|---|---|
| Owner / team | state an idea, see the queue, say yes/no to a decision and have it recorded, pause, cancel, replay, see cost | Telegram (S5) |
| Business manager (client) | operate their product by chat with confirm-first writes, get their reports, hand off to a human | WhatsApp front door (S5) |
| Visitor / end user | use a product that is legal, secure, indexable and in their language | Product plane (S6) |
| Factory operator | deploy, roll back, restore, rotate, quarantine, add a host, know what runs where | Delivery + Operations (S3, S4) |
| Brick / connector author | add a unit as data, prove it with a contract test, remove it, migrate it | Build plane (S2) |
| Headless agent | act only with granted capabilities, return typed results, have its claims verified | Control plane (S1) |
| Auditor / regulator / legal | reconstruct who did what, under which right, with which data, and verify it without trusting the operator | Ledger + attestations (S1) |
| Future factory host | instantiate the chassis from its manifest and pass the canary | Factory contract (S2/S4) |

## 2. Concept of operations — modes

| Mode | Entry | What runs | Exit |
|---|---|---|---|
| **Nominal** | ledger reachable, heartbeat < 60 s, no quarantine | full autonomy: intake → analyze → implement → review → merge on green → deploy → docs; jobs; judge in its declared modes | — |
| **Degraded** | a provider wall (limits, auth expiry), judge unavailable, a connector breaker open | runner defers the affected steps without spending attempts; judge falls back to today's rule; everything else nominal | provider resumes; breaker closes |
| **Safe** | `/pause` by the owner, `project.quarantined`, control-plane DB unreachable | no step starts; inbound channels answer "paused"; scheduled jobs skip and record; no deploy | `/resume` or DB back |
| **Maintenance** | a PR touching bot/, orchestrator/, whatsapp/, core/ merges | services restarted one at a time behind the lease; migrations applied with `db.sh -f` | heartbeat and chassis-check green |
| **Recovery** | restore drill or incident | restore from the off-site bucket into a scratch instance, prove row counts and a login, then promote | `recovery.verified` event |

Mode is itself a ledger fact (`factory.mode_changed`), so "what mode were we
in when X happened" is answerable.

## 3. System hierarchy (product breakdown)

```
Brotea factory
├─ S1 Control plane      core/ledger · core/runner · core/caps · core/decisions · core/judge
├─ S2 Build plane        composer · catalogs (templates, bricks, themes, locales, quality, plans, questions, connectors)
├─ S3 Delivery plane     project repos + CI gate · deploy · provisioning · connectors (adapters)
├─ S4 Operations plane   observability · backups/restore · scheduled jobs · host runbook · secret inventory
├─ S5 Human interfaces   Telegram bot · WhatsApp front door · docs/decisions mirror
└─ S6 Product plane      generated apps (stacks, bricks at runtime, PocketBase per app, identity plane)
```

## 4. Metamodel

### 4.1 Layers

| Layer | Holds | Example |
|---|---|---|
| M3 | the meta-metamodel: JSON Schema (draft 2020-12), closed objects | `additionalProperties: false` everywhere |
| M2 | the Brotea metamodel: the **kinds** below and their laws | this section |
| M1 | models: one file or row per instance of a kind | `plans/estate.json`, `feature-templates/auth/feature.json`, `connectors/coolify.json`, `questions/job.failure_class.json`, `projects/x/brotea.json` |
| M0 | runtime: what happened | rows in `events`, `jobs`, `decisions`, `deployments` |

M1 is data in git (reviewed by PR, versioned, refused on unknown keys); M0 is
data in Postgres (append-only facts and their reductions). Nothing at M1 is
code, and nothing at M0 is edited by hand.

### 4.2 Kinds

| Kind | Identity | Schema (M1) | Store (M0) | Versioned | Examples |
|---|---|---|---|---|---|
| **System** | name | `systems/<name>.json` | — | yes | factory, project `inmobiliaria`, chassis service `kuma`, external `coolify` |
| **Unit** (composable, versioned) | name@version | one schema per unit kind | lockfile entries | yes, bytes ⇒ version | template, brick, theme, locale catalog, quality gate, plan, question, connector |
| **Port** | kind:name | inside a Unit's schema | — | with its unit | `event:brotea:signedin`, `collection:leads`, `capability:coolify.deploy` |
| **Capability** | name(scope) | `capabilities.json` | grants per step in events | yes | `db.read`, `pb(slug).superuser`, `telegram.notify(topic)`, `chain.sign(contract)` |
| **Resource** | (system, type, key) | connector manifest | `resources` view over events | — | `umami/website:inmobiliaria`, `coolify/app:crm` |
| **Contract** | id | schema + invariant + gate | — | yes | C1 feature↔service, C2 lockfile, C3 factory, C4 connector, C5 plan, C6 question, C7 event |
| **Event** | id | `events/registry.json` entry | `events` | registry versioned | `deploy.stamped`, `decision.accepted` |
| **Plan / Phase / Step / Gate** | plan:phase:step | `plans/schema.json` | `jobs`, `gate.evaluated` | yes | `feature`, `estate`, `platform`, `reuse` |
| **Decision** | D-NNNN | `decisions` table + ADR mirror | `decisions` | — | D-0003 |
| **Judgment** | question@version + state digest | `questions/schema.json` | `judgment.made` | yes | `job.failure_class@1.0.0` |
| **Actor** | kind:id | `users`, service keys | every event's `actor` | — | `human:1`, `agent:implementer`, `service:orchestrator` |
| **Artifact** | kind:ref | — | referenced by events | immutable | commit sha, image digest, deployment uuid, ADR file, lockfile |
| **Invariant** | I-xx | `invariants/*.json` (predicate + evaluator + schedule) | `invariant.evaluated` | yes | I2 lockfile ⇔ tree |
| **Metric / Budget** | name | `quality/budgets.json` | `code_metrics` | budgets tighten only | `cross_repo_clones ≤ 24` |

### 4.3 Relations

```mermaid
classDiagram
  class System
  class Unit { name; version; files; schema }
  class Port { kind; name; direction }
  class Capability { name; scope; risk; reversible; cost }
  class Resource { type; key; desired; observed }
  class Contract { schema; invariant; gate }
  class Event { type; actor; subject; caused_by; hash }
  class Plan
  class Step { kind; needs; lease; caps; verify }
  class Gate { level; evidence }
  class Decision { status; gate; links }
  class Judgment { question; mode; outcome }
  class Actor
  class Artifact
  class Invariant
  class Metric

  Unit "1" --> "*" Port : provides / uses
  System "1" --> "*" Unit : installs (lockfile)
  Unit <|-- Connector
  Connector --> "*" Capability : exposes
  Connector --> "*" Resource : provisions
  Resource --> System : on external
  Resource --> System : for project
  Plan "1" --> "*" Step
  Step --> "*" Capability : requires
  Step --> "1" Gate : verified by
  Step ..> Judgment : may ask
  Gate --> Event : emits gate.evaluated
  Step --> Artifact : produces
  Event --> Event : caused_by
  Event --> Actor : by
  Decision --> Gate : proven by
  Decision --> Event : decision.*
  Judgment --> Event : judgment.made
  Invariant --> Gate : evaluated by
  Metric --> Event : derived from
  Contract --> Unit : binds
  Contract --> Gate : enforced by
```

### 4.4 Laws (meta-rules every kind obeys; each has an evaluator)

| Law | Statement | Evaluator |
|---|---|---|
| L1 Closed schemas | Every M1 object validates against a closed schema; an unknown key is a refusal, never ignored | catalog validators in CI (`brotea list --json`, `judge --validate`, `plans --validate`, `connectors --validate`) |
| L2 One ledger | Every write to the world is an Event through `emit()`; every Event has a registered type, an actor, a subject and (except intake roots) a cause | registry check in CI; nightly `ledger.verified` |
| L3 Declared action | Every action is a Step with declared Capabilities; the runner spawns it with only those | envelope test |
| L4 Verified claims | A Step, a Decision or an Invariant is done only when its Gate reports PASS; BLOCKED is reported by name, never silence; exit codes prove nothing | runner tests; differential proof |
| L5 Idempotent effects | Every external effect has an idempotency key and yields an Outcome `ok \| failed \| unknown`, and `unknown` is resolved later by an inbound or a poll, never assumed | connector contract test |
| L6 Shadow first | Every Judgment starts in shadow; `act` requires calibration evidence and a reversible action; no judgment merges, deploys, deletes or flips consent | judge validator + calibration job |
| L7 Data, not code | Adding a stack, brick, theme, plan, question, connector or capability is a file (M1) and, at most, a row (M0); `core/` does not grow | review rule + `core/` line budget in CI |
| L8 Tested purity | Logic is pure, tested with real fixtures; plumbing is thin and injected through ports | `node --test` glob; fixtures from real rows |
| L9 Names | Production identifiers stay; new identifiers are English; Telegram text is Spanish | lang-sweep |
| L10 Holes | What cannot be measured or run is NULL/BLOCKED with a reason, never 0/PASS | normalize.mjs rule; gate-report |

### 4.5 Lifecycle state machines

- **Unit version**: `draft → published (bytes ⇒ version bump) → installed@app → migrated | removed`; a bump that drops a path ships a migration.
- **Resource**: `desired → observed → (diff) → applied → verified → deprovisioned`; converge-and-read-back; drift audit nightly.
- **Step**: `queued → leased → running → gate:PASS | gate:FAIL (retry ≤ 3 same failure) | gate:BLOCKED | deferred (wall)`.
- **Decision**: `proposed → accepted | rejected | deferred → implemented → verified → superseded` (function-enforced, one event per transition).
- **Judgment mode**: `shadow → verify → act` (promotion only by PR with evidence; demotion by the calibration job).
- **Outcome**: `ok | failed | unknown → resolved(ok|failed)` by inbound webhook, poll or timeout policy.
- **Factory mode**: `nominal ⇄ degraded`, `* → safe`, `safe → nominal`, `nominal → maintenance → nominal`, `* → recovery → nominal`.

## 5. Feature baseline (requirements)

Verification: T test, A analysis, I inspection, D demonstration. "Today":
exists / partial / new.

### 5.1 S1 Control plane

| ID | The system shall… | V | Gate | Trace | Today |
|---|---|---|---|---|---|
| FR-LED-01 | accept ledger writes only through `emit()` validated against `events/registry.json`; unregistered type → `E_EVENT_UNREGISTERED`, missing key → `E_EVENT_SHAPE` | T | registry test; CI emitter check = 0 unregistered | UC-01, M1, decisions-g1 | new |
| FR-LED-02 | carry on every event `actor`, `subject_kind`, `subject_id`, `caused_by`, `run_id` | T | DB CHECK + fixture | UC-02, decisions-g20 | new |
| FR-LED-03 | enforce append-only at the database (no UPDATE/DELETE for runtime roles; trigger) | T | provocation test fails to update | M2, decisions-g19 | new |
| FR-LED-04 | hash-chain events (`prev_hash`, `hash`) and verify the chain nightly, emitting `ledger.verified` or `ledger.broken` | T, D | nightly job output | auditor stakeholder | new |
| FR-LED-05 | sign each event with the emitting service's key and refuse a mismatched actor | T | signature test | r2-2-g10 | new |
| FR-LED-06 | screen payloads for PII and credential shapes before insert (`E_PAYLOAD_PII`) | T | fixture of a phone, an email, a `TOKEN=` | decisions-f10 | partial |
| FR-LED-07 | provide reducers (stuck, merged-not-deployed, blocked, debt, timeline) as pure functions with fixture tests | T | `node --test core/ledger` | UC-03/04 | partial |
| FR-LED-08 | alias legacy Spanish event names with a sunset date and refuse new non-English names | I, T | registry lint | L9 | new |
| FR-LED-09 | anchor the daily Merkle root of the ledger outside the host (signed commit or timestamp; chain optional via the `attest` brick) | D | `ledger.anchored` with an external ref | auditor | new |
| FR-RUN-01 | execute every plan (feature pipeline, build-outs, platform queue, scheduled jobs) with one runner from `plans/*.json` | T, D | differential proof against legacy gates | UC-05..11, orchestrator-g02 | new |
| FR-RUN-02 | require each step to declare kind, needs, lease, capabilities, verify gate and retry budget; refuse otherwise | T | plan validator | L3 | new |
| FR-RUN-03 | mark a step done only on its gate's PASS; treat exit 0 as no evidence | T | fixture: exit 0 with partial work → not done | agents-g01 | new |
| FR-RUN-04 | report gates as PASS\|FAIL\|NOTE\|BLOCKED with evidence refs, `parse(render(x)) = x` | T | gate-report test | quality-g12, frontdoor-g16 | partial |
| FR-RUN-05 | hold a per-project lease (`pg_try_advisory_lock`) for any step that touches a project; emit `lease.denied` on refusal | T | two-runner test | orchestrator-g03 | new |
| FR-RUN-06 | queue jobs in Postgres (`FOR UPDATE SKIP LOCKED`), idempotent by the job-id grammar; defer on provider walls without spending attempts | T | queue test; wall fixture | orchestrator-g04 | partial |
| FR-RUN-07 | emit a heartbeat every ≤ 60 s and alarm when it is missed | D | Kuma monitor on the heartbeat | critic | new |
| FR-RUN-08 | exchange typed JSON with agent steps (schema-validated in and out) via the Agent SDK, with `claude -p --output-format json` as fallback | T | schema fixtures | agents-f01 | new |
| FR-RUN-09 | sweep intermediate states past their budget into `*.stale` events and alerts | T | sweeper fixture | orchestrator-f02 | new |
| FR-RUN-10 | prove verdict equality the same day before any module replaces a legacy gate script | D | differential run log | reuse Gate A | new |
| FR-CAP-01 | define capabilities as data (name, scope params, risk class 1–5, reversibility, cost class) | I, T | `capabilities.json` validator | agents-f04 | new |
| FR-CAP-02 | spawn each step with an environment holding only the values of its granted capabilities | T | envelope test | r2-1-g02/g04 | new |
| FR-CAP-03 | keep one definition of credential locations from which deny rules and the Bash guard are generated | T | generated-guard equality test | r2-1-g01/g03 | new |
| FR-CAP-04 | fail the guard closed (no jq, bad payload), block env dumps, installs and remote execution, and emit `guard.blocked` | T | guard tests incl. bypass shapes | r2-1-g14, r2-3-g11 | partial |
| FR-CAP-05 | use scoped Postgres roles: runtime (insert events, claim jobs), reader, migrator | T | grant provocation | r2-1-g16 | new |
| FR-CAP-06 | never run project code inside the chassis process: child process with an allowlisted environment and a declared manifest | T | run-jobs child test | r2-2-g01 | new |
| FR-DEC-01 | record every recommendation and owner choice as a `decisions` row whose transitions go through `decision_transition()` writing the event atomically | T | transition tests | UC-26/27 | new |
| FR-DEC-02 | let humans decide only through authenticated channels (Telegram buttons, `users.id`), writing `actor='human'` | D | live round trip | decisions-u1 | new |
| FR-DEC-03 | flip `implemented → verified` only by the audit job that ran the decision's gate; flag drift | T, D | audit job dry-run | design 5 | new |
| FR-DEC-04 | measure `decision_debt` and surface it daily and weekly; refuse docs linking an artifact that is not ingested | T | CI `decision.mjs check` | decisions-g9 | new |
| FR-JUD-01 | keep a versioned question catalog (closed schema; situational options/levels; thresholds; fallback; outcome source) | T | `judge --validate` in CI | design 6 | new |
| FR-JUD-02 | run every judgment through swappable adapters (mock, record, replay, live) with a 3 s timeout and a breaker; never inside CI | T | adapter tests | — | new |
| FR-JUD-03 | start every question in shadow; promote to act only by PR with calibration evidence (n ≥ 50, precision ≥ 0.95, reversible) | I, T | validator refuses a looser route without evidence | — | new |
| FR-JUD-04 | emit `judgment.made` (ids and digest only) for every judgment and carry `judgment_id` on any action taken on it | T | payload test | — | new |

### 5.2 S2 Build plane

| ID | The system shall… | V | Gate | Trace | Today |
|---|---|---|---|---|---|
| FR-CMP-01 | treat every catalog unit (template, brick, theme, locale, quality gate, plan, question, connector) as a Versioned Unit with a closed schema and a version that moves with its installed bytes | T | version-gate over all kinds | composer-g07, quality-g04 | partial |
| FR-CMP-02 | declare and resolve typed ports (`provides`/`uses`) at compose time; refuse `E_PORT_MISSING`, `E_CONFLICT` | T | contract test | bricks-feat-ports-field | new |
| FR-CMP-03 | install transactionally (stage → refuse → move → lockfile last) and support `remove`, `plan/--dry-run`, `check`, `doctor` | T | composer PBT; remove round trip | composer-f01..f04, f11 | new |
| FR-CMP-04 | record in `brotea.json` v3 the full provenance (catalog commit, sha256 per file, wires, env keys, i18n keys, collections, services, jobs, tools, licence, visibility, controller) | T | doctor: lockfile ⇔ tree | composer-f07 | partial |
| FR-CMP-05 | run a contract test over every brick and a brick × stack canary matrix in CI | T | CI matrix green | bricks-idea-canary-every-brick | new |
| FR-CMP-06 | ship per-version migrations and refuse a bump that drops a path without one | T | version-gate rule | bricks-feat-migrations | new |
| FR-CMP-07 | hold composer idempotence and order independence under property-based tests (200 seeded cases) | T | `composer-pbt.test.mjs` | quality-f09 | new |
| FR-CMP-08 | ship templates with a lockfile, a LICENSE, and the visitor baseline (head partial, 404, robots, security headers) | T | canary asserts files | r2-3-f01, r2-4-f01, r2-5-* | new |
| FR-CMP-09 | render brick defaults from `config/host.json`, never from literal domains | T | CI assertion: no `brotea.dev` in manifests | composer-g11 | new |

### 5.3 S3 Delivery plane

| ID | The system shall… | V | Gate | Trace | Today |
|---|---|---|---|---|---|
| FR-CON-01 | integrate every external system through a connector Unit: manifest (auth, capabilities, resources, operations, inbound, health), adapter behind a fixed interface, fake + recorded fixtures, contract test | T | connector contract test | 07 (in progress) | new |
| FR-CON-02 | give every mutating operation an idempotency key and an Outcome `done \| failed \| unknown` with a declared resolution path for `unknown` and a settlement window for a `done` that a later status can overturn (07 §5, D-0023) | T | fixture per outcome | frontdoor-r11 | partial |
| FR-CON-03 | verify, dedupe by provider id and route every inbound webhook before it touches the ledger | T | signature + replay fixtures | frontdoor-x03 | partial |
| FR-CON-04 | provision resources as find-or-create with read-back and deprovision on archive | T, D | provisioner read-back test | deploy-g06, deploy-f08 | partial |
| FR-DEL-01 | run the whole deploy as one script: CI green on the exact SHA, app resolve-or-create, provision, stamp, poll, verify, row, `deployment.completed \| failed` | D | canary deploy + forced failure | deploy-f01 | new |
| FR-DEL-02 | deploy by SHA and roll back to the last verified SHA | D | rollback drill | deploy-f03 | new |
| FR-DEL-03 | materialise each project's CI gate and protect it with a GitHub ruleset at repo creation | D | ruleset check | r2-2-g03, f06 | new |
| FR-DEL-04 | alert "merged but not deployed" within 30 minutes | T | reducer + alert | deploy-f13 | new |
| FR-DEL-05 | pin base images by digest and fail Docker builds closed on lockfile mismatch | I, T | Dockerfile lint in CI | r2-3-g01/g03 | new |

### 5.4 S4 Operations plane

| ID | The system shall… | V | Gate | Trace | Today |
|---|---|---|---|---|---|
| FR-OPS-01 | replicate backups off-site, encrypt credentials separately, and pass a monthly restore drill | D | `recovery.verified` | deploy-f05, D-0013 | new |
| FR-OPS-02 | verify the host against `chassis.json` v2 (health, units, cron, images, credential files) and name every unrunnable check | D | `chassis-check` | deploy-f10 | new |
| FR-OPS-03 | monitor the platform services themselves (bot, orchestrator, WhatsApp, job cron, heartbeat) | D | Kuma monitors exist | critic | new |
| FR-OPS-04 | keep a secret inventory as data (name, location, consumers, rotated_at) and rotate the July list | I, D | inventory gate | deploy-f06, D-0012 | new |
| FR-OPS-05 | record incidents as events with follow-ups and state | T | `incident.*` registry | decisions-f13 | new |
| FR-OPS-06 | keep a job ledger with usage and cost per project and week, for the operator's own view; no tenant dimension and no billing (D-0016) | T | reducer + digest | orchestrator-f03, D-0016 | new |

### 5.5 S5 Human interfaces

| ID | The system shall… | V | Gate | Trace | Today |
|---|---|---|---|---|---|
| FR-HMI-01 | turn every Telegram button and command into a ledger event with `users.id`; provide `/decisions`, `/jobs`, `/pause`, `/resume`, `/cancel`, `/replay`, allowlist onboarding; test the bot | T, D | bot tests in CI | orchestrator-u01..u15 | partial |
| FR-HMI-02 | run the WhatsApp front door from a per-project manifest (persona, number, tools from `pb/schema.json`, confirm-first policy), route by number, keep ceilings and dedupe durable, enforce confirmation in code, allow hand-off | T, D | front-door brick on a second project | frontdoor-f01..f09 | partial |
| FR-HMI-03 | keep Telegram copy Spanish and everything else English; verify in CI | T | lang-sweep | L9 | exists |
| FR-HMI-04 | mirror decisions as ADR files and generate catalog, fleet, events and host-runbook pages; fail CI on dead paths and stale versions | T | docs-check | docs-feat-* | new |

### 5.6 S6 Product plane

| ID | The system shall… | V | Gate | Trace | Today |
|---|---|---|---|---|---|
| FR-PRD-01 | give every app a manifest v3 with licence, visibility and data controller, chosen at intake | T | intake validator | r2-4-f09 | new |
| FR-PRD-02 | ship every public app with legal pages, consent on forms, security headers, 404, robots/sitemap, favicon | T | gate "serves" assertions; fleet metrics | r2-5-* | new |
| FR-PRD-03 | schedule a backup in the same step that creates a project database | T, D | backup row + file | platform.md lesson | partial |
| FR-PRD-04 | attest installed hooks and jobs by hash and audit nightly | T | hook/job audit | r2-2-f04 | partial |
| FR-PRD-05 | keep one identity plane with events on every grant/revoke/break-glass and a bounded emergency door | T | identity audit | r2-0-* | partial |

### 5.7 Non-functional, security and interface requirements

| ID | Requirement | V | Gate |
|---|---|---|---|
| NFR-01 | runner tick ≤ 15 s; a gate run ≤ 10 min; a judge call ≤ 3 s; a headless step ≤ 30 min | T, D | timing fixtures |
| NFR-02 | control plane RTO ≤ 1 h, RPO ≤ 24 h: one platform Postgres on the host, nightly off-site copy, one restore for the whole plane (no per-tenant restore; D-0016, D-0017, D-0013) | D | restore drill |
| NFR-03 | `core/` has zero runtime dependencies and ≤ 4 000 lines; bricks may pin engines | I | CI line budget |
| NFR-04 | every pure module has tests with real fixtures; platform CI never touches the network for judgments or connectors | T | fake adapters |
| NFR-05 | determinism: same catalog + same manifest ⇒ byte-identical compose; same events ⇒ same reductions | T | PBT; reducer fixtures |
| SR-01 | least privilege by construction (FR-CAP-02); no secret value ever in an event, log, Telegram message or transcript | T | redaction tests |
| SR-02 | irreversible operations (delete, rewrite main, campaign send, chain write, consent flip) are never taken on a judgment alone and always leave a `guard.*` or `decision.*` trail | T, I | guard fixtures |
| SR-03 | a PR cannot edit its own merge gate; project code cannot reach platform credentials | D, T | ruleset check; child-process test |
| SR-04 | one data inventory (class, store, processor, retention) for the operator, with each project's `data_controller` (FR-PRD-01) as the controller and Brotea as the processor, and a subject-rights path (access, erasure) runnable per project (D-0016) | I, D | inventory doc + erasure drill |
| IR-01 | five kernel ports (LedgerSink, Queue, Spawner, SecretStore, Leases) plus the connector interface of 07 are the only seams between `core/` and the world; 04's JudgeAdapter, GitHub, Deploy, Notify and ProjectDb are connectors (D-0027) | I | import lint |

## 6. Verification plan

- **Unit level (T):** every `core/*` module and every pure lib under `node --test` with fixtures captured from real rows; platform CI runs them offline.
- **Integration level (T/D):** the envelope test (FR-CAP-02), the queue/lease tests (FR-RUN-05/06), the differential proof (FR-RUN-10), the connector contract test per adapter (FR-CON-01) with the fake, the canary matrix (FR-CMP-05).
- **System level (D):** the canary app end to end (compose → CI → deploy → verify URL → provisioned resources → events), a forced deploy failure, a restore drill, a quarantine drill, a provider-wall drill.
- **Acceptance:** every FR gate PASS on merged main and the deployed system; every BLOCKED named with a reason; scorecard `H ≥ 70` with `C = 1`.
- **Traceability:** `docs/chassis-v2/trace.json` (generated) maps FR ↔ UC ↔ gate ↔ event; CI fails when a requirement has no gate.

## 7. Failure modes (FMEA, top rows)

| Element | Failure mode | Effect | Detection | Mitigation (req) | S/L |
|---|---|---|---|---|---|
| Runner | step exits 0 without doing the work | re-ships, stale rows, false "done" | gate FAIL / stale sweeper | FR-RUN-03, FR-RUN-09 | H/H |
| Runner | two writers on one project | crash-loop, lost rows | `lease.denied`, overlapping job events | FR-RUN-05 | H/M |
| Ledger | a writer bypasses the registry | unexplainable state | CI emitter check; chain break | FR-LED-01/04 | H/M |
| Caps | agent reads platform credentials | full compromise | guard.blocked, envelope test | FR-CAP-02/03/04 | H/H |
| Connector | `unknown` outcome treated as success | dead forms, unsent messages | outcome reducer; inbound resolution | FR-CON-02/03 | H/M |
| Delivery | CI gate edited by the PR it gates | unsafe merge | ruleset check | FR-DEL-03 | H/L |
| Delivery | image cache serves an old build | `/version.json` lies | deployed ≠ merged reducer | FR-DEL-01/04 | M/M |
| Judge | miscalibrated act mode | wrong automated action | calibration job demotes | FR-JUD-03 | M/M |
| Ops | backup exists only on the host | unrecoverable loss | restore drill fails | FR-OPS-01 | H/M |
| Product | PII stored without inventory | legal exposure | SR-04 inventory gate | SR-04, FR-PRD-02 | H/M |

## 8. Minimum viable chassis (the smallest consistent cut)

The laws must all hold at once or none does; the cut is by *scope*, not by
*law*. MVC = FR-LED-01..03, 06, 07 · FR-RUN-01..06, 10 · FR-CAP-01..06 ·
FR-DEC-01..03 · FR-CON-01..03 (for Coolify, GitHub, Telegram, PocketBase
only) · FR-DEL-01, 03 · FR-OPS-01, 03 · FR-HMI-01 (buttons as events) ·
NFR-03/04 · SR-01..03. Everything else is additive and lands as data. This
matches phases 0–4 of 03; judge, composer v2 and the remaining connectors
follow.

## 9. Decisions (accepted by the owner on 2026-10-14)

The eight questions this baseline put to the owner were answered in one
sitting, each with the default assumed here; the rows are in
`docs/decisions/` (backfill `backfill-2026-10.json`, rendered mirror,
index in its README), together with the fifteen decisions of the audit
canvas (D-0001…D-0015), the eleven deviations of 07 §16 (D-0020…D-0031)
and the fifteen non-goals recorded as `rejection` rows (D-0032…D-0046,
per D-0015). Nothing here is open; a change to any of them is a new
decision that supersedes the old row.

| Key | Decision | Accepted as | Review by |
|---|---|---|---|
| D-0000 | adopt this baseline as the chassis v2 contract | adopted; implementation follows 03 in order, Phase 0 first | 2026-11-14 |
| D-0001 | fate of `approvals` | drop | 2026-11-14 |
| D-0016 | tenancy: single operator with clients, or multi-tenant platform | single operator; closes NFR-02, FR-OPS-06, SR-04 as written above | 2027-04-14 |
| D-0017 | platform Postgres on the host; Redis → Postgres queue; Agent SDK for the runner | yes to all three | 2026-12-14 |
| D-0018 | ledger anchoring outside the host (signed commit / timestamp / chain via `attest`) | signed commit first; chain only on demand | 2027-01-14 |
| D-0019 | custody model for any chain component (factory key, client key, user wallet) | factory key, attestations only | 2027-01-14 |
| D-0009 | sending WhatsApp text to a third-party judge | masked state, after the data inventory | 2026-11-14 |
| D-0007/8 | licence of generated apps; brand fonts | MIT + Brotea as holder; subset WOFF2, no OTF served | 2026-11-14 |
