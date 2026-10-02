# Chassis v2 — sequence diagrams (step 5 of 5)

Date: 2026-10-02. Input: 00–04. Closes the pipeline; feeds implementation.
Grounding for every flow that replaces a live one: orchestrator/src/index.js
(`scan()`, `waitFor()`, the BullMQ worker and its `failed` handler),
scripts/run-jobs.mjs (ctx shape, due windows, at-most-once by `scheduled_job.ran`),
scripts/stamp-and-deploy.mjs (the two traces of a deploy), bot/src/callbacks/*.js
(`ns:verb:id` buttons, one retry per job at a time), whatsapp/src/handle.js
(regex floors `isOptOut`/`isConsentYes`, rate limits, `maskPhones`) and
scripts/estate-gates/lib.mjs (`PASS [id]`/`FAIL [id]` lines, `--only` skips in
silence). Headless pipeline: the role card's validation questions are answered
in §4, not asked. Nothing here is implemented; every name is the one 04 fixed.

## 0. Conventions and participants

| Alias | Participant | Defined in |
|---|---|---|
| `T` | Clock port (15 s tick, hourly cron at :05, nightly) | 04 §3.2 `ctx.clock` |
| `R` | `core/runner` (`tick()`, `runStep()`, `runGate()`, `decide()`, `controls()`) | 04 §3.2 |
| `Q` | Queue adapter over `jobs` and `leases` (`job_claim()`, `lease_acquire()`, `finish()` in one tx) | 04 §2.1, §3.6 |
| `L` | `LedgerSink` → `events`; every arrow into it is `emit()` after `prepare()` | 04 §3.1 |
| `C` | `core/caps` (`resolve()`, `envelope()`, `guardConfig()`, `scopeToken()`) | 04 §3.3 |
| `S` | `SecretStore` (`~/.config/brotea/*.env`, `/etc/brotea/*.env`); values stay in-kernel | 04 §3.6 |
| `SP` | `Spawner` (Claude Agent SDK for `agent`, `execFile` for `module`/`command`) | 04 §3.6 |
| `A` | the spawned child (agent step, gate module, `runner/job-host.mjs`) | 04 §5 |
| `G` | a gate module `run(ctx, targets) → GateResult` | 04 §5 |
| `M` | `core/manifest` (`load()`, `doctor()`, `validateTools()`) and its probes | 04 §3.4 |
| `K` | `core/composer` (`plan()`, `apply()`) | 04 §1.9 |
| `D` | `core/decisions` + `decision_transition()` on `decisions` | 04 §1.7, §3.5 |
| `J` | `core/judge` + `JudgeAdapter` (breaker, 3 s budget) | 04 §3.5 |
| `JEV` | TypeSafe Jev `/v1/systemone` | 01 §4 |
| `GH` | GitHub through `gh` with fixed argv (`pr`, `checks(sha)`, `merge`, `ruleset`) | 04 §3.6 |
| `CO` / `APP` | Coolify REST (`deploy`, `poll`) / the deployed app (`/version.json`, locale routes) | 04 §3.6, UC-10 |
| `PB` | the project's PocketBase (`ProjectDb`) | 04 §3.6 |
| `N` / `B` / `H` | `Notify` port (Spanish text, `ns:verb:id` buttons) / bot callbacks writing `actor='human'` rows / owner | 04 §3.6, bot/src/callbacks |
| `FD` / `TW` | whatsapp/ front door (`createHandler`) / Twilio webhook | UC-21 |

Solid arrow = synchronous call; dotted = return; an arrow into `L` = a fact
appended to the ledger, with its `event_type` in the message. Placeholders are
written without brackets (`retry:job_id` means the id is substituted). Refusal
codes are 04 §4.1's. No credential, body or tail text appears on any arrow.

## 1. Sequence diagrams

### 1.1 `tick()` for one feature step

```mermaid
sequenceDiagram
  participant T as Clock
  participant R as core/runner tick()
  participant Q as Queue (jobs, leases)
  participant L as LedgerSink events
  participant C as core/caps
  participant S as SecretStore
  participant SP as Spawner (Agent SDK)
  participant A as agent step child
  participant G as gate module

  T->>+R: tick (every 15 s)
  R->>L: emit orchestrator.heartbeat {tick_ms, claimed}
  R->>L: query latest control.* rows
  L-->>R: rows
  R->>R: controls(rows) -> {paused, retries, priority}
  R->>+Q: claim(worker, paused)
  Note over Q: job_claim() is one FOR UPDATE SKIP LOCKED statement and writes job.started in the same tx
  Q-->>-R: job or null
  alt no claimable job
    R-->>T: idle until the next tick
  else job claimed (attempt +1, run_id new)
    R->>R: loadPlan(json), nextRunnable(plan, baseline) -> {phase, step}
    opt step.lease is true
      R->>Q: acquireLease(input.slug, job_id, ttl_s = timeout_min * 60)
      Q-->>R: {acquired, holder}
      alt acquired
        R->>L: emit lease.acquired {slug, job_id, ttl_s}
      else denied by another holder
        R->>L: emit lease.denied {slug, job_id, holder}
        R->>Q: finish(id, deferred, {run_after +5 min, attempt_delta -1})
        R->>L: emit job.deferred {job_id, kind, minutes 5, class infra_transient}
        R-->>T: tick ends, no attempt spent (I-R4)
      end
    end
    R->>+C: envelope(store, catalog, step, input)
    C->>C: parseRef() and resolve(catalog, needs, manifest)
    C->>S: read(credential, keys) once per capability
    S-->>C: values (in-kernel only)
    C-->>-R: Envelope {env, argv, cwd, guard, deny, input, timeout_ms} or Refusal
    alt Refusal capability.missing {name}
      R->>L: emit capability.denied {job_id, capability, reason}
      R->>Q: finish(id, blocked) and releaseLease(slug, job_id)
      R->>L: emit job.blocked {job_id, kind, error capability.missing name} and lease.released
      R-->>T: tick ends (see 1.9)
    else envelope ready
      R->>L: emit step.spawned {job_id, step, caps[] names only}
      R->>+SP: spawn(envelope)
      SP->>+A: child with the scrubbed env, input as one JSON document on stdin
      Note over SP,A: budget timeout_min (30), heartbeat(id) every 60 s while the child runs
      A-->>-SP: exit code, stdout (last line JSON), stderr, timedOut
      SP-->>-R: result
      R->>R: screen(stdout) then validate against step.output
      alt output invalid or timedOut
        R->>R: Refusal step.output_invalid or step.timeout -> FAIL path (1.3)
      else typed output accepted
        R->>+G: runGate(ctx, plan, phase, gate) -> run(ctx, targets)
        G-->>-R: GateResult {verdict, evidence[], blocked_by?}
        R->>L: emit gate.evaluated {plan, phase, gate, run_id, verdict, evidence}
        alt verdict PASS
          R->>Q: finish(id, completed, {features.status = on_pass, drafts})
          Note over Q,L: one tx writes the jobs row, features.status, job.completed {verified true, output_sha} and on_pass.emit (feature.analyzed)
        else verdict FAIL
          R->>R: evidence handed to decide() -> FAIL path (1.3)
        else verdict BLOCKED
          R->>R: see 1.9
        end
      end
      R->>Q: releaseLease(slug, job_id)
      R->>L: emit lease.released {slug, job_id, reason done}
    end
  end
  deactivate R
```

- **Flow.** One iteration of `tick()` (04 §3.2) replacing `scan()` cases 2–4 and
  the BullMQ worker: heartbeat, controls, claim, lease, envelope, spawn, typed
  output, gate, finish. The gate's verdict closes the job, never the exit code.
- **UC / phase.** UC-05, UC-08, UC-12; Phase 2 (loop, lease), Phase 4
  (envelope; until then F-03's scrubbed env stands in for `C`).
- **Dependencies, constraints.** `job_claim()`, `lease_acquire()`; `job.*`,
  `lease.*`, `step.spawned`, `gate.evaluated` registered `strict`;
  `plans/feature.json` passes `plan.check()`. One worker, concurrency 1;
  attempt ≤ 3; `features.status` written only here (I-R6); never reads chat.
- **Assumptions.** Deferral after `lease.denied` is 5 min (today's backoff is
  60 s exponential); heartbeat cadence 60 s; `run_after` plus `rank` are the
  only scheduling keys.

### 1.2 Ship: merge on the head SHA to `deployed`

```mermaid
sequenceDiagram
  participant R as core/runner ship step
  participant M as core/manifest doctor()
  participant GH as GitHub (gh)
  participant CO as Coolify REST
  participant APP as deployed app
  participant Q as Queue (deployments tx)
  participant L as LedgerSink events
  participant N as Notify (Telegram)
  participant B as bot callbacks
  participant H as owner

  Note over R: job ship-feature_id claimed, caused_by = feature.pr_merged {sha}, lease held (1.1)
  R->>+M: doctor(manifest, probes) pre-flight
  M-->>-R: findings[] with verdicts
  alt any finding FAIL
    R->>L: emit deployment.blocked {project_id, sha, findings[]}
    R->>Q: finish(id, failed)
  else no FAIL (NOTE allowed, BLOCKED named)
    loop until green, at most targets.ci_wait_min (30), poll every 60 s
      R->>GH: checks(sha) via github.pr(repo)
      GH-->>R: statusCheckRollup of the exact head SHA
    end
    alt rollup red or still pending at the budget
      R->>L: emit deployment.blocked {project_id, sha, findings [ci.green FAIL]}
      R->>Q: finish(id, failed)
    else rollup green on the exact SHA
      R->>Q: open deployments row {project_id, feature_id, commit_sha}
      R->>+CO: deploy(slug, sha, force true) with PUBLIC_BUILD_COMMIT = sha
      CO-->>-R: deployment_id
      R->>L: emit deployment.started {project_id, deployment_id, sha}
      loop poll(deployment_id) every 5 s, at most 10 min
        R->>CO: poll(deployment_id)
        CO-->>R: status
      end
      R->>APP: GET /version.json
      APP-->>R: {commit}
      loop one route per locale in i18n.locales
        R->>APP: GET /locale/
        APP-->>R: 200 and the built commit
      end
      alt commit = sha and every locale 200
        R->>Q: stamp tx (deployments row closed, features.status = deployed, drafts)
        Note over Q,L: one tx writes deployment.succeeded {project_id, deployment_id, sha, url}, deploy.stamped (legacy name kept) and job.completed
      else mismatch, failure or health check not passed
        R->>L: emit deployment.failed {project_id, deployment_id, sha, reason, log_ref}
        R->>Q: finish(id, failed)
        Note over APP: the previous container keeps serving
        R->>N: Spanish card with buttons ship:retry:job_id, ship:rollback:job_id, ship:log:job_id
        H->>B: press rollback
        B->>L: emit control.retry_requested {job_id, by_user, guidance sha=previous} actor human
        Note over R: next tick re-queues ship with input.sha, same gates, deployment.rolled_back {project_id, from_sha, to_sha} on success
      end
    end
  end
```

- **Flow.** The ship contract fixed (F-07, UC-10): doctor pre-flight, checks on
  the exact head SHA, deploy with the stamped commit, verification against the
  live app, one stamp transaction as the only writer of `deployed`. The two
  traces of scripts/stamp-and-deploy.mjs (`deployments` row, `/version.json`)
  are kept and compared by the step itself.
- **UC / phase.** UC-10, UC-17 (pre-flight), UC-07 (rollback button); Phase 0
  (F-07 contract), Phase 2 (step on the runner).
- **Dependencies, constraints.** `deployments.feature_id/reason/log_ref`;
  `Deploy` and `GitHub` ports; `deployment.*` registered. CI green on the head
  SHA is the only deploy gate; no `judgment_id` on this path (I-J1); a second
  deploy of the same SHA is a NOTE and no new container (04 §4.3).
- **Assumptions.** Poll budget 10 min (deploys take ~22 s today); rollback is a
  `control.retry_requested` whose `guidance` carries the target SHA, so
  `Control` stays the closed set of 04 §1.4.

### 1.3 Wall versus fault: classification, deferral, block, human retry

```mermaid
sequenceDiagram
  participant SP as Spawner
  participant R as core/runner decide()
  participant J as core/judge + adapter
  participant JEV as TypeSafe Jev
  participant Q as Queue (jobs)
  participant L as LedgerSink events
  participant N as Notify (Telegram)
  participant B as bot callbacks
  participant H as owner

  SP-->>+R: exit code not 0 (or timedOut), stderr tail
  R->>R: redact(tail) then cut to 500 chars
  R->>R: classifyFailure(tail, attempt) -> {class, wait_ms}
  par regex floor acts
    R->>R: class is the verdict
  and judge asked in shadow
    R->>+J: ask(job.failure_class, state digest sha256 12 hex)
    J->>JEV: POST /v1/systemone, 3 s timeout, breaker
    JEV-->>J: answers
    J->>L: emit judgment.made {question, version, mode shadow, answer, outcome shadow:class, state_sha, adapter, latency_ms}
    J-->>-R: judgment_id (or unavailable, see 1.10)
  end
  alt class limit_wait (session limit, resets at a stated time)
    R->>Q: finish(id, deferred, {run_after = reset + 2 min, attempt_delta -1})
    R->>L: emit job.deferred {job_id, kind, minutes, class limit_wait, judgment_id}
    Note over R: a wall never spends the attempt budget (I-R4)
  else class auth_expired (OAuth session expired)
    R->>L: emit auth.session_expired {adapter}
    R->>Q: finish(id, deferred, {run_after +1 h, attempt_delta -1})
    R->>N: Spanish card with button auth:reauth
    H->>B: completes the device flow from the phone
    B->>L: emit auth.restored {adapter} actor human
    Note over R: controls() treats auth.session_expired newer than auth.restored as paused for agent steps
  else class genuine_fault or other_unclear
    alt attempt below max_attempts (3)
      R->>Q: finish(id, queued, {run_after + 60 s * 2^attempt})
      R->>L: emit job.failed {job_id, kind, attempt, final false, class, error}
    else attempt = 3
      R->>Q: finish(id, blocked)
      R->>L: emit job.failed {final true} and job.blocked {job_id, kind, error}
      R->>N: Spanish alert to topic 19 with button retry:job_id
      H->>B: press retry (or /retry job_id with guidance)
      B->>B: one retry per job at a time (bot/src/callbacks/ops.js rule)
      B->>L: emit control.retry_requested {job_id, by_user, guidance} actor human
      Note over R: next tick (15 s)
      R->>L: query control.* and job.blocked rows
      R->>R: controls(rows).retries has job_id, reducers.blockedJobs(rows) does not
      R->>Q: insert jobs row queued, attempt 0, input.guidance set
      R->>L: emit job.queued {job_id, kind, plan, step, project_id} caused_by = the control row
      Note over R: a human retry resets the budget once (I-R4)
    end
  end
  deactivate R
```

- **Flow.** Replaces `worker.on('failed')`, `waitFor()` and the
  `job.retry_requested` block query: the regex floor keeps acting, the judge
  records what it would have said, the three outcomes are three job statuses,
  and a human retry is a `control.*` row the runner reads on its next tick.
- **UC / phase.** UC-09, UC-07, UC-24 (shadow); Phase 2, Phase 6 (judge).
- **Dependencies, constraints.** `FailureClass` shared by `classifyFailure()`
  and the question `job.failure_class`; `job.retry_requested` registered as
  `alias_of control.retry_requested`. Max 3 retries then stop and notify
  (CLAUDE.md); the tail reaches `job.failed.error` only after `redact()` and
  the 500-char cut; `judgment_id` allowed on `job.deferred`/`job.failed` only.
- **Assumptions.** `auth.restored` is 04 §1.4's spelling; an expired session
  defers 1 h and repeats until the restore row exists; backoff keeps the 60 s
  exponential base.

### 1.4 Build-out phase with the differential proof

```mermaid
sequenceDiagram
  participant T as Clock / operator
  participant R as core/runner (plans/estate.json)
  participant G as gate modules and commands
  participant MAIN as merged main + deployed URLs
  participant L as LedgerSink events
  participant LEG as legacy scripts/estate-gates/e*.mjs
  participant DIFF as gate differential (plans/core.json)
  participant N as Notify (Telegram)

  T->>+R: run phase (new run_id)
  Note over R: baseline first, idempotent re-entry
  loop every gate of the phase
    R->>+G: runGate(ctx, plan, phase, gate) with plan.targets
    G->>MAIN: read merged main, deployed URLs, platform DB (never a worktree)
    MAIN-->>G: observations
    G-->>-R: GateResult per assertion id
    R->>L: emit gate.evaluated {plan, phase, gate, run_id, verdict, evidence}
  end
  alt every gate PASS (NOTE allowed, BLOCKED none)
    R->>L: emit plan.phase_completed {plan, phase, run_id, gates}
  else some gate FAIL or BLOCKED
    R->>R: nextRunnable(plan, baseline) -> step, then runStep() with the FAIL evidence as in 1.1
    Note over R: the step opens a PR, waits for green checks on the head SHA and merges, as in 1.1 and 1.2
    loop gates again on merged main, at most 3 attempts per step
      R->>G: runGate(...)
      G-->>R: GateResult
      R->>L: emit gate.evaluated {...}
    end
    alt still FAIL after 3 attempts
      R->>L: emit plan.phase_blocked {plan, phase, run_id, blocked_by[] gate ids}
      R->>N: Spanish phase card with the failing assertion ids
    else BLOCKED remains
      R->>L: emit plan.phase_blocked {plan, phase, run_id, blocked_by[] capability or probe names}
      Note over R: see 1.9, never a silent PASS
    end
  end
  Note over R,DIFF: same day, until the legacy script is deleted (M4)
  R->>+DIFF: run(ctx, targets) for gate differential
  DIFF->>LEG: execFile node scripts/estate-gates/e-n.mjs (fixed argv, scrubbed env)
  LEG-->>DIFF: PASS [id] / FAIL [id] lines and the summary line
  DIFF->>L: query gate.evaluated rows of run_id
  L-->>DIFF: verdict per assertion id
  DIFF->>DIFF: diff per assertion id (legacy skip or NOTE-only line -> NOTE, never PASS)
  DIFF-->>-R: GateResult {verdict PASS or FAIL, evidence [ids that differ]}
  R->>L: emit gate.evaluated {plan estate, phase, gate differential, run_id, verdict, evidence}
  Note over R: plan.phase_completed requires the differential gate PASS while it is listed in the phase
  deactivate R
```

- **Flow.** One build-out phase (UC-06) on the runner instead of the coordinator
  and the estate/social orchestrators: baseline gates, a step with the
  evidence, gates again on merged main, closure only with FAIL = 0 and every
  BLOCKED named; beside it, the proof that the plan's verdicts equal the legacy
  `e*.mjs` / `f0.mjs` verdicts per assertion id.
- **UC / phase.** UC-06, UC-08; Phase 2 (milestone C, 2026-11-06).
- **Dependencies, constraints.** `plan.check()` refusing
  `plan.constant_in_gate`; plan `targets` holding what
  scripts/estate-gates/lib.mjs hard-codes (`PROJECT_ID`, `SLUG`, `APPS`);
  reducer `planHonesty` (M5). NOTE never counts as PASS; `--only` skips in
  silence on the legacy side, so a missing legacy assertion is NOTE with the
  id, never agreement; gates never run on a worktree.
- **Assumptions.** The differential gate is
  `core/runner/gates/differential.mjs`, listed in `plans/core.json` and in each
  build-out phase until M4 holds; the legacy script runs with the `db.read` and
  `pb(slug).superuser` capabilities it uses today.

### 1.5 Decision round trip

```mermaid
sequenceDiagram
  participant AG as agent / brotea decision CLI
  participant D as core/decisions + decision_transition()
  participant L as LedgerSink events
  participant DOC as docs/decisions ADR mirror
  participant N as Notify (Telegram)
  participant H as owner
  participant B as bot callbacks
  participant GH as GitHub (gh)
  participant R as core/runner audit gate

  AG->>+D: canTransition(draft, proposed, agent) and duplicate check
  alt normalised title open in scope or a rejection matches
    D-->>-AG: Refusal decision.duplicate
  else accepted
    D->>D: decision_transition(key, proposed, actor agent, evidence source file:line)
    Note over D,L: one PL/pgSQL tx writes the decisions row and decision.proposed {key, kind, scope}
    D-->>AG: row
    AG->>DOC: renderAdr(row) -> docs/decisions/key.md (own PR)
    AG->>N: Spanish card to the scope topic with buttons decision:accept:id, decision:reject:id, decision:defer:id, decision:why:id
    H->>B: press accept
    B->>D: canTransition(row, accepted, human, users.id)
    alt refused
      D-->>B: Refusal decision.actor or decision.transition
      B-->>H: Spanish answer, nothing emitted
    else allowed
      B->>D: decision_transition(key, accepted, actor human, by_user)
      Note over D,L: row updated and decision.accepted {key, by_user} in one tx
      B-->>H: callback answered
    end
    Note over AG: implementation PRs merge through 1.1 and 1.2
    AG->>GH: pr view url --json state for every linked PR
    GH-->>AG: states
    alt any PR not MERGED
      AG->>AG: Refusal decision.evidence (implement --pr refuses)
    else all MERGED
      AG->>D: decision_transition(key, implemented, actor agent, evidence prs[])
      D->>L: emit decision.implemented {key, prs[]}
    end
    Note over R: nightly audit gate plans/core.json decisions.audit
    R->>D: gateArgv(row.gate) -> validated argv
    R->>R: execFile(argv) or metric comparison -> GateResult
    R->>L: emit gate.evaluated {plan core, phase decisions, gate key, run_id, verdict, evidence}
    alt PASS and status implemented
      R->>D: decision_transition(key, verified, actor agent, evidence {gate, run_id})
      D->>L: emit decision.verified {key, evidence}
    else FAIL and status implemented
      R->>D: decision_annotate(key, gate FAIL)
      D->>L: emit decision.gate_failed {key, gate, run_id}
    else FAIL and status verified
      R->>D: decision_transition(key, implemented, actor agent, evidence {gate, run_id})
      D->>L: emit decision.regressed {decision_id, key, gate, run_id}
      R->>N: Spanish card to the owner with the gate id
    end
  end
```

- **Flow.** UC-26 end to end: propose (agent), decide (human button with
  `users.id`), implement (only with every PR MERGED), verify (the row's gate run
  by the audit gate) and the v2 addition `decision.regressed`. Row and event are
  one transaction, the shared kernel of 04 §1.1.
- **UC / phase.** UC-26, UC-27 (debt reducer reads the same rows); Phase 3.
- **Dependencies, constraints.** `schema/decisions.sql` plus the
  `('verified','implemented')` transition for `p_actor = 'agent'` with
  `p_evidence->>'gate'`; `decision.*` registered. Humans and gates write
  status, agents propose, Jev only suggests (`decision.judged`); the agent never
  writes `approvals`; a gate string outside repo scripts or `metric:` is
  refused by the CHECK.
- **Assumptions.** The thirteen non-goals exist as `rejection` rows before the
  first analyst runs on the runner, so the duplicate check is what stops a
  re-proposal.

### 1.6 Out-of-process project job

```mermaid
sequenceDiagram
  participant T as Clock (hourly cron at 05)
  participant R as core/runner scheduler step
  participant M as core/manifest (jobs[])
  participant Q as Queue (leases)
  participant C as core/caps
  participant S as SecretStore
  participant L as LedgerSink events
  participant JH as runner/job-host.mjs (child)
  participant PB as project PocketBase
  participant N as Notify (Telegram)

  T->>+R: tick, plan jobs, step schedule
  loop every project not archived
    R->>M: load(brotea.json) -> jobs[] {name, when, needs}
    R->>L: query scheduled_job.ran / failed rows of the window, monitor.silenced
    L-->>R: rows
    R->>R: isDue(when, window, grace 6 h, 3 failures today, mute) per job
    alt project archived
      R->>L: emit scheduled_job.skipped {slug, job, reason archived}
    else job due
      R->>Q: acquireLease(slug, job_id slug:job:window, ttl_s)
      Q-->>R: {acquired, holder}
      alt denied
        R->>L: emit lease.denied {slug, job_id, holder}
        Note over R: retried on the next hourly tick inside the grace window
      else acquired
        R->>L: emit lease.acquired {slug, job_id, ttl_s}
        R->>+C: scopeToken(manifestJob) -> {collections, verbs}, then envelope()
        C->>S: read(pb-slug keys) and secrets.read(name) for needs.secrets[]
        S-->>C: values (in-kernel)
        C->>PB: mint a token scoped to collections and verbs (adapter)
        PB-->>C: scoped token
        C-->>-R: Envelope {env with the scoped token and declared secrets only, fixed argv, cwd main checkout}
        R->>L: emit step.spawned {job_id, step schedule, caps [pb.scoped(slug), secrets.read(name)]}
        R->>+JH: spawn node runner/job-host.mjs slug job, stdin {slug, job, dryRun}
        JH->>JH: import projects/slug/jobs/job.mjs from the main checkout, build ctx {pb, env, notify, alert, event, judge, log, now, slug, dryRun}
        JH->>PB: list / view / create with the scoped token
        alt collection or verb outside needs.pb
          PB-->>JH: 403
          R->>L: emit capability.denied {job_id, capability pb.scoped(slug), reason}
        else inside scope
          PB-->>JH: rows
        end
        JH-->>R: ctx.event(type, payload) as one JSON line on the pipe
        R->>L: emit type after prepare() (screen PII, required keys)
        JH-->>R: ctx.notify(text) relayed to the project topic through N
        JH-->>-R: exit, last line {ok, ms, summary}
        R->>L: emit job.secrets_touched {job_id, names[]}
        alt ok
          R->>L: emit scheduled_job.ran {slug, job, ok true, ms}
        else failed or timedOut
          R->>L: emit scheduled_job.failed {slug, job, error redacted 500}
          R->>N: Alerts topic with buttons ops:retry:slug/job, ops:mute:slug/job
        end
        R->>Q: releaseLease(slug, job_id)
        R->>L: emit lease.released {slug, job_id, reason done}
      end
    end
  end
  deactivate R
```

- **Flow.** scripts/run-jobs.mjs becomes a scheduler step (UC-18): the due
  rules, the at-most-once guard by `scheduled_job.ran` and the ctx shape are
  kept; the job now runs in `runner/job-host.mjs` with a PocketBase token
  scoped to `manifest.jobs[].needs.pb`, only the declared secrets, and
  `ctx.event` as a pipe to the parent's `emit()`.
- **UC / phase.** UC-18, UC-16, UC-08, UC-12; Phase 5 (first consumer: project
  14 `agenda` and the digest, identical rows under both runners).
- **Dependencies, constraints.** `pb.scoped` with `scope.from
  manifest.jobs[].needs.pb`; `scopeToken()`; the doctor checking `jobs[]`
  against the PR so a merged `jobs/*.mjs` cannot widen its scope. Only the main
  checkout is scanned; project code never runs in the chassis process;
  `--dry-run` neutralises `ctx.event`, `ctx.notify`, `ctx.alert` and nothing
  else; `slug:job:window` is the idempotency key.
- **Assumptions.** PocketBase can mint a token restricted to collections and
  verbs through adapter rules; where an instance cannot, the adapter proxies and
  enforces the same ceiling (I-M4).

### 1.7 Doctor and fleet migration by PR

```mermaid
sequenceDiagram
  participant OP as operator / nightly job
  participant M as core/manifest
  participant TREE as tree probe (git ls-files, sha256)
  participant GH as GitHub (gh)
  participant HTTP as routes probe (HEAD legal pages)
  participant L as LedgerSink events
  participant K as core/composer
  participant WT as worktree per repo
  participant N as Notify (Telegram)

  OP->>+M: load(brotea.json)
  alt schema or key refused
    M-->>-OP: Refusal lockfile.schema or lockfile.unknown_key (finding FAIL)
  else manifest v2 or v3
    opt schema 2
      M->>M: migrate(v2) -> v3 with files[] empty
    end
    M-->>OP: Manifest
    OP->>TREE: hashes of every path in features[].files
    TREE-->>OP: [{path, sha256}]
    OP->>GH: ruleset(main) via github.read(repo)
    alt API unavailable
      GH-->>OP: error, probe missing -> finding BLOCKED github.read, other checks still run
    else reachable
      GH-->>OP: ruleset with the required check name
    end
    loop every locale in i18n.locales
      OP->>HTTP: HEAD /locale/privacy, /locale/terms, /locale/imprint
      HTTP-->>OP: status
    end
    OP->>M: doctor(manifest, probes {tree, github, host}) pure, no IO
    M-->>OP: findings[] {check, verdict, evidence} for checks()
    OP->>L: emit project.doctored {slug, run_id, findings[], fail, note, blocked}
    Note over OP: offline doctor under 10 s per repo, --fix refused
  end
  Note over OP,K: brotea fleet migrate change [--only slug] [--no-merge]
  loop every selected repo
    OP->>K: plan(catalog, lockfile)
    K-->>OP: ComposePlan {changes, wires, services, refusals}
    alt refusal lockfile.adopt or brick.*
      OP->>L: emit compose.planned {slug, verb migrate, brick, changes 0, refusals}
      Note over OP: BLOCKED adopt with the template sync --adopt hint, repo skipped
    else plan clean
      OP->>WT: git worktree add wt-change from main, then apply(plan)
      OP->>L: emit compose.applied {slug, verb migrate, brick, version, lockfile_sha}
      OP->>M: doctor on the worktree (hashes, gate files)
      OP->>GH: pr create --fill --base main via github.pr(repo)
      GH-->>OP: pr url, head sha
      loop until checks register, then until green or red, at most ci_wait_min (30)
        OP->>GH: checks(sha)
        GH-->>OP: statusCheckRollup
      end
      alt green and merge allowed
        OP->>GH: pr merge --squash
        OP->>L: emit fleet.migrated {slug, change, pr, sha}
      else red
        OP->>L: emit fleet.migration_red {slug, change, pr}
        OP->>N: Spanish card with the PR link
      else no-merge policy (dependency or trust-surface change)
        OP->>N: Spanish card with the PR link for a human merge
      end
    end
  end
```

- **Flow.** UC-17 then UC-19: the doctor is a pure function over probe answers
  (tree hashes, GitHub ruleset, legal routes), a missing probe is a BLOCKED
  finding; fleet migration plans per lockfile, applies in a worktree, runs the
  doctor, opens one PR per repo and merges only on green checks of the head SHA.
- **UC / phase.** UC-17, UC-19, UC-28; Phase 5 (milestone E), Phase 7 (verbs).
- **Dependencies, constraints.** `github.read` for rulesets; `checks()` on the
  head SHA (I-R6); `project.doctored`, `fleet.*`, `compose.*` registered. The
  doctor never writes; `owned` mismatch is FAIL, `seed` drift NOTE with age
  (I-M1); never merge on red, never push to main, one PR per repo per change;
  `data_controller` presence is checked, never content.
- **Assumptions.** Legal routes are `/privacy`, `/terms`, `/imprint` under each
  locale prefix (the `legal-pages` brick fixes them; the `/privacidad` path
  already linked by the consent request stays as an alias, being in production).

### 1.8 Front-door write with a judgment in shadow

```mermaid
sequenceDiagram
  participant TW as Twilio
  participant FD as whatsapp/ createHandler
  participant PB as project PocketBase
  participant M as core/manifest tools[]
  participant AI as tool-scoped model turn
  participant J as core/judge + adapter
  participant JEV as TypeSafe Jev
  participant L as LedgerSink events
  participant N as Notify (Telegram)

  TW->>+FD: POST webhook (127.0.0.1:8790)
  alt invalid signature
    FD-->>TW: 403, nothing emitted
  else valid signature
    FD->>PB: contact by normalizePhone(from)
    PB-->>FD: contact and project, or none
    alt stranger
      FD->>FD: rate limits (3 turns per hour, 50 leads per day), lead and inbound activity created
      FD->>L: emit lead.created {project_id, via whatsapp, lead_id, assigned} and lead.consent_requested {text}
      FD-->>TW: consent request reply
    else known contact
      FD->>FD: regex floors first, isOptOut / isConsentYes
      opt floor matched
        FD->>PB: update leads consent fields
        FD->>L: emit lead.consent_given or lead.consent_revoked (never judged, I-J1)
      end
      FD->>M: validateTools(manifest) -> tools[] {name, collections, verbs, write}
      FD->>+AI: run turn with exactly those tools
      AI->>FD: tool call, read tool
      FD->>PB: list / view with the scoped token
      PB-->>FD: rows
      FD-->>AI: tool result
      AI->>FD: tool call, write tool (write true)
      FD->>+J: ask([frontdoor.intent, frontdoor.confirms_write], state) with pii personal
      J->>J: buildRequest() -> digest only, raw state never leaves the process
      J->>JEV: POST /v1/systemone, 3 s timeout, breaker
      JEV-->>J: answers
      J->>J: route(question, answer, mode shadow) -> outcome shadow:would-be
      J->>L: emit judgment.made {question, version, primitive, mode shadow, answer, outcome, band, state_sha, state_chars, pii personal, adapter, latency_ms}
      J-->>-FD: judgment_id (or unavailable, see 1.10)
      alt today's rule refuses (no explicit confirmation in the turn)
        FD-->>AI: tool refused, ask the manager to confirm
      else today's rule allows
        FD->>PB: create / update inside tools[].collections and verbs
        PB-->>FD: record id
        FD->>L: emit whatsapp.tool_written {project_id, contact_id, tool, collection, record_id, judgment_id}
      end
      opt tool request_feature
        FD->>L: emit feature.proposed {feature_id, source whatsapp, contact_id} after the features row insert
        Note over FD: a feature request is a row, not a job, and 1.1 picks it up
      end
      AI-->>-FD: reply text
      FD->>N: Spanish notice to the project topic (preview 200 chars, phones masked)
      FD-->>-TW: TwiML reply
    end
  end
```

- **Flow.** whatsapp/src/handle.js driven by the manifest (UC-21): tools come
  from `tools[]`, writes carry the id of the judgment that classified the
  intent, and the regex floors decide consent before any model or judge runs.
  The judge sees a digest, never the body (I-J3).
- **UC / phase.** UC-21, UC-24, UC-20; Phase 5 (manifest-driven front door),
  Phase 6 (judgment).
- **Dependencies, constraints.** `validateTools()` (tools ⊆ owned collections
  and access verbs); questions `frontdoor.intent`, `frontdoor.confirms_write`
  with `pii: personal`; a registry entry for the write event (UC-02). The front
  door never reaches the chassis process; every write has an event with the
  contact id, never the body; `lead.consent_*` written by the floor or a human
  only; Spanish-heavy questions stay shadow until the agreement table exists (R10).
- **Assumptions.** `whatsapp.tool_written` is the name to register (04 lists
  `whatsapp.*` only as a legacy family); `request_feature` emits
  `feature.proposed` with `source whatsapp`.

### 1.9 A gate that cannot run → BLOCKED

```mermaid
sequenceDiagram
  participant R as core/runner runGate()
  participant C as core/caps
  participant S as SecretStore
  participant G as gate module
  participant L as LedgerSink events
  participant N as Notify (Telegram)

  R->>+C: resolve(catalog, gate.needs, manifest)
  alt capability name unknown
    C-->>-R: Refusal capability.unknown
  else known
    C->>S: read(credential, keys)
    alt credential absent on this host
      S-->>C: null
      C-->>R: Refusal capability.missing {name}
    else present
      C-->>R: Envelope
      R->>+G: run(ctx, targets)
      alt a port the gate needs is absent (probe missing, guard parser missing)
        G-->>-R: GateResult {verdict BLOCKED, blocked_by doctor.probe_missing or guard.unavailable, evidence}
        opt guard parser missing
          R->>L: emit guard.unavailable {job_id, reason}
        end
      else the gate ran
        G-->>R: GateResult {verdict PASS or FAIL or NOTE, evidence}
      end
    end
  end
  Note over R: 04 4.1 mapping, capability.*, guard.unavailable, doctor.probe_missing, judge.unavailable, lease.denied -> BLOCKED, everything else -> FAIL
  R->>L: emit gate.evaluated {plan, phase, gate, run_id, verdict BLOCKED, evidence, blocked_by name}
  Note over R: BLOCKED is not a fault, no attempt is spent, nothing is retried automatically
  alt phase closure attempted with a BLOCKED gate
    R->>L: emit plan.phase_blocked {plan, phase, run_id, blocked_by[]}
    R->>N: Spanish card naming each blocked_by
  end
  Note over R: the next baseline re-evaluates the gate once a human fixes the host or the catalog
```

- **Flow.** "A gate that cannot run is reported by name, never skipped in
  silence" (00) as a sequence: every way a gate can fail to run ends in a
  `gate.evaluated` row with `verdict BLOCKED` and a `blocked_by` name, and a
  phase holding one is `plan.phase_blocked`, never completed.
- **UC / phase.** UC-06 E2, UC-12 (I-C2), UC-17 E1; Phase 2 (gate reporter),
  Phase 4 (capabilities).
- **Dependencies, constraints.** The refusal mapping of 04 §4.1; `plan.check()`
  so every gate's `needs[]` is known before any run. A gate module never
  throws; a BLOCKED gate consumes no attempt; `planHonesty` flags any
  `plan.phase_completed` whose run has an unnamed BLOCKED (M5).
- **Assumptions.** BLOCKED gates are re-evaluated on every baseline and alert
  at most once per `blocked_by` per day through the reducer, so a missing host
  tool does not page every tick.

### 1.10 Judge unavailable → fallback

```mermaid
sequenceDiagram
  participant CA as caller (runner step or front door)
  participant J as core/judge
  participant AD as JudgeAdapter typesafe (breaker)
  participant JEV as TypeSafe Jev
  participant L as LedgerSink events

  CA->>+J: ask(site, state, [question ids])
  J->>J: floors(draft of the caller's domain event)
  alt caller's event type is a floor (feature.pr_merged, deployment.*, lead.consent_*, project.archived, service.restarted)
    J-->>-CA: Refusal judge.floor, nothing asked
  else allowed
    J->>J: buildRequest(questions, state) -> head truncation, redact for masked, digest for personal
    J->>+AD: ask(req)
    alt breaker open (3 failures inside 60 s)
      AD-->>-J: {unavailable, reason breaker_open, latency_ms 0}
    else breaker closed
      AD->>JEV: POST /v1/systemone, timeout 3 s
      alt timeout, 5xx or malformed answer
        JEV-->>AD: error
        AD->>AD: failure count +1, breaker opens at 3
        AD-->>J: {unavailable, reason, latency_ms}
      else answer
        JEV-->>AD: answers, request_id
        AD-->>J: {answers, request_id, latency_ms, adapter typesafe}
      end
    end
    alt unavailable
      J->>L: emit judgment.unavailable {question, version, reason, latency_ms}
      J-->>CA: {outcome unavailable, judgment_id null}
      Note over CA: the declared fallback runs (today's rule) and the domain event carries no judgment_id
    else answered
      J->>J: route(question, answer, mode) -> {outcome, band, confidence}, eventPayload() never the state
      J->>L: emit judgment.made {question, version, primitive, mode, answer, outcome, band, state_sha, state_chars, pii, adapter, latency_ms}
      J-->>CA: {outcome, judgment_id}
      Note over CA: shadow -> today's rule acts and stores judgment_id, verify -> hint or buttons, act -> routes within the floors
    end
  end
  Note over AD: half-open after 60 s, one probe call closes or re-opens the breaker
```

- **Flow.** UC-24 E1 and the judge design's degradation rule: the adapter never
  throws, an outage is a `judgment.unavailable` row and the caller's declared
  fallback decides; floors are checked before any network call.
- **UC / phase.** UC-24, UC-25 (the unavailable rate feeds calibration); Phase 6.
- **Dependencies, constraints.** `questions/*.json` validated in CI; `judge(ids)`
  declared by the step; `mock` and `replay` adapters for tests. 3 s budget,
  breaker, `unavailable` never throws; `personal` states leave the process only
  as a digest (I-J3); shadow never yields an actionable outcome (I-J2); CI
  never calls the adapter.
- **Assumptions.** Breaker thresholds (3 failures in 60 s, half-open after 60 s)
  are adapter defaults kept in `credentials.json` scope for `judge`, not in
  code; `judge.floor` is a programming error caught by the floors test, not an
  operational path.

## 2. Supporting documentation across flows

| Flow | Replaces today | Timing budget | Idempotency key (04 §4.3) | Proof gate |
|---|---|---|---|---|
| 1.1 tick | `scan()` + BullMQ worker | 15 s tick, 30 min job, 60 s heartbeat | `job_id` while live | `plans/feature.json` self-gate, M8 |
| 1.2 ship | stamp-and-deploy.mjs + deploy skill | 30 min CI wait, 10 min deploy poll | `(project_id, commit_sha)` | `deploy.verify` on the live URL, M8 |
| 1.3 wall vs fault | `waitFor()`, `failed` handler, block query | reset + 2 min, 60 s × 2^attempt | `job_id`, control row id | `wait-for.test.mjs` pattern, M15 |
| 1.4 build-out | coordinator, estate/social orchestrators | one phase run per cron or call | `(plan, phase, gate, run_id)` | differential gate, `plan.honesty`, M4, M5 |
| 1.5 decision | prose decisions, `docs/decisions` | nightly audit | normalised title in scope | `decision.mjs check`, audit job, M16 |
| 1.6 project job | run-jobs.mjs | hourly at :05, grace 6 h | `(slug, job, window)` | project 14 differential fixture, M10 |
| 1.7 doctor + fleet | fleet-sync.mjs, brick-sync.mjs, ship-pr.mjs | < 10 s offline doctor, 30 min checks | PR per repo per change | `plans/core.json#manifest`, canary matrix, M12–M14 |
| 1.8 front door | handle.js with hard-coded tools | 3 s judge budget per write | contact id + event | tools catalog validation, replay test, M15 |
| 1.9 BLOCKED | silent `--only` skips, thrown errors | re-evaluated each baseline | `(plan, phase, gate, run_id)` | `plan.honesty`, `capabilities.audit`, M5, M10 |
| 1.10 judge outage | none (no judge today) | 3 s, breaker 60 s | `(question, version, state_sha)` for mock/replay | `judge.floors`, M15 |

Shared constraints: the kernel opens no transaction (the Queue adapter commits
rows and drafts together, 04 §4.2); every arrow into `L` passes `prepare()`;
Spanish appears only on arrows into `N`; the agent never writes `approvals`; CI
green on the head SHA is the only merge and deploy gate.

## 3. Implementation notes

### 3.1 Critical paths

- **1.1** claim → envelope → spawn → gate → finish is the path every feature
  takes; its two refusals (`lease.denied`, `capability.missing`) must end the
  tick in one statement each so the next tick is on time.
- **1.2** the stamp transaction is the single writer of `deployed`; the checks
  against `/version.json` and the locale routes precede it, never follow it.
- **1.4** the differential gate is milestone C's path: no legacy script is
  deleted until it reports PASS with an empty diff.
- **1.6** `scopeToken()` precedes the spawn; a job started before its scope is
  minted is the regression the flow exists to prevent.
- **1.7** the ruleset probe is the only touch on an org setting; its absence
  must surface as BLOCKED, never as a passing doctor.

### 3.2 Performance

- An idle `tick()` costs two queries (controls, claim) and one heartbeat row;
  `job_claim()` is one index scan and `prepare()` runs under 1 ms (04 §5).
- Every poll is bounded and named in the diagrams (CI 30 min at 60 s, deploy
  10 min at 5 s, judge 3 s); none is a throughput goal — one worker,
  concurrency 1, is the design (03 §0).
- Reducers used inside flows (`controls`, `blockedJobs`, `planHonesty`) read a
  bounded window through `events_type_id_idx` and `events_run_idx`.
- The doctor is pure and offline (< 10 s per repo); fleet migration's wall
  clock is CI, not the composer.

### 3.3 Security checkpoints

| Checkpoint | Flow | Where |
|---|---|---|
| Capabilities resolved, credentials read once in-kernel | 1.1, 1.6, 1.9 | `C.envelope()` before `step.spawned`; names only in the event |
| Scrubbed child environment (I-C1) | 1.1, 1.6 | `SP.spawn(envelope)`; probe gate `capabilities.audit` |
| Guard fails closed (I-C4) | 1.9 | `guard.unavailable` → BLOCKED |
| PocketBase scope ceiling (I-M4) | 1.6 | `scopeToken()` then the adapter mint; out of scope → `capability.denied` |
| Redaction of tails and outputs | 1.1, 1.3, 1.6 | `screen(stdout)` before validation; `redact()` + 500 chars before `job.failed`, `scheduled_job.failed` |
| PII never on the wire to the judge (I-J3) | 1.3, 1.8, 1.10 | `buildRequest()` digest for `personal` |
| Floors (I-J1) | 1.2, 1.8, 1.10 | `floors()` before any call; no `judgment_id` on merge, deploy, consent |
| Human identity on control and decision rows | 1.3, 1.5 | bot writes `actor='human'` with `users.id`; `canTransition()` refuses other actors |
| Twilio signature | 1.8 | first step of the handler; 403 emits nothing |
| Append-only ledger (I-L4), no `approvals` write | all | grants and trigger of 04 §2.1; no port touches `approvals` |

### 3.4 Monitoring points

| Signal | Flow | Event or metric |
|---|---|---|
| Runner alive | 1.1 | `orchestrator.heartbeat` ≤ 15 s apart → Kuma → topic 19 (M19) |
| Lease safety | 1.1, 1.6 | `lease.denied`, `lease.expired` counts; provocation gate (M9) |
| Ship contract | 1.2 | `deployment.succeeded` / `failed` / `blocked`; reducer `mergedNotDeployed` (M7, M8) |
| Walls vs faults | 1.3 | `job.deferred` by class, `job.blocked` rate, `auth.session_expired` age |
| Plan honesty | 1.4, 1.9 | `planHonesty` over `plan.phase_completed` ⨝ `gate.evaluated` (M5); differential diff size (M4) |
| Decision debt | 1.5 | `decision.debt_measured`, `decision.regressed` count (M16) |
| Project jobs | 1.6 | `scheduled_job.failed` per slug per day, `capability.denied`, `job.secrets_touched` (M10) |
| Doctor and fleet | 1.7 | `project.doctored {fail, note, blocked}` nightly, `fleet.migration_red` (M12–M14) |
| Front door | 1.8 | share of `whatsapp.tool_written` with `judgment_id`; `lead.consent_*` by floor only |
| Judge health | 1.10 | `judgment.unavailable` rate, breaker opens, `judgment.calibrated` (M15) |

### 3.5 Tests that must exist

| Test | Kind | Covers |
|---|---|---|
| `core/runner/tick.test.mjs` with recording fakes for `Queue`, `Spawner`, `LedgerSink` | unit on `decide()`, `nextRunnable()`, `controls()` + port fakes | 1.1, 1.3: every branch emits exactly the listed events in order |
| `core/runner/lease.test.mjs`, two claimants on one slug | DB provocation gate | 1.1, 1.6: one `lease.acquired`, one `lease.denied` (M9) |
| `core/runner/classify-failure.test.mjs`, `wait-for.test.mjs` extended with Agent SDK error shapes | unit on tails captured from the host | 1.3 |
| `core/caps/envelope.test.mjs` + probe gate `capabilities.audit` | unit (env keys ⊆ declared) + host gate | 1.1, 1.6, 1.9 — the envelope test (M10) |
| `core/caps/guard.test.mjs` with the four bypass shapes and the missing-parser case | unit | 1.9 (`guard.unavailable`) |
| `core/runner/gates/differential.test.mjs` on captured `e*.mjs` output | unit on fixtures from a real run | 1.4 — the differential proof (M4) |
| `core/ledger/reducers.test.mjs` (`planHonesty`, `blockedJobs`, `mergedNotDeployed`, `stuck`) | unit on fixture rows | 1.3, 1.4, 1.9 (M5–M7) |
| `core/manifest/doctor.test.mjs` with probes from the twelve clones, one with a missing GitHub probe | unit | 1.7 (BLOCKED finding, FAIL vs NOTE) |
| `core/decisions/transitions.test.mjs` + a DB gate provoking `('verified','implemented')` by a human | unit + host gate | 1.5 (`decision.regressed` only by agent with gate evidence) |
| `core/judge/floors.test.mjs`, `route.test.mjs`, breaker test on the `mock` adapter | unit | 1.8, 1.10 (I-J1, I-J2, outage) |
| `runner/job-host` fixture, project 14 `agenda` and digest under both runners | integration on the host | 1.6 identical rows and events |
| whatsapp replay of a recorded conversation against the `mock` adapter | unit on a redacted transcript fixture | 1.8 |
| ship step with a `Deploy` fake returning a mismatched `/version.json` | unit | 1.2 `deployment.failed`, no stamp |
| UPDATE on `events` under `brotea_runtime` must fail | DB gate | all (M3) |

## 4. Validation questions, answered

**Flow completeness.** The eight flows of 04 §7 are drawn in its order plus
the two error diagrams (1.9, 1.10). Every error path 02 names for the covered
use cases is an `alt` branch: lease denied, capability missing, output
invalid, timeout, gate FAIL and BLOCKED, CI red, deploy mismatch, limit wait,
expired session, final failure and human retry, duplicate decision, PR not
merged, regression, archived project, scope denied, lockfile refusal, GitHub
probe missing, migration red, invalid Twilio signature, stranger, judge
outage, breaker open, floor refusal. Alternatives (template features,
rollback, no-merge policy, `--dry-run`) are drawn or named with their event.
Not drawn, by design: UC-11, UC-14/15, UC-22/23 — single-actor flows whose
events 04 lists and whose shape is 1.6 or 1.7 with other probes.

**Technical accuracy.** Each arrow lands on a signature of 04 §3 or a port of
04 §3.6; the transactions drawn as one note are the boundaries of 04 §4.2
(claim, finish, lease, decision, stamp); timing values come from the running
system (15 s, 30 min, hourly at :05, ~22 s deploys, 60 s backoff, 2 min limit
margin) or from 04 §5 (3 s judge, < 10 s doctor). The three names this file
adds beyond 04 are flagged as assumptions (the differential gate module,
`whatsapp.tool_written`, rollback as guidance on a retry) and are the first
things implementation confirms or renames. Dependencies are stated per flow
with the phase that lands them.

**Implementation clarity.** Every diagram maps to one `tick()` branch, one step
module or one adapter and lists the events it must emit in order, so a
recording-fake test asserts the sequence literally. Requirements are 04's
invariants by id; constraints are the hard rules of CLAUDE.md and 00; §3.5
names the test file each flow needs before its PR is green. Still open, in
roadmap order: the `run_after` policies (5 min after a lease denial, 1 h after
an expired session), the breaker thresholds, the legal route paths and the
PocketBase token-scoping mechanism — each a value in `plans/*.json`,
`credentials.json` or a brick, never a change to the engine.

## 5. Hand-off to implementation

Start where 03 starts: Phase 0 needs only 1.2's stamp transaction (F-07) and
1.1's heartbeat (F-09); Phase 1 needs the `L` participant of every diagram
(`emit()`, registry, append-only); Phase 2 implements 1.1, 1.3, 1.4 and 1.9 on
the estate and social plans before the feature plan; Phase 3 is 1.5; Phase 4
replaces F-03's scrubbed env with 1.1's `C.envelope()`; Phase 5 is 1.6 and
1.7; Phase 6 is 1.10 beside 1.3 and 1.8. Each PR quotes the diagram it
implements and adds the §3.5 test row it closes.
