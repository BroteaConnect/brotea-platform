# Centralized authentication — architecture analysis (2026-08-14)

Goal, in the words of the request: **one Brotea account that signs a person
into every app of the fleet**, the way one Google account opens Gmail, Drive
and Search — so the team reaches the platforms where they are admins without a
hand-made user per app.

This document analyses the fleet as it is today, states the one technical
constraint that decides the whole shape, proposes the target architecture, and
turns it into a phased roadmap with verifiable gates. It is an analysis, not a
migration: nothing here has been built.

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
| App skeletons | `templates/{astro,react,landing-astro,web-next,api-fastapi}`; static builds, multi-stage Dockerfile, nginx |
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

**Recommendation: a dedicated IdP at `id.brotea.dev`, with multi-tenant
organizations** — Brotea staff in one organization, one organization per
client. Within the shortlist the two serious candidates are **Zitadel** and
**Logto** (both Go/Node + Postgres, both with first-class organizations and a
REST management API, both far lighter than Keycloak or Authentik on this box).

I have **not** verified either product live, so the choice is deliberately left
to a one-day spike (phase A0) with three pass/fail questions:

1. Can a script create an OIDC client and read back its `client_id`/secret with
   a machine token, with no browser step?
2. Can a user be restricted to specific applications (so a client's agent
   cannot log into another client's app just because the IdP is shared)?
3. Does a group/role claim reach PocketBase's `userinfo` response, so the app
   side can map it to a role?

Whichever wins, everything below is unchanged: the design depends on OIDC, not
on the vendor.

---

## 4. Target architecture

```mermaid
graph TB
  subgraph browser["Browser"]
    APP["Brotea app (astro/react static bundle)<br/>auth brick: AuthGate + /auth/callback"]
  end
  subgraph chassis["Chassis (this host)"]
    IDP["id.brotea.dev — OIDC provider<br/>orgs: brotea-staff, one per client<br/>groups: app:&lt;slug&gt;:admin|user"]
    PB["pb-&lt;slug&gt;.brotea.dev — app PocketBase<br/>users.oauth2.providers[oidc]=brotea<br/>rules use @request.auth.role"]
    IDPDB[("Postgres<br/>identities")]
  end
  APP -->|"1 redirect (PKCE)"| IDP
  IDP -->|"2 code → pb /api/oauth2-redirect"| PB
  PB -->|"3 code exchange (client secret, server-side)"| IDP
  IDP -->|"4 id_token + userinfo (sub, email, groups)"| PB
  PB -->|"5 pb auth token + user record"| APP
  APP -->|"6 CRUD, rules evaluate role"| PB
  IDP --- IDPDB
```

Trust boundaries, stated so they are not blurred later:

- **The IdP authenticates. PocketBase authorizes.** The id_token proves *who*;
  what that person may do is a PocketBase rule over a `role` field on the local
  user record. Never a claim read in the browser.
- **The client secret never reaches the bundle.** PocketBase performs the code
  exchange server-side; the secret lives in the instance's settings. The app
  bundle only ever knows `PUBLIC_PB_URL` — which it already knows today.
- **`_superusers` stays out of SSO.** Instance superusers are ops credentials
  in `~/.config/brotea/`, the break-glass path when the IdP is down. They are
  not people's accounts.
- **The platform `users` table stays the Telegram nexus** and gains a link
  (`idp_sub`) so the factory can go from "the admin of this app" to "this
  Telegram human" and notify them.

---

## 5. The `auth` brick (C1 contract)

A new `feature-templates/auth/`, opt-in, `requires: ["db"]` — an app with no
backend has nothing to authorize.

```jsonc
{
  "name": "auth", "version": "1.0.0",
  "description": "Sign in with your Brotea account (OIDC against id.brotea.dev), roles and route gating.",
  "requires": ["db"], "provides": ["auth-sso"], "stacks": ["astro", "react"],
  "env": [{ "key": "PUBLIC_AUTH_PROVIDER", "default": "oidc", "build": true }],
  "services": [{
    "name": "brotea-id", "resource": "oidc-client",
    "env": [{ "key": "PUBLIC_AUTH_ENABLED", "from": "enabled", "build": true }]
  }]
}
```

Note what is *absent*: no client id, no secret, no issuer URL in the app's env.
The provisioner writes those into the PocketBase instance, which is where the
exchange happens. This is the same separation the C1 contract already enforces
for Umami and GlitchTip, and it is what keeps the secret out of a static
bundle.

Files the brick installs:

| Path | Role |
|---|---|
| `shared/src/lib/auth.ts` | `signIn()` (discovers the provider via `GET /api/collections/users/auth-methods`, PKCE, state), `completeSignIn()` (`auth-with-oauth2`), `currentUser()`, `hasRole()`, `signOut()`, silent `auth-refresh` |
| `astro/src/pages/[...lang]/auth/callback.astro` · `react/src/features/auth/callback.tsx` | the redirect landing page, one per stack |
| `shared/src/features/auth/AuthGate.*` | renders children only when authenticated (and, optionally, only for a role) |
| `i18n/{es,en}.json` | `auth.signin`, `auth.signout`, `auth.denied`, `auth.error.*` — copy is data, both languages mandatory |
| `wire` | a "Sign in" entry at the `<!-- brotea:nav -->` / `// brotea:register` anchors, exactly like `newsletter` |

Reused, not rewritten: `pb.ts` already sends `Authorization` on every request
and already stores the token. The brick adds the OIDC path beside
`auth-with-password`, it does not replace it — password stays as break-glass.

**`document-manager` is the honest test case.** It has no `db` brick at all, so
"sign in with Brotea" there means: add `db`, move the documents from
`localStorage` into a `documents` collection, and let rules decide who reads
them. Only then does an account mean anything — today's passphrase gate
protects a browser, not a person. The work merged today is not wasted (the
envelope format, the verified migration, the gate UI survive as the offline
mode), but it is a stepping stone, not the destination. That is a ~2–3 day
feature of its own, not a side effect of the brick.

---

## 6. Roles, and the one piece PocketBase does not give for free

`oauth2.mappedFields` maps only `id`, `name`, `username`, `avatarURL`. A
`groups` or `role` claim has **no** declarative path into a record field.
Options, in order of preference:

1. **PocketBase JS hook** `onRecordAuthWithOAuth2Request` that reads the
   provider's userinfo payload and writes `users.role`. Blocked by a fact
   verified today: the container mounts **only `/pb_data`** — there is no
   `/pb_hooks` volume. Adding one is a change to
   `scripts/pocketbase-provision.mjs` plus a redeploy per instance.
2. **A chassis reconciler**: a scheduled job (the fleet already runs
   `scripts/run-jobs.mjs` hourly) that reads group membership from the IdP and
   PATCHes `users.role` per instance. Lags by up to an hour — acceptable for
   granting, too slow for revoking.
3. Hard-coded staff list at provisioning time. Rejected: it is the hand-made
   user problem again, one level up.

Take (1), fall back to (2) for revocation urgency. Either way the **gate** is
the same and must be set at provisioning: `users.authRule = "role != ''"`, so
that an identity the IdP will happily authenticate still cannot log into an app
where it has no role. Without that rule, enabling SSO on an instance means
every Brotea identity silently gets an account in every app — the mirror image
of the `createRule` hole closed in §0.

---

## 7. Provisioning and operations

- `scripts/idp-provision.mjs <slug> <domain>` — idempotent: create the app's
  OIDC client at the IdP (redirect URI `https://pb-<slug>.brotea.dev/api/oauth2-redirect`),
  then PATCH the instance's `users` collection with
  `oauth2.enabled = true` + the provider entry, and set `authRule`. Prints
  `ENABLED=1`; secrets go to `~/.config/brotea/idp-<slug>.env` (0600, never
  printed) and are never echoed into events.
- `scripts/provision-services.mjs` gains one dispatch line —
  `'brotea-id/oidc-client'` beside `umami/website`, `glitchtip/project` and
  `pocketbase/instance`. The deploy skill then needs no new steps.
- `backup-chassis.mjs` gains the IdP's Postgres and its credential file; Kuma
  gains a monitor on the discovery document, not just `/`.
- The fleet-wide rule snapshot from the social `f0.mjs` gate is promoted to a
  chassis check so `createRule`/`authRule` drift is caught by CI, everywhere.

## 8. Roadmap

| Phase | Work | Done when |
|---|---|---|
| **A0** | IdP spike + deploy at `id.brotea.dev` (+ Postgres, backup, Kuma, credentials) | the three questions of §3 answered yes on a live instance; discovery document reachable over TLS |
| **A1** | `idp-provision.mjs` + the `provision-services.mjs` dispatch line | run twice against a canary: second run changes nothing (idempotent), `users.oauth2.enabled = true` |
| **A2** | `/pb_hooks` mount in `pocketbase-provision.mjs` + the claims→role hook + `authRule` | a user with no role is refused login; granting the role in the IdP lets them in |
| **A3** | the `auth` brick for astro + react | `brotea new auth-canary --stack astro --features db,auth` composes, builds, locales gate green |
| **A4** | canary end-to-end | a real Brotea account signs into the canary, lands as admin, sees admin-only data; a second account without the role is refused. Deployed, `/version.json` matches main |
| **A5** | `inmobiliaria-crm` migration | SSO login works; the hand-made `intermediaria@brotea.dev` password stays as break-glass; leads unchanged |
| **A6** | `document-manager`: add `db`, move documents server-side, gate by role | documents survive the migration, are readable from a second device, and the passphrase gate is demoted to offline mode |

A0–A4 are the "Google effect" — after A4 every *new* app is born with SSO.
A5 and A6 are migrations of what already exists and can run in any order.

## 9. Risks

- **Single point of failure.** IdP down = no logins fleet-wide. Mitigation:
  password auth stays enabled per instance, superusers remain the ops path, and
  Kuma alerts on the discovery document.
- **Blast radius of one compromised Brotea account.** It reaches every app it
  has a role in. Mitigation: MFA at the IdP (PocketBase 0.39 also has OTP/MFA
  natively), short token lifetimes, and roles granted per app, never globally.
- **Personal data concentrates.** One store now holds the identities of clients'
  staff — a GDPR-relevant change to who processes what. It needs a line in each
  client's privacy notice, not just a technical rollout.
- **Silent over-granting.** The `authRule` of §6 is the only thing standing
  between "SSO enabled" and "everyone has an account everywhere". It must be
  part of provisioning, never a manual step.
- **Rule drift.** Today's finding proves an instance can sit in production for
  weeks with an open door. The fleet-wide rule gate (§7) is what stops that
  recurring, and it is worth doing even if the SSO work is postponed.
- **Vendor lock-in on the IdP's admin API.** The OIDC surface is standard; the
  provisioning script is not. Keep it to one file.

---

## Appendix A — rejected: writing our own OIDC provider

A ~400-line service over the central PocketBase (authorization code + PKCE,
JWKS, userinfo) is technically within reach and would avoid a new stack. It is
rejected because it makes Brotea the maintainer of security-critical
authentication code — token replay, PKCE downgrade, JWKS rotation, session
fixation — for the lifetime of the fleet, to save roughly 300 MB of RAM. The
factory's own premise is to own the *product*, not to re-implement the plane it
runs on.

## Appendix B — verified vs. unverified

**Verified live or in-repo on 2026-08-14:** PocketBase version 0.39.10; the
`oauth2`/`mappedFields` shape of the `users` collection; `createRule = ""` on
all three instances and the 400-vs-403 probe that proved anonymous
registration was open, plus the 403 after the fix; the single hand-made CRM
user and the collection rules that only require *an* account; that only
`/pb_data` is mounted in the PocketBase container; the `db` brick manifest,
`pb.ts`, the C1/C2 contracts, the `provision-services.mjs` dispatch table and
the composer's `add`/`new` verbs; host capacity (11 GB RAM, 3.9 GB used, 6
CPUs, 74 GB free).

**Not verified, and therefore not asserted:** anything about Zitadel, Logto,
Authentik or Keycloak specifically — their APIs, footprints and organization
models are from documentation-level knowledge, which is exactly why phase A0 is
a spike with pass/fail questions instead of a decision taken here. Also
unverified: that PocketBase's userinfo handling forwards a `groups` claim in a
form a hook can read (A2 must prove it), and the effort estimates, which are
judgement, not measurement.
