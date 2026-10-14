---
key: D-0028
title: "Spawner stays the only owner of agent steps; claude and gh are cli_session credentials whose home reaches exec through env"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 §3.6"
gate: "node --test core/connector/contract.test.mjs"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0028"
---

# D-0028 — Spawner stays the only owner of agent steps; claude and gh are cli_session credentials whose home reaches exec through env

## Context

The synthesis added a claude-cli connector, leaving two owners of the same
spawn and no scrubbed-env path for HOME-based sessions.

## Decision

No claude-cli connector; exec gains an env option built from cli_session
locations (HOME or GH_CONFIG_DIR only).

## Rationale

The envelope stays scrubbed; one spawner.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
