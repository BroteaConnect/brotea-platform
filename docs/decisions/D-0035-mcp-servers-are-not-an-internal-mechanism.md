---
key: D-0035
title: "MCP servers are not an internal mechanism of the factory"
kind: rejection
scope: platform
plan: chassis-v2
status: rejected
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/build-queue.md:254-256; D-0015"
gate: ~
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0035"
---

# D-0035 — MCP servers are not an internal mechanism of the factory

## Context

The scripts MCP would replace run under CI and write an events row.

## Decision

Stays rejected; consuming a third-party MCP from an agent is a separate
question.

## Rationale

The audit trail.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
