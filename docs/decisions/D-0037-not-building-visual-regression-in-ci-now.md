---
key: D-0037
title: "Not building visual regression in CI now"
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
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0037"
---

# D-0037 — Not building visual regression in CI now

## Context

The token discipline invariant and the review evidence parser cover the
regressions seen so far.

## Decision

Reopens if a token-clean diff ships a visual regression.

## Rationale

Measure before building the measurer.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
