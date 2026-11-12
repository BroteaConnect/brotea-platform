---
key: D-0060
title: "Until Jev exists, the router compares what was typed with the sentences each leaf declared, in the page"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: ~
source: "the owner's proposal (confidence decides the interface, G-chat-4); feature-templates/chat/shared/src/lib/chat-core.mjs"
gate: "node --test feature-templates/chat/tests/chat-core.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:8a0939906ab1 D-0060"
---

# D-0060 — Until Jev exists, the router compares what was typed with the sentences each leaf declared, in the page

## Context

The proposal's router is Jev: it answers which leaf and how sure, and the
leaf's thresholds decide whether the chat acts or asks. Jev does not exist. A
static app cannot call a model without putting a key in its bundle, and a
server route for it needs the server stack, a key per project and a cost
nobody has budgeted.

## Options considered

(a) A deterministic comparison of words against the declared examples, in the
page, recommended for now. (b) A model behind a server route or a PocketBase
hook. (c) No router: the chat lists its leaves as a menu.

## Decision

If accepted: the router is `route()` in `chat-core.mjs`. It strips accents,
filler and plurals, scores what was typed against every example of every leaf
in both languages, and returns the best leaf and a score between 0 and 1,
which the leaf's own `thresholds` turn into act, ask or neither. An action is
always previewed, whatever the score. Anything it cannot place falls back to
planting, so the chat's ignorance always has a next step. G-chat-4's precision
is measured with this router: each example is taken out of its leaf and routed
with what is left. The function's shape is Jev's, so replacing it changes one
import.

## Rationale

It is honest about what it knows, costs nothing, holds no key, and gives the
thresholds and the evaluation something real to run against today.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
