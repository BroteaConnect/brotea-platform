---
key: D-0029
title: "config/host.json is the one host-facts file; chassis.json services[].config is a view over it"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 06 FR-CMP-09"
gate: "! grep -rq 'brotea\\.dev' connectors/ feature-templates/*/feature.json"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0029"
---

# D-0029 — config/host.json is the one host-facts file; chassis.json services[].config is a view over it

## Context

The standard put host facts in chassis.json while 06 named config/host.json;
brick env defaults still carried literals.

## Decision

host.json wins; bricks reference config keys with from_config.

## Rationale

One file a second host changes.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
