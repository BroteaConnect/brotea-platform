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
