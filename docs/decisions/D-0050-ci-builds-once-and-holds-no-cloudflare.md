---
key: D-0050
title: "CI builds once and holds no Cloudflare credential; the host's deploy connector uploads the artifact"
kind: policy
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: human:owner
source: "docs/chassis-v2/08 §5; 06 SR-03; 03 F-01 to F-03"
gate: "! grep -rqE 'CLOUDFLARE_[A-Z_]*TOKEN' quality/ templates/"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0050"
---

# D-0050 — CI builds once and holds no Cloudflare credential; the host's deploy connector uploads the artifact

## Context

The usual recipe puts a Cloudflare API token in each repository's CI and lets
the workflow deploy. Every project pull request could then read a token that
deploys to every Worker of the account, which is the credential envelope the
floor exists to close (SR-03, F-01 to F-03). Today the deploy token lives only
on the host and the build happens inside Coolify.

## Options considered

(a) The host's connector uploads what CI built, recommended. (b) CI deploys
with a token in each repository: the simplest setup, and a fleet-wide deploy
token readable by any project pull request. (c) Cloudflare's own Git build: a
second build that no gate tested, with its values in a dashboard.

## Decision

If accepted: the app's CI builds and tests, publishes the built site as an
artifact of the commit and never sees a Cloudflare credential. The cloudflare
connector on the host (kind deploy, 07) downloads the artifact of the commit
whose CI is green, checks that its version.json carries that commit, uploads
it as a new version and promotes it. Rolling back is promoting the previous
version. Public build values live in the lockfile, not in the delivery plane;
PUBLIC_BUILD_COMMIT is set by CI from the commit it builds.

## Rationale

What was tested is what is served, and it is built once. The token stays
inside the capability layer, where a project step cannot read it.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
