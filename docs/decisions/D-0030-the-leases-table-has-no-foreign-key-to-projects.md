---
key: D-0030
title: "The leases table has no foreign key to projects(slug) and gains lease_extend()"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 §4 DDL"
gate: "SELECT 1 FROM pg_proc WHERE proname='lease_extend'"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0030"
---

# D-0030 — The leases table has no foreign key to projects(slug) and gains lease_extend()

## Context

f4-canary, requirements-api and _platform hold no projects row; a lease must
outlive retries.

## Decision

Drop the FK; add lease_extend(slug, holder, ttl_s).

## Rationale

The leases that matter most are on rows that are not projects.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
