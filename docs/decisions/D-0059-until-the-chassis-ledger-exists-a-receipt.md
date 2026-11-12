---
key: D-0059
title: "Until the chassis ledger exists, a receipt is a row in the project's own PocketBase, written by the chat"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: ~
source: "the owner's proposal (the chassis writes the ledger); D-0002; feature-templates/chat/pb/schema.json; docs/chat-contract.md"
gate: "node --test scripts/metrics/project-default.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:8a0939906ab1 D-0059"
---

# D-0059 — Until the chassis ledger exists, a receipt is a row in the project's own PocketBase, written by the chat

## Context

The proposal's second principle is that the chassis writes the ledger: a
feature asks for a receipt, never writes one, and never holds credentials,
only a 60 second token scoped to one lead and one leaf. The ledger of chassis
v2 (D-0002, one event writer) is designed and not built. A static app has no
server of its own to mint a token, and the platform's events table is not
reachable from a browser.

## Options considered

(a) A collection in the project's PocketBase, append-only from the browser,
written by the chat shell, recommended for now. (b) No receipts until the
ledger of chassis v2 exists. (c) Post receipts to the platform through
requirements-api, which is public and unauthenticated.

## Decision

If accepted: a receipt is a row in `chat_receipts`: the leaf, its kind, the
action, what was done, the stage the leaf had, whether it was simulated and
who did it. The chat writes it after the leaf says what it did, with the stage
read from the lockfile. A signed-in person may create one as themselves and
read their own, an admin reads all, and nobody may change or delete one. What
this does not give is written down beside it: a leaf running in the page
shares the session, so there the rule is the code's and not the database's.
The short-lived token and the move to the chassis ledger stay owed, and this
row is superseded when they exist.

## Rationale

A receipt the admin can see is the point of the design, and it is cheap today.
Waiting for the ledger would ship a chat with nothing to show for what it did.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
