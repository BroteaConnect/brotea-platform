# Theme contract (2026-07-29)

How the factory themes every project it builds — the fourth pattern the web
factory exports, next to C1 (services), C2 (provenance) and C3 (factory).

## The idea

A theme is **data, not code**: a set of design tokens in one JSON file.
Templates and UI bricks never hardcode colors, fonts or radii — they style
exclusively against a fixed semantic token vocabulary. The composer turns the
JSON into CSS custom properties at scaffold time. Any theme therefore works
with any template, present or future, and other factories (Flutter, api) can
inherit the pattern by writing a different generator for the same JSON.

## Token vocabulary (required, semantic)

| Group | Tokens |
|---|---|
| color | `bg` `surface` `text` `muted` `primary` `primary-contrast` `accent` `border` `ok` `warn` `danger` |
| fonts | `font-sans` `font-display` |
| shape | `radius` `radius-lg` `shadow` |
| rhythm | `space-1`…`space-6`, `container` |
| motion | `ease-out` `ease-in-out` `duration-press` `duration-fast` `duration-enter` `duration-exit` `stagger` `press-scale` (all defaulted, see below) |

Rules:
- A theme MUST define every color token for light mode; `dark` is an optional
  override set (subset of the same names — unknown names fail validation, in
  `light` as well as in `dark`).
- Templates/bricks MAY only use these variables (`var(--primary)`, …). If a
  design needs something the vocabulary can't express, extend the vocabulary
  here first — never hardcode.

### Derived tokens (2026-08-06)

A second group a theme MAY define. If it doesn't, the composer derives it, so
**the variable always exists** — which is what lets a template use it with no
conditionals and no hardcoding, whatever theme it is wearing.

| Token | Derived from | What it is for |
|---|---|---|
| `ok-strong` | `ok` | the green that also passes AA **as text** (market data) |
| `danger-strong` | `danger` | ditto in red |
| `bg-invert` / `text-invert` | `text` / `bg` | a full-bleed band on the opposite ground |
| `highlight` / `highlight-contrast` | `accent` / `text-invert` | the brand's bright emphasis mark, and what reads on it |
| `ground-alt` | `bg-invert` | a **second** dark ground, for a channel or a secondary band |
| `font-brand` | `font-display` | brand type for the wordmark, distinct from headline type |
| `measure` | `container` | reading width for prose, next to the shell width (`container`) |

`highlight` is not `accent`. A brand usually has both, and they mean different
things: in `brotea`, `accent` is Bloom Pink — which the CRM reserves for the
only alert on a card — while `highlight` is Glow Yellow, the mark on a dark
ground. The pair was added on 2026-08-15 after the estate agency's CRM needed
"Eggplant ground, Glow mark" twice and could only write it by inverting other
tokens; a design that can only be expressed as a hex is a design no theme can
restyle. `ground-alt` is the same story for Brotea's Node Green: the guidelines
name three dark grounds and the vocabulary could name one.

Derivation guarantees existence, **not compliance**: `ok-strong` derived from a
decorative `ok` is still a green that fails as text. `scripts/metrics/theme-contrast.test.mjs`
computes the real WCAG ratios for every theme in the catalog and fails the
platform CI, with an explicit debt list instead of silence. It found two live
faults nobody knew about: `brotea`'s Electric Violet at 4.46:1 on bone, and
`midnight`'s `muted` at 4.34:1 (fixed in 1.1.0 — no app used it).

### `.invert` — an inverted region

`bg-invert` is enough for a band's ground, but not for one with buttons and
cards inside. So when a theme declares a `dark` set, the composer also emits an
`.invert` class carrying **the whole opposite vocabulary**:

```html
<section class="invert">…</section>  <!-- style it with --bg, --primary, … as usual -->
```

In dark mode `.invert` flips back to the light set, so an inverted region is
always the opposite of its surroundings, never a second dark-on-dark. The sets
emitted are complete (a partial `dark` is completed over `light`): mixing half
of each palette inside the band would be unreadable.

### Motion tokens (2026-09-03)

Motion is a theme decision exactly like a radius: a playful brand bounces, a
professional one is crisp. A brick that writes `cubic-bezier(…)` or `300ms` by
hand has hardcoded the equivalent of a hex, so the vocabulary names the curves
and the durations, and every one of them has a default — a theme MAY override
any subset under `"motion": { … }` and is obliged to say nothing.

| Token | Default | What it is for |
|---|---|---|
| `ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | anything entering or answering a press; the built-in CSS curves are too weak to read as intentional |
| `ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | something already on screen moving or morphing |
| `duration-press` | `150ms` | button feedback |
| `duration-fast` | `200ms` | tooltips, menus, small popovers |
| `duration-enter` | `300ms` | an element appearing; UI stays under 300ms |
| `duration-exit` | `150ms` | an element leaving — exits are faster than entrances |
| `stagger` | `60ms` | the delay between siblings of a staged entrance |
| `press-scale` | `0.96` | how far a pressed control shrinks; never below 0.95 |

Three rules the tokens carry with them, from the design-engineering skills the
factory vendors (`.claude/skills/make-interfaces-feel-better`,
`emil-design-eng`): `ease-in` is never used on UI (it delays the first frame,
which is the one the user is watching); transitions, not keyframes, for
anything the user can interrupt; and motion is never the only feedback — every
animated state change also has a static cue.

A second constant travels with the palette: `outline-image`, the neutral
hairline `base.css` insets on every image. It is pure black at 10% on a light
ground and pure white at 10% on a dark one, on purpose not derived from `text`
or `border` — a tinted outline picks up the surface under it and reads as dirt
on the edge of the photo. A theme may override it; none should need to.

## Theme format — `themes/<name>/theme.json`

```json
{
  "name": "midnight",
  "version": "1.0.0",
  "description": "…",
  "fonts": { "sans": "…", "display": "…", "brand": "…" },
  "color": { "light": { "bg": "…", … }, "dark": { "bg": "…", … } },
  "shape": { "radius": "10px", "radius-lg": "18px", "shadow": "…" },
  "space": ["4px", "8px", "12px", "16px", "24px", "40px"],
  "container": "680px",
  "measure": "68ch",
  "motion": { "press-scale": "0.97" }
}
```

`motion` is optional and partial: whatever it leaves out takes the default
above. An unknown name fails validation, like an unknown colour.

## Brand fonts

A theme may carry font files: `themes/<name>/fonts/` (the binaries) plus
`themes/<name>/fonts.css` (the `@font-face` block, urls relative to
`/fonts/…`). The composer copies the files into the app's `public/fonts/`
and prepends the css to the generated `theme.css`, so apps stay fully
self-contained — no CDN, no runtime dependency. Switching themes leaves the
previous theme's font files in `public/fonts/` (harmless, unreferenced).

The default `brotea` theme (v2) is the real brand — guidelines "Madre V4",
canonical source: claude.ai/design project **Brotea Design System**
(5fb5e191-3de0-4304-9373-b831249763cf): Electric Violet `#8081FF` family,
Glow Yellow `#E6FFA9`, Bloom Pink `#FA699F`, Dark Eggplant `#09092D` ground,
Bone `#F3F1EA` light ground, PP Neue Machina (Plain for body, Inktrap for
display). Dark mode uses the brand's own dark-ground rules: glow-yellow
CTAs and accents over eggplant.

## Composer verbs

- `brotea new <slug> --stack astro --theme midnight` — scaffold themed
  (default theme: `brotea`).
- `brotea theme <name> [--app <path>]` — apply/switch a theme on an existing
  app: regenerates `src/styles/theme.css` and records
  `"theme": {"name","version"}` in `brotea.json`.
- `brotea list themes`

The generated `src/styles/theme.css` holds `:root { --… }`, plus dark-mode
blocks (`prefers-color-scheme` respecting a `data-theme="light"` opt-out, and
an explicit `[data-theme="dark"]` hook for future runtime switchers). It is a
generated file — edit the theme JSON in the factory and re-run, never the css.

## How templates consume it

Each template imports `src/styles/theme.css` once (astro and astro-ssr: in the
Layout frontmatter; react: in `main.tsx`) and
owns a `base.css` / style block written only in tokens. Templates ship with
the default theme's generated css committed so they build standalone.

## Evolution

- **Add a theme** = add `themes/<name>/theme.json`. No code.
- **Restyle the fleet** = edit a theme JSON, bump its version, re-run
  `brotea theme` per app via the standard fleet-migration machinery
  (PR → CI → merge → deploy); the lockfile's `theme.version` is the audit
  trail, exactly like feature versions.
- **Legacy apps** (hand-styled before this contract) keep their look; they
  can adopt a theme whenever a restyle is actually wanted.
