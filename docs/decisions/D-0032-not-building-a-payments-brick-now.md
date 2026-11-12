---
key: D-0032
title: "Not building a payments brick now"
kind: rejection
scope: platform
plan: chassis-v2
status: rejected
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/00-idea.md non-goals; D-0015"
gate: ~
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0032"
---

# D-0032 — Not building a payments brick now

## Context

No project has a paid feature.

## Decision

Reopens when a project needs payments; then a chassis endpoint on a pinned
provider SDK, never a PUBLIC_ build arg.

## Rationale

Built ahead of demand is built wrong.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
