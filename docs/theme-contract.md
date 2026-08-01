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

Rules:
- A theme MUST define every color token for light mode; `dark` is an optional
  override set (subset of the same names — unknown names fail validation).
- Templates/bricks MAY only use these variables (`var(--primary)`, …). If a
  design needs something the vocabulary can't express, extend the vocabulary
  here first — never hardcode.

## Theme format — `themes/<name>/theme.json`

```json
{
  "name": "midnight",
  "version": "1.0.0",
  "description": "…",
  "fonts": { "sans": "…", "display": "…" },
  "color": { "light": { "bg": "…", … }, "dark": { "bg": "…", … } },
  "shape": { "radius": "10px", "radius-lg": "18px", "shadow": "…" },
  "space": ["4px", "8px", "12px", "16px", "24px", "40px"],
  "container": "680px"
}
```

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

Each template imports `src/styles/theme.css` once (astro: in the Layout
frontmatter; react: in `main.tsx`; landing-astro: in the page frontmatter) and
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
