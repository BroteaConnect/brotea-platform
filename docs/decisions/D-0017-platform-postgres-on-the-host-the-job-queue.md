---
key: D-0017
title: "Platform Postgres on the host, the job queue in Postgres, the Agent SDK for the runner"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/00-idea.md technology direction; 06 §9"
gate: "node scripts/chassis-check.mjs"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0017"
---

# D-0017 — Platform Postgres on the host, the job queue in Postgres, the Agent SDK for the runner

## Context

The black box, the scanner and the at-most-once guard depend on a SaaS
Postgres with a password pending rotation; Redis holds deferred jobs that are
not backed up; claude -p is driven by parsing prose.

## Decision

Platform Postgres under Coolify on the host with nightly off-site dumps;
Supabase stays for Auth only. Jobs in Postgres with FOR UPDATE SKIP LOCKED;
Redis and BullMQ retired after the runner cut-over. Agent steps through the
Claude Agent SDK with claude -p as fallback; usage captured per step.

## Rationale

Three fewer systems the agent inherits; the ledger and the queue in one
transaction.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
