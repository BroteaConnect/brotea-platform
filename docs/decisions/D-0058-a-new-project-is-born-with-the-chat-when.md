---
key: D-0058
title: "A new project is born with the chat when the chat's leaf is promoted to fruit, not when the brick merges"
kind: policy
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: ~
source: "D-0055; cli/brotea.mjs (`defaults`); .claude/skills/new-project/SKILL.md; docs/chat-contract.md"
gate: "node --test scripts/metrics/project-default.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:8a0939906ab1 D-0058"
---

# D-0058 — A new project is born with the chat when the chat's leaf is promoted to fruit, not when the brick merges

## Context

D-0055 says a new project has sign-in and the chat instead of the public form,
and that until the chat exists projects are created as they are today. The
chat brick now exists and passes its gates in CI, but it has never run on the
host: its two collections have not been applied to a real PocketBase, nobody
has signed in to it through the real bridge, and its job has not told a real
topic anything. The services run from the factory's working tree, so whatever
`main` says a new project is made of is what the next idea from Telegram gets.

## Options considered

(a) The default follows the chat's stage: the brick ships as a flower and one
pull request promotes it after a project created by hand has run it on the
host, recommended. (b) The default changes with this merge, and the first idea
that arrives is the pilot.

## Decision

If accepted: what a new project is created with is what `node cli/brotea.mjs
defaults` answers, and the `new-project` skill asks it. It answers `landing`
while the chat brick's stage is `bud` or `flower`, and `auth,chat` from
`fruit` on. The brick ships as a flower: a test band on its card, receipts
marked simulated, requests told to Telegram as tests. Promoting it is a change
to its `feature.json` with a version bump, after one project created with
`--features auth,chat` has been deployed, signed in to and planted from.

## Rationale

The owner's own design says maturity is a state the factory sets when gates
pass, and names a pilot. A default that every new project inherits is the
wrong place for a first run.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
