# Template factory

Turns "pick a stack + a set of features" into a working app. The **factory
composes**; it does not compile cross-platform. Everything below the API
contract is written once; only the presentation layer varies per stack.

## Pieces

| Piece | Location | Role |
|-------|----------|------|
| CLI composer | `cli/brotea.mjs` | deterministic assembly (copy, wire, DAG, `brotea.json`) |
| Stack bases | `templates/<stack>/` | app skeletons with wiring **anchors** |
| Feature templates | `feature-templates/<name>/` | vertical slices + manifest |
| Theme catalog | `themes/<name>/theme.json` | design tokens as data (`docs/theme-contract.md`) |
| Locale catalog | `i18n/locales.json` + `i18n/runtime/` | copy as data, every app bilingual from birth (`docs/i18n-contract.md`) |
| App record | `<app>/brotea.json` | stack + installed feature versions + theme + i18n (source of truth) |

Stacks so far: **react** (Vite SPA, app-like), **astro** (content/SEO, renders
React features as `client:load` islands) and **astro-ssr** (the same, rendered
per request, for sessions and API routes). A landing is `astro` plus the
`landing` brick — `landing-astro` was deleted on 2026-08-15 once its last
project left it.

> **Removed 2026-08-14.** `web-next` and `api-fastapi` were deleted. Zero
> projects had ever been scaffolded from either; neither shipped a Dockerfile,
> `web-next` had no locales and no build stamp, and the composer mapped both to
> the Astro stack — so `brotea new --stack web-next` would have injected Astro's
> i18n runtime into a Next app. A template nobody instantiates is a promise
> nobody has tested. When a project genuinely needs a server, the answer in the
> proposals is `templates/astro-ssr`, built from the stack the fleet already
> runs.

## Design principles

1. **CLI does the mechanical; the agent does the judgment.** Copying and
   wiring are deterministic → out of the LLM. The agent chooses features and
   customizes.
2. **One React UI, two consumers.** A feature's React component is shared
   verbatim; the react stack mounts it as a route, astro mounts it as an
   island. No UI duplication between the two.
3. **The engine never grows.** Adding a stack or feature is *data* (a new
   `templates/` dir with anchors, or a new `feature-templates/` manifest), not
   new CLI code.
4. **Idempotent, anchor-based wiring.** Re-installs are no-ops; `requires` is a
   topological DAG.
5. **Copy the glue, depend on the hardened core.** Security-critical engines
   (auth crypto, payment SDK) stay as pinned libraries; only schema/routes/UI/
   wiring are copied.

## How a feature installs

`brotea add <feature> --app <path>`:

1. resolve `requires` (install deps first)
2. copy `shared/**` + `<stack>/**` into the app
3. apply `wire[<stack>]` inserts at the base anchors
4. merge `env` into `.env.example`; wire `build: true` keys into the
   Dockerfile at the `# brotea:build-args` anchor (ARG/ENV pair)
5. merge the brick's own copy (`feature-templates/<name>/i18n/<code>.json`)
   into the app's dictionaries, for the languages the app ships
6. stamp `{ version, services }` into `brotea.json` (schema 2 lockfile)

Since composer 0.2.0 a manifest may also declare `services` — platform
services (Umami, GlitchTip, Listmonk…) the deploy skill provisions per
app. Full spec: `feature-service-contract.md`.

Since composer 0.3.0 every app is **themed**: `brotea new … --theme
midnight` (default `brotea`) generates `src/styles/theme.css` from the
token set in `themes/<name>/theme.json`, and `brotea theme <name> --app …`
switches an existing app. Templates style only against the semantic token
vocabulary, so any theme fits any stack; the applied theme+version is
recorded in `brotea.json`. Adding a theme = adding a JSON folder. Full
spec: `theme-contract.md`. Verified 2026-07-29: astro scaffolded with
midnight and switched to terracota with one command, react built with the
default — all green with the tokens in the shipped bundle.

Since composer 0.5.0 every app is **multilingual from birth**: the fleet
minimum (`en` + `es`, `i18n/locales.json`) is scaffolded with the app, one
dictionary per language in `src/locales/`, compiled into the bundle — the
default language at `/`, the others at `/<code>/`, one page file per route
(`src/pages/[...lang]/…`). `brotea i18n add <code>` ships another language
(RTL included: `dir` is catalog data), `promote` makes it CI-required, `check`
reports progress, `sync` re-copies the runtime fleet-wide. Bricks bring their
own copy. Full spec: `i18n-contract.md`. Verified 2026-07-31 (below).

Since composer 0.6.0 the **template carries a version**, and it was the last
surface of the chassis that did not. The theme, the i18n runtime, the composer
and every brick were each versioned and refusable; a brick could not say which
template it needs, so a wire into an anchor that arrived later landed nowhere or
failed hard blaming the brick. `templates/<stack>/stack.json` declares
`version`, `brotea new` records `"template": { "name", "version" }`, and a brick
declares `"template": ">=1.1.0"`.

One asymmetry worth knowing: `template` is written **only at scaffold time**.
Every other lockfile field is re-stamped by `theme`, `i18n sync`, `quality sync`
and `add` — which is what makes `composer_behind` migratable by `fleet-sync`.
This one is not, on purpose: re-stamping it would assert that an app came from
today's template, and that is precisely the claim nobody can check. An app
scaffolded before 2026-08-26 therefore records no template version and is
REFUSED by any brick that requires one, with a message saying to write the
version it really has or re-scaffold. Full behaviour: `templates/README.md`.

## Verified

`analytics` (2026-07-28) is the first **service-backed** feature through the
full C1 contract: `brotea new … --features analytics` wires the snippet +
Dockerfile ARGs; `scripts/umami-provision.mjs` created the Umami website for
rafael-news; Coolify build args carried the id; PR #3 merged on green CI,
deployed, and a test pageview was ingested and read back from the stats API.


Both `brotea new demo --stack react --features newsletter` and the `astro`
equivalent scaffold and **build green** (`npm run build`) out of the box — the
Astro build ships the newsletter form as its own island chunk and pre-renders
`/newsletter`. Green build = ready for the autonomous CI → auto-merge → deploy
pipeline.

**i18n, verified 2026-07-31** on canaries of the three stacks (with
`newsletter` + `roadmap` installed, `npm test` and `tsc --noEmit` green):

- `landing-astro` built `/index.html` (es) + `/en/index.html`, each with the
  right `<html lang dir>`, hreflang alternates and its own copy — including the
  client script's runtime messages, which travel as `data-*` attributes because
  one bundle serves every language.
- `astro` + both bricks built 6 pages (es/en × home, newsletter, roadmap) from
  3 page files; the nav links resolved through `localePath`, so a visitor on
  `/en/` stays in English.
- `brotea i18n add ar` produced `/ar/` with `dir="rtl"` on the next build, CI
  still green (Arabic is shipped, not required) and every string falling back to
  the default language. `promote ar` correctly refused while untranslated.
- The gate bites: emptying one required string turned `npm test` red naming the
  file and the key. Plurals verified end to end (1 → "1 propiedad disponible",
  5 → "5 propiedades disponibles", English equivalents, Spanish fallback in
  `/ar/`).
- One real bug this caught: `??` treats `""` as a value, so a language being
  translated rendered **blank** strings instead of falling back. `t()` now
  counts empty as missing.

## Data-backed features

`roadmap` (2026-07-27) is the first feature backed by the central platform DB
instead of a per-app backend: a `roadmap_items` table (see `schema.sql`) is
served read-only by `requirements-api` at
`GET https://api.brotea.dev/roadmap?project=<slug>`, and the feature slice is
pure frontend. Item status derives from the linked `features` row at read
time, so the public roadmap never drifts from the real lifecycle. Its astro
variant is deliberately anchor-free and React-free so it can also be applied
to the projects that predate the composer (details in
`feature-templates/roadmap/wire.md`).

## Roadmap

- `_core` seams (config, db, events, auth-iface) — arrive with the first
  backend feature.
- Backend features (`auth`, `payment`, `reviews`) paired with a server stack,
  clients generated from an OpenAPI contract.
- React Native target (shared `logic/` + `ui.native`), with its own Expo/EAS
  release pipeline (not Coolify).
*(Reporting installed feature versions across apps and opening the update PRs
was on this roadmap as `brotea audit`. It shipped instead as two scripts —
`measure-fleet.mjs` reports, `fleet-sync.mjs` opens the PRs — and the command
was never written. Nothing should cite it.)*
