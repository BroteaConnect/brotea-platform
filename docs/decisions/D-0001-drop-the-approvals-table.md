---
key: D-0001
title: "Drop the approvals table"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8 of the audit canvas; schema.sql:75-89; CLAUDE.md:47-49"
gate: "node scripts/decision-gates/d0001.mjs"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0001"
---

# D-0001 — Drop the approvals table

## Context

CLAUDE.md says the factory no longer depends on approvals, two designs treat
it as dead and one keeps it as a floor; schema.sql still defines it with a
feature|deployment enum.

## Decision

Remove approvals from schema.sql and from CLAUDE.md's rules; the human yes/no
lives in decisions. The gate asserts no script cites the table.

## Rationale

A dead table that is 'human-only' ends up load-bearing for an agent.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
