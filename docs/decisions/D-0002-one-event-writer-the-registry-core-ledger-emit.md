---
key: D-0002
title: "One event writer: the registry, core/ledger emit(), and a CLI for shell writers"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; docs/chassis-v2/04 §1"
gate: "node scripts/events-registry.mjs --check"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0002"
---

# D-0002 — One event writer: the registry, core/ledger emit(), and a CLI for shell writers

## Context

Four 'single writers' were proposed by different designs while four logEvent
copies and shell inserts exist today.

## Decision

events/registry.json is the truth; core/ledger emit() validates against it and
refuses PII; scripts/log-event.mjs serves skills and shell; the existing
logEvent copies import it. Decisions write their event from the Postgres
transition function because the transition must be atomic.

## Rationale

Every later family (decision.*, judgment.*, gate.*) needs one door before it
is added.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
