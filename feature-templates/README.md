# feature-templates

Pluggable feature slices installed by the template factory
(`node cli/brotea.mjs add <feature> --app <path>`).

## Anatomy

```
feature-templates/<name>/
  feature.json     manifest (requires, stacks, env, wire)
  shared/          files copied for every stack (React component + logic)
  <stack>/         files copied only for that stack (react/ , astro/ …)
  pb/schema.json   collections this brick owns — MERGED into the app's model,
                   never copied over it
  pb/hooks/*.js    server behaviour: PocketBase hooks, installed on the app's
                   instance by scripts/pb-hooks.mjs with a hash per file
  wire.md          human/agent notes
```

A brick's `pb/schema.json` is merged into the app's, collection by collection,
and the app's lockfile records which brick owns which collection. Two bricks
each owning their own collections is normal; two bricks declaring the same
collection name is refused, because only one of them can define its fields and
rules. `scripts/provision-services.mjs` applies the merged model at deploy —
before that, a model change was not migratable at all.

Fields have a vocabulary. A brick writes intent and `scripts/lib/fields.mjs`
expands it into PocketBase's shape, remembering four details that have each
cost a debugging session: PocketBase >= 0.23 creates no `created`/`updated`, a
`select` without `values` accepts nothing, a `relation` without `maxSelect: 1`
is quietly multi-value, and a relation names its target by name.

```jsonc
{ "name": "network", "select": ["youtube", "tiktok"] }
{ "name": "post", "relation": "posts" }
{ "name": "title", "text": 120, "required": true }
```

Long-hand PocketBase fields still pass through untouched — the vocabulary is a
shortcut for the common case, never a wall in front of the real thing.

The app's `src/lib/model.ts` is then **generated** from the merged schema, so
the types the UI reads come from the shapes the database enforces. It generates
types and nothing else: a generated table is the thing every low-code tool
regrets, and the fleet's list screens are genuinely different from one another.
What they share is the shape of the data.

A brick may also ship **behaviour**. Anything in `pb/hooks/*.js` is installed on
the app's PocketBase at deploy, and the instance keeps a manifest naming the
brick, its version and a hash per file. `node scripts/pb-hooks.mjs <slug>
--check` hashes what is actually running and compares it to the catalog, so
"which code is answering requests" stops being a question nobody can answer.
`<slug>` may name the project or the instance — they are the same string until
an app uses `service_slugs`, and treating them as one hid a real drift for
twelve days. `--all --check` sweeps the fleet and runs nightly as
`jobs/hook-audit.mjs`.

The version in that manifest is the **catalog's**, not the app's lockfile entry.
Installing copies today's files, so labelling them with the recorded brick
version writes a manifest that lies — and a stale hook that reads as a migration
backlog is one nobody treats as the live exposure it is.

Two things to know before writing one. A PocketBase route handler runs in an
isolated VM: it cannot see the top level of its own file, and it cannot see
closure variables either — everything it needs must be `require()`d inside the
handler or come from its parameter. And a hook that needs a secret is the reason
this capability exists: the key stays on the server, and the browser talks to
the hook.

`_`-prefixed dirs would be shared primitives rather than standalone features.
None exists today — the convention is reserved, not in use, and `_core` is a
roadmap item in `docs/template-factory.md`, not a directory. Bricks share code
through `requires` instead: `admin-users` pulls in `list`, and the composer
lands both.

## Manifest fields

| field | meaning |
|-------|---------|
| `requires` | features installed first (topological DAG), by directory name and optionally a version range |
| `stacks` | which stacks this brick supports — a FAMILY name (`astro`) covers every stack in it, a stack name covers only that one |
| `render` | `"server"` if the brick ships request handlers; it is then refused on a static stack instead of shipping a route that never runs |
| `template` | the minimum template version this brick needs, e.g. `">=1.1.0"` — for the anchors it wires into and the runtime files it expects. An app scaffolded from an older one is refused rather than half-installed |
| `dependencies` | the npm packages the brick's installed files import, `{ "<package>": "^x.y.z" }`, merged into the app's `package.json` (a package the app already carries is left at the app's range). The composer does not run npm; it says `npm install` is next, and `npm ci` in the Dockerfile refuses a stale lock. Added 2026-09-11 for `ui` (Radix): the "pinned engine" the rules below always allowed, now with a field that carries it |
| `env` | keys appended to the app's `.env.example` |
| `services` | platform services the deploy skill provisions per app |
| `wire` | per-stack idempotent inserts at base anchors — including nav links |
| `stage` | maturity of the brick's leaf in the project chat: `bud`, `flower`, `fruit` or `ripe`. The factory sets it; a brick does not promote itself. Only with `chat` |
| `chat` | the leaf the brick offers to the project chat: what kind it is, who paints it, when the chat acts or asks, and the sentences somebody would type to it. Validated by `scripts/lib/chat-block.mjs` and written into the app's lockfile, which is the only place the chat reads leaves from. The whole block is in `docs/chat-contract.md`. Added 2026-11-12 with the `chat` brick |

This table is the whole set. The composer **refuses** a manifest carrying any
other field, because ignoring one is how two dead fields survived: every brick
declared a `provides` nothing had ever read, and three declared a `nav` that
duplicated links `wire` was already inserting. A dead field reads as a contract
and is not one — `db` declared `provides: ["db", "auth"]`, so the day anyone
resolved requirements through it, `db` would have satisfied a requirement for
`auth`. Both were deleted on 2026-08-21. Navigation goes in `wire`.

## Bumping

Change a file a project installs — anything under `shared/`, a stack directory,
`i18n/` or `pb/` — and the version must move in the same commit. CI refuses the
pull request otherwise (`scripts/version-gate.mjs`).

This is not bureaucracy: `brick-sync` decides whether overwriting an app's file
is safe by comparing it to what the brick shipped **at the version the lockfile
records**. Two different files under one number make that comparison lie. #47
changed an installed page in six bricks and bumped none of them; two of those
files are why `f4-canary` cannot migrate today, and nobody found out for weeks
because the damage only becomes visible when the version moves for some other
reason.

`README.md`, `wire.md` and `tests/` are not installed and owe nothing.

`stage` and `chat` owe a bump too, although they live in `feature.json`: the
composer copies them into the app's lockfile, an app learns its leaves from
there, and the lockfile only moves when the brick is installed again at a new
version. Promoting a leaf, or changing its sentences, with no bump reaches no
app, so the gate refuses it like a changed file.

## A new brick joins a built canary

The platform CI type-checks and builds one composed app per family, and a brick
that is in neither is a brick nothing reads: `landing` 1.1.0 and `roadmap` 1.1.0
each failed `astro check` on every fresh app that way, with no step to say so.
So the pull request that adds a brick also adds it to the `--features` of the
step that builds a canary on a stack it installs on: "A composed app passes its
own gate" for astro, "A composed react app passes its own gate" for react. The
step refuses a canary that lacks one (`scripts/unbuilt-bricks.mjs`). A brick no
built stack can install, one that needs a server for instance, needs a leg of
its own, and a test says so (`scripts/README.md`, "Bricks no step builds").

## Rules

- A feature never imports another feature directly — only shared primitives
  (`@/core/*`, arriving with backend features) and the event bus.
- Tables/routes are namespaced by feature name to avoid collisions.
- Keep the security-critical engine as a pinned library dependency; copy only
  the glue (schema, routes, UI, wiring).

## Catalog

- **chat** `[astro]` — the project's chat, behind sign-in. Every installed
  brick that declares a `chat` block is a leaf of it, read from the lockfile at
  build time, and what a leaf shows is painted by the chat from a closed
  catalog. It ships one leaf of its own: the project's admin describes a
  feature and plants it, which leaves a receipt in `chat_receipts` and a row
  that `jobs/chat-intake.mjs` turns into a proposed feature of the project,
  telling its Telegram topic. `requires: auth`. Its `stage` is also what
  decides whether a planted request is built or only rehearsed, and whether
  a new project is born with it: `node cli/brotea.mjs defaults`. See its
  `wire.md` and `docs/chat-contract.md`.
- **auth** `[react, astro]` — sign in with a Brotea account (Supabase Auth) and
  become an authorized user of the app's PocketBase. `requires: db`; the client
  secret never reaches the bundle because the exchange happens inside
  PocketBase (`pb/hooks/brotea-auth.pb.js`, installed by
  `scripts/auth-provision.mjs`). See its `wire.md` — the gate is opt-in per
  screen and the collection rules are the real protection.
- **list** `[react, astro]` — search, sort and paging for any list screen:
  `src/lib/list.mjs` (plain JS + a `.d.mts`, so `node --test` can run it with no
  dependencies installed), `useList`/`useRemoteList` for React and a
  `Pager.astro` for the other stack. It renders **no rows** — a kanban, a photo
  grid and a table of identities are different screens; what they share is what
  happens between the records and the screenful, which is where the bugs are.
- **newsletter** `[react, astro]` — email capture form; self-contained frontend.
- **roadmap** `[react, astro]` — public roadmap page reading `roadmap_items`
  via `GET api.brotea.dev/roadmap?project=<slug>`; the astro variant is
  anchor-free and vanilla so it also drops into projects that predate the
  composer
  (see its `wire.md` for the placeholder step).
- **ui** `[react]` — the interactive primitives an admin panel hand-rolls
  wrong the first time: `Dialog`, `Sheet`, `Select`, `Menu`, `Popover`, `Tabs`,
  `Tooltip`, toasts (`UiProvider` + `useToast`). Behaviour from Radix
  Primitives (its one `dependencies` entry), appearance from the theme tokens
  only, one anatomy per component. What shadcn gives a Tailwind app, without
  Tailwind — the decision and the rules are in its `wire.md`.
