---
key: D-0012
title: "Rotate the credentials pending since 2026-07-14 and create the scoped database role"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; docs/bootstrap-2026-07-14.md:23-25; docs/platform.md:240-243"
gate: "node scripts/decision-gates/d0012.mjs"
review_by: 2026-10-21
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0012"
---

# D-0012 — Rotate the credentials pending since 2026-07-14 and create the scoped database role

## Context

Pending in three documents with no owner and no date; the agent still runs as
the database owner; fragments have transited chat.

## Decision

Executed this week by the owner on the host: the secret inventory first
(credentials.json with consumers), then each rotation and its propagation,
then the brotea_runtime role with no UPDATE/DELETE on events. The gate asserts
the role exists and every credential in the inventory has a rotated_at after
2026-10-14.

## Rationale

Every other design assumes the agent cannot read the platform's keys.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
