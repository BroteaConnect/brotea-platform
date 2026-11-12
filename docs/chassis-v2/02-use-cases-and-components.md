# Chassis v2 — use cases and components (step 2 of 5)

Date: 2026-10-02. Input: 00-idea.md, 01-idea-refinement.md. Feeds: steps 3, 4, 5.
Grounding: CLAUDE.md, docs/platform.md, orchestrator/src/index.js,
scripts/run-jobs.mjs, cli/brotea.mjs, .claude/agents/*.md, schema.sql,
factory-templates/_chassis/chassis.json, and the audit's verified missing use
cases (`informe/04`, quoted as `<scope>-<id>`). Headless pipeline: everything a
role card would ask is inferred here and marked **assumption** where the tree
does not back it. Event and gate names are the proposal for the registry of
step 4; names already written today are kept (CLAUDE.md "Language").

## 1. Actors

| Kind | Actor | Enters through | Trust |
|---|---|---|---|
| Primary | Owner / team | Telegram topics, buttons, `/retry`, `/idea`, decision cards | `users` allowlist; every press is an `actor='human'` event with `users.id` |
| Primary | Business manager | WhatsApp (`whatsapp_contacts`) | tool-scoped agent over one project's PocketBase; never the chassis |
| Primary | Visitor / lead | HTTPS to a generated app, landing form, WhatsApp as a stranger | unauthenticated; consent and data rights are first-class |
| Primary | Factory operator | host shell, `brotea` CLI, `node scripts/*.mjs` | full host; every action still goes through `emit()` |
| Primary | Brick / composer author | feature-templates/, templates/, plans/, questions/ | PR to brotea-platform; CI validators |
| Secondary | Reviewer bot, GitHub, Coolify, PocketBase, Supabase Auth, Twilio, Brevo, TypeSafe Jev | capability adapters | reached only through a declared capability |
| System | Runner, ledger reducers, scheduled jobs, doctor, judge | kernel modules | `actor` ∈ {orchestrator, agent, bot, whatsapp, job, doctor, judge} |

## 2. System boundary and use case map

Inside the boundary: `brotea-core` (ledger, runner, capabilities, manifest,
judge, decisions, composer). Outside: project code (always a child process),
every external service, and humans. Humans never write the ledger or
`decisions` directly; a button press is an event first.

```mermaid
flowchart LR
  owner([Owner / team]) --- tg[Telegram adapter]
  pm([Business manager]) --- wa[WhatsApp adapter]
  visitor([Visitor / lead]) --- app[Generated app]
  op([Factory operator]) --- cli[brotea CLI]
  author([Brick / plan author]) --- cli
  subgraph core [brotea-core]
    direction TB
    L[Ledger<br/>UC-01..04]
    R[Runner<br/>UC-05..11]
    C[Capabilities<br/>UC-12..16]
    M[Manifest + doctor<br/>UC-17..23]
    J[Judge<br/>UC-24..25]
    D[Decisions<br/>UC-26..27]
    K[Composer<br/>UC-28..30]
  end
  tg --> R & D
  wa --> M
  app --> M
  cli --> R & M & K & D
  R --> L & C & J
  M --> L
  D --> L
  J --> L
  K --> M
  C --> ext[(GitHub · Coolify · PocketBase · Supabase Auth · Twilio · Brevo · Jev · S3)]
```

Dependencies between use cases: UC-05, UC-06 and UC-18 `include` UC-12 (every
step is spawned through capabilities) and UC-01 (every transition is emitted);
UC-10 `includes` UC-17 (doctor runs before a deploy is stamped); UC-24 `extends`
UC-05 at intake (shadow only); UC-26 `includes` UC-01 and UC-06 (the gate that
proves `verified` is a plan gate).

## 3. Use case specifications

Format per use case: scope · actors · preconditions · main flow · alternatives
(A) · exceptions (E) · postconditions (events emitted, gate that verifies) ·
business rules. "BLOCKED" always carries the name of what could not run.

### 3.1 Ledger

#### UC-01 Emit a registered event
Scope: kernel `ledger.emit()`; the only write path of chassis state.
Actors: any system actor; adapters on behalf of humans.
Preconditions: event registry loaded (`registry/events.json`); DB role is the runtime role (INSERT only on `events`).
Main flow: 1. Caller builds `{type, subject:{kind,id}, caused_by:<events.id|null>, payload}`. 2. `emit()` resolves the type (or its `alias_of`), checks required keys and types. 3. PII screen rejects phone, e-mail, token and connection-string shapes in any string value. 4. Row inserted; new id returned to the caller for chaining.
A1: type is in `warn` mode → row inserted, `ledger.schema_warning` emitted beside it. A2: legacy type with `alias_of` → stored under the registered name, legacy name kept in `payload.legacy_type`.
E1: unregistered type in `strict` mode → throw; nothing written; caller reports BLOCKED. E2: PII hit → throw with the key path, never the value. E3: an UPDATE/DELETE on `events` under the runtime role → Postgres denies (append-only).
Postconditions: exactly one row or none; `subject` and `caused_by` set. Gate: `plans/core.json#ledger.emit` (fixture suite + the append-only provocation of M3).
Rules: no credential ever enters a payload (CLAUDE.md); registered names are English, legacy names stay as aliases (R15).

#### UC-02 Register or evolve an event type
Scope: registry as data (`registry/events.json`) plus a migration record (decisions-u10, docs-uc-event-vocabulary).
Actors: brick/plan author; CI validator.
Preconditions: a PR touching the registry.
Main flow: 1. Author adds `{type, version, mode, required, pii, description}` or bumps `version` with a `migrations[]` entry (from, to, rule). 2. `node scripts/registry.mjs --check` validates against fixtures taken from real rows per type. 3. CI green → merge → the next `emit()` uses the new shape. 4. `registry.type_changed` emitted on first use after deploy.
A1: new type starts in `warn`; a later PR flips it to `strict` quoting four weeks of zero warnings (M2).
E1: fixture of an existing row fails the new shape → CI red; the shape is not changed.
Postconditions: registry and docs/events.md (rendered from the registry) agree. Gate: CI job `registry-check`.
Rules: a type is never deleted; it is `deprecated` with a successor.

#### UC-03 Reconstruct a timeline and explain an incident
Scope: reducer `timeline(subject)` and `reach(commit|job)` over rows (decisions-u4, r2-2-u07, quality-u08).
Actors: owner (Telegram `/timeline`), operator (CLI).
Preconditions: the subject exists; rows carry `subject` and `caused_by` (post step 1; legacy rows joined by payload ids).
Main flow: 1. Caller asks `brotea timeline feature:70`. 2. Reducer walks `caused_by` edges from the subject's rows and groups by job, gate, judgment, deploy. 3. Output is JSON (`--json`) or a Spanish card for Telegram. 4. `timeline.read` emitted with the subject (not the content).
A1: `reach job:implement-70` lists capabilities granted (UC-12) and credential names touched (UC-16), never values.
E1: subject unknown → `NOTE: no rows`, exit 0, nothing emitted.
Postconditions: read-only. Gate: fixture test of the reducer on a recorded incident (the 2026-09-06 crash loop, `estate.incident`).
Rules: reducers are pure; plumbing supplies rows.

#### UC-04 Nightly ledger audit and stuck-state sweep
Scope: reducers `ledger.audit`, `features.stuck`, `merged_not_deployed`, `jobs.blocked`, `decisions.debt` run by a platform job (orchestrator-u05, agents-u01, deploy-u11).
Actors: scheduled job (system); owner receives the digest.
Preconditions: platform job registered in `plans/platform-jobs.json`.
Main flow: 1. Job reads rows of the trailing window. 2. Each reducer returns findings with evidence ids. 3. `ledger.audited {unregistered, pii_hits}`, `feature.stuck {feature_id, status, age_h}`, `deploy.missing {feature_id, merged_at}` emitted per finding, each with a button (`retry`, `timeline`). 4. Digest to the tools topic in Spanish.
A1: no findings → one `ledger.audited` row with zeros; no message.
E1: DB unreachable → `job.failed`, alert to topic 19; the sweep never auto-fixes.
Postconditions: M2, M6, M7 computable. Gate: `plans/core.json#sweeper` (fixtures with one stuck feature per status).
Rules: a sweep alerts within one scan tick of the SLA (M6); it never changes a status by itself.

### 3.2 Runner

#### UC-05 Feature lifecycle on the runner
Scope: `plans/feature.json`: intake → analyze → implement → review → merge on head SHA → deploy → docs → `deployed`. Replaces orchestrator/src/index.js `scan()` cases 2–4.
Actors: owner (Telegram `/feature`, `/idea`); runner; agent steps (analyst, implementer, reviewer, documenter); GitHub, Coolify; judge (shadow).
Preconditions: `features` row `proposed`; project not archived; no lease held by another plan (UC-08).
Main flow: 1. Runner baseline: reads status, picks the next runnable step. 2. Acquires lease `project:<slug>`. 3. Spawns `analyze` with `{db.read, judge(feature.readiness)}`; typed output `{use_cases, model_changes, plan, questions[]}`. 4. Gate `analysis.shape` PASS → `feature.analyzed`, status `approved` (no human gate). 5. Spawns `implement` in worktree with `{git.worktree(repo), db.read}`; output `{branch, tests:{cmd, ok}}`. 6. Gate `tests.green` runs the project's test command in a child process (never trusts the claim; agents-u02, quality-u12). 7. Spawns `review` → findings persisted; HIGH blocks (agents-u03, max 3 fix loops). 8. Step `pr.open` with `github.pr(repo)`; gate `ci.green(head_sha)` reads checks of the exact SHA (agents-x03). 9. Step `pr.merge` → `feature.pr_merged {sha}`; status `in_review` → ship (UC-10). 10. Step `docs` (documenter) opens its own PR, followed to merge (agents-u07); `feature.documented`. 11. Status `deployed` written once by the ship step.
A1: `source='template'` → skip analyze, step `add-feature` (composer) then from step 8. A2: judge says `brick_match` in act mode → same as A1 with `judgment_id` on `feature.routed` (agents-u10). A3: analyst returns `questions[]` → `feature.needs_clarification` with buttons; status stays `analyzing`; owner answers in reply (orchestrator-u10).
E1: gate FAIL → evidence handed back to the producing step; after 3 attempts `job.blocked` + alert (CLAUDE.md max 3). E2: CI red → `feature.ci_red {sha}`; never merged. E3: PR closed without merge → UC-11. E4: project code tries to run inside the runner process → refused by UC-18.
Postconditions: every transition has a `feature.*` row with `caused_by` = the `job.*` row; `features.status` written by the runner only. Gate: `plans/feature.json` self-gate per phase plus M8 (every merged feature ends `deployed` or has `deployment.failed`).
Rules: exit 0 is never done; the verify gate is. The agent never writes `approvals`.

#### UC-06 Run a build-out plan phase
Scope: `plans/estate.json`, `plans/social.json`, later `plans/core.json`; replaces coordinator, estate- and social-orchestrator loops.
Actors: runner; verifier gate scripts; owner (phase cards).
Preconditions: plan validated by `node scripts/plan.mjs --check`; gates named by id with a command.
Main flow: 1. Baseline: run every gate of the current phase; all PASS → `plan.phase_completed` and move on (idempotent re-entry). 2. Next runnable step by dependency order. 3. Lease (UC-08). 4. Step runs with declared capabilities; typed output. 5. Gates run on **merged main and deployed URLs**, never on a worktree. 6. `gate.evaluated {plan, phase, gate, verdict: PASS|FAIL|NOTE|BLOCKED, evidence}` per gate. 7. Phase closes only with FAIL = 0 and every BLOCKED named with a reason.
A1: differential proof (R1, M4): the same phase run by the legacy script the same day; verdict diff per assertion id must be empty before the legacy script is deleted.
E1: FAIL → same step retried with the evidence, max 3 → `plan.phase_blocked` + alert. E2: gate cannot run (missing tool, credential, host) → `BLOCKED` with the name; never silently PASS (00-idea.md). E3: a gate that reads a project constant from code → refused by the plan validator; constants live in `targets` of the plan (R3).
Postconditions: M5 holds. Gate: `plans/core.json#plan.honesty` (reducer over `plan.phase_completed` ⨝ `gate.evaluated`).
Rules: NOTE never counts as PASS; a phase closure is recorded where the plan lives (decisions-u12).

#### UC-07 Operator loop: retry, pause, resume, cancel, expedite
Scope: runner control commands as events (orchestrator-u02, u03, u04, u06, agents-u06, orchestrator-u01, u15).
Actors: owner (Telegram buttons/commands), operator (CLI).
Preconditions: command maps to a registered `control.*` type.
Main flow: 1. Human presses `retry:<job_id>` (or `/retry <id> "<guidance>"`). 2. Bot emits `control.retry_requested {job_id, by, guidance}` (actor human). 3. Runner's next tick sees the control row newer than `job.blocked`, re-enqueues with guidance injected as typed input. 4. `job.queued {caused_by}`.
A1: `control.paused {scope: factory|project}` → runner finishes the running step, claims nothing new; `control.resumed` reverses. A2: `control.cancelled {feature_id}` → running job killed, worktree pruned (UC-11 cleanup), status `rejected`. A3: `control.priority {feature_id, rank}` → queue order key. A4: `/queue` → reducer `queue.depth` answers depth, blocked list (dead-letter) and ETA from the trailing median duration.
E1: command on an unknown job → bot answers in Spanish, emits nothing.
Postconditions: the control row is the only authority; the runner never reads chat. Gate: `plans/core.json#runner.controls` (fixture: paused factory claims zero jobs for N ticks).
Rules: max 3 retries on the same failure, then stop and notify; a human retry resets the budget once.

#### UC-08 Project lease and build-out reservation
Scope: `leases` row per project (`FOR UPDATE SKIP LOCKED`), the fix for the 2026-09-06 crash loop (orchestrator-u07, M9).
Actors: runner; any plan; operator (`brotea lease <slug> --hold 2h --reason`).
Preconditions: Postgres queue in place (00-idea.md technology direction).
Main flow: 1. Before a step touching project `<slug>` (implement, provision, deploy, job), the runner tries `INSERT … ON CONFLICT DO NOTHING` on `leases(slug)` with holder, ttl. 2. Success → `lease.acquired`; step runs; `lease.released` on exit, including on crash (finally + ttl expiry). 3. Conflict → `lease.denied {holder}`; step deferred, not failed.
A1: operator reservation for a build-out session → lease with reason; the feature plan defers that project until release.
E1: ttl expired with holder alive → sweeper (UC-04) emits `lease.expired` and alerts; no automatic steal.
Postconditions: zero overlapping `job.started` per slug. Gate: provocation test: two concurrent provision runs on one slug, one must be denied.
Rules: a lease is per project, not per host; it never blocks read-only steps.

#### UC-09 Wall versus fault: limits and expired sessions
Scope: failure classification of agent steps (today `waitFor()`, orchestrator/src/index.js) and re-authentication (orchestrator-u12, r2-1-u13).
Actors: runner; judge (shadow, `job.failure_class`); owner.
Preconditions: agent step ended non-zero or timed out.
Main flow: 1. Runner classifies with the regex rule; judge asked in shadow with the tail digest only (state_sha, never the text). 2. `limit` → `job.deferred {minutes}` and re-enqueue at the reset time + 2 min; the attempt budget is not spent. 3. `fault` → `job.failed {attempt, final}`; on final `job.blocked` + alert.
A1: `OAuth session expired` → `auth.session_expired` with a Telegram button `reauth`; the owner completes the device flow from the phone; `auth.session_restored` resumes claims.
E1: judge and regex disagree → recorded as `judgment.made` disagreement; the regex acts (R6).
Postconditions: no attempt consumed by a wall. Gate: `wait-for.test.mjs` pattern extended with Agent SDK error shapes; calibration row in M15.
Rules: the Agent SDK version is pinned in the factory manifest; `claude -p` stays as the fallback adapter.

#### UC-10 Ship: deploy, stamp, verify, roll back
Scope: step `ship` of `plans/feature.json` and `brotea deploy <slug> [--sha]` (deploy-u01, u02, u11, u12, deploy-g03, orchestrator-g01).
Actors: runner; Coolify; doctor (UC-17); owner.
Preconditions: `feature.pr_merged` on main; CI green on that SHA; project not archived; lease held.
Main flow: 1. Doctor pre-flight on the repo (UC-17) → FAIL aborts with `deployment.blocked {findings}`. 2. Resolve-or-create the Coolify app via `coolify.deploy(slug)`; provisioning (component P) idempotent. 3. Trigger deploy with `force=true` and the head SHA; `deployment.started`. 4. Poll until finished; read `/version.json` and the routing pre-flight (port label, health host). 5. Content sanity beyond version (agents-u08): one locale route per shipped language returns 200 with the built commit. 6. `deploy.stamped`, `deployment.succeeded {sha, url}`; `features.status='deployed'`; `deployments` row closed.
A1: `--sha <x>` re-deploys a known commit (hotfix or rollback) with the same gates; `deployment.rolled_back {from, to}` when `to` is older than main. A2: Telegram button `rollback` on a failed deploy card → control event → A1.
E1: Coolify reports failure or the health check does not pass → `deployment.failed {sha, reason, log_ref}`, old container keeps serving, alert with buttons `retry|rollback|log`. E2: CI red or in progress on that SHA → wait up to the job window, then `deployment.blocked_ci_red`.
Postconditions: M8; `deployments` and ledger agree. Gate: `plans/feature.json#ship` plus `deploy.verify` reading the live URL.
Rules: CI green on the exact head SHA is the only deploy gate; a monitoring silence window (deploy-u09) is an event `monitor.silenced {until}` consumed by the Kuma adapter, never a manual toggle.

#### UC-11 Recover a feature whose PR was closed or whose job was killed
Scope: cleanup and re-entry (agents-u09, agents-x12, orchestrator-u13).
Actors: runner sweeper; owner.
Preconditions: `features.pr_url` set and PR state CLOSED, or a `job.started` with no terminal row past the timeout.
Main flow: 1. Sweeper detects the condition. 2. Worktree pruned (`scripts/prune-worktrees.mjs`), lease released, `feature.pr_closed {pr}` or `job.orphaned {job_id}` emitted. 3. Status returned to `approved` with a Telegram card offering `retry|reject`. 4. On retry the implementer receives the previous branch name as input, never a fresh start by default.
E1: branch deleted on the remote → `NOTE` in the card; fresh implementation on retry.
Postconditions: no feature stays `implementing`/`in_review` with a dead PR. Gate: fixture test of the sweeper with a CLOSED PR row.
Rules: nothing is deleted on the remote by the sweeper.

### 3.3 Capabilities

#### UC-12 Spawn a step with declared capabilities
Scope: `capabilities/spawn()`; the credential envelope (r2-1-g02, g03, g04, g21; r2-1-u09, u12).
Actors: runner; step (agent or Node module); credential store.
Preconditions: step declares `needs: ["db.read", "github.pr(repo)", …]` in the plan; `credentials.json` maps each capability to a location and a scope.
Main flow: 1. Runner validates the declaration against the catalog. 2. Resolver reads each secret once, from `~/.config/brotea/*.env` or the host keyring, inside the kernel. 3. Child spawned with a scrubbed env: only the declared keys, `BROTEA_STEP`, `BROTEA_CAPS` (names). 4. Deny rules and the Bash guard config for that step are generated from the same catalog and passed as the harness settings. 5. `step.spawned {step, caps[]}` (names only).
A1: capability absent on this host → `BLOCKED: secrets.read(brevo)`; never a silent skip (R7). A2: `db.read` → a read-only Postgres role, not `DATABASE_URL`.
E1: step asks at runtime for a key not declared → not in env; the attempt is a `guard.blocked` (UC-13).
Postconditions: M10 (env keys ⊆ declared). Gate: `capabilities.audit` runs every plan step with a probe that dumps key names and diffs against the declaration.
Rules: one definition for locations, deny rules and the guard; a capability is data, the catalog never grows code.

#### UC-13 Guard provocation and `guard.blocked`
Scope: the Bash guard as a Node module with fixed argv (replacing guard-bash.sh and `jq`), fail-closed (r2-1-u02, u04, r2-3-x09, r2-1-x11).
Actors: agent step; guard; ledger.
Preconditions: guard installed as a PreToolUse hook with its config generated per step.
Main flow: 1. Agent runs a command. 2. Guard parses statement by statement (the `DELETE … ; DELETE FROM audit_log;` lesson). 3. Match on a deny shape (`printenv`, `node -e process.env`, `git -C`, `psql -f`, edits to the guard or settings, `DELETE` without `WHERE`) → exit 2 with the rule name. 4. `guard.blocked {step, rule}` emitted; the command text is never stored.
A1: command touches a path outside the worktree → blocked with `rule: cwd`.
E1: guard cannot parse or its dependency is missing → fail closed (block, `guard.unavailable`), never fail open.
Postconditions: provocation suite green. Gate: `scripts/metrics/guard.test.mjs` with the four bypass shapes confirmed by the audit.
Rules: the guard is generated, never hand-edited in a step; a step cannot edit its own guard (the file is outside its write scope).

#### UC-14 Identity-plane operation as an audited event
Scope: grant, revoke, break-glass open/close, e-mail change, recertification (r2-0-u01..u13, x11; auth-grant.mjs, auth-breakglass.mjs).
Actors: operator; Supabase Auth; PocketBase; owner notified.
Preconditions: capability `identity(slug).admin`; operation runs as a Node module, not a shell.
Main flow: 1. `brotea auth grant <slug> <email> <role> --by human:<id> [--dry-run --json]`. 2. Module applies the change on Supabase Auth and the app's PocketBase in that order. 3. `identity.granted {slug, subject_hash, role, by}` (e-mail hashed, never stored). 4. Telegram line to the project's topic.
A1: break-glass → `identity.breakglass_opened {ttl}`; a platform job closes it at TTL and emits `identity.breakglass_closed`; an open door past TTL is a FAIL in the doctor. A2: quarterly recertification job lists active grants per project with buttons `keep|revoke` → each answer is a human event.
E1: one instance unreachable → the applied half is recorded, `identity.partial {pending}`; the sweeper retries and alerts; never reported as done.
Postconditions: M11. Gate: `auth-e2e` plus a reducer asserting every grant has an event.
Rules: no break-glass without TTL; deletion of an identity is a data-right flow (UC-20).

#### UC-15 Rotate a chassis credential
Scope: rotation and propagation (deploy-u06, r2-1-u07, r2-2-u02, r2-0-u06, docs-uc-secrets-inventory).
Actors: operator; capability store; services (bot, whatsapp, orchestrator-on-runner), Coolify envs, project PocketBases.
Preconditions: `credentials.json` lists the consumers of each secret (service units, Coolify apps, env files).
Main flow: 1. `brotea secret rotate <name>` generates or accepts the new value on stdin (never argv). 2. Writes the new value to every listed location; restarts the listed units (`service.restarted {unit, reason}`). 3. Verifies each consumer with its health probe. 4. `secret.rotated {name, consumers[], ok}`; `last_rotated` kept in the inventory.
A1: `--check` reports age per secret and consumers that are not in the inventory (drift).
E1: a consumer probe fails → old value restored on that consumer, `secret.rotation_failed`; rotation is never half-applied silently.
Postconditions: inventory and reality agree. Gate: doctor check `secrets.inventory` (age ≤ policy, no orphan consumer).
Rules: values never appear in events, logs or Telegram.

#### UC-16 Deliver a project job secret and audit what a job touched
Scope: `jobs-<slug>.env` through the capability layer (r2-2-u10, r2-1-u08).
Actors: operator; manager (asks on WhatsApp, A1); runner; project job (child).
Preconditions: manifest v3 `jobs[].needs` declares the secret names and the PocketBase collections and verbs.
Main flow: 1. Operator stores the value with `brotea secret set jobs/<slug>/<KEY>` (stdin). 2. At run time the runner spawns the job with only the declared keys and a PocketBase token scoped to the declared collections (UC-18). 3. The child reports which keys it read through the ctx accessor; `job.secrets_touched {names[]}`.
A1: the manager asks "did the automation run" → the front door answers from `scheduled_job.ran` rows (frontdoor-u08).
E1: job reads an undeclared key → absent; `capability.denied {job, key}`.
Postconditions: `reach` (UC-03) can answer what a job could have used. Gate: `capabilities.audit` for jobs.
Rules: a project repo never holds a secret; `--dry-run` still receives the keys but `ctx.event/notify/alert` are inert (run-jobs contract kept).

### 3.4 Manifest and project isolation

#### UC-17 Doctor an app against manifest v3
Scope: `brotea doctor --app <path> [--json]` (composer-u03, quality-u06, u07, r2-2-g03, r2-4-g01, M12, M13, M14).
Actors: operator; nightly platform job; ship step (pre-flight).
Preconditions: `brotea.json` v3 with stack, bricks (version, file hashes, owner: owned|seed), wires, services, jobs, tools, licence, visibility, data_controller.
Main flow: 1. Lockfile parsed and validated against the schema. 2. For each owned file: hash must match → FAIL on mismatch; seed drift → NOTE with age. 3. Gate materialised files (CI workflow, test, stamp, Dockerfile) at the pinned version and unedited. 4. GitHub ruleset present on main with the required check name pinned (via `github.read(repo)`); absent → FAIL. 5. Supply chain floor: lockfile present, `npm ci` only, base image by digest. 6. LICENSE, legal pages in every shipped language, security headers, data_controller non-empty. 7. `project.doctored {slug, findings:[{check, verdict, evidence}]}`.
A1: `--fix` is refused; the doctor never writes (quality metrics rule). A2: fleet mode `brotea doctor --fleet` writes one row per project and a digest.
E1: GitHub API unavailable → the ruleset check is `BLOCKED: github.read`, other checks still run.
Postconditions: M12–M14 computable per repo. Gate: the doctor is itself a gate of `plans/core.json#manifest`; fixtures from the twelve clones before `strict`.
Rules: a hole is NULL with a reason, never a zero (00-idea.md).

#### UC-18 Run a project job or hook out of process with declared scope
Scope: `jobs/*.mjs` and PocketBase hooks under isolation (r2-2-u03, u05, u08, g01, g07, g12).
Actors: runner (scheduler step); project job (child); PocketBase.
Preconditions: manifest `jobs[]` entries `{name, when, needs:{secrets[], pb:{collections[], verbs[]}}}`; only the main checkout is scanned.
Main flow: 1. Scheduler step computes due jobs (same `isDue` rules: window, grace, 3-failures-a-day, mute). 2. For each due job: lease (UC-08), spawn `node runner/job-host.mjs <slug> <job>` with the scrubbed env and a scoped PocketBase token. 3. The child gets `ctx = {pb, env, notify, alert, event, judge, log, now, slug, dryRun}` where `ctx.event` is a pipe to `emit()` in the parent. 4. `scheduled_job.ran {ok, ms}` or `scheduled_job.failed`.
A1: rehearsal against a copy (`--against backup:<date>`) restores a snapshot PocketBase in a throwaway container and points `ctx.pb` there (r2-2-u08).
E1: job of an archived project → skipped with `scheduled_job.skipped {reason: archived}`. E2: job exceeds its declared collections → the token denies; `capability.denied`.
Postconditions: no project code runs with chassis credentials or in the chassis process. Gate: differential fixture with the first consumer (project 14 agenda and digest) producing identical rows under both runners.
Rules: a `jobs/*.mjs` merge cannot widen its own scope: `needs` lives in the manifest, which the doctor checks against the PR (r2-2-u04).

#### UC-19 Fleet migration by PR
Scope: brick bump, gate version, base image, lockfile refresh, licence retrofit, font withdrawal (r2-3-u03, u05, u08, u12, r2-4-u05, u10; fleet-sync.mjs, brick-sync.mjs, ship-pr.mjs).
Actors: operator or platform job; composer; GitHub; reviewer bot.
Preconditions: a change in templates/ or feature-templates/ merged in brotea-platform; canary green.
Main flow: 1. `brotea fleet migrate <change> [--only slug,…] [--no-merge]` computes per repo the plan (UC-28) from its lockfile. 2. Per repo: worktree, apply, `brotea doctor`, PR via `github.pr(repo)`. 3. `readChecks` waits for checks to register, then watches the head SHA. 4. Green → squash merge → `fleet.migrated {slug, change, pr}`; red → PR left open, `fleet.migration_red {slug, pr}`.
A1: dependency or trust-surface change → `--no-merge` by policy; a human merges from the PR card (r2-3-u09, r2-2-u04). A2: vulnerability advisory → migration opened from `npm audit --json` with the advisory id as `caused_by`.
E1: a repo without lockfile provenance → `BLOCKED: adopt` with the `template sync --adopt` hint.
Postconditions: every repo's lockfile names the catalog commit it was built from. Gate: canary matrix (every template × every brick it claims) green before the sweep starts.
Rules: never merges on red; never pushes to main; one PR per repo per change.

#### UC-20 Compliance surface: controller, consent, licence, legal pages, deletion
Scope: data controller identity, consent per contact, licence choice at birth, legal pages, data-right requests (r2-4-u04, u08, u09, r2-5-uc-form-who-holds-my-data, r2-5-uc-data-deletion, frontdoor-u12, bricks-uc-consent, r2-0-x11).
Actors: owner (at `/idea`), visitor/lead, business manager, front door, doctor.
Preconditions: manifest fields `licence`, `visibility`, `data_controller {name, email, address}`; bricks `legal-pages` and `consent` in the catalog.
Main flow: 1. At intake the bot asks licence (MIT default) and visibility with buttons; the answers are human events and manifest fields. 2. Compose installs `legal-pages` (privacy, terms, imprint) in every shipped language, rendered from the manifest, and a consent record per form and per WhatsApp contact. 3. The landing form shows the controller and the deletion path before submit. 4. A visitor or lead asks for deletion (form, e-mail to the controller, or `BAJA`-class message) → `data_request.received {project, kind, subject_hash}` with a card to the project topic. 5. The manager or a job fulfils it: rows anonymised in PocketBase and the CRM, `data_request.fulfilled {within_h}`; identity deleted through UC-14 when there is an account.
A1: private client project → `visibility: private`, repo created private, no LICENSE but a `proprietary` notice; the doctor accepts that pair only together.
E1: a request older than the policy window (30 days, **assumption**) and unfulfilled → the sweeper alerts daily.
Postconditions: doctor checks 6 of UC-17 PASS; consent rows carry text and date. Gate: `plans/core.json#compliance` reading the deployed legal routes and one consent fixture per brick.
Rules: consent is never flipped by a judgment; `lead.consent_given|revoked` are written by the regex floor or a human.

#### UC-21 Front-door turn through manifest tools
Scope: whatsapp/ as a manifest-driven adapter (bricks-uc-agent-front-door, frontdoor-u03, u04, u05, u07, u11, u14).
Actors: business manager; front door; project PocketBase; runner (feature requests).
Preconditions: manifest `tools[]` lists the tool names, their collections and verbs; contact row exists.
Main flow: 1. Twilio POST → signature check → contact → project → tool catalog loaded from the manifest. 2. Model runs with those tools only; read tools answer; write tools emit a domain event with `judgment_id` when the judge classified the intent (shadow until promoted). 3. `request_feature` creates a `features` row `proposed` with `source='whatsapp'` → UC-05; the manager can ask status (`feature.status` read) or withdraw (`control.cancelled` by `actor='whatsapp'` with the contact id).
A1: a second project turns the front door on by adding `tools` and a contact; no code change. A2: owner's yes for a reserved decision from WhatsApp is accepted only for contacts with role `owner` mapped to a `users.id` (frontdoor-u07). A3: contact switches language → `locale` updated, confirmed in that language.
E1: stranger → lead and consent request as today; media-only → dropped and logged; rate limits as today.
Postconditions: every write has an event with the contact id, never the body. Gate: tool catalog validated by `brotea list tools --app`; replay test of a recorded conversation against the mock adapter.
Rules: the front door never reaches the chassis; a feature request is a row, not a job.

#### UC-22 Archive or quarantine a project
Scope: `brotea project archive|quarantine|restore <slug>` (deploy-u05, r2-2-u01, orchestrator-u14, r2-0-u07, r2-2-u05).
Actors: owner (button), operator; Coolify, Kuma, GitHub, runner.
Preconditions: project exists; lease free.
Main flow (archive): 1. `control.archive_requested` by a human. 2. Runner step stops the Coolify app, keeps volumes, pauses Kuma monitors, pauses scheduled jobs, revokes the front-door contacts, sets `projects.status='archived'`. 3. `project.archived {kept: [volumes, repo, backups]}`.
A1 (quarantine): same plus the deploy and job capabilities for the slug are removed from the catalog, the PocketBase superuser rotated (UC-15), and open PRs labelled; `project.quarantined {reason}`. A2 (restore): reverse order, redeploy through UC-10.
E1: a running job → wait for the lease, then proceed; never kill mid-write.
Postconditions: no job, deploy or front-door turn for the slug until restore. Gate: reducer proving zero `job.started` for archived slugs; Kuma monitor state read back.
Rules: data is never deleted by archive; deletion is a separate human decision (UC-26).

#### UC-23 Off-site backup and restore drill
Scope: restic to an S3-compatible bucket (deploy-u04, r2-1-u10, docs-uc-restore, M20).
Actors: platform job; operator; owner (digest).
Preconditions: bucket credentials under `secrets.read(restic)`; targets discovered from manifests and chassis.json (every PocketBase, service Postgres, coolify-db, platform DB, Kuma, credential files encrypted separately).
Main flow: 1. Nightly job snapshots each target with restic; integrity check on a sample. 2. `chassis.backup_completed {targets, offsite: true, bytes}`. 3. Quarterly drill restores one PocketBase and the platform DB into throwaway containers, runs the doctor and a row-count gate, then destroys them; `chassis.restore_drilled {ok, ms}`.
A1: credential restore (r2-1-u10) decrypts only into the capability store; the agent step that triggered it never sees the values.
E1: bucket unreachable → local snapshot still taken, `chassis.backup_completed {offsite: false}` as NOTE and alert; never hidden (R14).
Postconditions: M20. Gate: the drill itself; `plans/core.json#backup` asserts a backup row younger than 26 h per target.
Rules: a row in a table is not a backup; the gate looks at the object.

### 3.5 Judge

#### UC-24 Ask a typed question in shadow
Scope: `judge.ask(site, state, questions[])` behind the catalog (`questions/*.json`), adapters `typesafe|mock` (informe/02 §1).
Actors: runner steps, front door, scheduled jobs (via `ctx.judge`); TypeSafe Jev.
Preconditions: question file validated (`--validate`); mode `shadow` unless overridden; capability `judge(ids)` declared.
Main flow: 1. Caller passes ids only as subject and a state digest (`state_sha`); for `pii: personal` the raw state never leaves the process. 2. Adapter called with a 3 s timeout and a breaker. 3. `judgment.made {question, version, mode, subject, answer, outcome, adapter, latency_ms}`; row id returned. 4. In shadow the caller keeps today's rule and stores `judgment_id` on its domain event for calibration.
A1: `verify` mode → the answer is a hint to the reasoning step or a button set to humans. A2: `act` mode → the answer routes (A1/A2 of UC-05) within the floors.
E1: adapter fails → `judgment.unavailable {reason}`; declared fallback (today's behaviour) runs; the caller never throws.
Postconditions: every judgment is a row joined to an outcome. Gate: `judge.floors` test: no `judgment_id` on `feature.pr_merged`, `deployment.*`, `lead.consent_*`; CI never calls the adapter.
Rules: judgments never merge, deploy, flip consent, delete, restart or run in CI.

#### UC-25 Calibrate, promote or degrade a question
Scope: weekly platform job `judgment-calibration` and promotion by PR (M15, informe/02 §4).
Actors: scheduled job; brick/plan author; owner.
Preconditions: four weeks of `judgment.made` with outcomes per `outcome_source`.
Main flow: 1. Job computes n, coverage, agreement with the floor rule, calibration by decile, precision of the automate band. 2. `judgment.calibrated {...}` and `quality/judgments.json` regenerated. 3. Promotion: a PR bumps the question version, pastes the calibration row into `evidence`, and must satisfy n ≥ 50, precision ≥ 0.95 (automate band), reversible wrong action; the validator refuses a looser `route` without new evidence.
A1: degradation: precision < 0.9 or agreement < 0.95 → the job writes `judgment.mode_override {mode: verify, until: +7d}`; only a human PR restores `act`.
E1: Spanish-heavy sites (WhatsApp, leads) with low agreement stay shadow (R10).
Postconditions: thresholds only move toward automation with evidence. Gate: `node scripts/judge.mjs --validate --base origin/main` in CI.
Rules: the job may write `verify`, never `act`.

### 3.6 Decisions

#### UC-26 Propose a decision, decide on Telegram, prove it with a gate
Scope: `decisions` table, `brotea decision propose|accept|reject|defer|implement|supersede`, ADR mirror `docs/decisions/` (decisions-u1, u2, u3, u6, docs-uc-open-decisions).
Actors: agent or audit (proposer), owner (decider), runner (gate), documenter (mirror).
Preconditions: no open row with the same normalised title and no matching `rejection`.
Main flow: 1. `propose` inserts the row `proposed`, emits `decision.proposed`, renders the ADR, sends the card to the scope's topic with buttons `accept|reject|defer|why`. 2. Button press → `decision.decided {key, status, by}` (actor human, `users.id`) → row updated by the decisions module. 3. Implementation PRs merged → `implement --pr` refuses unless every PR is MERGED → `implemented`. 4. The row's `gate` (a plan gate id or `metric:` comparison) is run by the audit job; PASS → `verified`, `decision.verified {evidence}`.
A1: an agent asks `brotea decision check <key>` before acting (decisions-u3) → status and `review_by`; superseded → pointer to the successor. A2: `design` and `policy` kinds are born `accepted` with `review_by`; a `rejection` is born `rejected` (non-goals of 00-idea.md).
E1: gate FAIL after `verified` (decisions-u6) → `decision.regressed`, status back to `implemented`, card to the owner. E2: gate string not a repo script or metric → refused by the CHECK constraint.
Postconditions: every decision has `source`, every closed one has links. Gate: `node scripts/decision.mjs check` in CI (shape, no DB) and the audit job on the host.
Rules: Jev may suggest a status, humans and gates write it; the agent never writes `approvals`.

#### UC-27 Decision debt and aging review
Scope: metric `decision_debt` and the resurfacing job (decisions-u5, u7, u9, M16).
Actors: scheduled job; owner.
Preconditions: decisions backfilled with `source` from prose markers only (R13).
Main flow: 1. Weekly job scores each open row: age, overdue `review_by`, missing gate, failing gate, drift between row and ADR. 2. `decision.debt_measured {total, by_scope}`; `measure-fleet` records it in `code_metrics`. 3. Overdue rows resurface as cards with `defer 30d|accept|reject`. 4. Incidents (`*.incident` rows) open a `recommendation` per follow-up with the incident id as `source`; triage of a scheduled-job failure (`retry|mute|fix`) is stored as `decision.triaged` so the same failure next time quotes the last outcome.
E1: debt increases week over week → NOTE in the digest; the budget ratchets only down.
Postconditions: M16. Gate: `plans/core.json#decisions.debt` with fixture rows.
Rules: a resurfaced card never re-proposes a `rejection`.

### 3.7 Composer

#### UC-28 Plan a compose, sync or removal without writing
Scope: `brotea plan <verb> … --json` and `brotea check <brick> --app` (composer-u02, u04, u12, f02, f04, f06).
Actors: agent steps, operator, fleet migration (UC-19).
Preconditions: catalog validated; app lockfile v3 or adoptable.
Main flow: 1. Composer resolves stack, brick graph (`requires`, `conflicts`, `replaces`, `optional`), wires and seeds. 2. Returns `{changes:[{path, op, owner}], wires, services, refusals:[{code, brick, reason}]}`. 3. Nothing is written; `compose.planned` emitted when run by a step.
A1: `check` answers compatibility and what would be pulled in, with typed refusal codes an agent can act on.
E1: a brick's wire keys or slice directories do not match the claimed stacks → refusal `brick.contract` (composer-x08).
Postconditions: deterministic output for the same inputs. Gate: CI canary diffing `plan` against the actual `add` result.
Rules: the engine never grows; a new refusal code is data in the catalog schema.

#### UC-29 Remove a brick from an app
Scope: `brotea remove <brick> --app` (composer-u01, bricks-uc-remove-brick, f01).
Actors: operator or agent step; doctor.
Preconditions: lockfile v3 lists the brick with owned files, wires, keys and services it owns; no other installed brick `requires` it.
Main flow: 1. Plan (UC-28) lists owned files to delete, wire keys to drop, locale keys owned, services to deprovision. 2. Apply; seeds the brick introduced are left in place and marked `orphaned_seed` (owner recorded). 3. Lockfile updated; `brick.removed {app, brick, version}`. 4. Doctor runs; the project's locale test and build run in a child process.
E1: a dependent brick → refusal `brick.required_by`. E2: build fails after removal → changes reverted from the plan, `brick.remove_failed`.
Postconditions: lockfile ⇔ tree. Gate: canary `add → remove → doctor` per brick in CI.
Rules: provisioning of a removed service is a separate deprovision step with its own event (`service.deprovisioned`).

#### UC-30 Lint a brick against every stack it claims and extract shared code
Scope: brick contract test, canary matrix, `brotea brick lint <name>`, first extraction `contact-form` (composer-u11, x08, quality-u09, u11, bricks-uc-contact-form, bricks-uc-hook-handler-test, M17).
Actors: brick author; CI; measure-fleet.
Preconditions: brick contract v2 schema (typed ports: wires, slots, events, collections, questions); stack manifests declare anchors, runtime files and test script (composer-f09).
Main flow: 1. Lint validates `feature.json` against the contract and checks each claimed stack has a slice with the declared wire keys. 2. Hook handlers run against the in-memory PocketBase test double (no instance). 3. Canary matrix composes every template × brick it claims, builds, runs the locale test, doctors. 4. `measure-fleet` reports `cross_repo_clones`; an extraction PR must lower it (budget ratchets only down).
A1: `brotea brick describe <name> --json` returns the ports for an agent without reading code (bricks-uc-describe-brick).
E1: a brick claims a stack with no slice → lint FAIL; CI red.
Postconditions: M17 moves from 48 toward 24 with `contact-form`. Gate: `.github/workflows/ci.yml` canary matrix; `quality/budgets.json`.
Rules: a brick ships Spanish and English copy as data; no second app stack before contract v2.

## 4. Component documentation

Kernel modules live in `core/` of brotea-platform (Node 22 ESM, zero
dependencies, pure logic with fixture tests). Adapters are the thin plumbing
that exists today, rewritten to call the kernel.

### 4.1 Kernel modules

| Component | Responsibilities | Interface | Data touched | Security | Performance |
|---|---|---|---|---|---|
| **ledger** | registry, `emit()`, PII screen, reducers, aliasing | `emit(sink, ev) → id`; `reducers.{stuck, mergedNotDeployed, blockedJobs, decisionDebt, timeline, reach}(rows)`; `registry.check(file)` | `events` (INSERT only), `registry/events.json` | runtime role denied UPDATE/DELETE; screen refuses secrets and PII | emit < 5 ms; reducers linear in rows of the window |
| **runner** | plan loader, baseline, step scheduler, PG queue, leases, gates, control events, differential proof | `run(plan, {only, dryRun})`; `claim()` with `FOR UPDATE SKIP LOCKED`; `gate.run(id) → {verdict, evidence}`; CLI `brotea run <plan> [--phase]`, `brotea queue`, `brotea lease` | `jobs` (new), `leases` (new), `features`, `deployments`, `events` | never executes project code in-process; honours `control.*` rows only | tick 15 s; step timeout 30 min; one worker, concurrency 1 (**assumption**: enough for the fleet) |
| **capabilities** | catalog of capabilities → credential locations and scopes; env scrubbing; deny-rule and guard generation; scoped tokens (read-only PG role, PocketBase collection token) | `spawn(step, needs, argv) → child`; `generateGuard(needs) → config`; CLI `brotea secret set|rotate|check`; `brotea auth grant|revoke|breakglass` | `credentials.json` (names and locations only), `~/.config/brotea/*.env`, `events` | secrets read once in-kernel; values never in argv, logs or events; fail closed | spawn overhead < 200 ms |
| **manifest** | schema v3, lockfile read/write, doctor checks (hashes, gate files, ruleset, supply chain, licence, legal, headers), tool and job catalogs | `load(app) → manifest`; `doctor(app, {fleet, json}) → findings`; `brotea doctor`, `brotea project archive|quarantine|restore` | `brotea.json` per repo, `projects`, `events` | doctor never writes the tree; ruleset read through `github.read` | doctor per repo < 10 s offline, < 30 s with GitHub |
| **judge** | question catalog with precedence (project > brick > platform), adapters (`typesafe`, `mock`), modes and overrides, floors, calibration | `ask(site, state, ids[]) → judgments[]`; `node scripts/judge.mjs --validate|--mode|calibrate` | `questions/`, `quality/judgments.json`, `events` | PII-personal states never leave the process; no network in CI; floors enforced in `route()` | adapter timeout 3 s; breaker |
| **decisions** | table, transition function, CLI, ADR render/ingest, audit job, debt metric, backfill | `transition(row, action, by) → row'`; `node scripts/decision.mjs propose|accept|…|check|sync` | `decisions`, `docs/decisions/`, `events`, `code_metrics` | status written only by humans (via events) or gates; Jev suggests | audit job inside the hourly window |
| **composer** | catalog validation, graph resolution, plan/apply/remove, brick lint, canary matrix, fleet migration driver | `plan(app, verb, args) → changes`; `apply(plan)`; CLI `brotea new|add|remove|plan|check|brick lint|describe|fleet migrate|template sync|quality sync|i18n *` | templates/, feature-templates/, themes/, i18n/, app trees and lockfiles | deterministic; no network except through `github.pr` in migrations | compose of a template < 20 s; canary matrix within platform CI budget |

### 4.2 Adapters

| Adapter | Responsibilities | Interface | Data touched | Security | Performance |
|---|---|---|---|---|---|
| **bot** (grammY, systemd) | Telegram commands and buttons → `control.*` and `decision.*` human events; cards in Spanish; `/timeline`, `/queue` | callback namespaces `retry:`, `dec:`, `ops:`, `intent:` with fixed argv to kernel CLIs | `users`, `topics`, `events` | allowlist; no shell; button payload ≤ 64 bytes | reply < 2 s |
| **whatsapp** (Node, systemd) | Twilio webhook, contact resolution, tool runner over the manifest's `tools[]`, consent floor, lead creation, chassis outbound `/send-whatsapp` | `POST /whatsapp/twilio`, `POST /send-whatsapp`; tools from `manifest.tools` | `whatsapp_contacts`, `whatsapp_messages`, project PocketBase, `events`, `features` (proposed) | signature check; one conversation per phone; rate ceilings; never the chassis process | 200 at once; per-phone queue |
| **orchestrator-on-runner** (systemd) | hosts the runner loop for `plans/feature.json` and the scheduler step; replaces BullMQ/Redis with the PG queue | `node core/runner/serve.mjs`; env `DATABASE_URL`, nothing else | `jobs`, `leases`, `events` | its env holds no step credentials; steps get theirs from capabilities | tick 15 s |
| **composer CLI** | `cli/brotea.mjs` dispatcher over the composer module | verbs above, `--json` on every verb (composer-f05) | app trees | runs as the operator or an agent step with `fs.write(worktree)` only | — |
| **deploy** | Coolify API client, routing pre-flight, stamp, poll, verify, rollback | `coolify.deploy(slug, {sha, force})`, `coolify.read(slug)`; `brotea deploy <slug> [--sha]` | `deployments`, `events`, Coolify | token only inside the capability; app create from public repo | deploy ~22 s + verify |
| **provisioning** | Umami, GlitchTip, Kuma, PocketBase, Supabase config, service env, backups scheduled in the same sitting | `provision(slug, manifest) → report`; idempotent; lease required | Coolify envs, service APIs, `~/.config/brotea/pb-<slug>.env` | never concurrent per slug (lease); creds via capabilities | < 60 s per project |
| **backups** | restic snapshots, retention, integrity sample, restore drill | `brotea backup run|verify|drill` | S3 bucket, local `/home/ubuntu/backups`, `events` | credential files encrypted separately; restore never into production | nightly within 1 h |

### 4.3 Component diagram

```mermaid
flowchart TB
  subgraph adapters [Adapters — thin plumbing]
    bot[bot]
    wa[whatsapp]
    svc[orchestrator-on-runner]
    cli[composer CLI]
    dep[deploy]
    prov[provisioning]
    bk[backups]
  end
  subgraph kernel [brotea-core — pure modules, zero deps]
    ledger[ledger]
    runner[runner]
    caps[capabilities]
    manifest[manifest + doctor]
    judge[judge]
    decisions[decisions]
    composer[composer]
  end
  subgraph stores [Stores]
    pg[(Platform Postgres<br/>events · jobs · leases · decisions)]
    creds[(credential store<br/>~/.config/brotea)]
    repos[(project clones + brotea.json)]
  end
  subgraph untrusted [Untrusted — child processes]
    agent[agent step<br/>Claude Agent SDK]
    job[project job / hook]
  end
  bot -->|control.* decision.*| ledger
  wa -->|manifest.tools| manifest
  wa -->|lead.* data_request.*| ledger
  svc --> runner
  cli --> composer & manifest & decisions
  runner --> ledger & caps & judge & manifest
  runner -->|spawn| agent & job
  caps -->|scrubbed env| agent & job
  caps --> creds
  dep & prov & bk -->|via capability| caps
  manifest --> repos
  composer --> repos
  decisions --> ledger
  judge --> ledger
  ledger --> pg
  runner --> pg
  decisions --> pg
```

Security boundaries: (1) humans → adapters (allowlists, signatures); (2)
adapters → kernel (fixed argv, typed JSON); (3) kernel → child processes
(scrubbed env, scoped tokens, generated guard, no docker socket); (4) kernel →
external services (one capability per call, token never leaves the kernel).

### 4.4 Context diagram

```mermaid
flowchart LR
  core{{brotea-core}}
  core <-->|PG wire, runtime role| pg[(Platform Postgres on host)]
  core -->|Agent SDK, typed JSON| sdk[Claude Agent SDK]
  core -->|gh / REST: PRs, checks by SHA, rulesets| gh[GitHub]
  core -->|REST + force deploy| coolify[Coolify + Traefik]
  core -->|scoped token per job| pb[(PocketBase per app)]
  core -->|admin API, each op an event| supa[Supabase Auth]
  core -->|/v1/systemone, 3 s timeout| jev[TypeSafe Jev]
  core -->|Bot API via grammY| tg[Telegram]
  core <-->|webhook + Messages API| twilio[Twilio]
  core -->|SMTP relay| brevo[Brevo]
  core -->|REST / socket.io| obs[Umami · GlitchTip · Kuma]
  core -->|restic| s3[(S3-compatible bucket)]
  gh -->|push to main auto-deploy| coolify
  obs -->|alerts| tg
```

## 5. Technical constraints

**Stack.** Node 22 ESM; kernel `package.json` has zero `dependencies` (M18);
`pg` and `grammy` only in adapters; no TypeScript in scripts/; no agent
framework; no MCP as an internal mechanism (recorded rejections). Agent steps
run on the Claude Agent SDK with a pinned version in the factory manifest and
`claude -p` as the fallback adapter. Project apps: Astro or React islands with
token-only CSS, PocketBase per app, Supabase Auth; a fourth stack family is a
non-goal.

**Infrastructure.** One host (factory #1) with systemd units for bot, whatsapp
and the runner; the working tree is production, so every cut-over is its own PR
with `service.restarted` recorded. Platform Postgres moves from Supabase to the
host (pg_dump/restore gated by row count and `max(id)`, R4); the job queue moves
from Redis/BullMQ to Postgres (`jobs`, `leases`, `FOR UPDATE SKIP LOCKED`), so
brotea-redis is retired after the differential proof. Coolify 4.1.2 + Traefik
build every app from multi-stage Dockerfiles with `npm ci` and digest-pinned
base images; Kuma, Umami and GlitchTip stay as the observability trio (no full
observability stack). Backups: restic to an S3-compatible bucket, daily, with a
quarterly restore drill; the bucket is a Floor task.

**Integration.** GitHub: PRs, checks read for the exact head SHA, squash
merge, rulesets read through the API; the factory identity's token exists only
inside the capability layer. Coolify: REST at a fixed version, `force=true`
deploys, routing pre-flight for port and health host. PocketBase: scoped tokens
per job derived from the manifest's collections and verbs; superuser only for
provisioning and rotation. Supabase Auth: identity plane only, each operation an
event. Telegram: grammY long polling; buttons carry ≤ 64-byte payloads mapped to
fixed argv; messages Spanish. Twilio: signature-verified webhook on
127.0.0.1:8790 behind the Coolify proxy. Brevo: SMTP relay for transactional
mail (react.email templates). TypeSafe Jev: `/v1/systemone` behind an adapter
with timeout, breaker and a `mock` for CI.

**Security protocols.** Append-only `events` enforced by the DB role; registry
in `strict` mode per type; PII and secret screens on every payload. Least
privilege by declaration: scrubbed env per step, read-only DB role for analysis
steps, scoped PocketBase tokens, generated deny rules and a fail-closed guard;
no docker socket in any child; project code only in child processes. Credential
inventory with rotation age and consumers; values never in argv, logs, events
or chat. Human-only tables (`approvals`, decision status) written only through
`actor='human'` events carrying `users.id`. CI green on the exact head SHA is
the only merge/deploy gate; the ruleset pins the required check. Judge floors:
no judgment merges, deploys, flips consent, deletes, restarts or runs in CI.
Compliance: data controller per project, consent with text and date, legal
pages in every shipped language, deletion requests as tracked events, LICENSE
or proprietary notice in every repo, a licence record for vendored fonts.
Platform CI stays offline (no DB, no network) so every kernel test runs on
fixtures.

## 6. Hand-off to step 3 (prioritisation)

1. **Floor before everything** (UC-12, UC-13, UC-15, UC-23 local path, M10,
   M14): credential envelope, fail-closed guard, scrubbed env, template
   lockfiles, LICENSE; these have no dependency on the ledger and remove the
   largest blast radius.
2. **Ledger first among kernel parts** (UC-01, UC-02, UC-04): every later use
   case's postcondition is a registered event; backfill the 54 observed types
   in `warn` mode.
3. **Runner with the differential proof** (UC-05, UC-06, UC-08, UC-09, UC-10,
   UC-11): the ship contract (M8) and the lease (M9) close two live incidents
   classes; the estate and social plans must match legacy verdicts before a
   loop is deleted.
4. **Decisions** (UC-26, UC-27) land right after the runner so the thirteen
   non-goals exist as `rejection` rows before the composer work starts.
5. **Manifest v3, doctor, out-of-process jobs, rulesets** (UC-17, UC-18,
   UC-19, UC-22): M12–M13 need the doctor; the first consumer fixture is
   project 14's agenda and digest.
6. **Judge in shadow** (UC-24, UC-25) is cheap once the ledger exists and
   must not gate anything; its only early value is the failure-class and
   brick-match calibration data.
7. **Compliance and front door** (UC-20, UC-21, UC-14) are user-facing
   obligations with legal exposure today (no legal pages, unaudited
   identity); rank them above composer `remove`/`plan`.
8. **Composer** (UC-28, UC-29, UC-30) last: it is nice-to-have inside scope
   except the canary matrix, which the fleet migration (UC-19) needs first.
9. Score each use case by the metric it moves (M1–M20) and by the audit ids it
   closes; a use case with no gate named here is not ready for step 4.
