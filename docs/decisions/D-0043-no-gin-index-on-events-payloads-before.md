---
key: D-0043
title: "No GIN index on events payloads before the registry unifies keys"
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
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0043"
---

# D-0043 — No GIN index on events payloads before the registry unifies keys

## Context

Indexing free-form keys freezes the current inconsistency (project vs
project_id vs slug).

## Decision

Reopens after the registry and the subject columns land.

## Rationale

Index the shape you want, not the one you have.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
