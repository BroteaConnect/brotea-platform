---
key: D-0016
title: "Tenancy: Brotea is one operator with clients, not a multi-tenant platform"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/06 §9"
gate: ~
review_by: 2027-04-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0016"
---

# D-0016 — Tenancy: Brotea is one operator with clients, not a multi-tenant platform

## Context

Half of the non-functional requirements (RTO/RPO, cost ledger, data inventory,
billing) depend on whether a paying tenant exists.

## Decision

Single operator (the owner) plus agents on one VPS, serving clients' products.
No tenant_id in the ledger, no billing, no second host; the cost ledger is per
project and week for the owner's own view. A second operator, a second host or
a paying tenant is a mode change recorded as a new decision.

## Rationale

Sizes the envelope; everything multi-tenant is additive later.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
