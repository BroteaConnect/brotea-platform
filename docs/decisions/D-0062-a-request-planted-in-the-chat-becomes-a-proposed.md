---
key: D-0062
title: "A request planted in the chat becomes a proposed feature of the project, as one asked for by WhatsApp does"
kind: policy
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: ~
source: "D-0055; whatsapp/src/tools.js (`request_feature`); whatsapp/README.md; scripts/lib/job-features.mjs; scripts/run-jobs.mjs; feature-templates/chat/shared/jobs/chat-intake.mjs"
gate: "node --test scripts/metrics/job-features.test.mjs feature-templates/chat/tests/chat-intake.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12c.json@sha256:8a0939906ab1 D-0062"
---

# D-0062 — A request planted in the chat becomes a proposed feature of the project, as one asked for by WhatsApp does

## Context

D-0055 left open how a message in the chat becomes a feature. A feature is
something an agent analyses, builds, merges and deploys with nobody approving
it. The factory already takes features from somebody who is not its own team:
the WhatsApp front door lets the person who runs a business ask for one, and
its `request_feature` tool inserts a `features` row with status `proposed`,
the same as a proposal in Telegram, and tells the project's topic who asked.
The project's admin in the chat is the same kind of person, identified by a
Brotea account and authorized by a role the team granted, which is more than a
phone number in a table. A static app has no server, so the row cannot be
written from the page: the only code of a project that runs on the host is its
scheduled jobs, and until now a job could tell the team something and record
an event, and nothing else.

## Options considered

(a) The request becomes a proposed feature, written by the scheduler for the
project's job, and the topic is told, recommended: it is what the WhatsApp
front door already does. (b) The request is only told to the topic and a
person registers it through the bot: one more step than WhatsApp asks of the
same person. (c) As (a), behind a quota of features per project and a screen
for instructions aimed at the agent: neither exists for WhatsApp either, and
both are worth having for both doors.

## Decision

If accepted: the scheduler gives a project's job one more capability,
`ctx.proposeFeature({ request, title, description })`. It writes a `features`
row with status `proposed` for the job's own project and the
`feature.proposed` event beside it, in one statement, at most once per request
id: a run that dies half way is repeated without a second build, and two runs
at the same moment are serialised by a lock on the request. A platform job has
no project and is refused, a slug with no `projects` row is an error, and a
dry run or a rehearsal writes nothing. `jobs/chat-intake.mjs` runs hourly in
each project that has the chat: for every new row of `feature_requests` it
proposes the feature, tells the project's own topic who asked and which
feature it is, so the team can correct it by replying or discard it with
`/reject` before it starts, and marks the row `planted` with the feature's
number. What reaches the factory is the text and the id of the request, never
the person's address: a project's repository is public. While the plant leaf
is a flower a request is a test: it is rehearsed, told as a test, recorded as
`chat.request_simulated` and never built. Which of the two it is, is read from
the project's own lockfile and not from the row, because the row is written by
a browser.

## Rationale

The owner asked for a chat where the project's admin goes on adding features,
and the factory already decided what that means when it opened the WhatsApp
door. A second door with a different rule would be two answers to one
question. What is new is narrow: one capability in the scheduler, written so
that it can only propose, only for its own project and only once.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
