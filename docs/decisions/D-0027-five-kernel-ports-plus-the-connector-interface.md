---
key: D-0027
title: "Five kernel ports plus the connector interface; JudgeAdapter, GitHub, Deploy, Notify and ProjectDb are connectors"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 06 IR-01"
gate: "node scripts/import-lint.mjs core/"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0027"
---

# D-0027 — Five kernel ports plus the connector interface; JudgeAdapter, GitHub, Deploy, Notify and ProjectDb are connectors

## Context

04 named nine ports; the standard folds five of them into connectors and adds
Leases.

## Decision

LedgerSink, Queue, Spawner, SecretStore, Leases are the kernel ports; 06 IR-01
amended.

## Rationale

Fewer seams, each with one shape.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
