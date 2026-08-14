# landing — wiring notes

The public face of a project: a hero and the requirements form whose
submissions reach `api.brotea.dev/requirements` and become rows the factory
acts on.

This used to be a whole stack (`templates/landing-astro`), which is why seven
projects were scaffolded outside the composer and two of them have no lockfile
at all. Every theme, i18n or quality migration pays that tax again. As a brick
it composes with everything else instead of standing apart.

## What `brotea add landing` does

- **astro/** → `src/pages/[...lang]/index.astro`, replacing the stack's
  placeholder home page. This brick owns the home page; that is the point of
  installing it.
- **i18n/** → 11 `hero.*` and `form.*` keys merged into every locale of the app.
- **env** → `PUBLIC_REQUIREMENTS_ENDPOINT`, wired as a build arg with the real
  endpoint as its default, so a form works even when nobody sets anything.
- **wire** → a `RUN grep` in the Dockerfile, below the `brotea:post-build`
  anchor.

## Why the build greps its own output

On 2026-07-29 a landing shipped with no endpoint in its HTML. The build was
green, the page looked right, and the form was dead for days — submissions went
nowhere and nobody knew until somebody asked why the leads had stopped.

So the artifact proves itself: if `dist/index.html` does not contain a real
`data-endpoint`, the image does not build. A warning would have been ignored the
same way the first one was.

The page also carries the endpoint as a compiled default, so the two protections
are independent: the default makes the form work, and the grep makes a broken
build impossible to ship.

## Composing

`brotea new <slug> --stack astro --features landing` is now the way to make a
landing. It gets what a landing never had: the layout, the nav, the theme
tokens, the quality gate and the lockfile — and it can take `newsletter`,
`roadmap` or `db` later without being rebuilt.

## The sections are the copy (1.1.0)

The page renders what there are words for, and nothing else:

| section | appears when | keys |
|---|---|---|
| hero title | always | `hero.title`, or the project name if absent |
| hero sub / CTA button | the key exists | `hero.sub`, `hero.cta` |
| features | `features.1.title` exists | `features.title`, `features.<n>.title`, `features.<n>.body` |
| how it works | `how.step1` exists | `how.title`, `how.step<n>` |
| FAQ | `faq.1.q` exists | `faq.title`, `faq.<n>.q`, `faq.<n>.a` |
| call to action | `cta.title` exists | `cta.title`, `cta.sub` |
| the form | always | `form.*` |

A numbered series is counted until the first gap, so `features.1` and
`features.3` render one card and make the hole visible instead of hiding it.

Presence is judged in the **default locale**: a page that is structurally
different per language is a page nobody can review. The i18n gate already
requires every key in both languages, so the two rules agree.

That is what makes one brick enough for a one-screen launch page and for a full
product landing — the difference between them is `src/locales/*.json`, which is
data the copy editor already owns and no deploy has to think about.
