---
key: D-0049
title: "One Worker with static assets per app, not Pages; brotea.dev becomes a Cloudflare zone"
kind: design
scope: platform
plan: chassis-v2
status: proposed
proposed_by: agent
decided_by: ~
decided_at: ~
owner: human:owner
source: "docs/chassis-v2/08 §4, §6"
gate: "node scripts/decision-gates/d0049.mjs"
review_by: ~
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "record-2026-11-12.json@sha256:b224e8431261 D-0049"
---

# D-0049 — One Worker with static assets per app, not Pages; brotea.dev becomes a Cloudflare zone

## Context

Cloudflare has two homes for a site, Pages and Workers with static assets. Its
own guidance sends new projects to Workers and puts its new work there. A
Worker serves only hostnames whose zone is on Cloudflare; today *.brotea.dev
is a wildcard record at the registrar pointing at the host.

## Options considered

(a) Workers with static assets, recommended. (b) Pages: it can serve a
hostname without moving the zone, but it is the product Cloudflare is no
longer extending. (c) Both, by stack: two configurations and two failure modes
for one job.

## Decision

If accepted: each app is one Worker named after the project slug — assets only
for the static and single-page stacks, a Worker script plus assets for the
server stack. The brotea.dev zone moves to Cloudflare with its full record set
declared in config/dns.json and compared with the zone before the nameservers
change. Host services keep unproxied records to the VPS, so Traefik's
certificates and the Twilio webhook are untouched; each app's hostname becomes
a custom domain of its Worker. A client-owned domain follows when its own zone
is on Cloudflare; until then the app answers on its brotea.dev name.

## Rationale

One product with a future instead of two. Declaring the records first is what
keeps mail (the Brevo sender) and the host services alive through the cutover.

## Evidence

None. The row is proposed: it binds nothing until the owner accepts it.
