# feature-templates

Pluggable feature slices installed by the template factory
(`node cli/brotea.mjs add <feature> --app <path>`).

## Anatomy

```
feature-templates/<name>/
  feature.json     manifest (requires/provides, stacks, env, nav, wire)
  shared/          files copied for every stack (React component + logic)
  <stack>/         files copied only for that stack (react/ , astro/ …)
  wire.md          human/agent notes
```

`_`-prefixed dirs (e.g. `_core`) are shared primitives, not standalone features.

## Manifest fields

| field | meaning |
|-------|---------|
| `requires` | features installed first (topological DAG) |
| `provides` | capabilities other features can depend on |
| `stacks` | which stack bases this feature supports |
| `env` | keys appended to the app's `.env.example` |
| `nav` | navigation entries |
| `wire` | per-stack idempotent inserts at base anchors |

## Rules

- A feature never imports another feature directly — only shared primitives
  (`@/core/*`, arriving with backend features) and the event bus.
- Tables/routes are namespaced by feature name to avoid collisions.
- Keep the security-critical engine as a pinned library dependency; copy only
  the glue (schema, routes, UI, wiring).

## Catalog

- **auth** `[react, astro]` — sign in with a Brotea account (Supabase Auth) and
  become an authorized user of the app's PocketBase. `requires: db`; the client
  secret never reaches the bundle because the exchange happens inside
  PocketBase (`pb/hooks/brotea-auth.pb.js`, installed by
  `scripts/auth-provision.mjs`). See its `wire.md` — the gate is opt-in per
  screen and the collection rules are the real protection.
- **newsletter** `[react, astro]` — email capture form; self-contained frontend.
- **roadmap** `[react, astro]` — public roadmap page reading `roadmap_items`
  via `GET api.brotea.dev/roadmap?project=<slug>`; the astro variant is
  anchor-free and vanilla so it also drops into legacy landing-astro projects
  (see its `wire.md` for the placeholder step).
