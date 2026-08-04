---
name: social-buildout
description: The verification loop and gate catalog for the social publishing factory build-out (docs/social-factory-buildout.md). Use to advance a phase (F0…F7) of the social factory, or when /social-buildout arrives.
---

# Social factory build-out $ARGUMENTS

Arguments: `[phase]` — e.g. `F1`. With no argument, work the earliest phase
whose gates do not all pass.

Plan of record: `docs/social-factory-buildout.md`. Its recorded decisions
(LinkedIn handoff-only, one app per client + shared gateway, Meta DPA accepted)
are **inputs, not opinions** — if a gate can only pass by breaking one, stop and
ask the human.

## The loop

```
baseline gates ─ all pass? ─ yes ─→ record phase done ─→ next phase
       │
       no
       ↓
   dispatch ──→ verify (social-verifier, on merged main + live URL)
       ↑                        │
       └──── FAIL + evidence ───┤  (same gate: attempt 1, 2, 3)
                                │
                            ALL PASS
                                ↓
                    regression sweep (earlier phases' cheap gates)
                                ↓
                     documenter → event → notify → next phase
```

Rules that make the loop trustworthy:

- **Baseline first.** Run the gates before working. This makes the skill
  re-entrant: a re-invocation after a crash resumes instead of redoing.
- **A gate you cannot run is not a gate.** Authoring the check
  (`scripts/social-gates/<phase>.mjs`, exit 0 = pass, one line per assertion)
  is part of the phase's work.
- **The verifier never fixes; the implementer never grades.** Only
  `social-verifier` output closes a gate.
- **3 attempts on the same failing gate**, then stop, insert
  `social_factory.phase_blocked` and notify topic 19 in Spanish with a retry
  button (`scripts/notify-telegram.sh 19 "<msg>" -b "🔁 Reintentar|retry:<id>"`).
- **No phase closes on a regression.** Earlier phases' cheap gates must still
  pass.
- Everything lands by PR from `projects/<slug>/wt-<feature>` on
  `feature/<slug>`, auto-merged with `gh pr merge --squash` after green CI.
  Platform-side changes (`cli/`, `scripts/`, `feature-templates/`,
  `factory-templates/`, `docs/`) land as PRs on `brotea-platform`.

## Agents

| Agent | Use it for |
|---|---|
| `analyst` | use cases + model changes before any code (read-only) |
| `implementer` | app/template/gateway code in a worktree, green tests |
| `social-adapter` | anything that speaks to a network API |
| `social-compliance` | before any live scope, credential or publish path; before each review submission |
| `reviewer` | branch diff before the PR |
| `social-verifier` | the gates, every iteration and every regression sweep |
| `documenter` | repo `/docs` + `documents` table after merge |

## Gate catalog

Each gate is an assertion plus the command that settles it. `F3` is the
exception: its gates are calendar facts, verified by reading the submission
artifacts, and it runs in parallel with every other phase from day one.

### F0 — data model + calendar app template
1. App scaffolds and builds green: `node cli/brotea.mjs new <slug> astro` +
   `add db` + `add social-calendar`, then the repo's own `npm run build && npm test`.
2. `pb/schema.json` applies **twice** with no diff on the second run:
   `node scripts/pb-schema.mjs <slug> pb/schema.json` (idempotent = additive).
3. `variants` rows exist per network for one `posts` row (query via
   `scripts/db.sh`-equivalent PB read); `state` accepts `handoff`.
4. Locale gate green in the app (`src/locales/locales.test.mjs`) — every string
   in `en` + `es`, none hardcoded.
5. Deployed and stamped: `/version.json` SHA == merged commit SHA.

### F1 — the human publish loop
1. `--dry-run --force` produces a correct card:
   `node scripts/run-jobs.mjs --slug <slug> --jobs-dir projects/<slug>/jobs --dry-run --force`.
2. `--list` shows the job due at the expected 15-minute boundary.
3. A real slot fires **within 15 min** of `slot_at` — measure the delta from the
   `scheduled_job.ran` event timestamp, do not eyeball a log.
4. Both buttons round-trip: `✅ Publicado` and `⏭ Saltar` each mutate the
   `variants` row and write an `events` row; pressing the same button twice
   leaves one outcome.
5. A forced failure alerts topic 19 once, and the third consecutive failure that
   day is skipped without a new alert (breaker).

### F2 — first real adapters, development mode
1. Unit tests on the pure builders pass, including the ugly cases (3xx media
   URL rejected for TikTok, over-cap slot refused, expired refresh token).
2. One scheduled post per network reaches a real account, driven by F1's clock;
   the network's own API confirms it.
3. Every call has a `publish_attempts` row; the `variants` row's
   `network_url` matches what the platform returns.
4. Re-running the same `idempotency_key` creates **no** second post.
5. `social-compliance` returns `CLEAR TO ENABLE`; no LinkedIn write scope exists
   anywhere in the tree.

### F3 — platform paperwork (parallel, calendar-bound)
Gates are artifacts, not commands. For each: submitted date, current state,
owner, what is missing.
1. Google: project + YouTube Data API v3 enabled, consent screen out of
   *Testing*, audit submitted, quota increase requested.
2. Meta: Business Verification ✔ → Access Verification ✔ → App Review
   submitted with screencasts from F2 → DPA scheduled with an owner.
3. TikTok: Content Posting audit submitted + domain verification for
   `PULL_FROM_URL` completed.
4. Appendix B of the build-out doc updated — nothing claimed that was not
   observed.

### F4 — `social-gateway`
1. Service deployed, `/health` 200, `/version.json` SHA == merged SHA, Kuma
   monitor green, GlitchTip project receiving a test event.
2. OAuth round-trip: an account connects from the canary app and appears in
   `accounts` with a ciphertext token (assert the column is **not** plaintext).
3. Token expiry drill: force `token_expires_at` into the past → the refresh
   scheduler recovers without human action; force a revocation → state becomes
   `needs_reauth` and the app is told.
4. Exactly-once drill: kill a worker mid-publish → exactly one network post,
   one `publish_jobs` row, ≥1 `publish_attempts` rows.
5. Auth boundary: a request bearing only `PUBLIC_SOCIAL_WORKSPACE` and no valid
   PocketBase token is rejected (401/403).
6. Slot precision: scheduled at `T`, published within 60 s of `T`, in
   `brands.timezone` — not the runner's hard-coded `Europe/Madrid`.

### F5 — `worker`/`api` stack as data
1. A `node-server` stack scaffolds, builds, deploys and passes the quality gate.
2. **Zero** new `if (stack === …)` branches: `grep -n "stackKind\|=== 'astro'\|=== 'react'" cli/brotea.mjs` shows only the manifest lookup.
3. The three existing stacks still scaffold identically (composer canary green,
   `brotea.json` lockfile unchanged in shape).
4. `templates/*/stack.json` exists for every stack and validates in CI.

### F6 — media pipeline
1. One source video yields three per-network variants, each with a recorded
   checksum, produced **off** the factory host.
2. Variant URLs return `200` with no redirect (`curl -sI` equivalent via
   `node -e fetch(…, {redirect:'manual'})`) — TikTok rejects 3xx.
3. It publishes end-to-end to YouTube, Instagram and TikTok from those variants.
4. Object storage is also registered as the off-site backup target
   (`scripts/backup-chassis.mjs`), closing that known gap.

### F7 — the `social` factory (C3)
1. `factory-templates/social/brotea-factory.json` validates; `new-factory social
   <target>` produces a working layout.
2. The canary app publishes to a test account end-to-end from the fresh
   instance.
3. `factories` row inserted; `projects.factory_id` set for the canary.
4. The §1.9 housekeeping the manifest exposes is either fixed or filed with a
   reason.

## Closing a phase

Append to `docs/social-factory-buildout.md`, house style:

```
> **Progress YYYY-MM-DD:** F1 ✔ — <what shipped, what it proved, PR links>.
> Gate evidence: <the decisive measurement>. Gap noted: <anything deferred>.
```

Then: `documenter`, `events` row `social_factory.phase_completed` (payload =
phase, gates, PR urls), and a Spanish notification to the projects topic (15).
Event first, notify last — a duplicate event row is harmless, a duplicate
Telegram blast is not.
