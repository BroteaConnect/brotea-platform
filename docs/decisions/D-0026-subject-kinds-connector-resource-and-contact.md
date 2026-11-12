---
key: D-0026
title: "Subject kinds connector, resource and contact (hashed) are added; inbound rows' actor is the host service"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 §1.2"
gate: "node scripts/events-registry.mjs --check"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0026"
---

# D-0026 — Subject kinds connector, resource and contact (hashed) are added; inbound rows' actor is the host service

## Context

Connector events needed subjects outside 04's list and production rows use
provider names as actors.

## Decision

subject_id of a contact is sha256(phone|email); actor ∈ 04's nine values;
never a provider name.

## Rationale

No PII in a subject column; one actor vocabulary.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
