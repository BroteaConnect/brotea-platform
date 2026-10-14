---
key: D-0011
title: "Platform changes reach main only by PR with green CI"
kind: policy
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; README.md:35-37 vs CLAUDE.md:44-46 and scripts/guard-bash.sh:34-40"
gate: "node scripts/docs-check.mjs"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0011"
---

# D-0011 — Platform changes reach main only by PR with green CI

## Context

README tells humans to commit small changes straight to main while CLAUDE.md,
the coordinator and the guard forbid it.

## Decision

Always by PR, also for the platform; README is corrected in the Phase 0 docs
PR; the docs check refuses the sentence.

## Rationale

One rule that the hook already enforces.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
