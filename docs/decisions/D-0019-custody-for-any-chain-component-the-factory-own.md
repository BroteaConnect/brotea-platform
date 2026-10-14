---
key: D-0019
title: "Custody for any chain component: the factory's own signing key, attestations only"
kind: policy
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §17"
gate: ~
review_by: 2027-01-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0019"
---

# D-0019 — Custody for any chain component: the factory's own signing key, attestations only

## Context

Decentralised components are possible as bricks; custody (factory key, client
key, user wallet) changes the component entirely.

## Decision

Only the attest brick, with a factory key in the SecretStore as credential
attest_signer (auth signing_key); client-key or user-wallet custody, identity,
payments and storage components wait for a project that requires them and are
their own decisions.

## Rationale

The cheapest honest first step that proves the connector end to end.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
