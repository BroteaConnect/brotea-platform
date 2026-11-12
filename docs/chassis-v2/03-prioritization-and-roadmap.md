# Chassis v2 — prioritization and roadmap (step 3 of 5)

Date: 2026-10-02. Input: 00, 01, 02. Feeds: steps 4, 5.
Grounding: docs/build-queue.md (how a task is tracked and closed: a runnable
gate, `**Done when:**` lines, a dated progress block), docs/estate-buildout.md
and docs/social-factory-buildout.md (the phase + gate format the factory already
runs), the audit's reuse roadmap (`informe/03`: phases A–D, Gates A–D, risks,
rejections) and the critic's `top_priorities` and `missing_areas` in
`audit.json`. Headless pipeline: the role card's questions are answered in §0 as
stated assumptions, not asked.

> **Amendment A1 (2026-11-12, `08-deploy-plane-cloudflare.md`).** D-0047 moves
> the delivery of project apps to Cloudflare. Its shape (D-0048…D-0054) is
> proposed, not accepted. Until it is settled, do not start F-04's Dockerfile
> line (base images by digest in `templates/*/Dockerfile`) and do not implement
> UC-10 against Coolify: 08 §8 holds the re-scoped F-04 and the items
> CF-01…CF-07. Every other row of this file stands as written.

## 0. Assumptions that replace the role card's questions

| Question | Assumption used below |
|---|---|
| Team capacity | One owner plus Claude agents. The orchestrator runs **one headless job of ≤ 30 min at a time**; the coordinator chains jobs. Agent work is therefore serial wall-clock; "parallel" in this document means *interleavable without a shared lease*, which hides CI waits and review latency, never doubles throughput. |
| Specialised skills | Existing agents (`analyst`, `implementer`, `reviewer`, `documenter`, `coordinator`, the estate and social verifiers) plus the deploy, telegram and update-docs skills. No new human skill is needed; a new *plan* is data. |
| Immediate business needs | The critic's top three: close the credential envelope, fix the ship contract and stuck states, pick one event writer. These are Phase 0 and Phase 1. |
| Deadlines | None external. The internal one is Gate A of the reuse roadmap (differential proof) because every legacy loop deletion waits on it. |
| Budget | No line beyond the Claude subscription, one VPS and one S3-compatible bucket. Cost is counted in headless jobs, CI minutes, host RAM/disk and bucket bytes — never in money. |
| Systems that must be ready first | Host Postgres (platform DB off Supabase) before the queue and the append-only role; the S3 bucket before the restore drill; GitHub rulesets are an org setting the owner enables once. GitHub, Coolify 4.1.2, Supabase Auth, Jev (shadow only) and Twilio block nothing in Phases 0–4. |
| Deployment strategy | Every item is its own PR on brotea-platform merged on green CI; the working tree is production, so a service cut-over is a PR plus a recorded `service.restarted`. The old loop stays runnable until the differential proof passes (informe/03 Gate A). |

Scoring rules. **Priority** 1–5 (5 = first) is derived, not voted: +2 if the
item is one of the critic's `top_priorities`, +1 per live incident class it
closes (M6, M8, M9, M10), +1 if two or more later phases depend on it, −1 if
01 §3.3 calls it nice-to-have, capped at 1–5. **Value** 1–5 follows the role
card's lenses (incident cost, blast radius, legal exposure, measurability);
**Complexity** 1–5 is implementation + integration + testing; **Risk** quotes
01 §5. All thirty use cases name a gate in 02, so all are in the backlog.

## 1. Prioritized backlog

Floor items (F-xx) come from 00-idea.md step 0 and the critic's
`top_priorities`; use cases (UC-xx) from 02. "Closes" quotes audit ids
`<scope>-<id>`; "Moves" quotes the metric of 01 §6.

| ID | Item | Pri | Value | Cplx | Risk | Depends on | Closes | Moves | Phase |
|---|---|---|---|---|---|---|---|---|---|
| F-01 | Credential envelope: deny `~/.config/brotea/**` and `**/*.env` to Read, drop `rejectUnauthorized:false`, allowlist narrowed from `Bash(node:*)`/`Bash(psql:*)` to fixed scripts | 5 | 5 | 2 | R7 (M) | — | r2-1-g02, g03, g04, g21 | M10 | 0 |
| F-02 | Guard as a Node module, fail-closed without `jq`, statement-by-statement parse, four bypass shapes blocked, `guard.blocked` row | 5 | 5 | 3 | R7 (M) | — | r2-1-x01, x11, r2-3-g11, r2-1-g14 | M10 | 0 |
| F-03 | Scrubbed per-step environment in `orchestrator/src/index.js` spawn (no `DATABASE_URL`, bot token or Redis URL in the child) | 5 | 5 | 2 | R7 (H) | F-01 | r2-1-g02, g21 | M10 | 0 |
| F-04 | Fail-closed Dockerfiles (`npm ci` only, base image by digest) and a `package-lock.json` in every template | 4 | 4 | 2 | L | — | r2-3-g01, g02, g03 | M14 | 0 |
| F-05 | Real secret patterns in `.github/secret-patterns.txt` (Anthropic, Supabase, Twilio, Coolify, Kuma, Umami, GlitchTip, Slack) plus `skills-lock.json` verified in CI | 4 | 4 | 1 | L | — | critic overclaim 2, r2-3 (skills) | M14 | 0 |
| F-06 | LICENSE in every template and the platform; font-licence record for PP Neue Machina or withdrawal from public repos | 4 | 4 | 1 | L | — | r2-4-g01, g03, g04 | M14 | 0 |
| F-07 | Ship contract fixed: the deploy step writes `features.status='deployed'`, emits `deployment.succeeded|failed`, merge reads checks of the head SHA | 5 | 5 | 3 | R1 (H) | F-09 | orchestrator-g01, deploy-g03, agents-x03 | M8 | 0 |
| F-08 | Stuck-state sweeper (rescan `analyzing`/`implementing` past SLA, `feature.stuck` + alert) | 4 | 4 | 2 | L | F-09 | orchestrator-g02, agents-g02 | M6 | 0 |
| F-09 | Scanner heartbeat event every tick; Kuma monitor on it (the first orchestrator change, per informe/03 risks) | 5 | 3 | 1 | L | — | informe/03 risk "broken scan is invisible" | M19 | 0 |
| F-10 | One docs PR for the known contradictions (README "commit straight to main", `brotea/` vs `BroteaConnect/`, four "single event writers", three gate grammars) | 3 | 3 | 1 | L | — | critic contradictions 1–4 | M5 | 0 |
| F-11 | S3 bucket provisioned, restic nightly off-site snapshot, local-only result reported as NOTE | 4 | 4 | 2 | R14 (H) | bucket credentials | deploy-g15, r2-2-g13 | M20 | 0 |
| P1-0 | Platform Postgres from Supabase to the host: pg_dump/restore gated by row count and `max(id)`, read-only window, reducers run on the dump first | 4 | 4 | 4 | R4 (H) | F-01, F-11 | critic missing area 11, decisions-a4 | M3, M19 | 1 |
| UC-01 | Emit a registered event (`registry/events.json`, `emit()`, PII screen, `subject` + `caused_by`, append-only role) | 5 | 5 | 3 | R2 (H) | P1-0 | decisions-g1, g3, g18, g19, g20, a4, a5, r2-1-g11 | M1, M2, M3 | 1 |
| UC-02 | Register or evolve an event type; CI `registry-check`; docs/events.md rendered | 4 | 3 | 2 | R15 (certain, L) | UC-01 | decisions-u10, docs-uc-event-vocabulary | M1, M2 | 1 |
| UC-04 | Nightly ledger audit + reducers (stuck, merged-not-deployed, blocked, debt) replacing F-08's interim sweeper | 4 | 4 | 3 | L | UC-01 | orchestrator-u05, agents-u01, deploy-u11 | M2, M6, M7 | 1 |
| UC-03 | Timeline and `reach` reducers, `/timeline` card | 3 | 3 | 2 | L | UC-01 | decisions-u4, r2-2-u07, quality-u08 | M5 (incident explainability) | 1 |
| UC-06 | Run a build-out plan phase: `plans/*.json`, one gate reporter, differential proof against `e*.mjs`/`f0.mjs` | 5 | 5 | 4 | R1, R3 (H/M) | UC-01 | orchestrator-g03 (loops), informe/03 §0 double grammar, decisions-g16 | M4, M5 | 2 |
| UC-08 | Project lease (`leases`, `FOR UPDATE SKIP LOCKED`), operator reservation, `lease.denied` | 5 | 5 | 2 | R5 (M) | P1-0 | orchestrator-u07, orchestrator-g03 | M9 | 2 |
| UC-05 | Feature lifecycle on the runner (`plans/feature.json`, typed step I/O, `tests.green` in a child, `ci.green(head_sha)`) | 5 | 5 | 5 | R1, R6 (H/M) | UC-06, UC-08 | agents-g01, u02, u03, u07, u10, orchestrator-u10 | M8, M5 | 2 |
| UC-09 | Wall versus fault classification, `job.deferred`, re-auth button | 4 | 4 | 2 | R6 (M) | UC-05 | orchestrator-u12, g20, r2-1-u13, r2-3-g05 | M8 (no attempt burnt by a wall) | 2 |
| UC-10 | Ship: deploy, stamp, verify, roll back; `deploy.verify` on the live URL | 5 | 5 | 3 | L | F-07, UC-08 | deploy-u01, u02, u09, u11, u12 | M8 | 2 |
| UC-11 | Recover a feature whose PR was closed or job killed | 3 | 3 | 2 | L | UC-04, UC-05 | agents-u09, x12, orchestrator-u13 | M6 | 2 |
| UC-07 | Operator loop as `control.*` events: retry, pause, resume, cancel, priority, `/queue` | 4 | 4 | 2 | L | UC-05 | orchestrator-u01..u04, u06, u15, agents-u06 | M6, M5 | 2 |
| UC-26 | Decisions table, transition function, CLI, ADR mirror, Telegram buttons, audit job; thirteen non-goals born as `rejection` | 4 | 4 | 3 | R13 (M) | UC-01 | decisions-u1, u2, u3, u6, docs-uc-open-decisions | M16 | 3 |
| UC-27 | Decision debt metric and aging review, incident follow-ups, triage memory | 3 | 3 | 2 | L | UC-26 | decisions-u5, u7, u9 | M16 | 3 |
| UC-12 | Spawn a step with declared capabilities: catalog, scrubbed env, generated deny rules and guard, read-only PG role | 5 | 5 | 4 | R7 (H) | F-01..F-03, UC-05 | r2-1-g01..g06, g22, u09, u12, r2-2-g10 | M10 | 4 |
| UC-13 | Guard provocation suite as a gate and `guard.blocked` reducer (promotes F-02 to generated-per-step) | 4 | 4 | 2 | L | F-02, UC-12 | r2-1-u02, u04, r2-3-x09 | M10 | 4 |
| UC-14 | Identity-plane operations as audited events; break-glass TTL; recertification | 4 | 4 | 3 | L | UC-12 | r2-0-g01..g04, u01..u13, x11 | M11 | 4 |
| UC-15 | Rotate a chassis credential with consumer inventory and probes | 3 | 3 | 3 | M (half-applied rotation) | UC-12 | deploy-u06, r2-1-u07, r2-2-u02, r2-0-u06 | M10 (inventory age) | 4 |
| UC-16 | Project job secrets through the capability layer; `job.secrets_touched` | 3 | 3 | 2 | L | UC-12 | r2-2-u10, r2-1-u08 | M10 | 4 |
| P4-X | Orchestrator service on the runner: PG queue replaces BullMQ/Redis, `brotea-redis` retired, restart recorded | 5 | 4 | 3 | R1, R5 (H/M) | UC-05, UC-12 | orchestrator-r01, r03, i15 | M18, M19 | 4 |
| UC-17 | Doctor an app against manifest v3 (hashes, gate files, ruleset, supply chain, licence, legal, headers) | 5 | 5 | 4 | R8, R11 (M/H) | UC-01 | composer-u03, f07, quality-u06, u07, r2-2-g03, r2-4-g01 | M12, M13, M14 | 5 |
| UC-18 | Project job or hook out of process with declared scope; first consumer project 14 agenda and digest | 5 | 5 | 4 | R12 (M) | UC-12, UC-17 | r2-2-g01, g07, g12, u03, u05, u08 | M10 | 5 |
| UC-19 | Fleet migration by PR with doctor pre-flight and head-SHA checks | 4 | 4 | 3 | L | UC-17 | r2-3-u03, u05, u08, u12, r2-4-u05, u10 | M13, M14, M17 | 5 |
| UC-22 | Archive, quarantine, restore a project | 3 | 3 | 2 | L | UC-08, UC-17 | deploy-u05, r2-2-u01, u05, orchestrator-u14, r2-0-u07 | M9 (no job for archived) | 5 |
| UC-23 | Off-site backup gate and quarterly restore drill (completes F-11) | 4 | 4 | 3 | R14 (H) | F-11, UC-17 | deploy-u04, r2-1-u10, docs-uc-restore | M20 | 5 |
| UC-20 | Compliance surface: data controller, consent, licence choice, legal pages brick, deletion requests | 4 | 5 | 3 | L | UC-17, UC-26 | r2-4-u04, u08, u09, r2-5-* (consent, legal pages, deletion), bricks-uc-consent, r2-0-x11 | M12 (doctor checks 6), M14 | 5 |
| UC-21 | Front-door turn through manifest `tools[]`; second project turns it on as data | 3 | 4 | 4 | M (live estate agent) | UC-17, UC-20 | bricks-uc-agent-front-door, frontdoor-u03, u04, u05, u07, u11, u14 | M12 | 5 |
| UC-24 | Ask a typed question in shadow; `judgment.made`; floors test | 3 | 3 | 3 | R9, R10 (L/M) | UC-01, UC-05 | informe/02 §1, §7 | M15 | 6 |
| UC-25 | Calibrate, promote or degrade a question; weekly job; `--validate` in CI | 2 | 3 | 2 | R9 (L) | UC-24 | informe/02 §4 | M15 | 6 |
| UC-28 | `brotea plan|check` without writing; typed refusal codes; `--json` | 3 | 3 | 3 | L | UC-17 | composer-u02, u04, u12, f02, f04, f06, x08 | M17 (enables) | 7 |
| UC-29 | `brotea remove <brick>`; canary `add → remove → doctor` | 2 | 3 | 3 | L | UC-28 | composer-u01, f01, bricks-uc-remove-brick | M12 | 7 |
| UC-30 | Brick contract v2 lint, canary matrix, first extraction `contact-form` | 3 | 4 | 4 | M (CI minutes) | UC-19, UC-28 | composer-u11, x08, g14, quality-u09, u11, bricks-uc-contact-form | M17 (48 → ≤ 24), M18 | 7 |

Ordering notes. The Floor precedes the ledger on purpose (01 §3.4): nothing in
F-01..F-11 depends on `emit()`, and together they remove the largest blast
radius and the critic's first two priorities. UC-06 lands before UC-05 because
the gate reporter and the differential proof are what make the feature plan's
"done" trustworthy. UC-26 lands before the composer work so the thirteen
non-goals exist as `rejection` rows before an analyst can re-propose them. The
judge scores 3 and 2: it gates nothing, so it fills gaps between Phase 4 PRs.

## 2. Implementation roadmap

Each phase is an iteration the factory runs with its own coordinator over
`plans/core.json` once Phase 2 exists; Phases 0 and 1 are driven by
`.claude/agents/coordinator.md` the way docs/build-queue.md tasks are today.
Every item is a PR on brotea-platform with its own gate; a phase closes with a
dated progress block in this file, the house format. Week numbers count from
2026-10-05 (week 0).

### Phase 0 — Floor (week 0–1)

**Why:** every later design assumes the agent cannot read the platform's keys
and that the ship loop tells the truth; today neither holds. **Scope:**
F-01..F-11 in two lanes that never share a file: lane A (`.claude/settings.json`,
`scripts/guard-bash.sh` → `scripts/guard.mjs`, `orchestrator/src/index.js`:
F-01, F-02, F-03, F-07, F-08, F-09) and lane B (`templates/`, `.github/`,
`themes/brotea/fonts/`, `docs/`, the backup job: F-04, F-05, F-06, F-10, F-11).

**Done when:**
- `node --test scripts/metrics/guard.test.mjs` passes: `printenv`,
  `node -e process.env`, `git -C` and `psql -f` blocked; a missing parser gives
  `guard.unavailable` and a block, never exit 0.
- A probe step spawned by the orchestrator prints its env key names and none
  of `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `REDIS_URL` appears; `Read` of
  `~/.config/brotea/pb-inmobiliaria.env` is denied by the settings file.
- `grep -rn "npm ci || npm install" templates/` is empty; every
  `templates/*/Dockerfile` pins base images by digest; `templates/*/package-lock.json`
  exist and `npm ci` is green in CI for all three.
- One LICENSE per template; `themes/brotea/fonts/README.md` records the font
  licence or the OTFs leave `templates/*/public/fonts/`.
- A CI provocation commit with a fake Supabase service key and a fake Twilio
  token is caught; `skills-lock.json` hashes are verified in CI.
- A merged test feature ends `features.status='deployed'` with
  `deployment.succeeded {sha}`, or `deployment.failed {reason}`; the merge step
  read `statusCheckRollup` of the head SHA (evidence in the event).
- `orchestrator.heartbeat` rows ≤ 15 s apart over one hour; Kuma alerts topic
  19 when they stop; a feature past the `analyzing` SLA yields `feature.stuck`
  within one tick.
- `chassis.backup_completed {offsite: true}` younger than 26 h, or
  `{offsite: false}` as a NOTE in the digest plus an alert — never silence.
- README.md, docs/platform.md and the new-project skill agree on PR-only
  landing and the `BroteaConnect/` org; the docs PR names the one event writer
  and the one gate grammar Phases 1–2 implement.

**Agents:** `implementer` per PR (lanes interleave), `reviewer`,
`estate-verifier` for the orchestrator probes, `documenter` for F-10. Owner:
Kuma monitor, bucket, bucket credential into `~/.config/brotea/restic.env`.

> **Progress 2026-11-12 — F-02 done in the repository, one observation left
> for the host.** The guard's rules are `scripts/lib/guard.mjs`, applied by
> `scripts/guard.mjs` behind the same hook entry, `scripts/guard-bash.sh`, so
> `.claude/settings.json` does not change. Gate: `node --test
> scripts/metrics/guard.test.mjs` PASS (26 tests) — `printenv`,
> `node -e process.env`, `git -C` and `psql -f` blocked; no `node`, a crash, a
> syntax error or an unreadable payload give `guard.unavailable` and exit 2,
> never exit 0; a block writes `guard.blocked {rule, command_sha}` and never
> the command. Two things moved beyond the row's text, both on purpose: the
> branch is asked of the directory the command runs in, so a merge in a
> feature worktree is no longer refused because the session sits on main; and
> `psql -f` is judged by the statements in the file instead of banned, so a
> migration by file still runs. Not verified from here, because it needs the
> host: the first real `guard.blocked` row in `events` (the hook has
> `DATABASE_URL` there; without it the row goes to `tmp/guard-events.ndjson`).
> Left for UC-13, as designed: rules generated per step and the `self_edit`
> rule of I-C5.

> **Progress 2026-11-12 — F-05 done.** `.github/secret-patterns.txt` went from
> nine shapes to twenty-four, each under a name: Anthropic, Supabase (service
> key, secret key, access token), Twilio, Coolify, Uptime Kuma, Slack, Groq,
> the Google client secret and the rest of GitHub's tokens, plus a credential
> assigned in the open for the services whose keys have no shape (Kuma, Umami,
> GlitchTip, the PocketBase superusers, a Twilio auth token, a Cloudflare
> token). The scan is `scripts/scan-secrets.sh`, called by CI. Gates:
> `node --test scripts/metrics/secret-scan.test.mjs` PASS — a fake of every
> shape is caught by name and never printed, the roadmap's provocation (a
> Supabase service key and a Twilio token in one commit) included, and a
> pattern nobody provokes fails the test;
> `node --test scripts/metrics/skills-lock.test.mjs` PASS — the 23 vendored
> skills hash to `skills-lock.json` (`node scripts/skills-lock.mjs --check`),
> and one line added to a vendored skill is caught. The provocation is a test
> and not a commit pushed to CI: a commit that turns CI red on purpose would
> have to be reverted, and the test runs on every pull request instead of once.

> **Progress 2026-11-12 — F-10 done.** The four contradictions are closed in
> the instructions agents read. README.md no longer sends a small change
> straight to main (D-0011); the new-project skill creates repositories in
> BroteaConnect (D-0014); docs/platform.md names the nine places that write
> `events` today and the one writer of D-0002, and the three grammars gates
> report in today and the one of D-0003; 06 calls a blocked command
> `guard.blocked`, like every other file. Gate: `node scripts/docs-check.mjs`
> PASS (the gate D-0011 names), with `scripts/metrics/docs-check.test.mjs`
> refusing each retired sentence. Not in this item, by design: `config/host.json`
> as the place the organisation is read from (D-0014's second half) arrives
> with the connector work (07, PR 0), and dead paths and stale versions join
> the docs check with the doctor (06 FR-HMI-04). One defect found and left
> for UC-26: the gate recorded for D-0014 greps the tree for a string that its
> own record and ADR contain, so it cannot pass as written. The records of a
> past sitting are not edited; until the decisions table can record the
> correction, the D-0014 row of `docs-check` is the check that holds.

### Phase 1 — Ledger (week 1–2)

**Why:** every later use case's postcondition is a registered event (02 §6).
**Scope:** P1-0, UC-01, UC-02, UC-04, UC-03. `core/ledger/` is a pure module
with fixtures from real rows per observed type; the 54 types are backfilled in
`warn` mode; plumbing (`scripts/lib/events.mjs`, `bot/src/db.js`,
`orchestrator/src/index.js`, `run-jobs.mjs` `ctx.event`) routes through
`emit()`. The Postgres move is the first PR and the only one with a window.

**Done when:**
- Host Postgres holds the platform DB: row counts and `max(id)` per table equal
  the Supabase dump; every reducer answers the same on both; the window is
  recorded as `chassis.db_migrated {rows, max_ids}`; Supabase keeps Auth only.
- `node --test core/ledger/*.test.mjs` passes without a DB; `registry/events.json`
  lists every type observed in 90 days with `mode`, `required`, `pii`.
- `node scripts/registry.mjs --check` reports 0 unregistered emitters across
  `scripts/`, `bot/`, `orchestrator/`, `whatsapp/`; the silent scripts the
  critic named (auth-grant, auth-provision, provision-services, fleet-sync,
  brick-sync, pb-hooks) now emit.
- `UPDATE events …` and `DELETE FROM events` under the runtime role fail (M3).
- A payload with a phone, an e-mail, a `postgres://` string or a token shape is
  refused by `emit()` with the key path and no value (fixture test).
- `brotea timeline feature:70 --json` reconstructs the 2026-09-06 crash loop
  from `estate.incident` fixture rows, grouped by job, gate and deploy.
- The nightly job writes `ledger.audited {unregistered, pii_hits}`;
  `feature.stuck` and `deploy.missing` come from reducers and F-08's interim
  sweeper is deleted in the same PR.

**Agents:** `implementer` (kernel + plumbing PRs), `reviewer`, `documenter`
(docs/events.md from the registry). Owner: ten minutes for the cut-over window.

### Phase 2 — Runner with the differential proof (week 3–5)

**Why:** the ship contract (M8) and the lease (M9) close two live incident
classes; no legacy loop may be deleted until the runner proves the same
verdicts (informe/03 Gate A). **Scope:** UC-06 → UC-08 → UC-05 → UC-10 → UC-09
→ UC-07 → UC-11. The runner lands beside the old loops; `plans/estate.json` and
`plans/social.json` are transcribed from their docs with `kind: command` gates
wrapping the legacy scripts first, modules second.

**Done when:**
- `node scripts/gates/run.mjs plans/estate.json --json` and
  `plans/social.json --json` reproduce every per-assertion verdict of
  `scripts/estate-gates/e*.mjs` and `scripts/social-gates/f0.mjs` run the same
  day (diff per assertion id empty), written as `gate.evaluated` rows with a
  `run_id`; NOTE appears as NOTE and never counts as PASS.
- `node scripts/plan.mjs --check plans/*.json` refuses a gate that reads a
  project constant from code; `targets` carry slugs, URLs and instance ids.
- Two concurrent `provision` steps on one slug: one `lease.acquired`, one
  `lease.denied`, zero overlapping `job.started` (the M9 provocation).
- A test feature runs intake → deployed on `plans/feature.json`: every
  transition has a `feature.*` row whose `caused_by` is the `job.*` row;
  `tests.green` ran the project's tests in a child process with its evidence
  in the gate row; the merge step read checks of the head SHA.
- A forced limit tail yields `job.deferred {minutes}` with the budget intact;
  a forced fault yields `job.failed` then `job.blocked` after 3.
- `control.paused {scope: factory}` makes the runner claim zero jobs for N
  ticks (fixture); `retry:<job_id>` re-enqueues with guidance in the typed
  input; `/queue` answers depth, dead-letter list and ETA.
- A feature with a CLOSED PR returns to `approved` with a card within one
  sweep; worktree pruned; nothing on the remote deleted.
- `plan.honesty`: 0 phases completed with FAIL > 0 or unnamed BLOCKED.

**Agents:** `implementer` (`core/runner/`, plans, gate modules);
`estate-verifier` and `social-verifier` run the legacy side of the proof;
`reviewer`; `documenter`. The `coordinator` becomes plan-parameterised and
`estate-orchestrator.md` / `social-orchestrator.md` become a parameter block.
Owner: press `retry` and `pause` once from the phone.

### Phase 3 — Decisions (week 5–6, interleaves with Phase 2's tail)

**Why:** the non-goals must exist as `rejection` rows before the composer work,
and incidents need a place to leave follow-ups. Touches `scripts/decision.mjs`,
`docs/decisions/`, `bot/` callbacks and one DDL — no runner file, no project
repo, so it interleaves safely with UC-07 and UC-11. **Scope:** UC-26, UC-27.

**Done when:**
- `node scripts/decision.mjs check` runs in CI without a DB; the CHECK
  constraint refuses a `gate` string that is not a repo script or `metric:`.
- The thirteen non-goals exist as `rejection` rows with
  `source: docs/chassis-v2/00-idea.md`; `brotea decision check <key>` answers
  `rejected` for each.
- A CLI `propose` renders the ADR and sends the card; the owner's `accept`
  press writes `decision.decided` with `users.id`; `implement --pr` refuses
  while any PR is OPEN; the audit job flips `verified` only on a PASS gate run
  and `regressed` on a later FAIL.
- `decision_debt` appears in `code_metrics`; backfilled rows carry `source`
  file:line from prose markers only; the digest never re-proposes a `rejection`.

**Agents:** `implementer`, `reviewer`, `documenter`. Owner: the first press.

### Phase 4 — Capabilities and the orchestrator on the runner (week 6–8)

**Why:** least privilege by declaration (O3) and the end of the six loops; the
one phase that replaces a running service. **Scope:** UC-12 → UC-13 → P4-X →
UC-14, UC-15, UC-16. Phase 6 interleaves here (other directories, no lease).

**Done when:**
- `capabilities.audit` runs every step of every plan with the probe and
  reports env keys ⊆ declared for all; a step declaring nothing sees only
  `BROTEA_STEP` and `BROTEA_CAPS`.
- Deny rules and the guard config are generated from `credentials.json`; a
  hand edit to either inside a step is itself blocked.
- A capability absent on the host is `BLOCKED: secrets.read(<name>)` in the
  gate row, never a silent PASS (R7).
- `brotea-orchestrator.service` runs `node core/runner/serve.mjs` with
  `DATABASE_URL` as its only credential; `brotea-redis` is stopped; the
  `service.restarted` row and a green heartbeat exist; three attempts and
  `jobId` dedup behave as before (ported `wait-for.test.mjs` pattern).
- `brotea auth grant|revoke|breakglass` each write an `identity.*` row with
  `actor='human'` and a hashed subject; a door past its TTL is a doctor FAIL
  and is closed by the platform job.
- `brotea secret rotate` on a throwaway secret writes every listed consumer,
  restarts and probes them; a forced probe failure restores the old value on
  that consumer (`secret.rotation_failed`).
- A project job spawned with `jobs/<slug>/*` keys reports `job.secrets_touched`;
  an undeclared key is absent (`capability.denied`).

**Agents:** `implementer`, `reviewer`, `estate-verifier` for the live
`inmobiliaria` jobs during cut-over, `documenter`. Owner: approve the cut-over
PR and watch the first hour on Telegram.

### Phase 5 — Manifest v3, doctor, isolation, rulesets, compliance (week 8–11)

**Why:** M12–M14 need the doctor; project code must leave the chassis process;
the legal floor has exposure today. **Scope:** UC-17 → UC-18 → UC-19 → UC-22,
UC-23 → UC-20 → UC-21, in three lanes that share only the manifest schema,
which lands first: doctor and isolation (`core/manifest/`,
`runner/job-host.mjs`), compliance bricks (`feature-templates/legal-pages`,
`consent`), front door (`whatsapp/`).

**Done when:**
- `brotea doctor --app <path> --json` on the twelve clones reports 0 FAIL once
  the migration fixtures apply; seed drift is NOTE with age; `--fix` refused.
- Rulesets exist on `main` of 12/12 repos with the materialised check name
  pinned; the doctor reads them via `github.read` and reports absence as FAIL.
- Project 14's agenda and digest produce identical PocketBase rows and events
  under `run-jobs.mjs` and `runner/job-host.mjs` the same day; the child's
  token denies a collection outside `needs` (`capability.denied`).
- `brotea fleet migrate <change> --no-merge` opens one PR per repo with the
  doctor pre-flight green and `readChecks` on the head SHA; a repo without
  lockfile provenance is `BLOCKED: adopt`.
- `brotea project archive <slug>` on a canary leaves zero `job.started`, Kuma
  paused, volumes kept; `restore` redeploys through the ship step.
- The drill restores one PocketBase and the platform DB into throwaway
  containers, runs the doctor and a row-count gate, destroys them, writes
  `chassis.restore_drilled {ok}`.
- Every public app serves privacy, terms and imprint in every shipped language
  rendered from `data_controller`; the landing form shows the controller and
  the deletion path; a `BAJA`-class message yields `data_request.received`;
  `visibility: private` pairs only with the `proprietary` notice.
- `social-canary` turns the front door on by adding `tools[]` and a contact
  with `git diff --stat origin/main -- whatsapp/src` empty; a recorded estate
  conversation replays identically against the mock adapter.

**Agents:** `implementer`, `reviewer`, `documenter`; `estate-verifier` (job
differential); `social-verifier` (front-door adoption); `analyst` derives
manifest fixtures from the twelve clones. Owner: enable the org ruleset once;
answer the licence and visibility buttons for existing projects.

### Phase 6 — Judge in shadow (week 6–8, interleaved with Phase 4)

**Why:** cheap once the ledger exists; gates nothing; its early value is the
failure-class and brick-match calibration data. **Scope:** UC-24, UC-25 in
`core/judge/`, `questions/`, `quality/judgments.json`; the only touch outside
is the `judgment_id` field on `feature.routed` and `job.failed`.

**Done when:**
- `node scripts/judge.mjs --validate` passes in CI with the `mock` adapter and
  no network; `judge.floors` proves no `judgment_id` on `feature.pr_merged`,
  `deployment.*`, `lead.consent_*`.
- Four weeks of `judgment.made` for `job.failure_class` and
  `feature.brick_match` joined to outcomes; the weekly job writes
  `judgment.calibrated {question, n, precision, agreement}`.
- A PR that loosens a `route` without a calibration row in `evidence` is
  refused; the degradation job writes `verify`, never `act`.

**Agents:** `implementer`, `reviewer`. Owner: none; promotion to `act` is a
later decision through UC-26.

### Phase 7 — Composer (week 11–14, nice-to-have inside scope)

**Why:** M17 is the reuse number the thesis is judged by, and the canary
matrix is what fleet migration (UC-19) wants under it. **Scope:** UC-28 →
UC-30 (lint + matrix) → UC-29 → the `contact-form` extraction.

**Done when:**
- `brotea plan add <brick> --app --json` equals the diff of the real `add` in
  the CI canary; refusal codes are typed and documented from the schema.
- The CI matrix is green for every (brick, stack) cell with per-template
  lockfiles and `timeout-minutes`; PRs run changed cells, nightly the full set.
- `brotea remove` round-trips (`add → remove → doctor`) on every leaf brick.
- `contact-form` is a brick adopted by at least four landings through green
  migration PRs; `measure-fleet` reports `cross_repo_clones` ≤ 24 and
  `quality/budgets.json` ratchets down.

**Agents:** `implementer`, `reviewer`, `documenter`; `analyst` for the port
design. Owner: merge the dependency-class migration PRs by policy (UC-19 A1).

### 2.1 Schedule

```mermaid
gantt
  title Chassis v2 — phases (one headless job at a time; overlaps are interleaving, not throughput)
  dateFormat YYYY-MM-DD
  axisFormat %d %b
  section 0 Floor
  F-01..F-03, F-07..F-09 (lane A)          :p0a, 2026-10-05, 7d
  F-04..F-06, F-10, F-11 (lane B)          :p0b, 2026-10-09, 5d
  A Floor closed                           :milestone, ma, 2026-10-16, 0d
  section 1 Ledger
  P1-0 Postgres to host                    :p1a, 2026-10-14, 3d
  UC-01..UC-04 registry, emit, reducers    :p1b, 2026-10-16, 7d
  B ledger strict for new types            :milestone, mb, 2026-10-23, 0d
  section 2 Runner
  UC-06, UC-08 plans, proof, lease         :p2a, 2026-10-26, 8d
  UC-05, UC-10 feature plan and ship       :p2b, 2026-11-03, 6d
  UC-09, UC-07, UC-11 controls, recovery   :p2c, 2026-11-09, 4d
  C differential proof PASS                :milestone, mc, 2026-11-06, 0d
  section 3 Decisions
  UC-26, UC-27                             :p3, 2026-11-05, 5d
  section 4 Capabilities
  UC-12, UC-13 spawn, generated guard      :p4a, 2026-11-16, 5d
  P4-X cut-over, UC-14..UC-16              :p4b, 2026-11-23, 7d
  D one loop, Redis retired                :milestone, md, 2026-12-01, 0d
  section 6 Judge
  UC-24, UC-25 shadow, calibration         :p6, 2026-11-18, 5d
  section 5 Manifest
  UC-17, UC-18 doctor, isolation           :p5a, 2026-12-02, 9d
  UC-19, UC-22, UC-23, UC-20, UC-21        :p5b, 2026-12-11, 10d
  E doctor and rulesets 12/12              :milestone, me, 2026-12-22, 0d
  section 7 Composer
  UC-28, UC-30, UC-29, contact-form        :p7, 2027-01-04, 15d
  F cross_repo_clones <= 24                :milestone, mf, 2027-01-22, 0d
```

### 2.2 Dependency graph and critical path

```mermaid
flowchart LR
  F01[F-01/F-03 envelope] & F11[F-11 bucket] --> P10[P1-0 Postgres to host]
  F09[F-09 heartbeat] --> F07[F-07 ship contract] & F08[F-08 sweeper]
  F02[F-02 guard] --> UC13
  P10 --> UC01[UC-01 emit] & UC08[UC-08 lease]
  UC01 --> UC02 & UC04 & UC03 & UC26 & UC06[UC-06 plans + proof] & UC17[UC-17 doctor]
  UC06 & UC08 --> UC05[UC-05 feature plan]
  F07 & UC08 --> UC10[UC-10 ship]
  UC05 --> UC09 & UC07 & UC11 & UC24 & UC12[UC-12 capabilities]
  UC12 --> UC13 & UC14 & UC15 & UC16 & P4X[P4-X cut-over] & UC18[UC-18 isolation]
  UC17 --> UC18 & UC19 & UC22 & UC23 & UC20 & UC28
  UC26 --> UC27 & UC20
  UC20 --> UC21
  UC24 --> UC25
  UC19 & UC28 --> UC30[UC-30 lint, matrix, contact-form]
  UC28 --> UC29
  classDef cp fill:#f6d5c8,stroke:#b4432f
  class F01,P10,UC01,UC06,UC05,UC12,P4X,UC17,UC18,UC19,UC30 cp
```

**Critical path** (highlighted): F-01/F-03 → P1-0 → UC-01 → UC-06 → UC-05 →
UC-12 → P4-X → UC-17 → UC-18 → UC-19 → UC-30, about 46 of the 65 agent-days of
§3; a slip there moves milestones D and E one for one. Everything else fills
review and CI waits. **Safe to interleave** (different directories, no shared
project lease, no DDL in flight): Floor lane A vs B; Phase 3 vs Phase 2's tail;
Phase 6 vs Phase 4; inside Phase 5 the compliance bricks vs the doctor vs the
front door. **Never interleaved:** two PRs on `orchestrator/src/` or
`core/runner/`; two steps holding one project's lease (the 2026-09-06 lesson);
a registry change and a reducer change the same day; the Postgres cut-over with
anything.

### 2.3 Milestones

| Milestone | Date | Proof |
|---|---|---|
| A — Floor closed | 2026-10-16 | Phase 0 "Done when" all PASS; M10 provocations blocked; M14 3/3 templates |
| B — Ledger strict for new types | 2026-10-23 | `registry.mjs --check` 0 unregistered; M3 gate PASS; host Postgres live |
| C — Differential proof PASS | 2026-11-06 | M4: estate and social verdicts identical per assertion id |
| D — One loop, Redis retired | 2026-12-01 | `brotea-redis` stopped; M9 and M10 PASS on the runner; heartbeat green |
| E — Doctor and rulesets fleet-wide | 2026-12-22 | M12 0 FAIL, M13 12/12, M20 drill PASS, legal routes 200 in every language |
| F — First extraction | 2027-01-22 | M17 `cross_repo_clones` ≤ 24; canary matrix green |

### 2.4 Risk mitigation plan

| Risk (01 §5) | Phase | Trigger to watch | Mitigation and owner |
|---|---|---|---|
| R1 live service breaks on loop replacement | 2, 4 | Kuma alert or heartbeat gap after a cut-over PR | Old loop stays runnable until M4; cut-over PR carries the rollback command in its body; `service.restarted` row; owner watches the first hour (`coordinator`) |
| R2 registry rejects shapes already written | 1 | `ledger.schema_warning` count rising after a flip to `strict` | Per-type flip by PR quoting four weeks of zero warnings; fixtures from real rows; `alias_of` for legacy names (`implementer`) |
| R3 differential proof fails on NOTE lines or baked constants | 2 | Per-assertion diff non-empty | NOTE as a fourth level; constants to `targets`; `kind: command` wrapper until parity (`estate-verifier`, `social-verifier`) |
| R4 Postgres move loses rows | 1 | Row count or `max(id)` mismatch | Restore rehearsed on a throwaway first; read-only window; reducers compared on both; abort keeps Supabase (owner + `implementer`) |
| R5 queue semantics change | 4 | Duplicate `job.started` for one `jobId`, or a 4th attempt | Ported `wait-for.test.mjs` pattern; `jobs` UNIQUE on `(kind, feature_id, attempt)`; differential week with both queues reading the same rows |
| R6 Agent SDK changes failure classes | 2, 6 | `judgment.made` disagreement rate > 10 % for `job.failure_class` | SDK pinned in the factory manifest; `claude -p` kept as fallback adapter; regex acts, judge records |
| R7 scrubbing breaks a silently dependent step | 0, 4 | `BLOCKED: secrets.read(...)` on a step that used to pass | Declarations derived from a grep of what each skill calls before the flip; BLOCKED is named, never skipped |
| R8 rulesets are an org setting | 5 | Doctor FAIL `ruleset.absent` on 12/12 | Owner enables once; doctor reads via API; merge reads head-SHA checks regardless |
| R9/R10 judge promoted on thin evidence or weak Spanish | 6 | Validator refusal, or agreement < 0.95 on WhatsApp sites | Shadow by default; promotion PR must quote the calibration row; regex floors run first |
| R11 hashes flag every hand-edited seed | 5 | Doctor FAIL count on first fleet run | `owner: owned|seed` distinction; fixtures from the twelve clones before `strict` |
| R12 isolation breaks `ctx.pb` superuser jobs | 5 | Project 14 differential shows missing rows | Manifest `needs.pb` collections and verbs; first consumer is the fixture; rehearsal against a backup copy |
| R14 no bucket | 0, 5 | `offsite: false` NOTE in the digest | Bucket is F-11; the gap is reported daily, never hidden |
| Capacity: one job at a time | all | Phase end date slips > 1 week | Drop UC-03, UC-15, UC-22 and all of Phase 7 first; never drop a gate |
| CI minutes from the canary matrix | 7 | Platform CI > 10 min on a PR | Changed cells on PRs, full matrix nightly, per-template lockfiles and npm cache |

## 3. Estimation matrix

Units. **SP** are Fibonacci story points; 1 SP ≈ 2 h of agent work ≈ up to four
≤ 30-min headless jobs including retries and the reviewer pass. **Agent days**
= SP / 4. **Owner review** counts hours: ~0.5 h per PR plus the button presses
and windows a gate needs. **Cost** is the resource it consumes, never a money
figure. **ROI** is the metric of 01 §6 the item moves and the incident class it
retires.

| Phase | Items (SP each) | SP | Agent days | Owner review (h) | Resources | Cost implications | ROI (metric moved) |
|---|---|---|---|---|---|---|---|
| 0 Floor | F-01 (3), F-02 (5), F-03 (3), F-04 (3), F-05 (1), F-06 (2), F-07 (5), F-08 (3), F-09 (2), F-10 (2), F-11 (5) | 34 | 8.5 | 6 (licence decision, bucket credential, two restarts watched, one Kuma monitor) | implementer, reviewer, estate-verifier, documenter | +1–2 CI min per template for `npm ci`; bucket bytes for nightly snapshots; restic CPU at night | M10 (0 undeclared keys, 4/4 provocations blocked), M14 (3/3 templates), M8 (every merge ends `deployed` or `deployment.failed`), M6, M19, M20 off-site |
| 1 Ledger | P1-0 (8), UC-01 (8), UC-02 (3), UC-04 (5), UC-03 (3) | 27 | 6.75 | 3.25 (ten-minute DB window) | implementer, reviewer, documenter | host RAM/disk for Postgres (removes the Supabase SPOF); +1 offline CI job; one platform job | M1 100 % of new rows, M2, M3 (role gate), M6, M7, M5 explainability — the success criterion itself |
| 2 Runner | UC-06 (13), UC-08 (5), UC-05 (13), UC-10 (8), UC-09 (5), UC-07 (5), UC-11 (3) | 52 | 13 | 5.25 (first `retry`/`pause` presses) | implementer, reviewer, analyst (typed I/O), estate- and social-verifier | legacy gate scripts run twice for the differential week; Agent SDK adoption; Coolify API calls | M4 (proof), M5, M8, M9 (the 2026-09-06 incident class retired), M7 |
| 3 Decisions | UC-26 (8), UC-27 (5) | 13 | 3.25 | 1.5 (first `accept` press) | implementer, documenter | one table, ADR files, one weekly job | M16 (non-goals as `rejection` rows; debt non-increasing) |
| 4 Capabilities | UC-12 (13), UC-13 (5), P4-X (5), UC-14 (5), UC-15 (5), UC-16 (3) | 36 | 9 | 3.75 (cut-over watched one hour) | implementer, reviewer, estate-verifier | read-only PG role; frees the Redis container; service restarts on rotation | M10 (env ⊆ declared on every step), M11 100 %, M18 zero deps, M19 |
| 5 Manifest | UC-17 (13), UC-18 (8), UC-19 (8), UC-22 (5), UC-23 (5), UC-20 (8), UC-21 (8) | 55 | 13.75 | 4.75 (org ruleset once, licence and visibility buttons, policy merges) | implementer, analyst (fixtures from the twelve clones), estate- and social-verifier, documenter | nightly GitHub API reads; 12 PRs per fleet change with CI minutes in each repo; throwaway containers quarterly; two bricks in the catalog | M12 0 FAIL, M13 12/12, M14 12/12 LICENSE, M10 (project code isolated), M20 drill PASS; legal exposure closed |
| 6 Judge | UC-24 (8), UC-25 (5) | 13 | 3.25 | 0.75 | implementer | Jev calls with a 3 s timeout, none in CI; one weekly job | M15 (calibration rows; thresholds move only with evidence) |
| 7 Composer | UC-28 (8), UC-30 (13), UC-29 (8) | 29 | 7.25 | 2 (dependency-class merges) | implementer, analyst, documenter | canary matrix 28 + 3 cells nightly, changed cells on PRs | M17 48 → ≤ 24, M18, M12 |
| **Programme** | 41 items | **259** | **≈ 65** | **≈ 27** | | | |

Reading the totals. 65 agent-days serial at one job at a time is 13 working
weeks; the calendar spans 15 with the holiday buffer, so ~2 weeks of slack sit
after milestone D. Dropping Phase 7 closes the programme at milestone E in 11
weeks. Owner time is ~27 h, dominated by cut-over watching and first button
presses; nothing needs the owner at a keyboard beyond the ten-minute Postgres
window. Cost shape by resource: **Claude subscription** ≈ 1,000 headless jobs
at the upper retry bound, with the differential week and the canary matrix the
only deliberate double runs; **CI minutes** +1 offline job, `npm ci` on three
templates, the matrix bounded by changed cells; **VPS** host Postgres gains
what Supabase held, Redis is freed in Phase 4, restic and the drill need
transient disk; **bucket** nightly snapshots under the job's retention. No
paid service is added.

## 4. Hand-off to step 4 (model definition)

Model the bounded contexts in this order; each one's aggregate, invariants and
events are named in 02 and gated above.

1. **Ledger** (UC-01..04): `events` with `subject`, `caused_by`; the registry
   entry (`type, version, mode, required, pii, alias_of, migrations[]`); the
   reducer contracts. Everything else references it.
2. **Runner** (UC-05..11): `plans/*.json` schema (phases, steps, gates,
   `targets`, `needs`), `jobs` and `leases`, the step envelope (typed I/O,
   attempt, outcome class), `gate.evaluated`, `control.*`.
3. **Capabilities** (UC-12..16): `credentials.json` (capability → location,
   scope, consumers), the spawn envelope, generated guard config,
   `identity.*`, `secret.*`, `guard.blocked`.
4. **Manifest v3** (UC-17..23): `brotea.json` (stack, bricks with hashes and
   `owner`, wires, services, jobs with `needs`, tools, licence, visibility,
   data_controller), doctor findings, `project.*`, `fleet.*`,
   `data_request.*`, `chassis.backup_*`.
5. **Decisions** (UC-26, UC-27): the row, `transition()`, `decision_kind`,
   the gate reference, `decision.*`.
6. **Judge** (UC-24, UC-25): question entry, `judgment.made`, calibration
   row, mode overrides and floors.
7. **Composer** (UC-28..30): contract v2 ports, typed refusal codes, the plan
   output shape — last, and only as far as UC-19 needs it.

Two cross-cutting rules for step 4: every write of a context is an event of
context 1, and every "done" of a context is a gate of context 2; a model that
needs a third write path or a verdict outside PASS | FAIL | NOTE | BLOCKED is
out of contract.
