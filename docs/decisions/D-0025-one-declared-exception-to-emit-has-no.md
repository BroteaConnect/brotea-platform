---
key: D-0025
title: "One declared exception to 'emit has no idempotency': the partial unique index for inbound dedupe"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 §4.3"
gate: "SELECT 1 FROM pg_indexes WHERE indexname='events_inbound_dedupe'"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0025"
---

# D-0025 — One declared exception to 'emit has no idempotency': the partial unique index for inbound dedupe

## Context

04 says callers own dedup; a webhook redelivery must be refused atomically
before the ack.

## Decision

events_inbound_dedupe on (connector, external_id) for
connector.inbound_received; event.duplicate joins the refusal list; no second
table.

## Rationale

Durable and atomic with no new store.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
