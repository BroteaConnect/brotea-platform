---
key: D-0063
title: "The project's admin is named in the order that creates the project, and staff administer it until somebody is"
kind: policy
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: ~
source: "D-0055; .claude/skills/new-project/SKILL.md; scripts/auth-grant.mjs; docs/auth-architecture.md"
gate: "grep -q 'auth-grant.mjs <email> --app <slug> --role admin' .claude/skills/new-project/SKILL.md"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:d7be2b19bff7 D-0063"
---

# D-0063 — The project's admin is named in the order that creates the project, and staff administer it until somebody is

## Context

D-0055 left open how the admin is named when a project is ordered. A project
born with sign-in has nobody who can enter it as a client until somebody is
granted a role in that app. Roles live in the identity plane and are granted
with `scripts/auth-grant.mjs`; people marked as staff are admin in every app.

## Options considered

(a) An optional e-mail in the order, granted admin of that app when the
project is created, recommended. (b) Nobody is named at creation and an admin
is granted later by hand. (c) Whoever ordered the project in Telegram becomes
its admin: the allowlist has no e-mail to grant.

## Decision

If accepted: `/new-project <slug> "<idea>" [stack] [admin-email]`. When the
project carries `auth` and the order names an e-mail, the skill grants it
`--app <slug> --role admin`. It never guesses an address and never grants one
that arrived any other way than in the order. With nobody named the project is
still usable, because staff are admin everywhere, and an admin can be granted
later with the same command. The notification says who was granted, or that
nobody was.

## Rationale

The person who orders a project is the one who knows whose it is, and a grant
that only ever comes from the order has one place to audit.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
