---
key: D-0015
title: "Deliberate non-goals are recorded as rejection rows so no analyst re-proposes them"
kind: policy
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; docs/chassis-v2/00-idea.md non-goals"
gate: "node scripts/decision.mjs list --kind rejection --json | node -e 'process.stdin.on(\"data\",d=>process.exit(JSON.parse(d).length>=13?0:1))'"
review_by: 2027-01-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0015"
---

# D-0015 — Deliberate non-goals are recorded as rejection rows so no analyst re-proposes them

## Context

Only the MCP rejection was recorded; the rest would come back in three months.

## Decision

One rejection row per exclusion (D-0032…D-0046 below), each with the condition
that reopens it.

## Rationale

A rejection without a reopening condition is a dogma; with one, it is a
decision.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
