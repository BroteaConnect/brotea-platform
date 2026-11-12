---
key: D-0010
title: "A judged consent is not legal evidence; only opt-out widens by judgment"
kind: policy
scope: inmobiliaria
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; whatsapp/src/rules.js:91,100"
gate: "grep -q '\"mode\": \"shadow\"' questions/lead.accepts_consent.json"
review_by: 2027-01-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0010"
---

# D-0010 — A judged consent is not legal evidence; only opt-out widens by judgment

## Context

Evidence today is the literal text shown and the literal yes; a judged 'vale,
de acuerdo' would widen coverage and change what counts as proof.

## Decision

No. lead.accepts_consent stays in shadow; lead.opts_out may act because erring
toward stopping is the safe direction.

## Rationale

Consent is a legal record; the layer does not get to change what counts as
evidence.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
