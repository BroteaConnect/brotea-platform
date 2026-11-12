---
key: D-0053
title: "The single-host envelope is amended: Cloudflare is an external runtime for stateless app code, not a second host"
kind: policy
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: human:owner
source: "docs/chassis-v2/08 §7; D-0016; 06 §0 Margins"
gate: ~
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0053"
---

# D-0053 — The single-host envelope is amended: Cloudflare is an external runtime for stateless app code, not a second host

## Context

D-0016 sizes the factory for one operator and one VPS and calls a second host
a mode change that needs its own decision. Serving the apps from Cloudflare is
a change of that kind.

## Decision

If accepted: Cloudflare is a named external system behind one connector. It
serves built app code and static files and holds nothing else: no platform
state, no factory credential, no scheduled job, no ledger writer. Its one
deploy token lives on the host. The control plane, the data and the operator
remain one host and one operator; D-0017 and D-0046 stand unchanged.

## Rationale

It keeps the envelope explicit: what leaves the host is the part that carries
no state.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
