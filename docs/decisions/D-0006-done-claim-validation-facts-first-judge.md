---
key: D-0006
title: "Done-claim validation: facts first, judge in shadow second, Stop hook last"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; docs/chassis-v2/06 FR-RUN-03"
gate: "SELECT count(*) FROM events WHERE event_type='job.completed' AND payload->>'verified' IS NULL = 0"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0006"
---

# D-0006 — Done-claim validation: facts first, judge in shadow second, Stop hook last

## Context

Three owners were proposed for the same validation with no sequence.

## Decision

job.completed gains verified true|false from the row and events versus the
skill's Output contract (no judge); then the Choice in shadow on the false
branch; the Stop hook last and only with BROTEA_JOB_KIND set.

## Rationale

Exit 0 proves nothing; facts are cheaper and earlier than judgments.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
