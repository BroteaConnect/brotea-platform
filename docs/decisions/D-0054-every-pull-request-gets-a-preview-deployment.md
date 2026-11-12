---
key: D-0054
title: "Every pull request gets a preview deployment that the ship step verifies before the merge"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: human:owner
source: "docs/chassis-v2/08 §5; 02 UC-05, UC-10"
gate: "node scripts/decision-gates/d0054.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0054"
---

# D-0054 — Every pull request gets a preview deployment that the ship step verifies before the merge

## Context

Today the first time the real artifact runs on the real runtime is production;
the docker job of the generated gate boots the image on the CI runner as the
nearest substitute. Workers can serve any uploaded version on its own URL
without promoting it.

## Options considered

(a) A preview per pull request, verified before the merge, recommended. (b) No
previews: production stays the first real run.

## Decision

If accepted: when CI is green on a pull request, the cloudflare connector
uploads that build as an unpromoted version; the runner's verify step reads
the preview's version.json, its health path and one route per language, and
the result is evidence on the feature before the merge. Previews are off for a
project whose manifest marks it confidential. Lands with the feature plan
(UC-05), after the fleet's first cutover.

## Rationale

It moves the first contact with the real runtime from production to the pull
request, with no extra build.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
