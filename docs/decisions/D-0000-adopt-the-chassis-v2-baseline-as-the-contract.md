---
key: D-0000
title: "Adopt the chassis v2 baseline as the contract for rebuilding the chassis"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/06-metamodel-and-feature-baseline.md"
gate: ~
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0000"
---

# D-0000 — Adopt the chassis v2 baseline as the contract for rebuilding the chassis

## Context

The audit of 2026-09-24 found the chassis precise in its primitives and
imprecise at its seams. The five-step pipeline (00–05), the metamodel and
requirement baseline (06) and the connector standard (07) are the proposed
contract.

## Decision

The baseline is adopted. Implementation follows docs/chassis-v2/03 in order:
Phase 0 (floor) first, then ledger, runner, decisions, capabilities, manifest,
judge, composer. Nothing in 00–07 is implemented until its PR quotes the
requirement it satisfies and ships the gate that proves it.

## Rationale

Decide before building (the T4 rule). A baseline with ids, gates and a trace
is what later PRs can be measured against.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
