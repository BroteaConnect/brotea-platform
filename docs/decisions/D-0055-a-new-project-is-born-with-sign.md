---
key: D-0055
title: "A new project is born with sign-in and the project chat, not with the public requirements form"
kind: policy
scope: platform
plan: chassis-v2
status: accepted
proposed_by: human:owner
decided_by: human:owner
decided_at: 2026-11-12
owner: human:owner
source: "the owner, session of 2026-11-12; .claude/skills/new-project/SKILL.md; feature-templates/landing; docs/auth-architecture.md"
gate: "node --test scripts/metrics/project-default.test.mjs"
review_by: 2026-12-12
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12b.json@sha256:4eef5bdb296c D-0055"
---

# D-0055 — A new project is born with sign-in and the project chat, not with the public requirements form

## Context

A project the factory creates is `--stack astro --features landing`
(.claude/skills/new-project): a public page whose one call to action is a form
(name, e-mail, message) that posts to api.brotea.dev/requirements and becomes
a row in `requirements`. Anyone can send it, and nothing in bot/,
orchestrator/ or scripts/ reads that table: a request made there does not
become a feature. Features are proposed in Telegram, by the people in the
allowlist. Sign-in exists as the `auth` brick over `db` (one Brotea identity
in Supabase Auth, authorized per app by a role the user cannot edit,
docs/auth-architecture.md), but a project only has it when somebody asks. On
2026-11-12 the owner decided that a new project has sign-in by default
together with the project's chat, where the project's admin goes on adding
features, in place of the default form, and pointed at a design of that chat
("Integración Chat Brotea", Claude Design). The session could not open the
design: it needs the owner's login.

## Decision

A project created by the factory is born with sign-in (the `auth` brick, and
`db`, which it requires) and with the project's chat. The project's admin
signs in and asks for features there. The public requirements form stops being
part of what a new project gets by default. What the chat stores, who answers
in it, how a message becomes a feature and how the admin is named when the
project is ordered are not decided by this row: they are proposed once the
design has been read. Until the chat exists, new projects keep being created
as they are today.

## Rationale

The owner's call. The person who asks for features is identified and
authorized instead of anonymous, and the request can enter the same circuit as
a proposal made in Telegram instead of a table nobody reads. It also makes
every new project start with a database and an admin, which most of them ended
up needing anyway.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
