---
key: D-0007
title: "Generated apps ship under MIT with Brotea as the holder; visibility and licence are chosen at intake"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; r2-4 findings"
gate: "metric:license_missing<=0"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0007"
---

# D-0007 — Generated apps ship under MIT with Brotea as the holder; visibility and licence are chosen at intake

## Context

CLAUDE.md promises open source; repos are public with no LICENSE, no
package.json licence, no SECURITY.md; the holder appears nowhere.

## Decision

LICENSE (MIT, holder Brotea) in the three templates as part of template 1.4.0;
--private and --license on new-project for exceptions; SECURITY.md and
CONTRIBUTING.md as ifMissing seeds of the quality gate.

## Rationale

Public code without a licence is source-available, not open source.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
