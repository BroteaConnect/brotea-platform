# Build queue

The work the factory has agreed to do, in order, with a runnable gate per task.
`.claude/agents/coordinator.md` drives this file: baseline the gates, dispatch,
verify against the real system, sweep for regressions, close.

A task is **done** when its gates pass on merged `main` and on the deployed
system — not when an agent says it finished. A gate that cannot be run (paid
plan, missing credential, needs a human at a browser) is reported **by name**,
never skipped in silence.

> **Language, from 2026-08-14.** Everything the factory produces is in English:
> code, comments, identifiers, file and directory names, documentation, commit
> bodies, PR descriptions. The single exception is Telegram messages to the
> team, which stay in Spanish because that is where humans read them. T3 below
> is the migration of what predates this rule.

---

## T1 — Sign-in works by default, and the design has been reviewed ✅

**Why:** everything downstream assumes a working identity plane.

**Done when:**
- `node scripts/auth-grant.mjs --list` shows `crbrotea@gmail.com` as STAFF.
- A generated magic link for that address yields a session that crosses the
  bridge of two different apps and resolves to `role=admin` in both.
- `node scripts/supabase-config.mjs --check` is clean and Google is enabled.
- Three independent reviews (architecture, security, prior art) have reported,
  and every finding is either fixed, queued as its own task, or explicitly
  accepted with a reason.

> **Progress 2026-08-14:** identity created; magic link followed end to end →
> `f4-canary` 200 `role=admin`, `pb-inmobiliaria` 200 `role=admin`; Google
> enabled with the fleet's client id and both callbacks allow-listed. The one
> branch that cannot be verified headlessly is the first real Google click
> linking to the existing identity while sign-up is closed.

---

## T2 — User administration panel

**Why:** granting access is a script today (`auth-grant.mjs`). A factory that
onboards clients needs a screen, and it needs an owner: a **superadmin**.

**Scope:**
- A `superadmin` role above `admin`. Seed: `brotea.xyz@gmail.com`.
- A panel to list identities, see who holds what in which project, grant and
  revoke per project, and disable someone entirely.
- It is an app of the fleet like any other — composed from bricks, bilingual,
  themed, behind the `auth` brick.

**Done when:**
- `resolveRole` returns `superadmin` for the seeded identity and only for
  identities explicitly marked; asserted in `feature-templates/auth/tests/`.
- A non-superadmin `admin` cannot grant or revoke — refused by the API, not
  merely hidden in the UI, and asserted in `scripts/auth-e2e.mjs`.
- The panel is deployed, `/version.json` matches `origin/main`, and a grant made
  in it is visible in `node scripts/auth-grant.mjs --list`.
- Every grant and revoke writes an `events` row naming actor and subject.

---

## T3 — Documentation review, and English everywhere

**Why:** the tree is bilingual by accident — Spanish comments in `cli/`,
`scripts/` and several bricks, English elsewhere. Mixed languages make every
future contributor (human or agent) guess.

**Done when:**
- `CLAUDE.md` and every `.claude/skills/*/SKILL.md` and `.claude/agents/*.md`
  state the English rule and are themselves in English.
- A repo-wide sweep reports which files still carry Spanish prose, and each is
  either translated or listed with a reason to keep it.
- `docs/` has no contradiction with the code: every doc that describes auth,
  bricks or provisioning matches what the scripts actually do today.
- No behaviour change lands with the translation. Renames that touch code paths
  are their own commit with green CI.

---

## T4 — Factory proposals (decide before building)

**Why:** the next phase should add power without adding weight, and that is a
decision to take on paper first.

**Scope:** an artifact for the human with, for each proposal, what it is, what
it replaces, pros, cons, cost, and a smallest-first-version. Covering: the
`tables` axiom (declarative collections + rules + admin UI), per-feature
permissions, the project/app model, candidate templates and technologies,
and which MCP servers would genuinely pay for themselves. Informed by prior art
— starting with `buildship-ai/rowy` — and by what the fleet has already learned.

**Done when:**
- The artifact exists, is published, and every proposal carries an explicit
  recommendation (adopt / adapt / reject) with its reason.
- Nothing from it is implemented before the human says yes.

---

## T5 — The axioms, then the backlog

**Why:** T2 and T4 both push on the same four primitives. Getting them right
once is cheaper than retrofitting them into every brick.

**Scope:** tables, auth, permissions per feature, and projects — each as atomic,
composable and configurable as the brick model allows.

**Done when:** defined by whatever T4 gets approved. Do not start it before
then.
