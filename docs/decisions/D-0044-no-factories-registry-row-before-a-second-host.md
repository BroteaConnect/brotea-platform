---
key: D-0044
title: "No factories registry row before a second host exists"
kind: rejection
scope: platform
plan: chassis-v2
status: rejected
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/factory-contract.md:40-44; D-0015"
gate: ~
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0044"
---

# D-0044 — No factories registry row before a second host exists

## Context

The table the contract cites is not in schema.sql and has no reader.

## Decision

Reopens with the second host.

## Rationale

A registry of one is a constant.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
