---
key: D-0014
title: "The GitHub organisation is BroteaConnect everywhere"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; .claude/skills/new-project/SKILL.md:22-23"
gate: "! grep -rq 'github.com/brotea/' --include=*.md --include=*.mjs --include=*.js --include=*.json ."
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0014"
---

# D-0014 — The GitHub organisation is BroteaConnect everywhere

## Context

new-project creates repos under brotea/ while every registered project lives
under BroteaConnect/.

## Decision

BroteaConnect in the skill and in config/host.json, read by new-project,
deploy and ship-pr.

## Rationale

The licensor of every generated repo must be unambiguous.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
