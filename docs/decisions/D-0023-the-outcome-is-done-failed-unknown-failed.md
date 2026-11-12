---
key: D-0023
title: "The Outcome is done | failed | unknown; failed carries class and ids"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 06 FR-CON-02"
gate: "node --test core/connector/outcome.test.mjs"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0023"
---

# D-0023 — The Outcome is done | failed | unknown; failed carries class and ids

## Context

06 said ok|failed|unknown; the runner needs 04's FailureClass to defer without
spending attempts; chunked sends lose delivered ids.

## Decision

done|failed|unknown; failed.class derived from code; failed.ids for partial
delivery; 06 amended.

## Rationale

One vocabulary shared by connectors, the runner and the judge.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
