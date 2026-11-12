---
key: D-0048
title: "State stays on the host: PocketBase, service databases and the chassis services do not move"
kind: recommendation
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: human:owner
source: "docs/chassis-v2/08 §3"
gate: "node scripts/decision-gates/d0048.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0048"
---

# D-0048 — State stays on the host: PocketBase, service databases and the chassis services do not move

## Context

Workers run stateless code and serve static files. A project's PocketBase is
one process writing SQLite to a local disk, and Cloudflare's container product
keeps no disk between restarts (its snapshots are a beta with a thirty-day
life). Umami, GlitchTip, Uptime Kuma, the Postgres of rafael-news,
requirements-api, the WhatsApp front door, the bot and the orchestrator are
long-running processes with state.

## Options considered

(a) Keep every stateful piece on the host, recommended. (b) Move project data
to a Cloudflare data product: a rewrite of the data contract — schema, rules
compiler, hooks, jobs and the WhatsApp tools all speak PocketBase. (c) Run
PocketBase in Cloudflare's containers: no durable disk.

## Decision

If accepted: every stateful or long-running piece stays on the factory host —
each project's PocketBase, the service Postgres databases, Umami, GlitchTip,
Uptime Kuma, requirements-api, the WhatsApp front door, the bot and the
orchestrator. Coolify remains the supervisor and reverse proxy of those
containers and of nothing else. Replacing PocketBase with a Cloudflare data
product, or removing Coolify from the host altogether, is a separate decision
that reopens with a concrete need.

## Rationale

Moving the apps changes a delivery path; moving the data rewrites a contract.
Only the first was asked for, and only the first is cheap.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
