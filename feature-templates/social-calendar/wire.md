# social-calendar — wiring notes

F0 of the social publishing factory (`docs/social-factory-buildout.md`): the
editorial half of the product on today's stacks, with **no platform APIs**. A
brand plans a week, writes one variant per network, attaches media, and moves an
approval state. Nothing here talks to YouTube, Meta, TikTok or LinkedIn.

## ⚠ Prerequisite: the app must NOT already have a `pb/schema.json`

The composer copies the brick's `shared/` tree over the app with `cpSync(...,
{recursive: true})`, and `cpSync` **overwrites**. This brick ships
`shared/pb/schema.json`, so installing it into an app that already has its own
`pb/schema.json` (an inmobiliaria-style app) would silently destroy that app's
data model.

- Fresh app: `brotea new <slug> --stack astro --features social-calendar` — safe,
  `db` is pulled in first by `requires`.
- App that already has a schema: **do not run `brotea add social-calendar`.**
  Merge the four collections of this brick's schema into the app's existing
  `pb/schema.json` by hand (the file is additive by design), then copy the
  `astro/` tree in. That merge is a manual, reviewed step — there is no
  automatic merge and the gate does not attempt one.

## What it installs

| Path | What |
|---|---|
| `pb/schema.json` | the §4.1 data model: `brands`, `assets`, `posts`, `variants` |
| `src/lib/social.ts` | the closed enumerations + all PocketBase access, dependency-free |
| `src/components/social/SocialCopy.astro` | the copy island (see *Copy* below) |
| `src/components/social/SocialAuth.astro` | operator sign-in; owns the global `.is-hidden` rule |
| `src/components/social/CalendarBoard.astro` | the week planner |
| `src/components/social/VariantComposer.astro` | post form + one editor per network |
| `src/components/social/AssetLibrary.astro` | upload / list / delete assets |
| `src/pages/[...lang]/social/{calendar,composer,assets}.astro` | the three pages |
| `src/locales/{en,es}.json` | ~90 `social.*` keys, merged by the composer |

Three nav links are inserted after the `<!-- brotea:nav -->` anchor of
`src/components/Nav.astro`. `insertAfterAnchor` fails **soft** — if the anchor
is missing it only logs `! anchor … not found`, so after installing, check that
the three `social.nav.*` links are really in `Nav.astro`.

## Requires `db`

`requires: ["db"]` pulls the PocketBase brick in first (topological DAG), which
is what provides `src/lib/pb.ts` and the `PUBLIC_PB_URL` build arg. All data
access goes through that client; this brick adds no dependency of its own.

## No `services[]` — on purpose

The plan's §4.3 sketches a `social-gateway` service entry with
`PUBLIC_SOCIAL_API` / `PUBLIC_SOCIAL_WORKSPACE`. **F0 ships none of it.** The
gateway does not exist until F4, so `scripts/provision-services.mjs` could not
provision the resource and every scaffold would break on a service it cannot
resolve. Adding the entry is F4's job, as a versioned template migration (C2),
together with the `<meta name="social-api">` wire insert. The F0 gate asserts
the absence of `services[]` for exactly this reason — that assertion is the
F0/F4 boundary, not an oversight.

## Astro only

The manifest declares `stacks: ["astro"]`. `installFeature` would happily
"install" a brick that declares a stack it has no files for, so react is left
out until a react implementation actually exists.

## Applying the schema

From the factory root, once the app's PocketBase is provisioned:

```
node scripts/pb-schema.mjs <slug> projects/<slug>/pb/schema.json
```

It is idempotent (run it twice; the second run only reports `= … updated`).
Notes that are load-bearing:

- Collection order is significant: relation targets resolve **by name** against
  what already exists or was created earlier in the same run
  (`brands` → `assets` → `posts` → `variants`). `users` is declared by the `db`
  brick and the composer sorts it first, so `posts.approved_by` resolves on pass
  one. This brick used to declare it, which was wrong in the way that matters:
  an app has a users table the moment it has a database, not the moment it gets
  a calendar.
- Every `select` carries its `values`; a select without values accepts nothing.
- Every `relation` carries `maxSelect: 1`; without it the field is multi-value.
- `created` / `updated` are declared explicitly as `autodate`. PocketBase ≥ 0.23
  does not create them, and the asset library sorts by `-created`.
- The five rules are declared explicitly (`@request.auth.id != ""`).
  `pb-schema.mjs` sends all five on every PATCH and nulls the ones it is not
  given, which would lock the app's own UI out of its data.

Access control in F0 is "any authenticated user sees everything", which is what
the plan's decision 2 (one deployed app per client) buys. Per-brand roles are
not F0 scope.

## The model, in one paragraph

`posts` is the editorial idea and its roll-up status. `variants` is the truth:
one row per network, its own body, its own media, its own state. `handoff` is a
terminal state by design — LinkedIn's API Terms forbid automated posting
(decision 1) and it is also TikTok's honest pre-audit path — so the fan-out
button creates LinkedIn's row directly in `handoff` and every other network's in
`draft`. `gateway_job_id`, `network_url`, `telegram_message_id` and `last_error`
are written by F1 (the Telegram publish loop) and F4 (the gateway); F0 only
displays them.

## Copy and colour

- Runtime strings never appear as literals in a client script. `SocialCopy.astro`
  resolves every key in `RUNTIME_KEYS` with `t(locale, …)` server-side and emits
  them as a JSON island; the browser reads them back with `copy()` from
  `src/lib/social.ts`. Adding a runtime string = adding the key to both
  dictionaries **and** to `RUNTIME_KEYS`.
- Styling uses only the closed theme-token vocabulary
  (`docs/theme-contract.md`), so there are no per-network brand colours:
  networks are told apart by their label and states carry the semantics
  (`ok` published, `warn` handoff, `danger` failed, `muted` draft/skipped,
  `accent` scheduled/queued).
- Rows rendered from PocketBase at runtime are matched with `:global(...)`; an
  Astro scoped selector never matches a node built by `document.createElement`.
- Visibility is one class, `.is-hidden`, declared `:global` once in
  `SocialAuth.astro`. The `hidden` attribute is not used: it loses to any author
  `display` rule.

## Verifying an installation

`node scripts/social-gates/f0.mjs --slug <slug>` runs the F0 gate catalog
(compose + build, idempotent schema, variant fan-out, locales, deployed ==
merged). `--only 1,4 --skip-build` is the cheap subset that needs no PocketBase.

## Registration

When applying to a project, insert the `features` row with
`source='template', template_name='social-calendar'` and drive it through the
standard lifecycle.
