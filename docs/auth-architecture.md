# Centralized authentication — architecture analysis (2026-08-14)

Goal, in the words of the request: **one Brotea account that signs a person
into every app of the fleet**, the way one Google account opens Gmail, Drive
and Search — so the team reaches the platforms where they are admins without a
hand-made user per app.

This document analyses the fleet as it is today, states the one technical
constraint that decides the whole shape, describes the architecture, and turns
it into a phased roadmap with verifiable gates.

**Status, 2026-08-14 (fourth pass).** The identity plane is decided —
**Supabase Auth** (§3) — the app-side half is **built**, and the chain has been
**proven end to end on a live canary**: a real Supabase identity signs in and
receives a working PocketBase session, and the refusals refuse. The CRM is
migrated (A4). `document-manager` (A5) is not, and needs a backend first.

Since this document was written the model gained a third role, `superadmin`,
which is fleet-wide by construction and is the only one that may hand out
access; §6 describes the two-role world that preceded it. A new PocketBase is
now born with self-registration closed by `pocketbase-provision.mjs` — §0
describes a sweep of three instances, which fixed the instances and not the
thing that makes them.

---

## 0. What was found while analysing (act on this first)

**Every PocketBase instance in the fleet had public self-registration open.**
`users.createRule` was `""` (anyone) instead of `null` (superusers only) on
`pb-inmobiliaria`, `pb-f4-canary` and `pb-social-canary`. Because every
business collection is gated with `@request.auth.id != ""`, *any stranger on
the internet could register an account and then read and write the CRM's
`leads` (real names, phones and e-mails), `propietarios` and `actividades`.*

Verified and closed on 2026-08-14 during this analysis: `createRule = null` on
all three instances; anonymous `POST /api/collections/users/records` now
returns 403, password login, the public storefront listing and the
zero-row anonymous visibility of `leads`/`propietarios` are unchanged
(`events` id 1521).

Two lessons that belong in the design below, not in a footnote:

1. **`""` and `null` are not the same rule.** PocketBase ships auth
   collections with `createRule = ""`. Every instance the factory creates
   inherits an open door unless something closes it. The `f0.mjs` gate written
   for the social factory already snapshots the five rules for exactly this
   reason — that check must become fleet-wide, not social-only.
2. **`@request.auth.id != ""` is not authorization, it is "any account".** It
   is only as strong as the answer to *who may hold an account*. Centralizing
   identity makes that question answerable in one place; keeping it per-app
   multiplies it by the size of the fleet.

---

## 1. What exists today (verified in-repo and live, 2026-08-14)

| Layer | Reality |
|---|---|
| App skeletons | `templates/{astro,astro-ssr,react}`; static builds behind nginx, or a node server on 4321 for `astro-ssr` |
| Backend, when an app has one | `db` brick → one **PocketBase 0.39.10** per app at `pb-<slug>.brotea.dev`, `provides: ["db","auth"]` |
| Client | `feature-templates/db/shared/src/lib/pb.ts` — dependency-free; `login()` does `auth-with-password` and stores the token in `localStorage.pb_token` |
| Live instances | `pb-inmobiliaria` (shared by the storefront and the CRM via `service_slugs`), `pb-f4-canary`, `pb-social-canary` |
| Real users today | **one**, `intermediaria@brotea.dev` on `pb-inmobiliaria`, created by hand, password in `~/.config/brotea/inmobiliaria-crm-user.env` |
| Authorization today | collection rules only: `list = "@request.auth.id != \"\""` and friends. No roles, no groups |
| Ops identity | PocketBase `_superusers`, one per instance, credentials in `~/.config/brotea/pb-<slug>.env` |
| Human identity in the factory | `users` table in the platform DB: **`telegram_id`**, username, display name. One row (`crbrotea`). This is the Telegram nexus, not a login |
| Apps with no backend at all | `document-manager`, every landing, `portfolio`, `toby`, `rafael-news`, `arbol-madre`, `bookddy` |
| `document-manager` "auth" (merged today) | a **local passphrase** that encrypts the browser store (PBKDF2 + AES-GCM). Protects data at rest in one browser; it is not an account and does not travel between devices or apps |

So the fleet has: one identity per app at best, none at worst, no roles, and
no relation between "a Brotea human" and "a user of an app".

---

## 2. The constraint that decides everything

**PocketBase can be an OAuth2/OIDC *client*, but it cannot be an OIDC
*provider*.** Verified on the live `users` collection of `pb-f4-canary`:

```json
"oauth2": { "enabled": false, "providers": [],
            "mappedFields": {"id":"","name":"name","username":"","avatarURL":"avatar"} }
```

That object is *inbound* configuration: which external providers this instance
accepts. There is no counterpart that lets another service verify a token
issued by this instance — no authorization endpoint, no JWKS, no `/.well-known`.

Three consequences:

1. **The central piece cannot be "one more PocketBase".** A central
   `pb-brotea-id` could hold the accounts, but no sibling PocketBase could
   trust its tokens, which is the whole point.
2. **Per-app PocketBases stay.** They are where the data lives and where the
   rules run; a rule can only evaluate `@request.auth` of *its own* instance.
   Federation therefore means: each PB creates a local user record linked to a
   central identity, not "apps stop having users".
3. **The central piece must speak OIDC** (authorization code + PKCE, JWKS,
   userinfo), because that is the only dialect PocketBase 0.39 accepts —
   custom providers `oidc`, `oidc2`, `oidc3`, up to three per collection. One
   is enough.

This is the Google model exactly: Google is the OIDC provider, each product
keeps its own user row keyed by the Google `sub`.

---

## 3. The central identity plane — options and recommendation

Requirements the chassis imposes (from `factory-templates/_chassis/chassis.json`
and how every other service is run):

- **Headless provisioning.** A new app must get its OIDC client without a human
  opening a portal — an admin API, like Umami's and GlitchTip's.
- **Self-hosted on this box.** 11 GB RAM, 3.9 GB in use, 6 CPUs, 74 GB free.
  Runs on Coolify, TLS from Traefik/LE, backed up by `backup-chassis.mjs`,
  monitored by Kuma, credentials in `~/.config/brotea/`.
- **Two populations.** Brotea staff (admins across the fleet) *and* each
  client's own users (the estate agency's agents, tomorrow a bookshop's
  members). They must not see each other.
- **Small blast radius.** If it is down, nobody logs into anything.

| Option | Fit | Cost |
|---|---|---|
| **Dedicated IdP** (Zitadel, Authentik, Keycloak, Logto) | Real user store, groups/orgs, admin API, standard OIDC — everything above | A new stateful service + its Postgres, ~0.3–1.5 GB RAM depending on choice |
| **Dex** | ~30 MB, pure OIDC front-end federating to GitHub/Google | No user store of its own: every client user would need a GitHub or Google account. Fails the "client's own users" requirement |
| **Write our own OIDC provider** over a central PocketBase | Total control, no new stack | We would own security-critical auth code forever. Rejected — see Appendix A |
| **Do nothing central**, keep per-app passwords | Zero work | Is the current problem: N passwords, no revocation, no roles, and the `createRule` class of hole repeated N times |

### Decision (2026-08-14, human): **Supabase Auth**

The spike was overtaken by a decision: the identity plane is a **Supabase
project**, not a service on this box. That trades the shortlist above for a
managed one, and it changes one thing in the design — a real one, worth stating
plainly:

**Supabase Auth is not an OIDC provider either.** It authenticates *our* users
and issues *its own* tokens; it has no client registration and no authorization
endpoint for third-party relying parties. So PocketBase's native `oidc` provider
slot cannot be used, and §2's conclusion holds in a different shape: the fleet
needs an explicit **bridge**, not a configuration checkbox.

That bridge is `POST /api/brotea-auth`, a PocketBase JS hook shipped by the
`auth` brick. It takes a Supabase access token, hands it back to Supabase
(`GET /auth/v1/user` — the only party that can say whether it is live,
unexpired and unrevoked), and on success mints a normal PocketBase auth token
for the local projection of that identity. Consequences, all of them good for
this fleet:

- **No signing secret anywhere in the fleet.** Not in the bundle, not in the
  hook, not in PocketBase's settings. A leaked hook file leaks nothing.
- **One HTTP call per sign-in and per session restore**, not per request. It
  also means revoking someone upstream lands on their next page load instead of
  whenever a token happens to expire.
- **Everything downstream is unchanged.** The app receives an ordinary
  PocketBase token; every existing rule, client and collection keeps working
  with no idea SSO was involved.

What Supabase buys in exchange for the OIDC purity: no new stateful service on
an 11 GB box, no Postgres to back up, MFA/magic links/social providers already
built, and an identity store that is not one `docker rm` away from being lost.

What it costs, and must not be forgotten: identities now live off-box (a
processor to name in each client's privacy notice), and the project's own
sign-up switch becomes fleet-critical — an open Supabase sign-up is exactly the
hole of §0, one level up. `auth-provision.mjs` refuses to run while
`/auth/v1/settings` reports `disable_signup: false`.

Two populations are handled with the same `app_metadata` that carries roles
(§6): a client's users are named app by app, so a shared identity plane never
becomes shared access.

---

## 4. Target architecture

```mermaid
graph TB
  subgraph browser["Browser"]
    APP["Brotea app (astro/react static bundle)<br/>auth brick: AuthGate + /auth/callback<br/>knows only PUBLIC_* values"]
  end
  subgraph supabase["Supabase project (managed)"]
    IDP["Supabase Auth<br/>accounts, MFA, magic links, providers<br/>app_metadata.brotea = staff + apps{}"]
  end
  subgraph chassis["Chassis (this host)"]
    PB["pb-&lt;slug&gt;.brotea.dev<br/>hook: POST /api/brotea-auth<br/>users: supabase_id + role<br/>rules use @request.auth.role"]
  end
  APP -->|"1 password / magic link / provider"| IDP
  IDP -->|"2 access_token"| APP
  APP -->|"3 POST /api/brotea-auth {access_token}"| PB
  PB -->|"4 GET /auth/v1/user (is this token live?)"| IDP
  IDP -->|"5 sub, email, app_metadata"| PB
  PB -->|"6 PocketBase auth token + user row"| APP
  APP -->|"7 CRUD — rules evaluate role"| PB
```

Trust boundaries, stated so they are not blurred later:

- **Supabase authenticates. PocketBase authorizes.** The access token proves
  *who*; what that person may do is a PocketBase rule over the `role` field of
  the local record. Never a claim read in the browser.
- **No secret in the bundle, and none in PocketBase either.** The publishable
  key is public by design; verification is a call back to Supabase, so the
  fleet holds no signing key that could mint identities.
- **`_superusers` stays out of SSO.** Instance superusers are ops credentials
  in `~/.config/brotea/`, the break-glass path when Supabase is down. They are
  not people's accounts.
- **The platform `users` table stays the Telegram nexus** and gains a link
  (`idp_sub`) so the factory can go from "the admin of this app" to "this
  Telegram human" and notify them.

---

## 5. The `auth` brick (C1 contract)

`feature-templates/auth/`, opt-in, `requires: ["db"]` — an app with no backend
has nothing to authorize. **Built on 2026-08-14**; what follows describes what
is in the tree, not a plan.

```jsonc
{
  "name": "auth", "version": "1.0.0",
  "requires": ["db"], "provides": ["auth-sso"], "stacks": ["react", "astro"],
  "env": [],
  "services": [{
    "name": "supabase-auth", "resource": "app-client",
    "env": [
      { "key": "PUBLIC_SUPABASE_URL", "from": "url", "build": true },
      { "key": "PUBLIC_SUPABASE_ANON_KEY", "from": "anon_key", "build": true }
    ]
  }]
}
```

Note what is *absent*: no client id, no client secret, no service key. Both
values the bundle receives are public by design, and the only privileged
credential in the whole design (the Supabase service key) never leaves
`~/.config/brotea/supabase.env` — it is needed to *grant* roles, never to
*check* them.

| Path | Role |
|---|---|
| `shared/src/lib/auth.ts` | `signInWithPassword`, `sendMagicLink`, `signInWithProvider` (PKCE), `completeCallback`, `restore`, `signOut`, `isAdmin` — dependency-free, like `pb.ts` |
| `pb/hooks/brotea-auth.pb.js` | the bridge: verify upstream → resolve role → find-or-create the local record → mint a PocketBase token |
| `pb/hooks/brotea-roles.js` | the authorization decision, alone in a file so `node --test` can require the same bytes the instance runs |
| `db`'s `pb/schema.json` | the `users` collection itself: `create: null` (no self-registration), `update`/`delete` null, `list`/`view` self-only. Declared by the brick that brings the PocketBase, so an app has it the moment it has a database |
| `astro/src/components/AuthGate.astro` | full-page gate; open by default so protected content never flashes, closed by an attribute pair so it depends on no global `[hidden]` rule |
| `astro/src/pages/[...lang]/auth/callback.astro` · `react/src/features/auth/route.tsx` | the redirect landing page, one per stack (registered `hidden: true` so it never appears in the nav) |
| `react/src/features/auth/AuthGate.tsx` | `<AuthGate role="admin">…</AuthGate>` |
| `i18n/{es,en}.json` | 13 `auth.*` keys, both languages, CI-checked |
| `tests/bridge.test.mjs` | 9 assertions over `resolveRole` — the eleven lines that are the entire authorization model |

Reused, not rewritten: `pb.ts` already sends `Authorization` on every request
and stores the token; it gained one export (`setAuthToken`) so the brick can
install a token it obtained elsewhere. Password login stays as break-glass.

**`document-manager` is the honest test case.** It has no `db` brick at all, so
"sign in with Brotea" there means: add `db`, move the documents from
`localStorage` into a `documents` collection, and let rules decide who reads
them. Only then does an account mean anything — today's passphrase gate
protects a browser, not a person. The work merged today is not wasted (the
envelope format, the verified migration, the gate UI survive as the offline
mode), but it is a stepping stone, not the destination. That is a ~2-3 day
feature of its own, not a side effect of the brick.

---

## 6. Roles: `app_metadata`, and why not anywhere else

Supabase splits user metadata in two, and the split is the whole authorization
story:

- `user_metadata` — **writable by the user**. Anything read from here is a
  self-assigned role. Never used.
- `app_metadata` — writable only with the service key. This is the source of
  truth:

```json
{ "brotea": { "staff": true, "apps": { "toby": "member", "client-hr": "" } } }
```

`resolveRole()` in the bridge: an explicit per-app entry always wins (including
an explicit empty one, which is how a staff member is deliberately kept out of
one app); otherwise `staff === true` means admin everywhere — the point of the
whole exercise; everyone else must be named app by app. Non-string values never
become roles, and only `admin`/`member` ever mint a session. All nine cases are
pinned by `tests/bridge.test.mjs` and run in platform CI.

Three rules set at provisioning carry the rest — the third was learned the hard
way on the canary:

- `users.createRule = null` — only the bridge creates users. This is the rule
  that was found open across the whole fleet in §0.
- `users.authRule = "role != ''"` — a valid Brotea identity with no role here
  cannot hold a session even if a record exists. Without it, enabling SSO would
  hand every identity an account in every app: the mirror image of §0.
- `users.updateRule = null` (and `deleteRule`) — **PocketBase rules are per
  record, not per field.** Its own default, `id = @request.auth.id`, means "you
  may edit yourself", and `role` is a field on yourself: a `member` promoted
  themselves to `admin` with a single PATCH on the canary, and could also
  rewrite `supabase_id` to point their row at somebody else's identity. Both are
  now refused with 403 and both are assertions in `auth-e2e.mjs`. Nothing
  legitimate is lost: the bridge writes through the DAO, which does not consult
  these rules.

Two more settings belong to the same decision, because authorization that
cannot be *revoked* is not authorization:

- `users.authToken.duration = 3600`. PocketBase's default is **five days**, so
  removing someone upstream left them working access for up to five days. One
  hour bounds it, and costs nothing: the brick re-bridges on every page load and
  on any 401 (`withFreshSession`).
- Rate limits **on**, with 60 req/min on `/api/brotea-auth`. PocketBase ships
  sensible rules with the feature disabled — easy to read as "configured". The
  bridge is unauthenticated by necessity and makes one outbound call to Supabase
  per request: without a cap it is a free amplifier aimed at our own identity
  provider. It started at 20/min and had to be raised: that limit turned the
  project's own end-to-end gate red, and a limit that makes verification fail is
  a limit somebody eventually switches off.

Roles are re-read on every sign-in **and every session restore**, so revoking
someone upstream lands on their next page load rather than at token expiry.

---

## 7. Provisioning and operations

- `scripts/auth-provision.mjs <slug>` — idempotent, and it **refuses to run**
  while `GET /auth/v1/settings` reports `disable_signup: false`: an identity
  plane anyone can join is §0 one level up. Then it adds the `/pb_hooks`
  volume, sets the runtime env (`BROTEA_SUPABASE_URL`, `..._ANON_KEY`,
  `BROTEA_APP_SLUG`), installs the hook, shapes the `users` collection
  (`supabase_id` + `role`, the two rules above, a unique index on
  `supabase_id`) and finally proves the bridge is alive by asserting a bogus
  token gets a 401. `--check` re-runs just that last proof.
- `scripts/provision-services.mjs` gained one dispatch line,
  `'supabase-auth/app-client'`, beside `umami/website`, `glitchtip/project` and
  `pocketbase/instance`. It resolves through `service_slugs`, so a CRM sharing
  its storefront's PocketBase shares its user table — which is the intent.
- Backups: nothing new on this box (identities are Supabase's problem now), but
  the project's own backup/retention policy becomes a Brotea concern.
- The fleet-wide rule snapshot from the social `f0.mjs` gate is still worth
  promoting to a chassis check so `createRule`/`authRule` drift is caught
  everywhere, SSO or not.

## 8. Roadmap

| Phase | Work | Done when |
|---|---|---|
| ~~**A0**~~ | ~~IdP spike~~ | **superseded**: Supabase Auth decided (§3) |
| **A1** ✅ | the `auth` brick, the bridge hook, `auth-provision.mjs`, the CI gates | done 2026-08-14: composes in both stacks, `astro check` and `tsc --noEmit` clean, 9 bridge assertions green |
| **A2** ✅ | a Supabase project with sign-up **closed** + `~/.config/brotea/supabase.env` | done 2026-08-14: project `pkpwaalnqsfkldawcyct`, `disable_signup: true` |
| **A3** ✅ | canary end-to-end | done 2026-08-14 on `pb-f4-canary`: `scripts/auth-e2e.mjs` green — admin identity signs in and gets a usable PocketBase session, a roleless identity gets 403 (not a password error), a forged token 401, a second sign-in reuses the record, and every identity and projection is cleaned up |
| **A4** | `inmobiliaria-crm` migration | SSO login works; the hand-made `intermediaria@brotea.dev` password stays as break-glass; leads unchanged |
| **A5** | `document-manager`: add `db`, move documents server-side, gate by role | documents survive the migration, are readable from a second device, and the passphrase gate is demoted to offline mode |

A2 is the only phase that needs a human: creating the project and closing its
sign-up is an act of ownership, not of code.

## 9. Risks

- **Single point of failure, now off-box.** Supabase down = no logins fleet-wide,
  and we cannot restart it. Mitigations: PocketBase password auth stays enabled
  per instance, superusers remain the ops path, the bridge answers 503 (not 401)
  so the gate says "provider unreachable" instead of blaming the password, and a
  Kuma monitor on `/auth/v1/settings` is the cheapest early warning.
- **Blast radius of one compromised Brotea account.** It reaches every app it
  holds a role in — and a staff account holds admin in all of them. Mitigations:
  MFA at Supabase, and per-app entries for anyone who does not need the fleet.
- **Personal data leaves the box.** Client staff identities now live with a
  processor: a line in each client's privacy notice, not just a rollout.
- **An open Supabase sign-up would be §0 all over again.** It is the one setting
  that can quietly undo everything, which is why `auth-provision.mjs` refuses to
  run while it is open rather than merely documenting it.
- **The bridge is Brotea code on the critical path.** Its pure half is unit
  tested; its live half is not exercised until phase A3. Until then, treat "the
  brick is built" as exactly that, and nothing more.
- **Rule drift.** Today's finding proves an instance can sit in production for
  weeks with an open door. The fleet-wide rule gate (§7) is what stops that
  recurring, and it is worth doing even if the SSO work is postponed.

---

## Appendix A — rejected: writing our own OIDC provider

A ~400-line service over a central PocketBase (authorization code + PKCE, JWKS,
userinfo) is technically within reach. It is rejected because it makes Brotea
the maintainer of security-critical authentication code — token replay, PKCE
downgrade, JWKS rotation, session fixation — for the lifetime of the fleet. The
factory's premise is to own the *product*, not to re-implement the plane it runs
on. The Supabase decision of §3 is the same reasoning applied harder: even the
IdP is someone else's to operate.

## Appendix B — verified vs. unverified

**Verified live or in-repo on 2026-08-14:** PocketBase 0.39.10; the
`oauth2`/`mappedFields` shape of the `users` collection (which is what proves it
is a client, not a provider); `createRule = ""` on all three instances and the
400-vs-403 probe that proved anonymous registration was open, plus the 403 after
the fix; the single hand-made CRM user and the rules that only require *an*
account; that only `/pb_data` is mounted in the container; the hook API surface
the bridge uses, read from the running instance's own `types.d.ts`
(`routerAdd`, `$http.send`, `$os.getenv`, `$security.randomString`,
`record.newAuthToken/setPassword/setEmail/setVerified`,
`$app.findFirstRecordByFilter/save`); the C1/C2 contracts and the composer;
host capacity. And of the brick itself: it composes in both stacks with `db`
pulled in, the Dockerfile receives both build args, the copy lands in both
languages, `astro check` reports 0 errors over 13 files, `tsc --noEmit` and
`vite build` are clean, and the 9 bridge assertions pass.

**Verified live on the canary (2026-08-14, second session):** the whole chain
against project `pkpwaalnqsfkldawcyct` and `pb-f4-canary` —
`/auth/v1/settings` and its `disable_signup` flag (the provisioner refused to
run until it was closed, which is the gate working, not failing), the
`password` grant, `/auth/v1/admin/users` for creating and deleting identities,
that `GET /auth/v1/user` returns `app_metadata` in the shape §6 assumes, the
bridge's 200/403/401 paths, that the PocketBase token it mints is accepted by a
normal collection request, that a second sign-in reuses the record instead of
forking it, and the Coolify storage/env calls plus the redeploy in
`auth-provision.mjs`, run three times (once refusing, twice idempotent).

**Still not verified:** the browser half of the brick — magic link and provider
(PKCE) callbacks, and `restore()` across a page load — because the canary was
driven with HTTP calls, not a real page. The password path they share is
proven; the redirect paths are not. Also unverified: `sendMagicLink` needs SMTP
configured in the Supabase project, which it is not yet.
