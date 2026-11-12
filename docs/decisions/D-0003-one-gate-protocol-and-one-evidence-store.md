---
key: D-0003
title: "One gate protocol and one evidence store"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; docs/chassis-v2/04 §2"
gate: "node scripts/gates/run.mjs plans/estate.json --json"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0003"
---

# D-0003 — One gate protocol and one evidence store

## Context

Two gate grammars (estate and social) and three proposed evidence events;
remaining-audit parses stdout.

## Decision

scripts/lib/gate-report.mjs with PASS|FAIL|NOTE|BLOCKED and parse(render(x)) =
x; plans/*.json and a generic runner writing gate.evaluated and
phase.evaluated; legacy scripts wrapped until the differential proof passes.

## Rationale

A claim is verified by a gate; a gate that cannot run is reported by name.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
