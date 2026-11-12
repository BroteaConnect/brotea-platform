---
key: D-0020
title: "The runner holds the project lease for the whole step; the connector wrapper checks it and acquires only on the CLI path"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 I-R2"
gate: "node --test core/connector/contract.test.mjs"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0020"
---

# D-0020 — The runner holds the project lease for the whole step; the connector wrapper checks it and acquires only on the CLI path

## Context

The synthesis acquired a lease per op, which would release the runner's lease
in finally or deny every op inside a leased step.

## Decision

connect({lease: {slug, holder}}) passes the held lease; the wrapper checks it;
a self-acquired lease has a TTL covering retries and is extended per attempt.

## Rationale

One holder per step; no re-entrancy hazard.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
