---
key: D-0042
title: "Production identifiers are never renamed by a platform change"
kind: rejection
scope: platform
plan: chassis-v2
status: rejected
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "CLAUDE.md language rule, third exception; D-0015"
gate: ~
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0042"
---

# D-0042 — Production identifiers are never renamed by a platform change

## Context

visitas, plantillas, campanas, envios, lead.consent_*, pb-<slug>.env, topic
ids.

## Decision

A rename is its own commit with its own green CI, or it does not happen.

## Rationale

Renames break deploys, DNS and rows.

## Evidence

A rejection carries no evidence; the condition that reopens it is in the
Decision.
