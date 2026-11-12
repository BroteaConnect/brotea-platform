# Chassis v2 — design pipeline (brotea-core)

The five-step design pipeline for `brotea-core`, the executable kernel that
replaces a chassis coordinating by convention. Nothing in this directory is
implemented: it is the design that implementation PRs will quote, in the
roadmap order of 03. The owner adopted the baseline on 2026-10-14 as decision
**D-0000**, the parent every later decision cites; that row and the 46 that
came with it (06 §9, the audit canvas, 07 §16, the non-goals) live in
`docs/decisions/` — record files the future `decision.mjs backfill` loads
into the `decisions` table (UC-26) and the ADR mirror rendered from them by
`node scripts/decision.mjs render`.

**Amendment A1 (2026-11-12).** The owner decided that project apps are
published to Cloudflare and that Coolify stops being their delivery path
(D-0047, accepted). `08-deploy-plane-cloudflare.md` is the shape proposed for
it (D-0048…D-0054, `proposed`): 00–07 keep their text until those rows are
accepted, and 08 §7 lists what changes in them then. Until then, read every
mention of Coolify as the deploy plane of project apps, and F-04's Dockerfile
line in 03, through 08 §3 and §8.

Reading order is the file order; each step reads only the previous outputs.

| File | One line |
|---|---|
| `00-idea.md` | The idea: keep the thesis (lifecycle over generation), change the form — a small kernel of five parts (ledger, runner, capabilities, manifest, judge) with everything else as data; hard constraints, technology direction, order of work, non-goals. |
| `01-idea-refinement.md` | Objectives O1–O7, the audit evidence per question, the C4 context diagram, the risk matrix R1–R15 and constraints C1–C4, the twenty ledger-computable success metrics M1–M20. |
| `02-use-cases-and-components.md` | Actors and boundary, thirty use cases UC-01..UC-30 (each with its events and its proving gate), kernel modules, adapters and the component map. |
| `03-prioritization-and-roadmap.md` | The backlog scored by value, complexity and risk; Phases 0–7 with "Done when" gates; the dependency graph, critical path, milestones A–F and the estimation matrix. |
| `04-domain-model-and-services.md` | The source of truth for names: bounded contexts, ubiquitous language, invariants, event types and required keys, DDL (`jobs`, `leases`, roles, PL/pgSQL functions), the JSON contracts (registry, plans, manifest v3, credentials), module signatures, ports, refusal codes, transaction boundaries. |
| `05-sequence-diagrams.md` | Ten Mermaid sequence diagrams (the eight flows of 04's hand-off plus BLOCKED and judge-outage error flows) with flow descriptions, UC and phase mapping, dependencies, constraints, assumptions, security checkpoints, monitoring points and the tests each flow needs. Closes the pipeline. |
| `06-metamodel-and-feature-baseline.md` | The systems-engineering baseline written after the pipeline: mission and stakeholders, concept of operations (five factory modes), product breakdown S1–S6, the metamodel (layers M3–M0, fourteen kinds, relations, ten laws with evaluators, lifecycle state machines), the requirement baseline FR/NFR/SR/IR with a verification method and gate each, the verification plan, the FMEA and the minimum viable chassis. |
| `07-connector-standard.md` | C4, the connector standard: a connector is `{manifest, auth, ops, inbound, health}`; the closed manifest schema with Read/Write/Metered ops, the adapter interface and the wrapper rules (capability, lease check, idempotency, retry classes, resolution and settlement, secret fields, one ledger row), auth and `credentials.json`, inbound modes (webhook, stream, poll, none) with durable dedupe, the C1 provisioning binding, instance and human-owned resources, events, health and the state audit, the testing contract with the differential proof, how a need is declared, the migration of the ten integrations, the deviations from 04/06 recorded as decisions D-0020…D-0031, a chain-connector expressiveness check, invariants, gates and rejected alternatives. Distilled from the verified extraction of the ten integrations, three judged candidates and a completeness critique. |
| `08-deploy-plane-cloudflare.md` | Amendment A1: what a local trial on Cloudflare's runtime measured for the three stacks, what moves (the apps) and what stays on the host (every stateful piece), the delivery contract on Workers (target as data, a generated `wrangler.jsonc`, build values and proofs in the lockfile, the gate's `runtime` job), the deploy path through a `cloudflare` connector that uploads the CI artifact and holds the only token, domains and DNS, the deltas to 01–07, the roadmap items CF-01…CF-07 and the re-scoped F-04, risks R16–R20 and what only the owner can provide. |

Conventions shared by all nine files: English only (Telegram text is Spanish
and is never quoted); names already in production stay and are aliased;
anything not backed by a file in the repository is marked **assumption**;
audit findings are quoted as `<scope>-<id>` from the audit of 2026-09-24.
