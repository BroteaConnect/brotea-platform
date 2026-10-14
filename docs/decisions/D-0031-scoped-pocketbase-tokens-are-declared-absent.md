---
key: D-0031
title: "Scoped PocketBase tokens are declared absent until verified; ctx.pb stays superuser"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 I-M4"
gate: ~
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0031"
---

# D-0031 — Scoped PocketBase tokens are declared absent until verified; ctx.pb stays superuser

## Context

04 I-M4 requires a token scoped to manifest.jobs[].needs.pb; nothing proves
PocketBase can mint one.

## Decision

pocketbase.scoped_client declared absent; a spike verifies the mechanism
before I-M4 is enforced; recorded as a deviation to close.

## Rationale

A control you believe you have is worse than one you know you lack.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
