---
key: D-0052
title: "The server stack runs on the Cloudflare adapter over HTTPS; an app that needs a database socket stays on the host"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: human:owner
source: "docs/chassis-v2/08 §2, §4; templates/astro-ssr/astro.config.mjs"
gate: "! grep -q '@astrojs/node' templates/astro-ssr/package.json"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0052"
---

# D-0052 — The server stack runs on the Cloudflare adapter over HTTPS; an app that needs a database socket stays on the host

## Context

templates/astro-ssr renders with the Node adapter in a container. In the trial
the same composed app ran with the Cloudflare adapter: health, both languages,
the calendar pages and the CSRF check, which uses node:crypto, answered as
they do under Node. A Worker cannot open a plain TCP connection to a database
on the host; rafael-news has its own Postgres there.

## Options considered

(a) The Cloudflare adapter, with host-container as a declared exception,
recommended. (b) Keep every server app on the host: two delivery paths for
good. (c) Hyperdrive or a tunnel now: a new moving part for one app.

## Decision

If accepted: astro-ssr 2.0.0 uses the Cloudflare adapter with Node
compatibility on. A server app reaches PocketBase and Supabase over HTTPS
only. An app that needs a socket to a host database declares runtime.target
'host-container' and keeps today's Dockerfile path under Coolify — rafael-news
is the one known candidate — until a recorded decision on Hyperdrive or a
tunnel.

## Rationale

One exception, named and declared as data, instead of a second delivery path
nobody chose.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
