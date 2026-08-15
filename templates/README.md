# templates

The base an app is scaffolded from. Everything specific to one project belongs
in `projects/<slug>/`, never here, and a generated project never lands in this
directory.

Each stack describes itself in `stack.json`, and the composer reads two fields
from it:

| stack | family | render | what it is |
|---|---|---|---|
| `astro` | astro | static | Astro built to a bundle, served by nginx. The default. |
| `astro-ssr` | astro | server | Astro rendered per request (node adapter): sessions, API routes, drafts. |
| `react` | react | static | React SPA, static bundle. |

There was a fourth, `landing-astro`, whose only difference from `astro` was
that it shipped a landing page. It is gone: a landing is `--stack astro
--features landing`, and standing apart cost a second copy of every theme, i18n
and quality migration.

**family** decides which bricks fit and which i18n runtime is copied in. A brick
that lists the family (`"stacks": ["astro"]`) works on every stack in it; a
brick that lists one stack by name works only there. That asymmetry is the
point: an SSR-only brick can say so, and the bricks that do not care keep
working without being edited one by one.

**render** decides what can be installed at all. A brick that ships request
handlers declares `"render": "server"` in its `feature.json` and is refused on a
static stack — instead of installing happily and shipping a route that will
never execute.

## Choosing between `astro` and `astro-ssr`

Static unless the app needs a server. A bundle behind nginx has no runtime to
keep alive, no process to restart and no port to route.

Take the server stack when the app has to read a session cookie, run an API
route, show something that differs per visitor, or serve a draft that must
never be baked into a CDN.

Two things the SSR template already knows, both measured on the first server
app in the fleet rather than assumed:

- **`checkOrigin` cannot be used behind this adapter.** Astro compares the
  browser's `Origin` against `url.origin`, which inside the container is
  `http://localhost` — they never match, and every form post is a 403. The
  template turns it off and ships double-submit CSRF in `src/lib/csrf.ts` and
  the middleware instead, with tests.
- **The adapter listens on localhost unless told otherwise**, which in a
  container means nobody can reach it. `HOST=0.0.0.0` is set in the Dockerfile,
  and the deploy converges the Coolify app onto port 4321 with its Traefik
  labels, because Coolify does not sync them by itself (that cost three minutes
  of downtime on 2026-08-06).

## The trap that made `localeOf` exist

`getStaticPaths` is **ignored** when `output: 'server'`. A page that reads its
language from `Astro.props.locale` is correct on a static stack and silently
monolingual on a server one: `/en/` renders Spanish, the build is green, and
the only sign is a warning in the log. Pages call `localeOf(Astro)`, which
reads the props when there are props and the URL when there are not, and
`unknownLocale(Astro)` answers 404 for a language the app does not ship.
