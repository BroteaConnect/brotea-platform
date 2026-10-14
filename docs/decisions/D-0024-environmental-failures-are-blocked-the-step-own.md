---
key: D-0024
title: "Environmental failures are BLOCKED, the step's own are FAIL"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 §4.1"
gate: "node --test core/connector/outcome.test.mjs"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0024"
---

# D-0024 — Environmental failures are BLOCKED, the step's own are FAIL

## Context

verdictOf mapped not_configured, unauthenticated and unreachable to FAIL while
the audit promised BLOCKED by name.

## Decision

BLOCKING_CODES = not_configured, unauthenticated, unreachable, over-budget
rate_limited → BLOCKED with blocked_by; capability.unreadable and
connector.attribution_required join the closed refusal list.

## Rationale

A control that cannot run is named, never failed silently.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
