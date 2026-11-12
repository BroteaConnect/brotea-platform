---
key: D-0057
title: "The identifiers of the chat contract are English, and the proposal's Spanish terms are the copy"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: ~
source: "CLAUDE.md (Language, 2026-08-14); the owner's proposal; scripts/lib/chat-block.mjs; feature-templates/chat/i18n"
gate: "node --test scripts/metrics/chat-block.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:d7be2b19bff7 D-0057"
---

# D-0057 — The identifiers of the chat contract are English, and the proposal's Spanish terms are the copy

## Context

The proposal writes its values in Spanish: the stages are yema, flor, fruto
and maduro, and the ledger is written by `chasis`. The tree's rule is that
every identifier is English, with three exceptions, and none of them covers a
new enum value in a manifest. The values are not in production anywhere, so
nothing breaks either way.

## Options considered

(a) English identifiers, with the Spanish words as the copy an app shows,
recommended. (b) The proposal's Spanish values as written, as a fourth
exception to the language rule.

## Decision

If accepted: the stages are `bud`, `flower`, `fruit` and `ripe`, the receipt
is written by `chassis`, a feature in the chat is a leaf and asking for one is
planting. The Spanish words stay where people read them: in the `chat.*` copy
of the brick, and in the documents the owner writes. The validator refuses a
Spanish value by name, so the two vocabularies cannot drift into one manifest.

## Rationale

A manifest is read by every agent that composes an app. One word for one thing
is the reason the rule exists, and a value is cheapest to name right before
anything carries it.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
