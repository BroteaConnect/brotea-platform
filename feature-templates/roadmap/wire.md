# roadmap — wiring notes

Read-only public roadmap page backed by the central platform DB. Data flows
`roadmap_items` (platform Postgres) → `GET https://api.brotea.dev/roadmap?project=<slug>`
→ this page. Item status derives from the linked feature's lifecycle at read
time, so nothing here ever needs syncing.

## Placeholders (installer's job)

The CLI copies files verbatim — after `brotea add roadmap`, replace in the
installed files (same convention as the stack-template placeholders):

- `__PROJECT_SLUG__` → the project's `projects.slug`
- `__PROJECT_NAME__` → the project's display name (astro page only)

## Per stack

- **react**: wired automatically into `src/features/registry.tsx` via anchors.
- **astro (composable)**: page drops into `src/pages/roadmap.astro`; nav link
  inserted via the `<!-- brotea:nav -->` anchor.
- **projects that predate the composer** (no anchors, no React, no Layout —
  `bookddy-gestior-foro-libros` and `document-manager` are the two left, and
  neither has a lockfile): the
  astro page is deliberately self-contained (own markup, vanilla JS fetch,
  inline styles) so it works there too. Copy
  `astro/src/pages/roadmap.astro` into the project, replace the placeholders,
  and add a link to `/roadmap` from the landing page by hand. The nav-anchor
  wire step will log "wire target missing" and skip — that is expected.

## 1.1.1 — the page passes its own gate (2026-11-25)

1.1.0 did not. On a freshly composed app `astro check` refused the page's
script five times under the template's `strict` tsconfig: `render(items)` had
no type, the two messages and the address were read from `data-*` attributes
as if they could not be missing, and the notice of an empty column was appended
to a list nothing had looked for. The page worked; only the check failed, and
nobody saw it because no step of the platform CI built an app that carries this
brick. An app whose `tsconfig.json` is the gate's seed (`astro/tsconfigs/base`)
is not strict, and passed all along.

What changed is the script, and nothing a visitor sees on a page whose markup
is intact:

- an item has a type, the one `useRoadmap.ts` declares for the react half;
- each `data-*` attribute is read once, with what it means to be without it. A
  missing message is an empty one. A missing address is a load that failed: it
  used to become a request for `undefined` on the app's own domain, which
  failed in its place;
- a column whose list is gone is skipped. It used to throw, and the whole
  roadmap showed the error message while the endpoint answered fine.

The platform CI builds the brick on both of its stacks now ("A composed app
passes its own gate" and "A composed react app passes its own gate"), and each
of those steps refuses a catalog with a brick its canary does not carry.

Applying it to an app on 1.1.0 is `brick-sync` as usual: the page is the
brick's, and an app whose copy differs from what 1.1.0 shipped keeps it and is
reported, never overwritten.

## Data

Seed/curate items directly in the platform DB:

```sql
insert into roadmap_items (project_id, title, description, status, sort_order, feature_id)
values (<id>, 'Public wording', 'Optional detail', 'planned', 10, null);
```

Link `feature_id` when an item corresponds to a real feature — its public
status then tracks the feature automatically (`implementing`/`in_review` →
in progress, `deployed` → shipped, `rejected` → hidden). `is_public=false`
hides an item without deleting it.

## Registration

When applying to a project, insert the `features` row with
`source='template', template_name='roadmap'` and drive it through the
standard lifecycle.
