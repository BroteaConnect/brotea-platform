---
key: D-0022
title: "The SecretStore port gains write and rotate, usable only by the wrapper for ops that declare produces; ops may declare secret_fields"
kind: design
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "docs/chassis-v2/07 §16; 04 §3"
gate: "node --test core/connector/contract.test.mjs"
review_by: 2026-12-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0022"
---

# D-0022 — The SecretStore port gains write and rotate, usable only by the wrapper for ops that declare produces; ops may declare secret_fields

## Context

Three verified ops create or copy credentials (PocketBase superuser mint,
break-glass, Brevo into Supabase/GlitchTip) and some read ops return secrets.

## Decision

write/rotate behind produces; secret.created|rotated events; secret_fields
stripped at every sink and revealed only with --reveal, which is an event;
readable_by, scopes, status and last_rotated on credentials.

## Rationale

A credential born outside the port is a credential nobody can rotate.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
