# Chassis v2 — domain model and services (step 4 of 5)

Date: 2026-10-02. Input: 00–03. Feeds: step 5 (sequence diagrams).
Grounding: schema.sql (tables, enums), scripts/lib/sql-literal.mjs (`jsonLit`,
`strLit`, `eventType`), scripts/run-jobs.mjs (ctx shape, at-most-once by event
row), orchestrator/src/index.js (state machine, `jobId` grammar, `waitFor()`),
cli/brotea.mjs (lockfile shape, `MANIFEST_KEYS` closed set), scripts/lib/fields.mjs
and scripts/lib/access.mjs (the vocabularies bricks already write), the
decisions design (`decisions` table and `decision_transition()`, reused as
written) and the judge design (question catalog schema, reused as written).
Headless pipeline: the role card's questions are answered in §8, not asked.

Two rules from 03 §4 shape everything here: **every write is a ledger event**
(a context may own operational rows, but its truth is the event it emits in
the same transaction) and **every "done" is a runner gate** (no context declares
itself finished; a gate reports PASS | FAIL | NOTE | BLOCKED with evidence).
Contexts are modelled in the order 03 fixed: Ledger → Runner → Capabilities →
Manifest v3 → Decisions → Judge → Composer.

## 1. Domain model

### 1.1 Bounded-context map

```mermaid
flowchart LR
  subgraph kernel [brotea-core]
    L[Ledger<br/>events, registry, reducers]
    R[Runner<br/>plans, jobs, leases, gates]
    C[Capabilities<br/>catalog, spawn, guard]
    M[Manifest v3<br/>lockfile, doctor]
    D[Decisions<br/>rows, transition]
    J[Judge<br/>questions, judgments]
    K[Composer<br/>catalog, plan, apply]
  end
  R -- "conformist: emits only registered types" --> L
  C -- conformist --> L
  M -- conformist --> L
  D -- "shared kernel: decision_transition() writes the row and the event" --> L
  J -- conformist --> L
  K -- conformist --> L
  R -- "customer/supplier: Step needs[] -> spawn envelope" --> C
  R -- "customer/supplier: gate ids -> doctor findings" --> M
  R -- "open host: judge.ask() in shadow" --> J
  K -- "published language: lockfile v3" --> M
  D -- "anti-corruption: Jev suggests, never writes status" --> J
```

Relationship kinds are the only DDD vocabulary used, because each one fixes a
decision: a *conformist* context never defines an event shape of its own (the
registry is the published language); the *shared kernel* between Decisions and
Ledger is one PL/pgSQL function so four DB access paths cannot drift; the
*anti-corruption* edge means a judgment enters Decisions as a `decision.judged`
suggestion row, never as a status.

### 1.2 Ubiquitous language

| Term | Meaning (one sentence, used identically in code, docs and events) |
|---|---|
| Event | One append-only row in `events` with a registered `event_type`, a `subject`, a `caused_by` and a payload whose required keys the registry fixes. |
| Registry | `events/registry.json`: the closed catalog of event types, their `mode` (`warn` or `strict`), required keys, PII class and aliases. |
| Subject | The entity an event is about, `{kind, id}`; kinds are the table names plus `job`, `plan`, `gate`, `question`, `decision`, `secret`, `service`. |
| Caused by | The `events.id` whose handling produced this event; `null` only for a human command, a scheduled tick or an external webhook. |
| Reducer | A pure function `rows → findings` with no IO, tested on fixture rows captured from the host. |
| Plan | `plans/<name>.json`: phases of steps and gates with `targets` (constants) and `needs` (capabilities); the only description of work the runner reads. |
| Step | One unit of a plan: `agent`, `module` or `command`, with a typed input and output schema; exit 0 is never its verdict. |
| Gate | A step that reports a verdict `PASS | FAIL | NOTE | BLOCKED` with evidence; `NOTE` never counts as `PASS`; `BLOCKED` always names what could not run. |
| Job | A claimable row in `jobs` for one step run; identity `job_id` follows the orchestrator grammar (`<kind>-<feature_id>`, `new-project-<slug>`). |
| Lease | A `leases` row per project slug held by one job at a time; the fix for the 2026-09-06 crash loop. |
| Capability | A declared need such as `db.read`, `github.pr(repo)`, `pb(slug).superuser`; resolved by `credentials.json` to a location and a scope, never to a value in an event. |
| Spawn envelope | The scrubbed environment, argv, cwd, guard config and typed input a child receives. |
| Manifest | `brotea.json` schema 3 in a project repo: the whole truth about the app. The schema-2 fields `stack`, `template`, `project`, `runtime`, `features` keep their names. |
| Doctor | A read-only check of manifest ⇔ tree ⇔ GitHub ⇔ host, reported as findings with gate verdicts. |
| Decision | A `decisions` row with a lifecycle enforced by `decision_transition()`; humans and gates write status, agents propose. |
| Question | `questions/<id>.json`: a versioned typed question (`noul`, `choice`, `score`) with routes and a `mode`. |
| Judgment | One `judgment.made` row: ids, digest, answer, outcome; never the state text. |
| Brick | A directory in `feature-templates/` with a closed `feature.json`; the composer installs, syncs and removes it. |
| Refusal | A typed error `{code, reason, ...}` a caller can act on; the only error shape the kernel returns. |

### 1.3 Ledger

Entities: `Event` (identity `events.id`), `RegistryEntry` (identity `type`).
Value objects: `Subject {kind, id}`, `EventType` (dotted lower-case segments,
the `eventType()` regex), `Mode ∈ {warn, strict}`, `PiiClass ∈ {none, masked,
personal}`, `Verdict ∈ {PASS, FAIL, NOTE, BLOCKED}`.
Aggregate: the registry file is the aggregate root for shapes; `events` has no
aggregate because rows are never updated, only appended and reduced.

Invariants (each has a fixture test or a DB gate):
- I-L1 A row's `event_type` is in the registry or is an `alias_of` a registered
  type; in `strict` mode an unregistered type is refused before INSERT.
- I-L2 Every required key of the type is present with the declared JSON type;
  unknown keys are allowed in payloads (observed rows carry extras) but the
  registry entry itself is a closed key set.
- I-L3 No string anywhere in the payload matches a secret or PII shape (phone,
  e-mail, `postgres://`, `Bearer`, key prefixes from `.github/secret-patterns.txt`)
  unless the type's `pii` class is `masked` and the value passed `redact()`.
- I-L4 `UPDATE`/`DELETE` on `events` fail under the runtime role (grant) and
  under every role (trigger) except `brotea_migrator`.
- I-L5 A reducer is total: unknown rows are ignored, a hole is `null` with a
  `note`, never `0`.

Domain events (registered; "required" are payload keys beyond `subject` and
`caused_by`, which are columns):

| Type | Required keys | Emitted by |
|---|---|---|
| `ledger.schema_warning` | `type, missing[]` | emit() in warn mode |
| `ledger.audited` | `window_h, unregistered, pii_hits` | nightly reducer job |
| `registry.type_changed` | `type, from_version, to_version` | first strict emit after a bump |
| `timeline.read` | `subject_kind, subject_id` | CLI, bot |
| `feature.stuck` | `feature_id, status, age_h, sla_h` | reducer `features.stuck` |
| `deploy.missing` | `feature_id, merged_at, age_h` | reducer `mergedNotDeployed` |
| `chassis.db_migrated` | `rows, max_ids` | P1-0 cut-over |
| `orchestrator.heartbeat` | `tick_ms, claimed` | runner tick (F-09) |

Legacy types already written (`job.*`, `scheduled_job.*`, `order.new_project`,
`project.deleted`, `feature.*`, `deploy.stamped`, `lead.*`, `whatsapp.*`,
`platform.*`, `metrics.fleet_measured`) enter the registry in `warn` mode with
`required: []` and fixtures taken from real rows; `job.retry_requested` becomes
`alias_of: control.retry_requested` so the orchestrator's block query keeps
working while the bot moves to the new name.

### 1.4 Runner

Entities: `Plan` (identity `name`), `Phase`, `Step`, `Job` (`jobs.id`, natural
key `job_id`), `Lease` (`slug`), `GateRun` (an event, not a row).
Value objects: `StepKind ∈ {agent, module, command, gate}`, `Outcome ∈
{completed, failed, deferred, blocked, cancelled}`, `FailureClass ∈
{limit_wait, auth_expired, infra_transient, timeout, genuine_fault,
other_unclear}` (the judge's option keys, so the regex rule and the judgment
share one vocabulary), `Control ∈ {retry, pause, resume, cancel, priority,
archive}`, `Evidence` (an array of `{kind, ref}` where `ref` is an event id,
a URL, a file path or a SHA; never free text longer than 300 chars).
Aggregates: `Plan` (root; phases and steps are values; validated by
`plan.check()`), `Job` (root; attempts are rows of events, not columns).

Invariants:
- I-R1 One claimed job per `job_id` at a time; `claim()` uses `FOR UPDATE SKIP
  LOCKED` and the UNIQUE index on `(job_id) WHERE status IN ('queued','running')`.
- I-R2 A step that touches a project holds its lease from `job.started` to its
  terminal event; a crash releases by `ttl`, never by a second claimant.
- I-R3 A phase completes only when every gate of the phase has a
  `gate.evaluated` row in this `run_id` with `FAIL = 0` and every `BLOCKED`
  carries `blocked_by`.
- I-R4 `attempt` never exceeds `max_attempts` (3); a `limit_wait` or
  `infra_transient` deferral does not increment it; a human `retry` resets it once.
- I-R5 A gate reads `targets` of the plan and the live system; a gate that
  imports a project constant from code is refused by `plan.check()`.
- I-R6 The merge step reads `statusCheckRollup` of the exact head SHA and writes
  `sha` into `feature.pr_merged`; the ship step is the only writer of
  `features.status = 'deployed'`.
- I-R7 `control.paused` newer than `control.resumed` for a scope stops claims in
  that scope; the runner never reads chat.

Domain events:

| Type | Required keys |
|---|---|
| `job.queued` | `job_id, kind, plan, step, project_id` (`feature_id` when any) |
| `job.started` | `job_id, kind, attempt, run_id` |
| `job.completed` | `job_id, kind, verified, output_sha` |
| `job.failed` | `job_id, kind, attempt, final, class, error` (error ≤ 500 chars, redacted) |
| `job.deferred` | `job_id, kind, minutes, class` (`judgment_id` when judged) |
| `job.blocked` | `job_id, kind, error` |
| `job.orphaned` / `job.cancelled` | `job_id, started_event_id` / `job_id, by_user` |
| `step.spawned` | `job_id, step, caps[]` (names only) |
| `gate.evaluated` | `plan, phase, gate, run_id, verdict, evidence[]` (`blocked_by` when BLOCKED) |
| `plan.phase_completed` | `plan, phase, run_id, gates` |
| `plan.phase_blocked` | `plan, phase, run_id, blocked_by[]` |
| `lease.acquired` / `released` / `denied` / `expired` | `slug, job_id, ttl_s` / `slug, job_id, reason` / `slug, job_id, holder` / `slug, holder, age_s` |
| `control.retry_requested` / `paused` / `resumed` / `cancelled` / `priority` | `job_id, by_user` (`guidance` ≤ 500 optional) / `scope, by_user` (`slug` when scope = project) / same / `feature_id, by_user` / `feature_id, rank, by_user` |
| `feature.analyzed` | `feature_id, job_id, analysis_sha` |
| `feature.needs_clarification` | `feature_id, questions[]` |
| `feature.pr_opened` / `ci_red` / `pr_merged` / `pr_closed` / `documented` | `feature_id, pr` plus `branch` (opened) or `sha` (ci_red, pr_merged) |
| `deployment.started` / `succeeded` / `failed` | `project_id, deployment_id, sha` plus `url` (succeeded) or `reason, log_ref` (failed) |
| `deployment.blocked` / `rolled_back` | `project_id, sha, findings[]` / `project_id, from_sha, to_sha` |
| `auth.session_expired` / `restored`; `service.restarted` | `adapter`; `unit, reason` |

### 1.5 Capabilities

Entities: `CapabilityDef` (identity `name`, e.g. `github.pr`), `Credential`
(identity `name`; only metadata: location, consumers, `last_rotated`),
`GrantedCapability` (per spawn: `name`, `args`, `scope`).
Value objects: `CapabilityRef` (`name(arg)` string, grammar
`^[a-z]+(\.[a-z_]+)*(\([a-z0-9-]+\))?$`), `Location ∈ {env_file, keyring,
service_env}`, `Scope` (for `db.read` a role; for `pb(slug)` collections and
verbs; for `fs.write` a directory), `GuardRule` (`name`, `shape`, `reason`).
Aggregate: `credentials.json` is the root; the guard config and deny rules are
derived values, never edited by hand.

Invariants:
- I-C1 A child's environment contains exactly the keys the resolver produced
  for the declared capabilities plus `BROTEA_STEP`, `BROTEA_JOB_ID`,
  `BROTEA_CAPS` (names) — probe gate `capabilities.audit`.
- I-C2 A capability absent on the host yields `BLOCKED` with the capability
  name; the step is not spawned.
- I-C3 Values are read once in-kernel, never passed in argv, never logged,
  never in an event; `reach(job)` answers names only.
- I-C4 The guard fails closed: parse error or missing parser → block and
  `guard.unavailable`.
- I-C5 A step cannot write its own guard or settings file (outside `fs.write`
  scope); such an attempt is a `guard.blocked {rule: self_edit}`.

Domain events: `step.spawned` (above); `guard.blocked {job_id, rule}`;
`guard.unavailable {job_id, reason}`; `guard.allowed_risky {job_id, level,
command_sha}`; `capability.denied {job_id, capability, reason}`;
`secret.rotated {name, consumers[], ok}`; `secret.rotation_failed {name,
consumer, reason}`; `job.secrets_touched {job_id, names[]}`;
`identity.granted|revoked {slug, subject_hash, role, by_user}`;
`identity.breakglass_opened {slug, ttl_s, by_user}`;
`identity.breakglass_closed {slug, reason}`; `identity.partial {slug, pending[]}`.

### 1.6 Manifest v3

Entities: `Manifest` (identity `project.slug`; file `brotea.json`),
`InstalledBrick` (identity `name` within a manifest), `ProjectJob`, `FrontDoorTool`,
`DoctorFinding` (value of a `project.doctored` event).
Value objects: `FileRecord {path, sha256, owner ∈ {owned, seed}}`, `Wire
{anchor, key, brick}`, `ServiceRef {name, provider}`, `Needs {secrets[], pb:
{collections[], verbs[]}}` (verbs reuse the five PocketBase actions of
`access.mjs`: list, view, create, update, delete), `Licence ∈ {MIT, Apache-2.0,
AGPL-3.0, proprietary}`, `Visibility ∈ {public, private}`, `DataController
{name, email, address}`, `Finding {check, verdict, evidence}`.
Aggregate: `Manifest` is the root; bricks, wires, jobs and tools are owned
values; the composer is its only writer, the doctor its reader.

Invariants:
- I-M1 Every `owned` file hash equals the tree (FAIL otherwise); a `seed` drift
  is NOTE with age.
- I-M2 `visibility: private` ⇔ `licence: proprietary`; a public repo carries a
  LICENSE file matching `licence`.
- I-M3 Two bricks never own one collection (the feature-templates README rule).
- I-M4 A `jobs[].needs` entry is the ceiling of what the child may touch; the
  spawned PocketBase token is scoped to exactly those collections and verbs.
- I-M5 The CI gate workflow, test and stamp files are `owned` at the pinned
  `gate.version`; a GitHub ruleset on `main` requires the materialised check.
- I-M6 `data_controller` is non-empty for every project with a form or a
  front-door contact; legal pages exist in every locale of `i18n.locales`.

Domain events: `project.doctored {slug, run_id, findings[], fail, note,
blocked}`; `project.archived {slug, kept[]}`; `project.quarantined {slug,
reason}`; `project.restored {slug}`; `fleet.migrated {slug, change, pr, sha}`;
`fleet.migration_red {slug, change, pr}`; `brick.removed {slug, brick,
version}`; `brick.remove_failed {slug, brick, reason}`; `service.deprovisioned
{slug, service}`; `data_request.received {project_id, kind, subject_hash}`;
`data_request.fulfilled {project_id, kind, subject_hash, within_h}`;
`chassis.backup_completed {targets, offsite, bytes}`; `chassis.restore_drilled
{ok, ms, targets[]}`; `monitor.silenced {slug, until}`.

### 1.7 Decisions

Reused verbatim from the decisions design: enums `decision_status`,
`decision_kind`; the `decisions` table with its five CHECK constraints; the
`decision_transition()` and `decision_annotate()` functions; events
`decision.proposed|backfilled|accepted|rejected|deferred|implemented|verified|
superseded|annotated|gate_failed|drifted|judged`, `platform.decisions_audited`.
Two additions for v2: `decision.regressed {decision_id, key, gate, run_id}` is
emitted by the runner's audit gate when a `verified` decision's gate FAILs and
the status returns to `implemented` (02 UC-26 E1; a new transition
`('verified','implemented')` restricted to `p_actor = 'agent'` with
`p_evidence->>'gate'`); and `decision.debt_measured {total, by_scope, items[]}`
replaces the per-run `platform.decisions_audited` name for the reducer form,
with the old name kept as `alias_of`. Invariants are the CHECKs and the
transition table; the only aggregate is the row.

### 1.8 Judge

Reused verbatim from the judge design: the question file (`id, version,
primitive, owner, purpose, question, options|levels|statement, state{schema,
pii, max_chars}, route, mode, fallback, outcome_source, evidence[]`), the
answer shapes, `route()` as a total function, modes and `judgment.mode_override`,
precedence project > brick > platform with tighten-only overrides.
Entities: `Question` (identity `id@version`), `Judgment` (an event).
Value objects: `Primitive ∈ {noul, choice, score}`, `Outcome ∈ {automate,
verify, escalate, unavailable}` plus `shadow:<would-be>`, `StateDigest`
(sha256, 12 hex), `CalibrationRow {question, version, n, agreement, brier,
deciles[], automate_precision}`.

Invariants: I-J1 floors — no `judgment_id` on `feature.pr_merged`,
`deployment.*`, `lead.consent_*`, `project.archived`, `service.restarted`;
I-J2 shadow never yields an actionable outcome; I-J3 `personal` states leave
the process only as a digest; I-J4 a looser `route` needs a new `evidence`
row and a version bump; I-J5 the calibration job writes `verify`, never `act`.
Domain events: `judgment.made {question, version, primitive, mode, answer,
outcome, band, state_sha, state_chars, pii, adapter, latency_ms}`
(`subject` is the column), `judgment.unavailable {question, version, reason,
latency_ms}`, `judgment.mode_override {question, mode, until, by}`,
`judgment.calibrated {question, version, n, agreement, brier, automate_precision}`.

### 1.9 Composer

Modelled only as far as UC-19 and UC-28 need it. Entities: `Brick` (identity
`name@version`; manifest `feature.json` with the closed `MANIFEST_KEYS`),
`Template` (`stack.json`), `ComposePlan` (a value: `{changes[], wires[],
services[], refusals[]}`). Value objects: `Change {path, op ∈ {create, update,
delete}, owner}`, `Refusal {code, brick, reason}` with codes
`brick.unknown | brick.contract | brick.required_by | brick.conflict |
brick.template_range | stack.render | lockfile.schema | lockfile.adopt`.
Invariants: I-K1 `plan()` is deterministic for the same catalog commit and
lockfile; I-K2 `apply(plan)` writes exactly the plan's changes or none;
I-K3 the engine refuses an unknown manifest field (kept from cli/brotea.mjs).
Events: `compose.planned {slug, verb, brick, changes, refusals}`,
`compose.applied {slug, verb, brick, version, lockfile_sha}`.

## 2. Data model

### 2.1 DDL (Postgres 16, applied with `scripts/db.sh -f schema/v2-<n>.sql`, text appended to schema.sql)

```sql
begin;

-- roles: runtime inserts and reads; migrator owns DDL; reader is for db.read steps
create role brotea_migrator nologin;
create role brotea_runtime  nologin;
create role brotea_reader   nologin;

-- ---------- ledger ----------
create type gate_verdict as enum ('PASS','FAIL','NOTE','BLOCKED');
create type registry_mode as enum ('warn','strict');

alter table events
  add column subject_kind text,
  add column subject_id   text,
  add column caused_by    bigint references events(id),
  add column run_id       uuid,
  add constraint events_subject_pair check ((subject_kind is null) = (subject_id is null)),
  add constraint events_actor check (actor in ('agent','orchestrator','human','bot','whatsapp','job','doctor','judge','runner')),
  add constraint events_type_shape check (event_type ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$');
create index events_subject_idx  on events (subject_kind, subject_id, id);
create index events_caused_by_idx on events (caused_by) where caused_by is not null;
create index events_run_idx       on events (run_id) where run_id is not null;
create index events_type_id_idx   on events (event_type, id desc);

-- append-only at the database: grants for the runtime role, a trigger for everyone else
revoke update, delete, truncate on events from public, brotea_runtime, brotea_reader;
grant select, insert on events to brotea_runtime;
grant select on events to brotea_reader;
grant usage on all sequences in schema public to brotea_runtime;
create function events_append_only() returns trigger language plpgsql as $$
begin raise exception 'events is append-only (% refused on id %)', tg_op, old.id; end $$;
create trigger events_append_only before update or delete on events
  for each row when (current_user <> 'brotea_migrator') execute function events_append_only();

-- ---------- runner ----------
create type job_status as enum ('queued','running','deferred','completed','failed','blocked','cancelled');

create table jobs (
  id            bigint generated always as identity primary key,
  job_id        text not null,                 -- '<kind>-<feature_id>' | 'new-project-<slug>' | '<plan>:<step>:<n>'
  kind          text not null,
  plan          text not null,
  step          text not null,
  project_id    bigint references projects(id) on delete cascade,
  feature_id    bigint references features(id) on delete cascade,
  input         jsonb not null default '{}',   -- typed step input; never a credential
  status        job_status not null default 'queued',
  attempt       int  not null default 0 check (attempt between 0 and 3),
  max_attempts  int  not null default 3,
  rank          int  not null default 0,       -- control.priority; lower runs first
  run_after     timestamptz not null default now(),
  claimed_by    text,                          -- '<host>:<pid>'
  claimed_at    timestamptz,
  heartbeat_at  timestamptz,
  finished_at   timestamptz,
  caused_by     bigint references events(id),  -- the event that queued it
  created_at    timestamptz not null default now(),
  check (status <> 'running' or (claimed_by is not null and claimed_at is not null))
);
create unique index jobs_live_idx on jobs (job_id) where status in ('queued','running','deferred');
create index jobs_claim_idx on jobs (rank, run_after, id) where status = 'queued';
create index jobs_feature_idx on jobs (feature_id) where feature_id is not null;

create table leases (
  slug        text primary key references projects(slug) on delete cascade,
  holder      text not null,                   -- job_id or 'operator:<users.id>'
  reason      text,
  acquired_at timestamptz not null default now(),
  expires_at  timestamptz not null,
  check (expires_at > acquired_at)
);

-- claim: one row, FOR UPDATE SKIP LOCKED; returns nothing when paused or empty
create function job_claim(p_worker text, p_scope_paused text[] default '{}')
returns jobs language plpgsql as $$
declare j jobs;
begin
  select * into j from jobs
   where status = 'queued' and run_after <= now()
     and not (plan = any(p_scope_paused))
   order by rank, run_after, id
   for update skip locked limit 1;
  if not found then return null; end if;
  update jobs set status = 'running', attempt = attempt + 1, claimed_by = p_worker,
                  claimed_at = now(), heartbeat_at = now()
   where id = j.id returning * into j;
  insert into events (actor, event_type, subject_kind, subject_id, caused_by, payload)
  values ('runner', 'job.started', 'job', j.job_id, j.caused_by,
          jsonb_build_object('job_id', j.job_id, 'kind', j.kind, 'attempt', j.attempt, 'run_id', gen_random_uuid()));
  return j;
end $$;

-- lease: insert-or-deny; expiry is read, never stolen
create function lease_acquire(p_slug text, p_holder text, p_ttl_s int, p_reason text default null)
returns table (acquired boolean, holder text) language plpgsql as $$
begin
  delete from leases where slug = p_slug and expires_at < now();  -- expired rows are released, with an event by the caller
  insert into leases (slug, holder, reason, expires_at)
  values (p_slug, p_holder, p_reason, now() + make_interval(secs => p_ttl_s))
  on conflict (slug) do nothing;
  return query select (l.holder = p_holder), l.holder from leases l where l.slug = p_slug;
end $$;

grant select, insert, update on jobs to brotea_runtime;      -- jobs rows are operational, not truth
grant select, insert, update, delete on leases to brotea_runtime;
grant select on jobs, leases to brotea_reader;
revoke delete on jobs from brotea_runtime;

-- ---------- features: the runner is the only status writer ----------
alter type feature_status rename value 'awaiting_approval' to 'awaiting_approval_legacy';
alter table features add column analysis_sha text, add column head_sha text;
create index features_status_age_idx on features (status, updated_at);

-- ---------- deployments: the ship step closes what it opens ----------
alter table deployments
  add column feature_id bigint references features(id) on delete set null,
  add column reason text,
  add column log_ref text;
create index deployments_project_sha_idx on deployments (project_id, commit_sha);

-- ---------- decisions: as designed (enums, table, CHECKs, indexes, functions) ----------
-- schema/decisions.sql is applied verbatim; one transition added:
--   ('verified','implemented') allowed only when p_actor = 'agent' and p_evidence->>'gate' is not null,
--   emitting 'decision.regressed' instead of 'decision.implemented'.
grant select, insert, update on decisions to brotea_runtime;
revoke delete on decisions from brotea_runtime;

commit;
```

What is deliberately not a table: gate runs, judgments, doctor findings,
lease history and control commands are events (rule one of 03 §4). `jobs` and
`leases` exist because a queue needs row locks, and every transition of theirs
is mirrored by a `job.*` or `lease.*` event in the same transaction.

### 2.2 `events/registry.json` — one entry per type (closed key set)

```json
{
  "$schema": "events/registry.schema.json",
  "version": 1,
  "types": {
    "gate.evaluated": {
      "version": 1,
      "mode": "strict",
      "subject": ["plan"],
      "required": {
        "plan": "string", "phase": "string", "gate": "string", "run_id": "string",
        "verdict": ["PASS", "FAIL", "NOTE", "BLOCKED"], "evidence": "array"
      },
      "optional": { "blocked_by": "string", "ms": "number" },
      "pii": "none",
      "description": "One gate's verdict with evidence; BLOCKED carries blocked_by.",
      "deprecated": false,
      "alias_of": null,
      "migrations": []
    },
    "job.retry_requested": {
      "version": 1, "mode": "warn", "subject": ["job"], "required": {}, "optional": {},
      "pii": "none", "description": "Legacy name written by the bot until P4-X.",
      "deprecated": true, "alias_of": "control.retry_requested", "migrations": []
    }
  }
}
```

Entry keys: `version, mode, subject[], required{}, optional{}, pii,
description, deprecated, alias_of, migrations[]` — nothing else; `migrations[]`
items are `{from, to, rule}` where `rule` is `rename:<old>:<new>` or
`default:<key>:<json>`. A value type is a JSON type name or an enum array.

### 2.3 `plans/<name>.json`

```json
{
  "$schema": "plans/plan.schema.json",
  "name": "feature",
  "version": "1.0.0",
  "scope": "project",
  "targets": { "sla_h": { "analyzing": 24, "implementing": 24 }, "ci_wait_min": 30 },
  "phases": [
    {
      "id": "analyze",
      "when": { "feature.status": "proposed", "feature.source": "freeform" },
      "steps": [
        {
          "id": "analyze", "kind": "agent", "agent": "analyst",
          "needs": ["db.read", "fs.read(project)", "judge(feature.readiness,feature.brick_match)"],
          "input": { "$ref": "schemas/analyze.input.json" },
          "output": { "$ref": "schemas/analyze.output.json" },
          "timeout_min": 30, "lease": false
        }
      ],
      "gates": [
        { "id": "analysis.shape", "kind": "module", "module": "core/runner/gates/analysis-shape.mjs", "needs": ["db.read"] }
      ],
      "on_pass": { "feature.status": "approved", "emit": "feature.analyzed" }
    }
  ]
}
```

Plan keys: `name, version, scope ∈ {project, platform}, targets, phases[]`.
Phase keys: `id, when, steps[], gates[], on_pass, on_fail?`. Step keys: `id,
kind ∈ {agent, module, command}, agent|module|argv, needs[], input, output,
timeout_min, lease` (boolean; a step with `lease: true` names its slug through
`input.slug`). Gate keys: `id, kind ∈ {module, command}, module|argv, needs[],
only?` (assertion ids for the differential proof). `argv` is an array; no shell.
`plan.check()` refuses any other key, a `command` gate whose argv is not under
`node scripts/` or `node core/`, and a step without `output`.

### 2.4 `brotea.json` schema 3

```json
{
  "schema": 3,
  "composer": "2.0.0",
  "catalog_commit": "9f1c2ab",
  "stack": "astro-ssr",
  "template": { "name": "astro-ssr", "version": "1.4.0", "owned": "1.4.0" },
  "project": { "slug": "inmobiliaria", "name": "Inmobiliaria", "description": "CRM for an estate agency" },
  "runtime": "node",
  "features": { "auth": { "version": "1.6.0", "files": [ { "path": "src/lib/auth.ts", "sha256": "…", "owner": "owned" } ],
                           "collections": ["users"], "wires": [ { "anchor": "nav", "key": "auth.signin" } ],
                           "env": ["PUBLIC_SUPABASE_URL"], "services": [] } },
  "theme": { "name": "brotea", "version": "1.2.0" },
  "i18n": { "locales": ["es", "en"], "default": "es" },
  "gate": { "version": "1.3.0", "check": "ci / gate", "files": ["quality/gate-ci.yml", "quality/gate.test.mjs"] },
  "services": [ { "name": "pocketbase", "provider": "coolify", "instance": "pb-inmobiliaria" } ],
  "jobs": [ { "name": "agenda", "when": { "daily": "09:00", "dow": [1,2,3,4,5] },
              "needs": { "secrets": [], "pb": { "collections": ["visitas", "leads"], "verbs": ["list", "view"] } } } ],
  "tools": [ { "name": "list_leads", "collections": ["leads"], "verbs": ["list"], "write": false } ],
  "licence": "MIT",
  "visibility": "public",
  "data_controller": { "name": "…", "email": "…", "address": "…" }
}
```

Top-level keys are the closed set `schema, composer, catalog_commit, stack,
template, project, runtime, features, theme, i18n, gate, services, jobs,
tools, licence, visibility, data_controller`; the schema-2 keys keep their
names and shapes so the twelve lockfiles migrate by adding, not renaming. The
`data_controller` values are the one place personal data lives in a repo by
design; the doctor checks presence, never content.

### 2.5 `questions/<id>.json` and `credentials.json`

The question schema is the judge design's §1.2 unchanged (keys `id, version,
primitive, owner, purpose, question, options|levels|statement, state, route,
mode, fallback, outcome_source, evidence`). `credentials.json` (names only,
committed) is:

```json
{
  "capabilities": {
    "db.read":        { "credential": "platform_db_reader", "scope": { "role": "brotea_reader" } },
    "db.write":       { "credential": "platform_db", "scope": { "role": "brotea_runtime" } },
    "github.pr":      { "credential": "github_factory", "args": ["repo"], "scope": { "verbs": ["pr", "checks", "merge"] } },
    "github.read":    { "credential": "github_factory", "args": ["repo"], "scope": { "verbs": ["rulesets", "checks"] } },
    "coolify.deploy": { "credential": "coolify_api", "args": ["slug"] },
    "pb.superuser":   { "credential": "pb-{slug}", "args": ["slug"] },
    "pb.scoped":      { "credential": "pb-{slug}", "args": ["slug"], "scope": { "from": "manifest.jobs[].needs.pb" } },
    "telegram.notify":{ "credential": "telegram_bot", "args": ["topic"] },
    "secrets.read":   { "credential": "{name}", "args": ["name"] },
    "judge":          { "credential": "typesafe", "args": ["ids"] },
    "fs.write":       { "credential": null, "args": ["dir"] }
  },
  "credentials": {
    "platform_db":  { "location": "service_env", "path": "/etc/brotea/orchestrator.env", "keys": ["DATABASE_URL"],
                      "consumers": ["brotea-orchestrator.service", "brotea-bot.service"], "rotate_days": 90 },
    "pb-{slug}":    { "location": "env_file", "path": "~/.config/brotea/pb-{slug}.env", "keys": ["PB_URL", "PB_EMAIL", "PB_PASSWORD"],
                      "consumers": ["jobs", "provisioning"], "rotate_days": 180 }
  }
}
```

The deny list for the harness and the guard's rule set are generated from
`credentials[].path` (every path becomes a `Read`/`Edit` deny and a guard
shape); a hand edit of the generated files is itself a guard rule.

## 3. Service architecture

Layout: `core/<context>/` holds pure modules and their `*.test.mjs`; `core/<context>/ports.mjs`
declares the IO interfaces as JSDoc typedefs; `adapters/` (today's `scripts/lib`,
`bot/`, `orchestrator/`, `whatsapp/`) implement ports. A core module imports
only `node:` builtins and other `core/` modules; a port is a plain object of
functions injected at the call site, so `node --test` runs with fixtures and no
database.

### 3.1 core/ledger

```js
/** @typedef {{kind: string, id: string}} Subject */
/** @typedef {{type: string, actor: string, subject?: Subject, caused_by?: number|null, run_id?: string|null, payload: object}} Draft */
/** @typedef {{ok: true, row: {actor, event_type, subject_kind, subject_id, caused_by, run_id, payload}, warnings: string[]}
 *          | {ok: false, refusal: Refusal}} Prepared */
/** @typedef {{insert(row): Promise<number>, query(sql: string): Promise<object[]>}} LedgerSink */

export function loadRegistry(json) {}                      // → Registry | throws Refusal('registry.invalid')
export function prepare(registry, draft) {}                // pure: resolves alias, checks keys, screens PII → Prepared
export async function emit(sink, registry, draft) {}       // prepare() then sink.insert(); warn-mode writes ledger.schema_warning beside it → id
export function redact(value) {}                           // masks phones, e-mails, KEY=/TOKEN=/PASS= values, user:pass@ URLs
export function screen(payload) {}                         // → [{path, shape}] of PII or secret hits, values never returned
export const reducers = {
  stuck(rows, {now, sla_h}) {},                            // → [{feature_id, status, age_h, sla_h}]
  mergedNotDeployed(rows, {now}) {},                        // joins feature.pr_merged with deployment.succeeded → [{feature_id, merged_at, age_h}]
  blockedJobs(rows) {},                                     // job.blocked newer than control.retry_requested → Set<job_id>
  decisionDebt(rows, decisions, {today}) {},                // the rubric of the decisions design → {total, by_scope, items}
  timeline(rows, subject) {},                               // walks caused_by → [{id, type, at, group ∈ job|gate|judgment|deploy|human}]
  reach(rows, jobId) {},                                    // step.spawned caps + job.secrets_touched names → {caps[], secrets[]}
  planHonesty(rows) {},                                     // plan.phase_completed with FAIL>0 or unnamed BLOCKED → [{plan, phase, run_id}]
};
```

`sql-literal.mjs` stays the only text-to-SQL path for the psql sink; the `pg`
sink binds parameters. Both sinks implement `LedgerSink` and are tested with a
recording fake.

### 3.2 core/runner

```js
/** @typedef {{id: string, kind: 'agent'|'module'|'command', needs: string[], input: object, output: object, timeout_min: number, lease: boolean}} Step */
/** @typedef {{verdict: 'PASS'|'FAIL'|'NOTE'|'BLOCKED', evidence: Array<{kind: string, ref: string}>, blocked_by?: string}} GateResult */
/** @typedef {{claim(worker, paused): Promise<Job|null>, finish(id, status, patch): Promise<void>, heartbeat(id): Promise<void>,
 *            acquireLease(slug, holder, ttl_s, reason?): Promise<{acquired: boolean, holder: string}>, releaseLease(slug, holder): Promise<void>}} Queue */
/** @typedef {{spawn(envelope): Promise<{code: number, stdout: string, stderr: string, timedOut: boolean}>}} Spawner */

export function loadPlan(json) {}                           // → Plan | Refusal('plan.invalid' | 'plan.constant_in_gate')
export function nextRunnable(plan, baseline) {}              // pure: baseline = {status rows, gate rows of run_id} → {phase, step} | null
export function classifyFailure(tail, attempt) {}            // regex floor (waitFor) → {class, wait_ms|null}; judge is asked beside it
export function decide(job, outcome, policy) {}              // pure: → {status, run_after?, attempt_delta, emit: Draft[]}
export async function runStep(ctx, plan, step, input) {}     // spawn via caps, validate output against step.output, emit step events
export async function runGate(ctx, plan, phase, gate) {}     // → GateResult; BLOCKED when needs unmet; always emits gate.evaluated
export async function tick(ctx) {}                           // heartbeat, controls, claim, lease, run, gate, finish — one iteration
export function controls(rows) {}                            // pure: latest control.* per scope → {paused: string[], retries: Map, priority: Map}
```

`ctx = {queue, spawner, ledger, caps, judge, manifest, clock, worker}`; every
member is a port. `tick()` is the only function with a loop-free side-effect
sequence, so step 5's diagrams come from it directly.

### 3.3 core/caps

```js
/** @typedef {{name: string, args: string[]}} CapabilityRef */
/** @typedef {{env: Record<string,string>, argv: string[], cwd: string, guard: GuardConfig, deny: string[], input: object, timeout_ms: number}} Envelope */
/** @typedef {{read(credential: string, keys: string[]): Promise<Record<string,string>|null>}} SecretStore */

export function parseRef(text) {}                            // 'github.pr(repo)' → CapabilityRef | Refusal('capability.unknown')
export function resolve(catalog, refs, manifest) {}          // pure: → [{ref, credential, keys, scope}] | Refusal('capability.unknown'|'capability.scope')
export async function envelope(store, catalog, step, input, opts) {} // reads values once → Envelope | Refusal('capability.missing', {name})
export function guardConfig(catalog, refs) {}                // pure: deny paths + rule set generated from credentials.json
export function guard(config, command, ctx) {}               // pure, statement by statement → {allow: true} | {allow: false, rule}
export function scopeToken(manifestJob) {}                   // pure: needs.pb → {collections, verbs}; adapter mints the PocketBase token
```

### 3.4 core/manifest

```js
export function load(json) {}                                 // schema 2 or 3 → Manifest | Refusal('lockfile.schema'|'lockfile.unknown_key')
export function migrate(v2) {}                                // pure: schema 2 → 3 with files[] empty (hashes filled by composer)
export function hashFiles(reader, manifest) {}                // → [{path, sha256, owner}] using the composer's sha256
export function doctor(manifest, probes) {}                   // pure: probes = {tree, github, host} answers → findings[] with verdicts
export function checks() {}                                   // the fixed list: hashes, gate_files, ruleset, supply_chain, licence, legal, headers, controller, jobs_scope
export function validateTools(manifest) {}                    // tools[] collections ⊆ owned collections, verbs ⊆ access verbs
```

`doctor()` never performs IO: the adapter collects probe answers (a GitHub
ruleset read, a `git ls-files` with hashes, HTTP heads of legal routes) and a
missing probe becomes `BLOCKED: <probe>` in the finding, not an exception.

### 3.5 core/decisions and core/judge

```js
// core/decisions — the pure half of the decisions design (scripts/lib/decisions.mjs)
export const TRANSITIONS;                                     // the table decision_transition() enforces, mirrored for early refusal
export function canTransition(row, to, actor, byUser, evidence) {} // → {ok} | Refusal('decision.transition'|'decision.evidence'|'decision.actor')
export function debtOf(row, today, lastGate) {}               // → {points, reasons[]}
export function renderAdr(row) {}  export function parseAdr(text) {}
export function gateArgv(gate) {}                             // validated string → argv for execFile

// core/judge — the pure half of the judge design (scripts/lib/judge.mjs)
export function loadCatalog(files, {precedence}) {}           // tighten-only overrides → Catalog | Refusal('question.looser_override')
export function validateQuestion(q) {}
export function buildRequest(questions, state) {}             // head-truncation, redact for masked, digest for personal
export function route(question, answer, mode) {}              // total → {outcome, band, winner|value|probability, confidence}
export function eventPayload(q, answer, outcome, meta) {}      // never the state
export function floors(draft) {}                              // refuses judgment_id on the floor types → Refusal('judge.floor')
/** @typedef {{ask(req): Promise<{answers, request_id, latency_ms, adapter}>}} JudgeAdapter */
```

### 3.6 Ports implemented by adapters

| Port | Adapter today | Contract |
|---|---|---|
| `LedgerSink` | `scripts/db.sh` + sql-literal (scripts, jobs); `pg` pool (orchestrator, bot, whatsapp) | `insert(row) → id`; actor column is the caller's |
| `Queue` | `pg` with `job_claim()`, `lease_acquire()` | claim is one statement; `finish()` writes the row and its event in one transaction |
| `Spawner` | `node:child_process` with the Claude Agent SDK (`agent`), `execFile` (`module`, `command`); `claude -p` fallback | input on stdin as JSON, output as the last JSON line; exit code is evidence, not verdict |
| `SecretStore` | `project-env.mjs` readers over `~/.config/brotea/*.env`, `/etc/brotea/*.env` | values returned to the kernel only |
| `JudgeAdapter` | `mock`, `replay`, `record`, `typesafe` | 3 s timeout, breaker, `unavailable` never throws |
| `GitHub` | `gh` with fixed argv | `pr(repo).open|checks(sha)|merge`, `read(repo).ruleset` |
| `Deploy` | Coolify REST | `deploy(slug, sha, force) → deployment_id`, `poll(id)`, `version(url)` |
| `Notify` | `scripts/notify-telegram.sh` | Spanish text, buttons `ns:verb:id` ≤ 64 bytes |
| `ProjectDb` | PocketBase SDK in `runner/job-host.mjs` | scoped token from `scopeToken()` |

The interaction of these ports for one feature step is flow 1 of §7; step 5
draws it from `tick()`.

## 4. Cross-cutting

### 4.1 Error taxonomy

The kernel returns or throws one shape: `Refusal {code, reason, ...fields}`
where `code` is from a closed list and `reason` is one English sentence with no
credential. Codes by context: `registry.invalid`, `event.unregistered`,
`event.missing_key`, `event.pii`, `event.alias_deprecated`; `plan.invalid`,
`plan.constant_in_gate`, `step.output_invalid`, `step.timeout`,
`gate.blocked`, `lease.denied`, `job.exhausted`, `control.unknown`;
`capability.unknown`, `capability.missing`, `capability.scope`,
`guard.blocked`, `guard.unavailable`; `lockfile.schema`,
`lockfile.unknown_key`, `lockfile.adopt`, `doctor.probe_missing`;
`decision.transition`, `decision.evidence`, `decision.actor`,
`decision.duplicate`; `question.invalid`, `question.looser_override`,
`judge.floor`, `judge.unavailable`; `brick.unknown`, `brick.contract`,
`brick.required_by`, `brick.conflict`, `brick.template_range`,
`stack.render`. A refusal that stops a step is recorded as `FAIL` (the step's
fault) or `BLOCKED` (the environment's), never as an exception tail: the
mapping is `capability.*`, `guard.unavailable`, `doctor.probe_missing`,
`judge.unavailable`, `lease.denied` → BLOCKED; everything else → FAIL.

### 4.2 Transaction boundaries

| Boundary | What is atomic | Mechanism |
|---|---|---|
| Emit | one `events` row (+ its `ledger.schema_warning`) | single INSERT; the warning is a second statement in the same tx |
| Claim | `jobs` row → running + `job.started` | `job_claim()` function |
| Finish | `jobs` row terminal + `features.status` (when `on_pass`) + `job.<outcome>` event | one tx in the Queue adapter; the kernel hands it the rows and drafts |
| Lease | `leases` insert-or-deny | `lease_acquire()`; the event is emitted by the caller after the result |
| Decision | `decisions` update + `decision.<status>` | `decision_transition()` |
| Deploy stamp | `deployments` row closed + `features.status='deployed'` + `deployment.succeeded` | one tx; the ship step is the only writer |
| Doctor, judge, reducers | nothing: reads then one event | read-only role for reads |

Project code, GitHub, Coolify and PocketBase are outside every boundary: a
write there is followed by an event, and an event without a matching external
state is what the sweeper reports (`identity.partial`, `deploy.missing`).

### 4.3 Idempotency keys

| Operation | Key | Rule |
|---|---|---|
| Queue a job | `job_id` while live (`jobs_live_idx`) | the orchestrator grammar kept: `analyze-70`, `implement-70`, `ship-70`, `add-feature-70`, `new-project-<slug>`; plan steps `<plan>:<step>:<phase_run>` |
| Scheduled job run | `(slug, job, window)` by `scheduled_job.ran` row | unchanged from run-jobs.mjs |
| Gate run | `(plan, phase, gate, run_id)` | re-entry re-runs gates; a `run_id` is new per phase attempt |
| Deploy | `(project_id, commit_sha)` | a second deploy of the same SHA is a `NOTE` and no new container |
| Decision propose | normalised title within scope + any `rejection` match | `decision.duplicate` refusal |
| Judgment | `(question, version, state_sha)` for the mock/replay adapters | live calls are not deduplicated; calibration groups by digest |
| Emit | none by design | the ledger is append-only; callers own dedup through the keys above |

### 4.4 Logging and redaction

Logs are for the operator; events are for the ledger; neither holds a value
that `screen()` would flag. Rules: (1) every string reaching an event payload
passes `prepare()`; (2) error tails are `redact()`ed and cut to 500 chars
before `job.failed` (today's 1,200-char tail is cut after redaction); (3)
command text never enters `guard.blocked`, only the rule name and a sha256 of
the command; (4) a child's stdout is kept in `tmp/runs/<run_id>/<job_id>.log`
on the host for seven days, mode 0600, and referenced by `log_ref`; (5)
Spanish is allowed only in strings handed to the `Notify` port; (6) a log line
is `<iso> <level> <context> <code|type> <subject> <key=value…>` with keys from
the event's required set, so `grep` on a type finds both the log and the row.

### 4.5 Monitoring points

| Signal | Source | Consumer |
|---|---|---|
| Runner alive | `orchestrator.heartbeat` ≤ 15 s apart | Kuma monitor → topic 19 |
| Queue health | reducer `queue.depth` (queued, running, deferred, blocked, p50 duration) | `/queue`, nightly digest |
| Stuck features | reducer `stuck` vs `targets.sla_h` | `feature.stuck` + card |
| Merged not deployed | reducer `mergedNotDeployed` | `deploy.missing` + card |
| Plan honesty | reducer `planHonesty` | `plans/core.json#plan.honesty` |
| Ledger quality | `ledger.audited {unregistered, pii_hits}` | M2 |
| Lease safety | `lease.denied`, `lease.expired` counts; provocation gate | M9 |
| Credential surface | `capabilities.audit` probe gate; `guard.blocked` rate | M10 |
| Doctor | `project.doctored {fail, note, blocked}` nightly | M12–M14 |
| Judge | `judgment.unavailable` rate, breaker opens, `judgment.calibrated` | M15 |
| Decisions | `decision.debt_measured`, `decision.drifted` | M16 |
| Backups | `chassis.backup_completed {offsite}` age ≤ 26 h | M20 |

## 5. Implementation guidelines

- **Runtime and dependencies.** Node 22 ESM everywhere; `core/package.json`
  has `"dependencies": {}` and CI asserts it (M18). `pg`, `grammy`, the Agent
  SDK and the PocketBase SDK live in adapters only. No TypeScript in `scripts/`
  or `core/`; JSDoc typedefs carry the shapes and `// @ts-check` is allowed per
  file for editor help, never as a build step.
- **Purity.** A `core/` module imports `node:` builtins and `core/` siblings;
  IO arrives as a port argument. Every exported function has a test under
  `core/<context>/*.test.mjs` running with `node --test` and no network, no
  database, no clock (the clock is a port). Fixtures are real rows and real
  files captured from the host into `core/<context>/fixtures/`, never typed by
  hand; editing a fixture to pass a test is editing the evidence.
- **Closed key sets.** Every JSON contract in §2 refuses unknown keys with
  `Refusal('<thing>.unknown_key', {keys})`, the `MANIFEST_KEYS` rule of
  cli/brotea.mjs applied to registry entries, plans, lockfiles, questions and
  `credentials.json`. Payloads of events are the one open shape, because
  observed rows carry extras; the registry entry listing them is closed.
- **Naming.** English identifiers, `entity.action` event types, `kebab-case`
  files, `camelCase` functions, `snake_case` payload keys and SQL. Legacy
  identifiers in production (`visitas`, `pb-<slug>.env`, `job.retry_requested`)
  stay and are aliased, never renamed in a kernel PR.
- **Errors.** Throw or return `Refusal` only; never a bare `Error` from a
  `core/` export. Adapters translate library errors into refusals at the port
  boundary and attach `cause` for the log, not for the event.
- **Verdicts.** A gate module exports `run(ctx, targets) → GateResult`; it
  must return `BLOCKED` with `blocked_by` when a port it needs is absent and
  must never throw; `NOTE` is for a finding that is not a failure (seed drift,
  off-site backup missing with a local one present).
- **Transactions.** The kernel never opens one; it hands the Queue adapter a
  list of row changes and event drafts and the adapter commits them together
  (§4.2). A function that needs two tables in one commit is a PL/pgSQL
  function (`job_claim`, `lease_acquire`, `decision_transition`), appended to
  schema.sql and applied with `scripts/db.sh -f`.
- **Spawning.** Fixed argv arrays, `cwd` inside the worktree, the envelope's
  env only, `stdio: ['pipe','pipe','pipe']`, input as one JSON document on
  stdin, output as the last line of stdout parsed against `step.output`; a
  child that prints a credential is caught by `screen()` on its output before
  anything is stored.
- **Performance criteria.** `prepare()` < 1 ms on a 4 KB payload; a reducer
  linear in rows of its window (90 days ≈ 50k rows < 200 ms); `job_claim()` is
  one index scan; doctor offline < 10 s per repo; spawn overhead < 200 ms;
  judge call budget 3 s with breaker. None of these are throughput goals: one
  worker, concurrency 1, is the design (03 §0).
- **Migration discipline.** Every DDL is a numbered file under `schema/`, its
  text appended to schema.sql, applied in a PR whose gate runs the reducers on
  a dump first (R4); a type flips `warn → strict` in its own PR quoting four
  weeks of zero `ledger.schema_warning` rows for that type (R2).
- **What SOLID buys here, and only here.** Dependency inversion is the ports:
  it is what lets CI run every kernel test without a database (C2). Interface
  segregation is why `LedgerSink`, `Queue` and `Spawner` are three objects: the
  bot needs the first, the runner all three, and a job host the first and a
  scoped `ProjectDb`. Nothing else from the catalogue changes a decision.

## 6. Validation questions, answered

**Domain correctness.** The model reflects the factory as it runs: the job
grammar, the scheduled-job window rules, the lockfile fields, the access and
field vocabularies and the decisions and judge designs are reused, not
reinvented; the new rows (`jobs`, `leases`) exist only where a row lock is the
mechanism. Every business rule of CLAUDE.md is an invariant with a gate
(CI-only merge → I-R6; no `approvals` write → no port touches the table and the
runtime role lacks INSERT on it, to be added in the Phase 0 grant PR; max 3
retries → I-R4; English and Spanish → §4.4 rule 5). The ubiquitous language is
one table (§1.2) and the event names in §1 are the registry's, so docs, code
and rows share spellings.

**Technical feasibility.** The patterns are the repo's own (pure modules with
fixtures, events as the control plane, fixed argv), extended with three
PL/pgSQL functions and a port layer. Scale is bounded by design: one worker,
tens of jobs a day, 50k events per quarter; the indexes in §2.1 cover every
reducer's scan. Performance goals in §5 are an order of magnitude above need.
The risk is not load but cut-over (R1, R4), which §4.2 and the roadmap's
differential proof address.

**Implementation clarity.** Each context has one writer of its truth (the
runner for `features.status` and `jobs`, the ship step for `deployments`,
`decision_transition()` for `decisions`, the composer for `brotea.json`) and
every other actor reads. Interfaces are ESM signatures with typed inputs and a
single error shape; adapters are listed with their contracts; a new stack,
brick, plan, question, capability or event type is a JSON file plus the
validator that already exists, so the engine does not grow.

## 7. Hand-off to step 5 (sequence diagrams)

Draw these flows in this order; each one crosses at least two boundaries of
§3.6 and has a gate that proves it.

1. **`tick()` for one feature step** (§3.7 expanded): claim → lease → envelope
   → spawn → output validation → gate → finish, with the `lease.denied` and
   `capability.missing` branches and the events of each arrow.
2. **Ship**: `feature.pr_merged` on the head SHA → doctor pre-flight →
   `coolify.deploy` → poll → `/version.json` and locale routes → stamp
   transaction (`deployments`, `features.status`, `deployment.succeeded`) and
   the `deployment.failed` branch with the rollback button.
3. **Wall versus fault**: non-zero exit → `classifyFailure()` regex → judge in
   shadow → `job.deferred` without attempt or `job.failed` → `job.blocked` →
   Telegram `retry` → `control.retry_requested` → re-queue with guidance.
4. **Build-out phase with the differential proof**: baseline gates → step →
   gates on merged main → `gate.evaluated` per assertion → legacy script the
   same day → verdict diff → `plan.phase_completed` or `plan.phase_blocked`.
5. **Decision round trip**: `propose` → card → button press (`actor='human'`)
   → `decision_transition()` → merged PR → `implement` → audit gate →
   `verified` → later FAIL → `decision.regressed`.
6. **Out-of-process project job**: scheduler step → due calculation → lease →
   `scopeToken()` → `runner/job-host.mjs` with scrubbed env → `ctx.event` pipe
   → `scheduled_job.ran|failed` → alert buttons.
7. **Doctor and fleet migration**: lockfile load → probes (tree, GitHub
   ruleset, routes) → findings → `project.doctored`; then `fleet migrate` →
   per-repo PR → checks on the head SHA → merge or `fleet.migration_red`.
8. **Front-door write with a judgment**: Twilio POST → contact → manifest
   `tools[]` → `judge.ask` (intent, confirms_write) in shadow → tool refusal or
   PocketBase write → domain event with `judgment_id`, never the body.
