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

## Findings backlog (from the three reviews of 2026-08-14)

Recorded so they survive the session. Each is small, and each has a named
reason to exist. The coordinator may pull any of them into a task; nothing here
is started.

**B1 — The template is the only unversioned surface.** Themes, i18n, quality and
every brick carry a version; `templates/<stack>` carries none, and `brotea.json`
records only `"stack": "react"`. So a brick that needs `registry.tsx` to have
`hidden?: boolean` cannot say so and cannot be refused. *First step:*
`templates/<stack>/template.json` with a version, recorded in the lockfile.

**B2 — Wiring fails soft.** `insertAfterAnchor` logs a missing anchor and the
install still reports success; `cpSync` silently overwrites, which is why
`social-calendar/wire.md` opens by warning that installing it destroys another
brick's `pb/schema.json`. *First step:* make both fail hard, then compose every
brick on both stacks to see what breaks.

**B3 — Bricks couple through undeclared runtime protocols. ✅ CLOSED
2026-08-26** (#81) — one door everywhere; see T12.

**B4 — Dead manifest fields.** `provides` is never read (`requires` matches
directory names) and `nav` is never applied (`wire` does the job twice).
`feature-templates/README.md` documents a `_core` directory that does not
exist, and four docs cite a `brotea audit` command that was never written.
*First step:* delete them, before the next brick author fills them in and
expects them to work.

**B5 — The auth brick's server half is invisible to provenance. ✅ CLOSED
2026-08-26** (#75). The composer copies `shared/` and `<stack>/`; the hook in
`pb/hooks/` reaches its instance by `docker cp`. `pb-hooks.mjs` was written to
close this and did — for every app whose PocketBase carries its own name. See
T7: the check was addressed by the wrong identifier and answered "nothing to
check" on the one instance in the fleet that had drifted.

**B6 — Nothing reads `role` except `authRule`.** Authorization is binary today:
"has an account". `projects/inmobiliaria/pb/schema.json` hand-types
`@request.auth.id != ""` twenty times, and its one deliberate exception
(`leads.create: ""`) is indistinguishable from the fleet-wide hole of §0.
*First step:* the rule compiler of T4 — named policies (`public`, `signed-in`,
`own`, `role:admin`) expanded in `pb-schema.mjs`.

**B7 — No fleet-wide rule gate.** `quality/gate.json` has zero security checks,
and the promise in `docs/auth-architecture.md` §7 to promote `f0.mjs`'s rule
snapshot fleet-wide is unkept. Three instances sat open for weeks; the gate that
would have caught it is still social-only. *First step:* extract `snapshot()`
into `scripts/lib/` and call it from a new `checks` entry.
**✅ CLOSED 2026-08-26** (#79, #80) — the declaration the gate would compare
against did not exist for the collection that matters (T10), and then the gate
itself was written (T11).

**B8 — MFA is available and enforced nowhere. ✅ CLOSED 2026-08-26** (#82) —
the enrolment screen exists and the obligation is a level, not a switch. It is
NOT turned on anywhere yet, on purpose; see T13.

**B9 — Mail is broken upstream. ✅ RESOLVED 2026-08-15.** Supabase could not
send: Brevo answered `525 5.7.1 Unauthorized IP address`, so magic links,
recoveries and invitations were all dead (Google sign-in never was).

The IP could not be pinned from our side, and that was the whole difficulty:
the error carries **no address**, and Supabase has no static egress to
allowlist — its network-restriction API covers the database only, and Auth
sends from shared infrastructure in `eu-west-1`. The fix was in Brevo
(*Security → Authorized IPs*), where the account owner authorized the AWS
range.

Verified rather than assumed, by making Supabase attempt real sends and reading
its own logs: the same request that answered `525` now completes with no error,
and both paths the fleet depends on return 200 — `/recover` and the admin
`/invite` behind the user-administration panel (its test user was deleted
again).

Two things this leaves behind:

- **The SMTP key is now the whole protection**, since IP blocking no longer
  stands in front of it. It should be rotated, and it lives in exactly two
  places: `~/.config/brotea/brevo.env` and the Supabase project (written by
  `scripts/supabase-config.mjs`, never printed).
- **The stored `BREVO_API_KEY` is dead** — Brevo answers `401 Key not found`.
  Nothing in the factory uses it, so nothing broke, but it cannot be used to
  inspect the account either.

---

## T2 — User administration panel ✅

**Why:** granting access is a script today (`auth-grant.mjs`). A factory that
onboards clients needs a screen, and it needs an owner: a **superadmin**.

**Scope:**
- A `superadmin` role above `admin`. Seed: `brotea.xyz@gmail.com`. Keep the role
  set closed (`superadmin | admin | member`) and keep it denormalised on the
  auth record — PocketBase rules that join through a relation are a documented
  performance cliff.
- The panel is a UI over `scripts/auth-grant.mjs`: move its read-modify-write
  into a shared module that both the CLI and a `superadmin`-guarded bridge route
  require, so the service key never leaves PocketBase. Since sign-up is closed,
  "invite" *is* enrolment: create the identity, then send the link.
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

> **Progress 2026-08-14:** done. `superadmin` is in the closed set and is
> fleet-wide by construction (a per-app grant of it resolves to no access);
> `brotea.xyz@gmail.com` seeded. The panel is `feature-templates/admin-users`,
> deployed on the canary at `/admin/users` in both languages. Verified by
> attacking it: anonymous 401, member 403, app-admin 403, app-admin
> self-promotion 403, superadmin 200 — and the listing carries nothing beyond
> roles. The audit trail is local (`admin_audit`, superuser-only) because a
> PocketBase hook cannot reach the platform DB; that is a deviation from the
> gate as written, recorded rather than hidden.
>
> Two VM lessons, both paid for again: helpers at a hook's top level are
> invisible to its handler, and so are **closure variables** — a
> `handler(action)` factory produced `ReferenceError: action is not defined` on
> every request, reported as a generic 400. The action now comes from the URL.

---

## T3 — Documentation review, and English everywhere ✅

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

> **Progress 2026-08-14:** done. 667 flagged lines across 67 files → **0**, with
> `scripts/lang-sweep.mjs --check` now a CI step. 67/67 tests unchanged before
> and after.
>
> Three classes of Spanish stay, and each says so on its own line with a
> `lang-sweep: allow` marker rather than hiding in a skip list: Telegram
> payloads (14 lines), app copy quoted inside docs (7), and the depcruise rule
> name that `normalize.mjs` and a fixture match by string <!-- lang-sweep: allow -->
> — renaming it is its own commit. `bot/` is skipped wholesale because it
> *is* the Telegram UI, and `scripts/metrics/fixtures/` because editing captured
> evidence to please a language sweep would be editing the evidence.
>
> Two couplings the sweep alone would not have caught: `budgets.mjs` builds
> `` `máx ${n}` `` and its test asserts that exact string, so both moved
> together; and `measure-fleet.mjs` regenerates the note inside
> `quality/budgets.json`, so translating the file without the generator would
> have been undone by the next `--baseline` run.
>
> **Fleet consequence, recorded:** `quality/` holds *materialized* files whose
> hash `brotea quality check` compares against every app's copy. Translating
> them makes each app report drift until it re-syncs, so `gate.json` goes to
> **1.3.0** — which is precisely the machinery C2 exists for, and turns "someone
> hand-edited a generated file" into "this app is a version behind".
>
> Still Spanish on purpose and NOT part of this task: the bot's user-facing
> strings, `jobs/metricas-flota.mjs`'s filename and its Spanish identifiers, and
> every project slug already in production. Renames are their own commits.

---

## T4 — Factory proposals (decide before building) ✅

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

> **Progress 2026-08-14:** published as *Factory Axioms*
> (https://claude.ai/code/artifact/e567048e-73e8-4e30-8ccf-e3e62b36c688).
> Fifteen proposals, each with a verdict, a cost and a first step; six things
> named as deliberately-not-building so they do not get re-proposed in three
> months.
>
> The four axioms it recommends: **tables as data with rules compiled from
> intent** (adopt), **auth finished as data rather than as a script** (adapt),
> **one generated `can()` read by both the UI and the rule compiler** (adopt),
> and **naming the app rather than the database** (adapt — two apps sharing an
> instance cannot hold different roles today, which is a limit and not a bug).
>
> Ahead of all four: **wiring that fails hard**. Every brick failure this week
> was a brick depending on something it could not declare, with nothing
> checking; a missing anchor still reports success today.
>
> Verified rather than asserted while writing it: `api-fastapi` and `web-next`
> have **zero** instantiations across the fleet (8 astro, 1 landing-astro, 1
> react), and PocketBase's hooks do expose `cronAdd` — so per-app scheduling
> finer than hourly needs no new runtime.
>
> MCP servers: **rejected**, and the reason is the audit trail rather than the
> installation — the scripts they would replace run under CI and write an
> events row.

**Waiting on the human.** Nothing from T4 starts without a yes.

---

## T5 — The axioms, then the backlog (in progress)

**Why:** T2 and T4 both push on the same four primitives. Getting them right
once is cheaper than retrofitting them into every brick.

**Scope:** tables, auth, permissions per feature, and projects — each as atomic,
composable and configurable as the brick model allows.

**Done when:** defined by whatever T4 gets approved.

> **Progress 2026-08-14:** approved and started. In the recommended order:
>
> 1. **Wiring fails hard** (#33). A missing anchor and a file collision are now
>    refusals, ownership is recorded per brick in the lockfile, and CI provokes
>    both guards — a guard nobody exercises quietly softens again.
> 2. **The two dead templates are gone** (#34). `api-fastapi` and `web-next`
>    had zero instantiations and could not have worked: no Dockerfile, no
>    locales, and the composer mapped both to the Astro stack.
> 3. **The rule compiler** (#35, and `inmobiliaria` #20). Collections declare
>    intent — `{ list: "signed-in", create: "public" }` — and one function
>    writes the rule. Proven by re-expressing the estate agency's schema:
>    byte-identical rules, applied to the live instance with no change and no
>    data touched. `immutable: ["role"]` finally makes the escalation
>    expressible.
> 4. **The fleet rule audit** (#36, fixed by #37). Compares what each instance
>    SERVES against what its app DECLARES, so the public leads form reads as a
>    decision and only drift alerts. Runs nightly. Proven by opening a database
>    on purpose.
> 5. **17 stale worktrees pruned** (#38): 3.4 GB → 1.3 GB, with a tool that
>    refuses to remove anything dirty or still open upstream.
>
> **A rule was broken doing this.** #36 was merged while CI was red: the command
> that waited for the checks was chained to the merge with `&&`, so a failing
> check still let it through. CI was right — a new file carried Spanish the
> local sweep could not see, because `git ls-files` does not list a file until
> it is staged. Both are fixed (#37), and the gate now sees the code being
> written rather than only the code already committed.
>
> 6. **Collections belong to the brick, and the deploy applies them** (#39). A
>    brick's `pb/schema.json` is merged into the app's model rather than copied
>    over it, the lockfile records which brick owns which collection, and two
>    bricks claiming the same collection name is a refusal. `provision-services`
>    now applies the model — before this, nothing did, which made a model change
>    impossible to migrate. Verified as a no-op against the estate agency's live
>    instance.
> 7. **A limit is not a failure** (#40). 109 job starts had produced 28
>    implementations: every recorded failure was a session or OAuth limit, and
>    the retries just hit the same wall three times and blocked the feature.
>    Limits now defer until the reset time the message already states; OAuth
>    expiry still blocks, because it cannot be waited out. The orchestrator was
>    restarted to pick it up.
>
> **Still open from T4:** the field registry, the auth brick's server half,
> `templates/astro-ssr`, the list and pagination brick, `landing` as a brick,
> and one speed item (the three Docker builds per merged feature).

> **Progress 2026-08-14 (later).** The rest of the axioms, and the two speed
> items:
>
> 8. **The tables axiom is closed** (#46). A brick writes intent
>    (`{ "name": "network", "select": ["youtube", "tiktok"] }`) and the
>    vocabulary expands it, remembering the four PocketBase details that had
>    each cost a debugging session. And `src/lib/model.ts` is GENERATED from the
>    merged schema: `social.ts` hand-wrote three unions that `pb/schema.json`
>    already declared, so the copy the database enforces was not the one the
>    screen read. Types only — a generated table is what every low-code tool
>    regrets. Proven by re-expressing three real fields byte-identically and by
>    matching the generated unions against the hand-written ones.
> 9. **A stack that runs, and a brick that can require one** (#47).
>    `templates/astro-ssr` is what `rafael-news` built by hand in 5,078 lines:
>    node adapter, three-stage Dockerfile, `HOST=0.0.0.0`, `/healthz`, and
>    double-submit CSRF instead of the origin check that cannot work behind this
>    adapter. A stack now declares `family` and `render` in `stack.json`: a
>    brick listing the family works on every stack in it, and a brick that ships
>    request handlers is REFUSED on a static stack.
>
>    It also found the trap it would have shipped with: `getStaticPaths` is
>    IGNORED when `output: 'server'`, so all eleven `[...lang]` pages rendered
>    Spanish at `/en/` with a green build. `localeOf(Astro)` reads the props
>    when there are props and the URL when there are not.
> 10. **One image per feature instead of three** (#48). The same tree was built
>     on the PR, again on the push, and a third time by Coolify. The gate now
>     builds on pull requests only — a trade whose failure mode is a failed
>     deploy with the old container still serving, not a broken site. The same
>     gate learned where to ask for its 200: `runtime` comes from the stack, not
>     from a human remembering that a server answers on 4321.
> 11. **The fleet migrates with one command** (#49, fixed by #50). The gate
>     lives inside each repo because it must run without the factory; the bill
>     is ten branches, ten PRs and ten merges every time the catalog moves.
>     `scripts/fleet-sync.mjs` does the pass and refuses everything that has
>     cost us something: a dirty repo, a branch, a push to the trunk, a merge on
>     red, and a devDependency without a lockfile refresh.
>
>     Its first pass called ten green PRs red: `gh pr checks --watch` answers
>     "no checks reported" and exits non-zero when GitHub has not registered the
>     checks yet. It waits for them to exist now. **All 10 projects are on gate
>     1.4.0**, each by its own green PR.
>
> **Still open from T4:** the list and pagination brick, and migrating the seven
> `landing-astro` projects to `astro + landing` so the deprecated stack can be
> deleted.

> **Progress 2026-08-15.** The landing became a brick in practice, and doing it
> for a real project found two failures that had been in the composer all along:
>
> 12. **The sections are the copy** (#52). The landing brick rendered a hero and
>     a form; every real landing in the fleet has more. It now renders what
>     there are words for — features, how-it-works, FAQ, call to action — so a
>     section with no dictionary entries is not there at all. `has(key)` and
>     `series('features.{n}.title')` live in the shared i18n runtime.
> 13. **sam-self-cleaning-bottle left `landing-astro`** (its #7). Same page,
>     compared word by word against the previous build: nothing lost, nothing
>     added. `templates/landing-astro` now has no instances left.
> 14. **A brick installed NOTHING on the server stack** (#53). Brick
>     directories are named after stacks, so on `astro-ssr` only `shared/`
>     matched: every astro brick reported "installed" and copied no pages. It
>     was invisible because `[...lang]/index.astro` is a rest route that answers
>     /anything/at/all with the home page — which is what I read as "the
>     calendar works" when #47 shipped. It did not. Directories and wiring
>     resolve by family now, and a multi-segment path is a 404.
> 15. **Nothing ever substituted `__PROJECT_NAME__` / `__PROJECT_SLUG__`**
>     (#53, #54). Every app that reads correctly does so because a human edited
>     it; the one time nobody did, a landing reached production with
>     `data-project="__PROJECT_SLUG__"` — a form naming a project that does not
>     exist. The composer writes them at `new` and `add`, `quality sync`
>     backfills them, and CI refuses a composed app that still carries one.
> 16. **The sweep lied twice before it worked** (#55, #56). `gh pr checks
>     --watch` right after a push reads as red; `gh pr view <branch>` returns
>     MERGED pull requests, so the second pass "merged" the first pass's ten and
>     reported ten successes with nothing proposed. It reads open PRs only and
>     now verifies against main before saying a project moved.
>
> **The fleet is on gate 1.4.1**, every project has a recorded identity, and no
> app carries a placeholder.
>
> 17. **`templates/landing-astro` is gone** (#58). A stack is never only a
>     directory: CI was checking the i18n of a template that no longer exists
>     while not checking `astro-ssr`, and `/new-project` still DEFAULTED to it,
>     so the next project would have been scaffolded onto nothing.
> 18. **The list brick** (#59). Search, sort and paging, with no rows: a kanban,
>     a photo grid and a table of identities are different screens, and what
>     they share is what happens between the records and the screenful — which
>     is where the four bugs live (a page number outliving its list, an
>     out-of-order answer, a search that needs the accent typed, and copy in one
>     language). `admin-users` uses it, so CI also exercises a brick arriving
>     through another brick's `requires`.
>
> **T4 is closed.** What was left was not a queue item but a habit, and both
> halves of it are done (2026-08-15):
>
> - **The list brick is adopted** where it was written by hand.
>   `inmobiliaria-crm`'s properties grid had a debounce, a ref to discard
>   out-of-order answers and no paging at all — the four bugs the brick exists
>   to stop. Adoption found two holes in the brick itself, which is what
>   adoption is for: no way to re-ask for the list after creating or deleting a
>   row (`reload()`, 1.1.0) and a React pager shipped with no styles at all
>   (1.2.0).
> - **The fleet is twelve, not ten.** `document-manager` and
>   `bookddy-gestior-foro-libros` had no lockfile, so no migration reached them:
>   old gate, no identity, none of the week's fixes. Both now carry a
>   `brotea.json` that records what was already true, and `fleet-sync --dry-run`
>   reports all twelve current.
>
>   Adopting the first switched on `astro check`, which found three real type
>   errors in the passphrase gate that nothing had ever looked at. And the
>   gate's shared test script would have quietly stopped running that repo's own
>   21 assertions about the encrypted document store — they run in a workflow
>   the gate does not own.
>
> And the theme vocabulary grew by the two colours two designs needed and could
> not name: `highlight` (the brand's bright mark) and `ground-alt` (a second
> dark ground). Optional and derived, so no theme was invalidated and no app had
> to migrate.

---

## T6 — The chassis audit of 2026-08-21, and what it queued

**Why:** nothing was down and the disk was at 25%, but three jobs had been
failing in the open for weeks and the events table could not say why.

**What it found and fixed** (#70, #71):

1. **`curl -F` cut every message at the first `;`** — the one channel the
   factory has for reaching a human. `-F` reads its value as a mini-language:
   a leading `@` or `<` means "read this file" and a `;` begins content-type
   parameters. Sending `PROBE alpha; omega END` put `PROBE alpha` on the wire.
   Where the cut left valid HTML the message was DELIVERED truncated and the
   script still printed `sent:`; where it left a tag open Telegram answered 400
   and the job died. `_platform/metricas-flota` had **9 failures and 0
   successes in 30 days** for exactly that reason: its digest carries a
   semicolon inside an `<i>`, in the sentence about a hole never counting as a
   zero, and the cut landed before the closing tag.
2. **The PocketBase client memoised the token, not the promise**, so
   `Promise.all` fired one login per request and PocketBase rate-limited the
   extras. `inmobiliaria/resumen` failed every evening since 2026-08-14 while
   `agenda`, which asks for one collection, never did.
3. **`rule-audit` called `notify(19, message)`** against a one-argument
   `notify`, so the fleet's "a database is open" alert would have published the
   string `19` and dropped the finding. It had never fired, so nothing showed.
4. **The stored error never held the reason.** `e.message.slice(0, 300)` kept
   300 characters of `Command failed: <the whole command>` and cut away the
   stderr where our own scripts write why they failed. That is why #1 stayed
   invisible for a month.

**And a habit changed.** The alert was not missing — Alertas had been told
daily for a week. What was missing was a way to act on it without an SSH
session, so a scheduled-job failure now arrives with 🔁 Reintentar, 📜 Ver
error and 🔕 Silenciar 24h. They are runbooks, not a shell: fixed argv,
arguments validated against a pattern, every press an `events` row. A mute
stops the RUN, not only the message, and the LATEST mute decision wins so a
silence can be lifted early.

**Still open, verified against the tree on 2026-08-21 rather than assumed:**

- **B1 — the template is the only unversioned surface.** There is no
  `templates/<stack>/template.json`; `brotea.json` records only the stack name,
  so a brick cannot say which template version it needs and cannot be refused.
  **✅ CLOSED 2026-08-26** (#77) — see T8.
- **B4 — dead fields, and four docs citing a command that was never written.
  ✅ CLOSED 2026-08-21** (#72, #73). `brotea audit` appeared in four docs and in
  `cli/brotea.mjs` not at all. It turned out not to be only a naming problem:
  the command's job had shipped as two scripts — `measure-fleet.mjs` reports
  drift, `fleet-sync.mjs` opens the migration PRs — but **the half about
  installed feature versions had never been written by anyone**. The theme, the
  i18n runtime and the composer were each watched; the bricks, the part that
  actually ships behaviour, were not.

  So the references now name the real scripts, and `features_behind` closes the
  gap. Its first run found what B5 predicted: `inmobiliaria-crm` on
  `auth@1.1.0` with the catalog at 1.3.0, plus `f4-canary` and `inmobiliaria`
  behind on `db` and `admin-users`. The finding carries a note that NAMES them,
  because "features_behind = 1" is a number nobody can act on and
  "auth 1.1.0 → 1.3.0" is a task. This also closes **F6** of
  `docs/web-factory-buildout.md`, whose other half `fleet-sync.mjs` had already
  done.

  **The dead fields were NOT gone** (#73), which the first pass reported in
  error: it grepped `brick.json`, and the manifest is `feature.json`. All ten
  bricks declared a `provides` nothing has ever read, and three declared a `nav`
  duplicating links `wire` was already inserting — byte for byte the same
  `labelKey` and `href`. Both are deleted, and `validateManifest` now REFUSES an
  unknown field instead of ignoring it, because ignoring is how they survived.
  The concrete danger was already written down: `db` declared
  `provides: ["db", "auth"]`, so the day anyone resolved requirements through
  that field, `db` would have satisfied a requirement for `auth`.

  Two more things found on the way, both of them reports that lied quietly:

  - **A note meant two different things**, and every report counted both as
    holes: "this could not be measured" (no number) and "here is why this
    number is what it is" (`deployed_behind` names the SHAs). The Monday digest
    would have said "3 métricas no medibles hoy" <!-- lang-sweep: allow --> for
    a repo where everything was measured. `holesIn()` tests the value, not the
    note.
  - **`_core` was documented as a convention in use.** No `_`-prefixed
    directory exists; bricks share code through `requires`. The README says so
    now, and `docs/template-factory.md` keeps it as the roadmap item it is.

- **The bash guard refused ordinary English. ✅ CLOSED 2026-08-21** (#72).
  `scripts/guard-bash.sh:52` matched `TRUNCATE` with no word boundary, so an
  `INSERT` whose payload described messages being truncated was blocked as
  destructive SQL — and so was the command that tried to write the test for it.
  A guard that cries wolf on prose is a guard people learn to work around.
- **B8 — MFA is available and enforced nowhere.**
  `BROTEA_REQUIRE_MFA_FOR_ADMIN` is read by `feature-templates/auth/pb/hooks/`
  and written by no provisioner, and there is no enrolment screen.
- **8.2 GB of Docker images are reclaimable** (83%). Dangling images and two
  exited containers were removed; the rest are previous versions of the fleet's
  apps, and whether Coolify still needs them for rollback is a decision, not a
  cleanup.
- **B3 and B5 were not re-verified** in this pass and are still recorded as
  open.

## T7 — The check that answered "nothing to check" (2026-08-26)

`features_behind` reported `inmobiliaria-crm` on `auth@1.1.0` against a catalog
at 1.3.0, and that reading was repeated as "missing a whole round of security
fixes". **The brick version does not support that claim**: `#27`, the round in
question, touched `pb/hooks/` and factory scripts and not one file the composer
copies. The client-side diff between those two versions is roles, nothing more.

Looking at the instance instead of the lockfile found something worse than the
version suggested. `pb-inmobiliaria` was running `brotea-roles.js` at 3837 bytes
against the catalog's 6001 — no `ALLOWED_ROLES`, no `GRANTABLE_PER_APP`, no
`roleReaches()`, no superadmin handling — and returning
`apps[slug]` unvalidated where the catalog restricts it to `admin|member`. Two
admin hooks were absent entirely. Writing `app_metadata` needs the service key,
so this was a **missing defence-in-depth guard, not an open door**; it had been
that way since 2026-08-14.

The tool that finds exactly this shipped on 2026-08-14 and never found it, and
the reason is the whole lesson. Two identifiers were being treated as one:

- the **project** slug — a repo under `projects/`, which declares bricks;
- the **instance** slug — a PocketBase, which runs hooks.

They are the same string until an app uses `service_slugs` to sit on another
app's PocketBase, and then they are not. `inmobiliaria-crm` declares `auth`; its
hooks belong on `pb-inmobiliaria`. Conflating them broke the tooling in both
directions at once:

- `provision-services.mjs` called the installer with the **project** slug, so it
  went looking for a `pb-inmobiliaria-crm` that has never existed — the CRM's
  hooks were never installed by the path that was supposed to install them;
- checking called it with the **instance** slug, so it read the storefront's
  lockfile, found no brick shipping hooks, and printed `no brick ships hooks`
  with **exit 0**. A green all-clear on the one drifting instance in the fleet.

So the resolution happens once, in `scripts/lib/hook-drift.mjs`, and the unit of
truth is the INSTANCE measured against the **union of every lockfile that
targets it**. The union is what makes "nothing accounts for this file" mean
anything on a shared PocketBase, where one app's lockfile is never the whole
story — before it, "unaccounted" had to be softened to a log line, because
removing a hook the neighbour owned would have deleted a live client's sign-in
bridge.

Three more things the rewrite had to fix, each of them a quiet lie:

- **The manifest recorded the wrong version.** `wanted` took `version` from the
  app's lockfile and `sha` from the catalog's files — so installing on
  `inmobiliaria-crm` would have written `auth@1.1.0` over 1.3.0's bytes. The
  version is the catalog's now, because the catalog is what gets copied. That
  mislabelling is precisely what made a live exposure read as a migration
  backlog.
- **An unchecked instance read as a clean one.** `pb-social-canary` has
  credentials and no lockfile targeting it. It is reported as a hole, named on
  every run, and does not fail the check — the same rule the metrics work
  arrived at: a hole is never a zero.
- **Nothing ran the check.** `jobs/hook-audit.mjs` runs nightly at 05:45, after
  `rule-audit` rather than inside it: both ask whether an instance is what we
  declared, but they fail independently, are muted independently and are fixed
  by different commands. One job answering two questions loses the second
  answer the day the first one throws.

Then the fixed check reported something the broken one never could, and it was
not drift (#76). Two of the three findings on `inmobiliaria` were
`brotea-admin.pb.js` and `brotea-admin-lib.js` "missing" — the admin routes,
which shipped inside the `auth` brick. `inmobiliaria-crm` has no admin panel,
and those routes are what put Supabase's **service key** on a PocketBase: the
key that can make anyone an administrator of every app in the fleet. Installing
them to satisfy the check would have handed a client's storefront instance the
one credential `auth/wire.md` says must live in exactly one app.

The routes were opt-in through `auth-provision.mjs --admin`, so the decision
existed only as a flag somebody remembered to pass — invisible to the lockfile,
and therefore invisible to a checker that reads lockfiles. They belong to
`admin-users`, the brick that has the screen, and that is where they are now
(`auth` 1.3.0 → 1.4.0, `admin-users` 1.1.0 → 1.2.0). The finding went from three
lines to one true one, and an app that installs the panel gets the routes while
an app that does not gets neither.

The general shape is worth keeping: **a check that reads declarations is only as
honest as the declarations**, and a capability whose on-switch is a CLI flag has
no declaration at all.

## T8 — The last unversioned surface (2026-08-26)

The theme, the i18n runtime, the composer and every brick carried a version and
could be refused for being too old. The template carried none. `brotea.json`
recorded the stack's NAME and nothing else, so a brick could not say "I wire
into an anchor that arrived in 1.1.0" — the wire landed nowhere, or
`insertAfterAnchor` failed hard at scaffold time and the message blamed the
brick for the template's age.

`templates/<stack>/stack.json` now declares `version`, `brotea new` records
`"template": { "name", "version" }` beside `theme`, and a brick declares
`"template": ">=1.1.0"`. Three decisions in the build worth keeping:

- **`stack` was not converted into an object.** Twelve read sites and thirteen
  lockfiles read `lock.stack` as a plain string. `template` sits beside it the
  way `theme` does; `new` is the only writer of both, and CI asserts
  `template.name === stack` so the redundancy cannot start lying.
- **An unrecorded version is refused, not assumed.** Every app in the fleet
  predates the field. Backfilling it with today's version would assert they were
  scaffolded from today's template — the one claim nobody can check. A lockfile
  that lies is worse than one missing a field, so the refusal names the fix and
  a human writes the version they actually have. This is also why `template` is
  the one lockfile field NOT re-stamped by `quality sync` and friends, which is
  what makes `composer_behind` migratable by `fleet-sync` and this deliberately
  not.
- **A malformed range is refused by the catalog gate**, not at install time, so
  `brotea list features` in CI catches `"latest"` or `"v1.2.0"` before any app
  wants the brick. Same failure `render` had before #73: a value the composer
  does not understand quietly becoming a no-op.

Composer 0.5.0 → 0.6.0, so the fleet reads one behind until `fleet-sync` passes
— which is the migration path `composer_behind` has always had.

## T9 — The promise a version makes (2026-08-26)

Bumping `auth` to 1.4.0 in T7 blocked a SECOND file on `f4-canary` within
minutes: `auth`'s `callback.astro`, next to `admin-users`' `users.astro`, which
had been blocked since the migration path was built. Neither is a hand edit and
neither is new. Both files got the SSR locale fix — `localeOf(Astro)` and
`unknownLocale(Astro)` instead of `Astro.props` — **inside their existing
version**, in #47.

Running the gate over that commit shows it was not two files but six bricks:

```
$ node scripts/version-gate.mjs --base f1a6323^ --head f1a6323
✖ brick 'admin-users' still says 1.0.0 …/admin/users.astro
✖ brick 'auth' still says 1.3.0 …/auth/callback.astro
✖ brick 'landing' still says 1.0.0 …/index.astro
✖ brick 'newsletter' still says 1.2.0 …/newsletter.astro
✖ brick 'roadmap' still says 1.1.0 …/roadmap.astro
✖ brick 'social-calendar' still says 1.0.0 …/social/{assets,calendar,composer}.astro
```

Only the first two have bitten, because no app in the fleet carries the other
four at those versions. The mechanism is what matters: **a version is a promise
that two copies carrying the same number are the same bytes**, and `brick-sync`
is built entirely on it — it decides whether overwriting an app's file is safe
by comparing against what the brick shipped at the recorded version.

What makes it worth a CI gate rather than a note is the delay. While a brick
sits at the head version there is nothing to migrate and nothing ever compares,
so a broken promise is invisible. It surfaces the day the brick is bumped for an
unrelated reason, weeks later, as a block on an app whose owner changed nothing.

`scripts/version-gate.mjs` runs on every pull request over bricks, templates and
themes. Two design points:

- **It exits 2 on a shallow clone instead of passing.** A gate that reports
  green because it could not look is worse than no gate, since both look the
  same from the outside. `actions/checkout` therefore takes `fetch-depth: 0`.
- **Files projects never install owe nothing** — `README.md`, `wire.md`,
  `tests/`. Forcing a bump for a README is how people learn to bump
  meaninglessly, and then the number stops meaning anything at all.

Still open: `f4-canary`'s two files. The gate stops new cases; it does not
decide what to do about the ones already installed, and overwriting an app's
file is exactly the decision `brick-sync` refuses to take on its own.

## T10 — The collection nobody declared (2026-08-26)

The nightly audit reports `✓ inmobiliaria: 6 collection(s), nothing open that
was not declared`, and it is telling the truth about six business collections.
It says nothing about `users`, because **no brick declared it**.

`node scripts/pb-schema.mjs` only touches collections the app's
`pb/schema.json` names. Every fleet app's `users` collection was therefore
whatever PocketBase created plus whatever `auth-provision.mjs` had hardened at
some point — a state recorded nowhere, re-applied by nothing, and invisible to
the composer. `f4-canary` has `db`, `auth` and `admin-users` and **no `pb/`
directory at all**. That is the same shape as §0's original hole: three
instances accepting public registration for weeks because the default stood and
nothing said otherwise.

The declaration did exist, in exactly one place: `social-calendar`, a brick
about editorial calendars. Its `$comment` is one of the best things written in
this repo — it explains that PocketBase's default `createRule = ""` lets anyone
register, that its default `id = @request.auth.id` update rule let a member
promote themselves to admin on a canary on 2026-08-14, and why `fields: []` is
deliberate. All of that was reachable only by installing a social calendar.

It moves to `db`, the brick that brings the PocketBase (`db` 1.2.0 → 1.3.0,
`social-calendar` 1.0.0 → 1.1.0, which now requires `db@>=1.3.0`). The rule is
the same one #76 applied to the admin routes: **a capability belongs to the
brick whose presence implies it.** An app has a users table the moment it has a
database, not the moment it gets a calendar.

Two things this does not do, said plainly:

- It changes nothing on a live instance today. The declaration reaches an app
  through `brick-sync` and reaches an instance at the next schema apply, which
  is a deploy.
- It is not the `checks` entry B7 asks for. But that entry would have compared
  against a declaration that did not exist, which is the more common way a
  security gate ends up green: not by being wrong, by having nothing to read.

## T11 — A gate for the half a repository owns (2026-08-26)

`quality/gate.json` had no security check at all, and the reason it never got
one is more useful than the omission. The obvious check — "does this app's
PocketBase serve open rules?" — **cannot run in a project's CI**: no
credentials, no instance. That question belongs to the nightly `rule-audit`,
which compares what an instance SERVES against what its app DECLARES.

What a repository owns is the other half. `scripts/schema-gate.{mjs,test.mjs}`
are materialized into every app and run inside `npm test` with no dependencies
and no network. Four rules, one incident each: the `users` collection must be
declared at all, `create` must be `null`, `update`/`delete` must be `null`
(rules are per record, so "edit yourself" includes "edit your role"), and a raw
`""` must be spelled `"access": { "create": "public" }` so the audit can tell a
decision from a default.

Two decisions:

- **The first rule keys on `db@>=1.3.0`**, the version that started shipping the
  declaration. Sequencing rather than leniency: without it, syncing the gate
  before `brick-sync` has run would turn `f4-canary` and `inmobiliaria-crm` red
  for missing something their brick does not ship yet. Run against all twelve
  apps today, the gate is green everywhere, and it grows teeth as the fleet
  migrates.
- **It is folded into `npm test`, not given its own CI job.** B7 asked for a new
  `checks` entry; a separate job costing milliseconds would only make it
  possible to have a green build with a red model.

Found on the way and NOT fixed: `templates/astro/` ships its own copy of
`scripts/build-stamp.mjs` and a `test` script, both of which the gate also
materializes — and the template's copy has already drifted (it lacks `astro
check`). A freshly scaffolded app therefore has a stale gate until the first
`quality sync`. Now that templates carry a version (T8), this is a template
change with a number, which is the first time it could be one.

## T12 — One door (2026-08-26)

Decided by the owner: unify on the standard `auth` across all projects.

`social-calendar` shipped `SocialAuth.astro`, a password form calling
PocketBase's `login()` directly, plus its own pair of events (`social:auth`,
`social:session-lost`) and a `:global(.is-hidden)` rule the boards silently
required. It was written before the `auth` brick existed and outlived it by four
months. Two doors into one app is not duplicated code, it is a duplicated
**attack surface**, and the second one bypassed the identity plane entirely: no
Supabase, no role from `app_metadata`, no MFA policy, no audit trail.

Unifying it exposed two things `auth` did not have and should have:

- **A way out.** `signOut()` existed in the library and no component ever called
  it. An app could let you in and never let you leave, which is a large part of
  why the calendar wrote its own panel. `AuthStatus.astro` is the counterpart to
  the gate.
- **A way back.** A token expires, the next request is a 401, and the gate
  stayed closed over an app whose every request failed — a dead end with no
  route to the form. That is the *stated* reason the second panel existed, in a
  comment in `social.ts`. `AuthGate` now reopens on `SIGNED_OUT_EVENT`.

The protocol itself is exported now — `SIGNED_IN_EVENT`, `SIGNED_OUT_EVENT`,
`signOutAndAnnounce` — and the boards import the names instead of typing the
strings. **A protocol nobody can import is one the next brick reinvents**, which
is precisely how this brick ended up with a rival of every part of it.

`auth` 1.4.0 → 1.5.0, `social-calendar` 1.1.0 → 2.0.0 (a major: its access model
changed).

### Composing is not compiling

Building the composed canary for real, which nothing had ever done, found that
**`social-calendar` has not type-checked against `db` since #42** — four months.
That PR added `totalPages` to `ListResult`; the calendar's `EMPTY` literal was
never updated. It was invisible for the same reason everything else today was:
no app installs the brick, and CI composed the canary without ever building it.

So CI now composes every astro brick at once and runs the **fleet's own gate**
over the result — `quality sync`, `npm install`, `npm test` — which is build
stamp, both locale catalogs, the declared data model, `astro check` and a real
build. It is the only place the cross-brick imports are ever resolved.

Verified rather than assumed: the built page carries `brotea-auth-gate` and
`brotea-auth-status` and no `social-signin`, and `npm test` is green on an app
carrying `db`, `auth`, `list`, `admin-users` and `social-calendar` together.

## T13 — Enrol before you oblige (2026-08-26)

Two decisions from the owner: the enrolment screen lives in the `auth` brick,
and the team is obliged before any client is.

Reading the code first changed the shape of the task. The backlog said "MFA is
available and enforced nowhere", and half of that was wrong: `mfaVerdict`'s
FIRST rule has no flag at all —

```js
if (verified.length && aal !== 'aal2') return 'second factor not completed';
```

— so anyone who enrols is already protected against the downgrade that makes
project-level MFA decorative. The flag only ever added the second rule: *an
identity with no factor at all is refused.* The question was never "do we turn
MFA on", it was **"whom do we oblige, and how do they comply".**

Three things the reading turned up:

- **The strongest role skipped the strictest check.** The condition was
  `role === 'admin'`, and since auth@1.3.0 a fleet superadmin resolves to
  `'superadmin'`. The one identity that can grant itself into every app in the
  fleet was the one exempted. `roleReaches` is the fix, and it is now the
  loudest test in `bridge.test.mjs`.
- **There was no way to comply.** `auth.ts` had no MFA calls whatsoever — no
  enrol, no challenge, no verify. Only `scripts/auth-e2e.mjs` did, server-side.
- **And so enrolment could only ever be a trap.** The bridge refuses an `aal1`
  session from an identity with a verified factor, and `AuthGate` had no code
  step. Shipping the enrolment screen alone would have made the first person to
  use it the first person locked out of every app in the fleet. The gate got its
  second-factor step BEFORE the screen existed, which is the whole reason the
  order of this work is worth writing down.

### The obligation is a level

`BROTEA_REQUIRE_MFA_FROM=superadmin|admin|member` replaces the boolean, because
the populations are different decisions: superadmin is the credential that
reaches every app there is and belongs to the team, `admin` is a client's own
staff on a live system. `BROTEA_REQUIRE_MFA_FOR_ADMIN=true` is still honoured
and still means `admin` — an instance carrying it does not silently stop
enforcing — and an unknown level obliges nobody, loudly, because a typo that
meant "everyone" would lock out an entire app.

`auth-provision.mjs --require-mfa-from <role>` writes it, which makes the
obligation a recorded provisioning decision instead of an env var somebody typed
into Coolify. That is the same lesson as #76 and #79, for the third time today:
**a capability whose on-switch is a flag has no declaration at all.**

### Nothing is turned on

Deliberately. The order is enrol, then oblige, and the people to enrol first are
the ones holding superadmin. Turning the level on before that locks them out of
every app the instance serves, and it is not something they can undo
themselves — the enrolment screen is behind the gate that would be refusing
them.

`auth` 1.5.0 → 1.6.0. Verified on a composed app carrying every astro brick:
0 type errors, 14 pages built, `/auth/security` and `/en/auth/security` both
render their own language, and `brotea-auth-totp` reaches every gated page.

## T14 — Interface polish (2026-09-03)

**Why:** the chassis had no motion at all — not one `transition`, no
`:active`, no `prefers-reduced-motion`, a hover done with `filter:
brightness` — and no way to name any: the first brick to animate would have
hardcoded a curve, which is a hex by another name. And the landing, the face
of every project, was the exact pattern every "make me a landing" prompt
produces. Three design-engineering skills were vendored
(`make-interfaces-feel-better`, `emil-design-eng`, `design-taste-frontend`);
this is them, in the chassis's own terms (docs/design-engineering.md).

**Done when:**
- the theme vocabulary names motion (`ease-*`, `duration-*`, `stagger`,
  `press-scale`) with defaults, and `base.css` carries the rendering details
  every interface is worse without — #86, templates 1.1.0, every theme a
  minor up;
- `landing` 2.0.0 splits beside a picture or carries the page alone, has one
  CTA, moves in tokens only, and passes its own gate — #87. Found on the way:
  1.1.0 had failed `astro check` on every fresh app for weeks, because CI
  composed the landing and never built it. It builds it now;
- the analyst writes a Design Read, the implementer reads the skills before
  UI, the reviewer runs the `quick` polish pass with `HIGH` as a blocker;
- `measure-fleet` reports `transition_all`, `motion_hardcoded`,
  `motion_unreduced` and `copy_dashes` with caps that only tighten.

> **Progress 2026-09-03:** all four landed. First measurement: 14 hardcoded
> curves in each of the estate agency's two apps, one app (`cerradurainteligente`)
> with motion and no reduced-motion path, 18 dashes in `arbol-madre`'s copy.

> **Progress 2026-09-03, later:** the owner decided both. `brotea template
> sync` exists (templates 1.2.0, `owned` in stack.json, `template.owned` in
> the lockfile, `fleet-sync --template` proving safety from the factory's
> history and adopting provenance for the twelve unrecorded lockfiles where
> the bytes prove it). The rollout ran, one app at a time, every PR merged
> on green CI: 13 of 13 on gate 1.5.0 and their theme at the catalog's
> version; `base.css` 1.2.0 adopted at 1.0.0 and synced on `f4-canary`,
> `inmobiliaria`, `inmobiliaria-crm`, `portfolio`, `sam-self-cleaning-bottle`
> and `social-canary`; `landing` 2.0.0 on `sam-self-cleaning-bottle` (#11).
> What main carries is not yet what production serves: a catalog sync merges
> and does not deploy, and `sam-self-cleaning-bottle` was still serving a
> build from 2026-08-14 after its merge. `deployed_behind` is the metric; the
> deploy skill is the fix, per app.

**What the rollout cannot reach, on purpose:** the six landing-astro-era apps
carry no `base.css` at all and never came from a template (`template-absent`);
`rafael-news` edited its `base.css` by hand (`template-blocked`); the landings
of that era are not the `landing` brick and keep their look. `landing` 2.0.0
reaches the one app that installed the brick.

## T15 — The manager's front door (2026-09-04)

**Why:** the people who run the businesses the factory builds for do not sit
in the Brotea supergroup. The estate agency's manager gets the 09:00 agenda
and the 20:00 digest only if someone forwards them, and asks for changes by
telling a Brotea human who retypes them into a topic. The owner chose
WhatsApp, and chose a service of the factory's own (option B) over a Claude
Code channel: a channel needs a live session with the factory's permissions,
one session per channel, no history, and a research-preview flag. A customer
should talk to a service that can only do what its tools allow.

**Done when:**
- `whatsapp/` exists beside `bot/` and `orchestrator/`: Twilio webhook with
  signature check, contact allowlist by phone, conversation persisted,
  one turn at a time per phone, the Anthropic tool runner with eight tools
  over the project's PocketBase, writes only after confirmation, every write
  an `events` row, a feature request a `features` row plus a Telegram note;
- F0, prototype: the manager's phone in `whatsapp_contacts`, the Twilio
  sandbox pointed at `/whatsapp/twilio`, and "leads sin contactar" answered
  from real data on the manager's phone;
- F1, writes: a note, a stage change and a logged call land in PocketBase
  with their events, after the agent asked first;
- F2, proactive: the agenda and digest jobs gain a WhatsApp path with an
  approved template, beside the topic;
- F3, requests: a change asked on WhatsApp reaches `features` as `proposed`,
  the topic announces it, and the factory ships it;
- F4, apart: the CRM's `messaging` port gets a live adapter for writing to
  leads, on a different number from the agent's.

> **Progress 2026-09-04:** the service is built and tested (17 tests: the
> documented Twilio signature vector, the lead rules against the digest's,
> the per-phone queue, the HTTP front, config) and its tables are in
> `schema.sql` and in the database. The read tools were run against
> `pb-inmobiliaria` from the console transport. Three gates are reported by
> name, not passed: an `ANTHROPIC_API_KEY` for the service (the factory has
> none in the environment, only the Claude Code session), a Twilio account
> with the sandbox joined from the manager's phone, and the public route
> `wa.brotea.dev` → 127.0.0.1:8790 through the Coolify proxy, which root
> writes. With those three, F0 is one contact row away.

> **Progress 2026-09-06:** the owner supplied the service's API key;
> `/etc/brotea/whatsapp.env` exists (root 0600) with the Twilio block left
> commented, and the unit is installed but not enabled. First real turn
> through the console transport against `pb-inmobiliaria`: asked which leads
> were still uncontacted, it answered with the ten unattended leads, most abandoned
> first, days and priority included, and the offer to log a call or a note.
> The console used to exit on stdin close before the reply came back; it
> drains now. The confirm-then-write turn was not exercised in this session
> (the run was refused by the session's command classifier); F1 keeps it.
> The console contact `+34600000001` is deactivated after each use: an
> allowlisted number nobody owns is a door. Still open: the Twilio sandbox
> and the public route.

> **Progress 2026-09-06, later:** the public route is up. `*.brotea.dev`
> already resolves to the box; `whatsapp/proxy/wa.brotea.dev.yaml` is in
> `/data/coolify/proxy/dynamic/`, the proxy reaches the host as
> `host.docker.internal` = docker0 (10.0.0.1), the service gained
> `LISTEN_HOST` for it, and `https://wa.brotea.dev/healthz` answered 200
> with a Let's Encrypt certificate against a probe on 10.0.0.1:8790. One
> gate left for F0: the Twilio account and the sandbox joined from the
> manager's phone, then the Twilio block of `/etc/brotea/whatsapp.env`.

> **Progress 2026-09-06, F0 closed:** the owner supplied the live Twilio
> account. `+15554760953` is an approved WhatsApp sender (ONLINE); its
> inbound webhook was set through the Senders API to
> `https://wa.brotea.dev/whatsapp/twilio`; the service runs as
> `brotea-whatsapp` (enabled, bound to docker0). First real exchange: a
> message from the manager's phone reached the webhook, the agent answered
> with the unattended leads (815 characters), and Twilio reports the reply
> as read. The manager's number is the one active contact. The test
> credentials handed over first returned Twilio's 20008 on everything: the
> live pair is the one on the console's front page. Next: F1.

> **Progress 2026-09-06, F1 closed:** proved by `scripts/estate-gates/e0.mjs`
> G7–G9 against merged main and the deployed apps. From the manager's phone,
> on the lead "Prueba E2E": a note, a logged call (`ultimo_contacto` moved)
> and a stage change to `contactado`, each with its `events` row
> (`lead.note_added`, `lead.contact_logged`, `lead.stage_changed`,
> `via = whatsapp`) and the PocketBase row it names. This work now lives in
> `docs/estate-buildout.md`, the estate agency's plan: F2 and F4 continue
> there as E4/E5, and F3 as E6.

## T16 — The estate agency gets a team (2026-09-06)

**Why:** T15 put the manager on WhatsApp. What the owner asked for next is
two pages long — Cartera Viva (eleven automations) and Repertorio de Mensajes
(thirty templates, campaigns, tracking) — and spans two repositories, a
PocketBase, the chassis API, the jobs and the WhatsApp service. That is not a
feature; it is a build-out, and build-outs get an orchestrator with runnable
gates, a verifier that only measures, and specialists (docs/factory-contract.md
→ Teams).

**Done when:**
- `docs/estate-buildout.md` exists with phases E0…E6, four recorded owner
  decisions, and a gate script per phase under `scripts/estate-gates/`;
- `.claude/agents/` carries `estate-orchestrator`, `estate-verifier`, `crm-ux`,
  `landing-refactor`, `messaging-adapter`; `.claude/skills/estate-buildout`
  holds the loop and the gate catalog; `/estate-buildout` advances a phase;
- `node scripts/estate-gates/e0.mjs` runs and reports the baseline honestly.

> **Progress 2026-09-06:** team, plan, skill and `e0.mjs` written. First
> baseline: 7 of 11. Passing: PocketBase, the service, the sender with its
> webhook, six replied turns, the health route, and G7 — the manager wrote a
> note from the phone at 13:37, so one of T15's F1 writes is proved. Failing:
> both apps serve a commit behind `origin/main` (T14's catalog sync merged
> and never deployed — `deployed_behind`, as predicted), and the logged
> call and the stage change have not happened yet. E0's work is those three.

> **Progress 2026-09-06, later:** E0 closed, `e0.mjs` 11/11 against merged
> main and the deployed apps (landing `4fa3574`, CRM `1bc2d73`); T15's F1 is
> among the eleven. One incident on the way, recorded as `estate.incident`:
> `pb-inmobiliaria` crash-looped 14:30–17:26 UTC after two concurrent
> `provision-services` runs, because feature 70 had been inserted as
> `approved` — the platform orchestrator's trigger — and a headless
> `implement-70` job raced the build-out. Estate `features` rows are inserted
> as `implementing` from now on, and `provision-services` never runs for a
> project while another session might, and never twice in a row.

