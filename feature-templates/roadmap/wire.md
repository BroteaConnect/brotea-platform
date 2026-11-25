# roadmap — wiring notes

Read-only public roadmap page backed by the central platform DB. Data flows
`roadmap_items` (platform Postgres) → `GET https://api.brotea.dev/roadmap?project=<slug>`
→ this page. Item status derives from the linked feature's lifecycle at read
time, so nothing here ever needs syncing.

## Placeholders

The files carry two identity markers, and the composer writes the project over
them when it installs the brick (`brotea new`, `brotea add`, and `brotea quality
sync` for an app scaffolded before it did), from the `project` block of the
app's lockfile:

- `__PROJECT_SLUG__` → the project's `projects.slug`
- `__PROJECT_NAME__` → the project's display name (astro page only)

Only a project that takes the files by hand has to replace them itself.

## Per stack

- **react**: wired automatically into `src/features/registry.tsx` via anchors.
- **astro (composable)**: page drops into `src/pages/[...lang]/roadmap.astro`;
  nav link inserted via the `<!-- brotea:nav -->` anchor.
- **projects that predate the composer** (no anchors, no React, no Layout —
  `bookddy-gestior-foro-libros` and `document-manager` are the two left, and
  neither has a lockfile): the
  astro page is deliberately self-contained (own markup, vanilla JS fetch,
  inline styles) so it works there too. Copy
  `astro/src/pages/[...lang]/roadmap.astro` into the project, replace the
  placeholders, and add a link to `/roadmap` from the landing page by hand. The
  nav-anchor wire step will log "wire target missing" and skip — that is expected.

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

- an item has a type: the three fields the page reads, typed as the react half
  types them in `useRoadmap.ts`;
- each `data-*` attribute is read once, with what it means to be without it. A
  missing message is an empty one. A missing address is a load that failed: it
  used to become a request for `undefined` on the app's own domain, which
  failed in its place;
- a column whose list is gone is skipped: its items are not shown and it gets
  no notice, and the other columns fill. It used to throw, and the whole
  roadmap showed the error message while the endpoint answered fine;
- the comment at the top of the page no longer says that replacing the two
  markers is the installer's job. The composer has done it for months.

The platform CI builds the brick on a static astro app and on a react app now
("A composed app passes its own gate" and "A composed react app passes its own
gate"). Each of those steps refuses a canary that lacks a brick its stack
installs, and a test refuses a catalog with a brick that no built stack can
install (`scripts/unbuilt-bricks.mjs`).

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
