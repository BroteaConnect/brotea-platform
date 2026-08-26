# auth — wiring notes

One Brotea account, every app of the fleet. Supabase Auth says *who* you are;
the app's PocketBase says *what* you may do.

```
browser ──1── Supabase Auth (id plane)      access_token
        ──2── POST pb/api/brotea-auth       ← the bridge verifies it upstream
        ──3── PocketBase token + user row   → every existing rule keeps working
```

## What `brotea add auth` does

- pulls in **`db`** first (it is a `requires`): no backend, nothing to authorize
- **shared/** → `src/lib/auth.ts` — sign-in flows, the bridge call, session
  restore. Dependency-free, like `pb.ts`
- **astro/** → `src/components/AuthGate.astro` and
  `src/pages/[...lang]/auth/callback.astro`
- **react/** → `src/features/auth/{route,AuthGate}.tsx`; the callback route is
  registered in `src/features/registry.tsx` with `hidden: true` so it never
  shows up in the nav
- **i18n/** → `auth.*` keys merged into every locale of the app
- **env** → `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY` as build args
  (both are public by design — the *secret* half of the exchange lives inside
  PocketBase, never in the bundle)

## What you still have to do by hand

Protecting a screen is a decision, so the brick never guesses:

```astro
---
import AuthGate from '../components/AuthGate.astro';
---
<AuthGate locale={locale} />   <!-- everything else stays as it was -->
```

```tsx
<AuthGate role="admin"><Settings /></AuthGate>
```

In Astro the page's own script must start **after** the gate opens, exactly
like any other async unlock:

```ts
if (document.documentElement.hasAttribute('data-brotea-auth')) start();
else document.addEventListener('brotea:signedin', () => start(), { once: true });
```

And the collection rules are the actual protection. A gate hides UI; the API is
what strangers can reach. Write rules against the role:

```
listRule:   @request.auth.id != "" && @request.auth.role = "admin"
createRule: @request.auth.role = "admin"
```

## Provisioning (deploy skill, not the composer)

```sh
node scripts/auth-provision.mjs <slug>          # idempotent
node scripts/auth-provision.mjs <slug> --check  # is the bridge alive?
node scripts/auth-e2e.mjs <slug>                # sign in for real, then clean up
```

`auth-e2e.mjs` is the gate the other two cannot be: it creates two throwaway
identities, walks Supabase sign-in → bridge → PocketBase session, checks that
403 and 401 really are 403 and 401, and deletes everything it made on both
sides. Run it after provisioning and after any change to the hook — the unit
tests were green while every real login answered 400 (see below).

It refuses to run while the Supabase project still allows public sign-up —
an open identity plane is the same hole as an open PocketBase, one level up.
Then it mounts `/pb_hooks`, sets the runtime env, installs the hook, and shapes
the `users` collection:

| Setting | Value | Why |
|---|---|---|
| `createRule` | `null` | only the bridge makes users |
| `updateRule` | `null` | **rules are per record, not per field**: "you may edit yourself" is a one-request path from `member` to `admin` |
| `deleteRule` | `null` | same rule, same reason |
| `authRule` | `role != ''` | a roleless identity cannot hold a session even if a record exists |
| `authToken.duration` | `3600` | PocketBase's default is **5 days**; that is how long a revoked person keeps access |
| rate limits | on, 20/min on the bridge | the bridge is unauthenticated by necessity and calls Supabase once per request |

Because sessions are short, wrap calls that must survive a long visit:

```ts
const docs = await withFreshSession(() => list('documents'));
```

It refreshes at Supabase, crosses the bridge again and retries once; `null`
means the user really must sign in again.

### The project's own policy

`config/supabase-auth.json` is the identity plane's configuration **as data** —
session lifetimes, password policy, MFA, mail, redirect allow-list — applied by:

```sh
node scripts/supabase-config.mjs           # apply what differs
node scripts/supabase-config.mjs --check   # drift report, changes nothing
```

Everything it sets is otherwise a click in a dashboard, and a click is not
reviewable, not versioned and not repeatable. Settings the current plan refuses
(Supabase gates sessions and HaveIBeenPwned behind Pro) are reported by name and
never silently skipped: a control you believe you have and do not is worse than
one you know is missing.

### Credentials

Credentials live in `~/.config/brotea/supabase.env` (0600):

```
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_ANON_KEY=<publishable key>
SUPABASE_SERVICE_KEY=<secret key — only for granting roles, never shipped>
SUPABASE_PAT=<personal access token — only for scripts/supabase-config.mjs>
SUPABASE_PROJECT_REF=<project ref>
```

`google-oauth.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) turns Google on;
without it `supabase-config.mjs` leaves the provider **off** rather than enabling
a button that cannot work. Mail rides the chassis relay: `brevo.env`'s SMTP
credentials are picked up automatically, and without them Supabase falls back to
its shared sender — two emails per hour, which magic links exhaust immediately.

## Giving and taking access

```sh
node scripts/auth-grant.mjs --list
node scripts/auth-grant.mjs ada@brotea.dev --staff                  # admin everywhere
node scripts/auth-grant.mjs cliente@x.com --app inmobiliaria-crm --role member
node scripts/auth-grant.mjs cliente@x.com --app inmobiliaria-crm --revoke
node scripts/auth-grant.mjs quien-se-fue@x.com --revoke-all         # offboarding
node scripts/auth-grant.mjs quien-se-fue@x.com --disable            # cannot sign in at all
```

Because sign-up is closed, this script is the **only** way an identity comes
into existence — including your own. Someone who has never been granted
anything cannot "just sign in with Google": Supabase will refuse, which is the
point. Create the identity first with the address they use at Google; the
provider links to it because the e-mail matches and is already confirmed.

Every write is read back before reporting success, and the `brotea` object is
read-modify-written whole: a partial update would drop the roles it does not
mention, and losing somebody's access silently is worse than refusing.

## Who is admin where

`app_metadata.brotea` on the Supabase user — writable only with the service
key, which is why authorization reads it and never `user_metadata`:

```json
{ "brotea": { "staff": true, "apps": { "toby": "member", "client-hr": "" } } }
```

**The key is the PocketBase slug, not the app's.** The bridge answers to
`BROTEA_APP_SLUG`, which defaults to the instance it runs in. When two apps
share an instance (`service_slugs`), they share one key: the CRM living on its
storefront's PocketBase is `inmobiliaria` to the bridge, so
`--app inmobiliaria` is what opens it. `auth-provision.mjs --app-slug <name>`
overrides the default when that is wrong.

Staff are admins everywhere; an explicit per-app entry always wins, and an
explicit empty string is how you keep a staff member out of one app. Everyone
else must be named app by app.

Roles are re-read on **every** sign-in and on every session restore, so
revoking access upstream lands on the next page load rather than whenever a
token happens to expire. That costs one request to Supabase per load; it buys
revocation that actually revokes.

## The hook runs in an isolated VM

A PocketBase route handler **cannot see the top level of its own file**. A
helper defined next to `routerAdd` is a `ReferenceError` at request time, and
only at request time: syntax checks pass, unit tests pass, the route registers,
and then every real login answers `400 Something went wrong`. That is why the
decision logic lives in `brotea-roles.js` and the handler `require()`s it from
inside itself, and why `auth-provision.mjs` always copies **both** files.

## Second factor

Supabase issues a perfectly live token at `aal1` to anyone who signs in with a
password and never completes their TOTP challenge. A bridge that only asks "is
this token valid?" therefore accepts a session that **skipped** the second
factor — so turning MFA on at the project would protect nothing. That is a
control you believe you have and do not, which is worse than none.

The bridge reads the token's own `aal` claim (unverified parsing is sound here:
Supabase already vouched for this exact token) and refuses `aal1` for any
identity with a **verified** factor enrolled. Enrolment cannot be bypassed.

`BROTEA_REQUIRE_MFA_FROM` on the pb-<slug> app goes further: an identity at
that level or above with **no factor at all** is refused. It is a level, not a
switch —

```sh
node scripts/auth-provision.mjs <slug> --require-mfa-from superadmin
```

— because the populations are different decisions. `superadmin` is the
credential that reaches every app in the fleet and belongs to the team;
`admin` is a client's own staff on a live system; `member` is everyone. A
boolean cannot tell them apart, and the boolean this replaces read
`role === 'admin'`, which **exempted `superadmin`** — the strongest role
skipping the strictest check. `BROTEA_REQUIRE_MFA_FOR_ADMIN=true` is still
honoured and still means `admin`, so an instance carrying it does not quietly
stop enforcing.

**Enrol before you oblige.** The screen is `/auth/security` (auth@>=1.6.0),
linked from `AuthStatus`; it enrols a TOTP factor, shows the QR and the secret,
and removes one. Setting the level before the people it names have enrolled
locks them out of every app that instance serves, and it is not something they
can undo themselves.

Note the order this brick had to be built in. `AuthGate` gained the code step
**before** the enrolment screen existed, because the bridge refuses an `aal1`
session from an identity with a verified factor: shipping enrolment on its own
would have made the first person to use it the first person locked out.

**Both stacks, and that is not symmetry for its own sake.** The identity is
fleet-wide, so enrolling in an astro app is enough to be refused by a react one:
`signInWithPassword` throws `MfaRequiredError` and a gate that does not know the
type shows it as a credential error. The react gate has the same code step, and
`/auth/security` is registered as a route (`authSecurity`) rather than added to
the existing `auth` export — the registry wire inserts one line per symbol, so a
widened `import { auth, … }` would land BESIDE the line an installed app already
has and bind `auth` twice.

`scripts/auth-e2e.mjs` enrols a real TOTP factor and tries the bypass on every
run, so this cannot quietly regress.

## When the identity plane is down

Identities live at Supabase, so if Supabase is down, suspended or
misconfigured, **nobody signs into anything** — the PocketBase records exist but
carry random passwords no human has ever seen. A plan B that has never been
written down is not a plan B.

```sh
node scripts/auth-breakglass.mjs <slug> --email ada@brotea.dev   # open the door
node scripts/auth-breakglass.mjs <slug> --email ada@brotea.dev --revoke
node scripts/auth-breakglass.mjs <slug> --list                   # who has one open
```

It sets a fresh random password on an **existing** record, verifies the sign-in
works before printing the credential (an emergency password discovered to be
broken *during* the emergency is worse than none), and prints it once.

The gate reveals its emergency form **only** when the bridge answers 503 — a
permanent second entrance would be a permanent second attack surface — and that
form talks to PocketBase directly, never to Supabase.

Two things it deliberately cannot do:

- **Grant a role.** The record keeps the role it had, and `authRule` still
  applies. An outage is not a reason to become an administrator.
- **Bootstrap a new operator.** The PocketBase record is born on that person's
  first normal sign-in. Nobody who has never entered can be let in while the
  identity plane is down, and pretending otherwise would be the more dangerous
  design.

Verified end to end on the canary: emergency sign-in returns 200 with the role
intact and its token reads protected data, and after `--revoke` the same
password is refused with 400.

## Migrating an app that already had accounts

The first SSO sign-in of an operator whose local account predates the brick
**adopts** that account: the bridge matches by e-mail, writes `supabase_id` onto
it and hands back a session for the same record. Without this, PocketBase's
unique index on email rejects the new row and every migrated operator's first
login dies with a 409 — a migration that breaks exactly once, for everyone, at
the worst moment.

Only **unclaimed** records are adoptable (`supabase_id = ''`). One already tied
to another identity is never handed over, however matching the address looks:
otherwise anyone able to register that address upstream would inherit somebody
else's account. Both directions are assertions in `auth-e2e.mjs`.

## Administering access from a screen

`feature-templates/admin-users` installs a page at `/admin/users` that lists
identities, grants and revokes per app, and invites. It requires the `auth`
brick and a **superadmin** session.

The routes are the **`admin-users` brick's** server half, not this one's, and
that placement is the whole access decision. An app that installs the screen
gets the routes; an app that does not gets neither; and the record of which is
which is a line in a lockfile rather than a flag somebody remembered to pass.
They used to live here and be enabled with `auth-provision.mjs --admin`, which
meant `pb-hooks.mjs` believed every app with `auth` should be running them —
including a client's storefront that has no panel and no business holding the
key.

```sh
node cli/brotea.mjs add admin-users --app projects/<slug>   # screen + routes
node scripts/pb-hooks.mjs <slug>                            # onto the instance
```

Those routes put Supabase's **service key** on that PocketBase. That key can
make anyone an administrator of every app in the fleet, which is exactly why the
panel cannot hold it: the browser talks to PocketBase, PocketBase talks to
Supabase. Give it to one app, not to every app that happens to want a user list.

`auth-provision.mjs --admin` still exists for an instance with **no lockfile** —
a canary, or a PocketBase whose app lives elsewhere — where nothing can decide
on its behalf.

Roles: `superadmin > admin > member`, closed and ordered.

- `superadmin` is **fleet-wide or nothing** — it is the right to hand out
  access, and access is handed out across apps. A per-app "superadmin" would be
  a second, weaker kind nobody would keep straight, so the bridge resolves it to
  no access at all.
- Every grant and revoke writes to a local `admin_audit` collection, readable
  only by a superuser: it names people.
- Revoking everything from the panel clears the grant **upstream**; the local
  projection in every other app survives until that person signs in there again.
  The panel says so instead of implying they are out —
  `scripts/auth-grant.mjs <email> --revoke-all` is what sweeps the fleet.

## Known edges

- Two Brotea identities with the same e-mail address collide on PocketBase's
  unique index; the bridge answers `409` instead of a 500 that reads like an
  outage.
- `503` from the bridge means the identity provider is unreachable — the gate
  says so instead of blaming the password.
- Password sign-in against PocketBase (`pb.login`) still works and is the
  break-glass path when Supabase is down; `authRule` still applies, so the
  account needs a role.
