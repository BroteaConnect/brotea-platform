---
key: D-0004
title: "A decision lives canonically in Postgres; docs/decisions/ is a rendered mirror"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; docs/chassis-v2/04 §1.6"
gate: "node scripts/decision.mjs sync --check"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0004"
---

# D-0004 — A decision lives canonically in Postgres; docs/decisions/ is a rendered mirror

## Context

The human decides from a bot that has no git; verified must be written
atomically from the host.

## Decision

The decisions row is canonical; docs/decisions/*.md is rendered by the CLI;
the prose may be edited in a docs PR and ingested back; the frontmatter never
by hand. Until the CLI exists, this backfill JSON is the source and the
Markdown is generated from it.

## Rationale

State inferred from prose is the gap being closed.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
