---
key: D-0021
title: "Capability grammar widened to snake_case ops and owner/repo args; capabilities.json split into kernel and generated connector blocks"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 §2.5"
gate: "node scripts/connector.mjs caps --emit --check"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0021"
---

# D-0021 — Capability grammar widened to snake_case ops and owner/repo args; capabilities.json split into kernel and generated connector blocks

## Context

04's grammar rejected the ops the standard derives and a generator over
connectors/ cannot produce kernel capabilities.

## Decision

^[a-z][a-z0-9-]*(\.[a-z][a-z0-9_]*)*(\([A-Za-z0-9._/-]+\))?$; kernel block
hand-written, connectors block generated and diffed.

## Rationale

Data the loader can refuse on, not a convention.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
