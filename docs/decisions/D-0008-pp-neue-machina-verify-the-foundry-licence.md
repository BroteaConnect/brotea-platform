---
key: D-0008
title: "PP Neue Machina: verify the foundry licence; meanwhile subset WOFF2 and stop serving the OTF"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; r2-4 findings"
gate: "metric:fonts_unrecorded<=0"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0008"
---

# D-0008 — PP Neue Machina: verify the foundry licence; meanwhile subset WOFF2 and stop serving the OTF

## Context

The desktop OTFs are in every public repo and served from every production URL
with no licence record; the factory canary requires the OTF to answer 200.

## Decision

Write the provenance note now, marked UNVERIFIED where it is; subset to WOFF2;
remove the OTF from public/ and from the canary's verify list; a fonts licence
record becomes a theme-contract requirement.

## Rationale

The exposure is fleet-wide today; the fix does not depend on the licence
outcome.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
