---
key: D-0061
title: "A leaf that requires consent is not offered until something can check consent"
kind: policy
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: ~
source: "the owner's proposal (`requires: [\"consent\", …]`); D-0010; feature-templates/chat/shared/src/lib/chat-core.mjs"
gate: "node --test feature-templates/chat/tests/chat-core.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:8a0939906ab1 D-0061"
---

# D-0061 — A leaf that requires consent is not offered until something can check consent

## Context

A leaf may declare that it requires consent: the proposal's example is
messaging a lead. Nothing in the chat can check it. Consent lives in each
project's own data, in a shape each project chose, and there is no consent
ledger to ask.

## Options considered

(a) Do not offer the leaf, recommended. (b) Offer it and leave the check to
the leaf's own module. (c) Offer it and ignore the requirement.

## Decision

If accepted: `leavesOf()` leaves out any leaf whose `requires` includes
`consent`. The requirement is validated and carried in the lockfile, so a
brick may already declare it, and its leaf appears the day the chat can ask a
consent ledger.

## Rationale

A requirement nobody checks is worse than a missing button: it reads as a
guarantee. The only way to honour it today is not to offer the leaf.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
