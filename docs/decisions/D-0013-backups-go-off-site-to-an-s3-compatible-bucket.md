---
key: D-0013
title: "Backups go off-site to an S3-compatible bucket with restic, credentials encrypted apart, monthly restore drill"
kind: recommendation
scope: platform
plan: chassis-v2
status: accepted
proposed_by: agent
decided_by: human:owner
decided_at: 2026-10-14
owner: human:owner
source: "artboard 8; scripts/backup-chassis.mjs:1-14; chassis.json:53"
gate: "node scripts/decision-gates/d0013.mjs"
review_by: 2026-11-14
supersedes: ~
superseded_by: ~
links: {"prs":[],"events":[],"gates":[],"metrics":[],"features":[]}
inferred: false
rendered: "backfill-2026-10.json@sha256:25f4476148f4 D-0013"
---

# D-0013 — Backups go off-site to an S3-compatible bucket with restic, credentials encrypted apart, monthly restore drill

## Context

Seven local copies on the same disk as the data, with the credential tarball
beside them, and no restore ever rehearsed.

## Decision

OVH Object Storage or Backblaze B2 through restic; the credential tarball
encrypted with a key kept off the host; a restore drill of one PocketBase as a
monthly platform job writing recovery.verified. The gate asserts
chassis.backup_offsite younger than 24 h and a restore_drill_ok within 30
days.

## Rationale

RPO is meaningless while the only copy shares the disk.

## Evidence

None yet. Evidence (PR urls, event ids, the gate's last PASS line) is rendered
from `links` once the row reaches `implemented`.
