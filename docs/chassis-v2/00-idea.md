# Chassis v2 — the idea (input to the five-step design pipeline)

Date: 2026-10-01. Source: the chassis audit of 2026-09-24 (16 subsystems,
1,565 verified findings; canvas https://claude.ai/artifact/1UYX4uLHnFc3JDFEmY2Nx2)
and the architect's proposal that followed it. This file is the input of
step 1; each later step reads the previous step's output.

## The idea in one paragraph

Keep Brotea's thesis (the differentiator is the lifecycle — provenance,
fleet migration by PR, a control plane, autonomous CI-gated merge — not
generation) and change its FORM: replace a chassis made of scripts, skills
and prose that coordinate by convention with a small kernel, `brotea-core`,
whose contracts are executable, and make everything else data.

## The one success criterion

Anything that happens in the factory can be explained by reading the
ledger, and anything the chassis asserts can be checked by a gate.

## The five parts of the kernel

1. **Ledger** — `events` becomes the only write API of the chassis: a
   registry of event types with required payload keys, one `emit()` that
   validates and screens PII, `subject` and `caused_by` on every row,
   append-only enforced at the database, and reducers (stuck features,
   merged-not-deployed, blocked jobs, decision debt, timeline) as pure,
   tested functions over the rows.
2. **Runner** — one execution engine replaces the six loops that exist today
   (orchestrator, coordinator, estate- and social-orchestrators, run-jobs,
   the pipeline skills): `plans/*.json` with phases, steps and gates; a loop
   baseline → next runnable step → project lease → run → gate → emit; gates
   report PASS | FAIL | NOTE | BLOCKED with evidence; agent steps have typed
   JSON input and output, and exit 0 is never "done" — the verify gate is.
3. **Capabilities** — steps declare what they need (`db.read`,
   `pb(slug).superuser`, `coolify.deploy(slug)`, `github.pr(repo)`,
   `telegram.notify(topic)`, `secrets.read(name)`, `judge(ids)`) and the
   runner spawns them with only that; credential locations are one
   definition from which deny rules and the Bash guard are generated.
4. **Manifest** — `brotea.json` v3 holds the whole truth about a project
   (stack, bricks with file hashes, wires, services, jobs, front-door tools,
   licence, visibility, data controller); `brotea doctor` proves lockfile ⇔
   tree; project code never runs inside the chassis process; the project's
   CI gate is materialised by the chassis and protected by a GitHub ruleset.
5. **Judge** — typed judgments (TypeSafe Jev): a versioned question catalog,
   swappable adapters, every judgment an event, every question born in
   shadow mode, promotion to act only with calibration evidence, and hard
   floors (no judgment ever merges, deploys, flips consent or runs in CI).

## Hard constraints (from CLAUDE.md and the recorded decisions)

- The factory stays autonomous; CI green on the exact head SHA is the only
  merge and deploy gate; the agent never writes `approvals`.
- The composer stays deterministic and the engine never grows: a new stack,
  brick, plan, question or capability is data.
- The working tree is production for bot/, orchestrator/ and whatsapp/;
  every change lands by PR; nothing may break a running service.
- Everything produced is English; Telegram messages to the team are
  Spanish; app copy is data; identifiers already in production stay.
- Never read .env* or secrets/, never print a credential, never put one in
  an event. A hole is NULL with a reason, never a zero.
- Pure logic in tested modules with real fixtures; plumbing stays thin.
- A gate that cannot run is reported by name, never skipped in silence.

## Technology direction (advised, not yet decided)

Keep: Node 22 ESM with zero dependencies in the kernel, Postgres as the
control plane, Coolify + multi-stage Dockerfiles + Traefik, PocketBase per
app, Supabase Auth, Astro + React islands with token-only CSS, grammY,
Twilio, Brevo, Umami, GlitchTip, Kuma. Change: platform Postgres from
Supabase to the host (Supabase stays for Auth only); the job queue from
Redis/BullMQ to Postgres (`FOR UPDATE SKIP LOCKED`); headless `claude -p`
to the Claude Agent SDK for the runner; shell scripts and `sudo -n node -e`
to Node modules with fixed argv; secrets read only through the capability
layer; backups to an S3-compatible bucket with restic. Do not adopt: an
agent framework, MCP as an internal mechanism, a second app stack before
brick contract v2, TypeScript in scripts/, a full observability stack.

## Order of work (each step its own PR with its gate)

0. Floor: credential envelope, guard fixes, scrubbed per-step environment,
   fail-closed Dockerfiles and template lockfiles, real secret patterns,
   LICENSE in every template, the ship contract fixed, stuck-state sweeper,
   scanner heartbeat, one docs PR for the known contradictions.
1. Ledger. 2. Runner with the estate and social plans as differential
proof. 3. Decisions (table, transition function, CLI, ADR mirror, Telegram
buttons, audit job, debt metric, backfill). 4. Capabilities and the
orchestrator on the runner. 5. Manifest v3, doctor, project jobs in a child
process, rulesets. 6. Judge in shadow. 7. Composer `remove`/`plan`, typed
ports, the brick contract test and canary matrix, then the first extraction
(`contact-form`, which must halve cross_repo_clones).

## Non-goals, each to be recorded as a `rejection` decision

A second factory host or `factories` row before one exists; payments; a
generic CMS; PWA; MCP servers; per-PR previews; visual regression; a
generated admin table; a fourth stack family; per-client branding of the
identity plane; a search service; renaming production identifiers;
Kubernetes.
