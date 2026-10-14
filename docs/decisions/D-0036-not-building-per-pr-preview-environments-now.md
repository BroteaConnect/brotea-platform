---
key: D-0036
title: "Not building per-PR preview environments now"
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
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0036"
---

# D-0036 — Not building per-PR preview environments now

## Context

No recorded bug would have been caught by a preview; provisioners would need
preview-aware tagging.

## Decision

Reopens when a review cycle names a bug a preview would have caught.

## Rationale

L cost, no evidence of value.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
