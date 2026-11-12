---
key: D-0005
title: "A judgment never gates a merge or a deploy"
kind: policy
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; docs/chassis-v2/06 L6"
gate: "node scripts/decision-gates/d0005.mjs"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0005"
---

# D-0005 — A judgment never gates a merge or a deploy

## Context

Some scopes proposed a Jev score before merge or Jev as a router of
human-blocked decisions; routing is acting.

## Decision

A judgment acts only after the merge or in reversible sites (defer, ask,
label, order buttons, deny a command with a sanctioned path). 'Before merge'
means inside the reviewer, never in CI. The gate asserts no caller of the
judge CLI lives in gate-ci.yml or ship-pr.mjs.

## Rationale

CI green on the exact head SHA is the only hard gate.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
