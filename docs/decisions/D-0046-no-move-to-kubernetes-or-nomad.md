---
key: D-0046
title: "No move to Kubernetes or Nomad"
kind: rejection
scope: platform
plan: chassis-v2
status: rejected
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: D-0015
gate: ~
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0046"
---

# D-0046 — No move to Kubernetes or Nomad

## Context

31 containers under Coolify on one VPS with one deploy plane.

## Decision

The roadmap makes that plane precise (deploy.mjs, lease, chassis-check)
instead of replacing it; reopens with a second host.

## Rationale

Complexity in the wrong place.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
