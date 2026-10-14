---
key: D-0018
title: "The ledger is hash-chained and its daily Merkle root is anchored outside the host as a signed commit; a public chain only on demand"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/06 FR-LED-04/05/09; the blockchain discussion of 2026-10-14"
gate: "SELECT 1 FROM events WHERE event_type='ledger.anchored' AND created_at > now() - interval '2 days'"
review_by: 2027-01-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0018"
---

# D-0018 — The ledger is hash-chained and its daily Merkle root is anchored outside the host as a signed commit; a public chain only on demand

## Context

A blockchain was considered for the common backends; the property that matters
is tamper-evidence, not multi-party consensus.

## Decision

prev_hash/hash on every event, signed per emitting service, the daily root
anchored as a signed commit (or RFC 3161 timestamp); the attest brick may
anchor to an L2 when a client requires third-party verification. Blockchain is
never the common backend.

## Rationale

Tamper-evidence for cents; no PII immutability problem; no latency or key
custody in the hot path.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
