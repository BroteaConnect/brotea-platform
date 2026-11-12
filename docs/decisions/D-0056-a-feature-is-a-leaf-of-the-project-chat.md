---
key: D-0056
title: "A feature is a leaf of the project chat only through a chat block in its manifest, at schema 2"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: human:owner
decided_by: ~
decided_at: ~
owner: ~
source: "the owner's proposal for the manifest (Claude Design, draft of 2026-10-23); docs/chat-contract.md; scripts/lib/chat-block.mjs"
gate: "node --test scripts/metrics/chat-block.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:8a0939906ab1 D-0056"
---

# D-0056 — A feature is a leaf of the project chat only through a chat block in its manifest, at schema 2

## Context

The owner's design of the chat shows four features of four different
technologies in one thread, and the proposal beside it says how a feature gets
there: it declares a block in its manifest, and the chat reads that block and
nothing else. Four principles come with it. Standards underneath and Brotea on
top. The chassis writes the ledger, and a feature only asks for a receipt.
Maturity is a state the factory sets, where a bud has no button and a flower
is a test. Confidence decides whether the chat acts or asks. The composer
already refuses a manifest field it does not know, because a field nothing
reads is a contract that is not one.

## Decision

If accepted: a brick declares its leaf with `stage` and `chat` in
`feature.json`, as docs/chat-contract.md describes them. The composer
validates both wherever a manifest is read, writes them into the app's
`brotea.json`, and the chat reads its leaves from that lockfile at build time.
The block is a closed set of keys at `schema: 2`. `stage` and `chat` come
together or not at all. An action declares `dryRun: true` or the manifest is
refused. The gates the proposal names are the gates: G-chat-1 (the block
validates), G-chat-2 (no loose colour, curve or duration in what the chat
paints), G-chat-3 (an island weighs no more than its budget), G-chat-4 (ten
sentences in Spanish and a router precision of 0.85 before a leaf bears
fruit).

## Rationale

It is the owner's design, and it fits how the factory already works: the
manifest is the contract, the composer is where a contract is checked, and the
lockfile is what an app knows about itself.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
