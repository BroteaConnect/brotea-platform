---
key: D-0047
title: "Project apps are published to Cloudflare; Coolify stops building and serving them"
kind: policy
scope: platform
plan: chassis-v2
status: accepted
proposed_by: human:owner
decided_by: human:owner
decided_at: 2026-11-12
owner: human:owner
source: "the owner, session of 2026-11-12; docs/chassis-v2/08 §1"
gate: "node scripts/decision-gates/d0047.mjs"
review_by: 2026-12-12
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0047"
---

# D-0047 — Project apps are published to Cloudflare; Coolify stops building and serving them

## Context

Every project app is built and served by Coolify on the factory host from a
multi-stage Dockerfile, behind Traefik (docs/platform.md). On 2026-11-12 the
owner decided to publish project changes by uploading the projects to
Cloudflare and to stop using Coolify for what the owner called continuous
integration — in this tree, the path that builds and delivers a project app
(08 §1) — and asked whether that is possible. A local trial the same day
served one composed app per stack on Cloudflare's runtime (08 §2).

## Decision

Project apps are published to Cloudflare. Once an app has been cut over,
Coolify no longer builds, deploys or serves it. What stays on the host, how
the upload happens and the order in which the fleet moves are the proposed
rows D-0048 to D-0054. The gate asserts that no project whose lockfile targets
Cloudflare still has a running Coolify application.

## Rationale

The owner's call. It takes the fleet's web containers off the one host and
removes from the deploy path the three Coolify traps recorded in
docs/platform.md: stale Traefik port labels, the IPv6 health check and the
image cache that defeats the build stamp.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
