---
key: D-0051
title: "Templates 2.0.0: the composer owns the Workers configuration and the Dockerfile leaves the Cloudflare stacks"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: human:owner
source: "docs/chassis-v2/08 §4; templates/*/stack.json; quality/gate-ci.yml"
gate: "node --test scripts/metrics/deploy-target.test.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0051"
---

# D-0051 — Templates 2.0.0: the composer owns the Workers configuration and the Dockerfile leaves the Cloudflare stacks

## Context

A template ships a Dockerfile, plus nginx.conf for the single-page stack.
Bricks wire build arguments and build proofs into the Dockerfile at two
anchors, the generated CI gate builds the image and boots it, and stack.json
carries a port for Traefik. None of that exists on Workers.

## Decision

If accepted: stack.json and the lockfile carry runtime.target
('cloudflare-workers' or 'host-container'), the health path and, for the
single-page stack, the fallback rule; the port leaves. The composer generates
wrangler.jsonc from the lockfile as a template-owned file. Bricks declare
build values and build proofs as data and the composer writes them to the
lockfile; the Dockerfile anchors remain only for host-container apps. The
generated gate replaces 'build the image and boot it' with 'build, dry-run the
upload, serve the build with the Workers runtime and probe health, one route
per language and version.json'. Shipped as templates 2.0.0 and migrated by
pull request per app (UC-19).

## Rationale

The trial of 2026-11-12 ran that gate by hand for the three stacks. A
configuration that a brick or a project edits by hand is how one Worker ends
up claiming another app's hostname.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
