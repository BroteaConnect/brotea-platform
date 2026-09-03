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
| the ask | always | `cta.title`, `cta.sub` when they exist, else `form.title`, `form.subtitle`; the form, `form.*` |
| hero picture | `src/assets/hero.{webp,avif,png,jpg}` exists in the app | `hero.image_alt` |

A numbered series is counted until the first gap, so `features.1` and
`features.3` render one card and make the hole visible instead of hiding it.

Presence is judged in the **default locale**: a page that is structurally
different per language is a page nobody can review. The i18n gate already
requires every key in both languages, so the two rules agree.

That is what makes one brick enough for a one-screen launch page and for a full
product landing — the difference between them is `src/locales/*.json`, which is
data the copy editor already owns and no deploy has to think about.

## 2.0.0 — the landing stops looking generated (2026-09-03)

The 1.x page was the pattern every "make me a landing" prompt produces: a
centred headline over nothing, features as a row of identical cards, a hover
done with `filter: brightness`, no `:active`, no reduced-motion, no picture.
The factory now vendors three design-engineering skills
(`.claude/skills/make-interfaces-feel-better`, `emil-design-eng`,
`design-taste-frontend`), and 2.0.0 is their landing-page rules written in the
chassis's own terms — tokens only, Astro, no dependency added:

- **The hero splits beside a picture, or carries the page alone.** A file at
  `src/assets/hero.*` is what decides, the same way copy decides a section.
  There is no placeholder: a stock photo or a product screenshot built out of
  boxes is the one visual a landing is worse for having.
- **Features are a heading beside a stack, not three equal cards.** Two
  columns, the heading sticky, no boxes, no hairline under every row.
- **One call to action.** The hero button scrolls to the ask; the ask is the
  CTA copy and the form side by side, and the band inverts (`.invert`, the
  theme's own device) when there is CTA copy to carry it. Two buttons with the
  same intent on one page is a tell.
- **Motion is a budget.** The hero rises once on load; sections rise as they
  enter the viewport; the FAQ marker turns. All of it in the theme's motion
  tokens, all of it a transition where a click can interrupt it, all of it
  collapsed under `prefers-reduced-motion`, and the page is fully visible with
  no script at all.
- **It passes its own gate.** 1.1.0 did not: `astro check` refused the form
  script eight times over a maybe-null `status`, and nobody knew because CI
  composed the landing without building it. The platform CI now builds it.
- `form.error` lost its em-dash. Copy is data, but copy the factory writes
  follows the same rule as the pages it writes.

The page imports `src/styles/base.css` and uses its `.button`: it needs the
template's owned files at 1.1.0 or later (`template.owned` in the lockfile),
so `fleet-sync --template` goes before `brick-sync` on an app that has not
synced them — on an older `base.css` the build is green and the buttons are
unstyled.

Applying it to an app already on 1.x is `brick-sync` as usual; the page is the
brick's, and an app that edited it keeps its edits and its version.
