# i18n contract (2026-07-31)

How the factory ships every project in more than one language — the fifth
pattern the web factory exports, next to C1 (services), C2 (provenance),
C3 (factory) and the theme contract.

## The idea

Copy is **data, not code** — the same move the theme contract makes with
colors. A language is a flat, sorted `key → text` dictionary in the app's own
repo; the composer compiles them into the bundle at build time. So:

- **Every project is bilingual from birth.** `i18n/locales.json` declares the
  fleet minimum (`en` + `es`); `brotea new` refuses to scaffold with less.
- **Adding a language is one command and no code**: `brotea i18n add ar`
  writes the dictionary, the routes appear on the next build.
- **The source of truth is the repo**, so a copy change is a PR: reviewed,
  diffable, revertable, gated by CI, deployed by the same pipeline as code.
  No runtime service to be down, no flash of untranslated content, and the
  crawler sees real translated HTML.

## Fleet policy — `i18n/locales.json`

```json
{
  "schema": 1, "runtime": "1.0.0",
  "policy": { "minimum": ["en", "es"], "default": "es" },
  "locales": {
    "es": { "native": "Español", "english": "Spanish", "dir": "ltr", "intl": "es-ES" },
    "ar": { "native": "العربية", "english": "Arabic", "dir": "rtl", "intl": "ar-AE" }
  }
}
```

`dir` exists so a right-to-left language is a data change, not a rewrite:
templates set `<html dir>` from it and style with logical properties
(`margin-inline-start`, never `margin-left`). `intl` is the tag every
`Intl.*` call uses — dates, numbers, currency and plural rules included.

**Adding a language to the fleet** = one entry here. No code.

## What lands in an app

| Path | What |
|---|---|
| `src/locales/<code>.json` | one dictionary per language, flat and sorted |
| `src/locales/config.json` | which languages, which is default, which are `required`, plus the metadata copied from the catalog |
| `src/locales/locales.test.mjs` | the CI gate (generated) |
| `src/lib/i18n.ts` | the runtime: `t`, `localePath`, `localePaths`, `alternates`, `fmtDate/Number/Money` (generated) |
| `src/components/LanguageSwitcher.*` | the switcher (generated) |
| `src/lib/useLocale.ts`, `src/lib/LocaleContext.tsx` | react stack only (generated) |

Generated files carry a header saying so: fix them in `i18n/runtime/` and
re-run `brotea i18n sync`, never in the app — same rule as `theme.css`.
`brotea.json` records `i18n: { defaultLocale, locales, required, runtime }`,
so the lockfile is the audit trail for fleet migrations.

## Rules that make it work

- **Keys are flat and sorted** (`form.submit`, not nested objects): one string
  per line means a copy change is a one-line diff, a missing key is a set
  difference, and the copy editor can rewrite a file without reshuffling it.
- **Keys are English, values are copy.** Bricks namespace theirs
  (`newsletter.*`); the base template owns `nav.*`, `home.*`, `form.*`.
- **An empty value is missing, not "translated to nothing".** `t()` falls back
  to the default language (that is what a language being translated looks
  like), so a partial language never renders blanks.
- **Plurals come from `Intl.PluralRules`**: the dictionary holds `key.one` /
  `key.other` (and `.few`/`.many` where a language needs them) and
  `t(locale, key, { count })` picks the form. A new language needs no code.
- **Interpolation is `{name}`**, and the gate checks the placeholders survive
  translation — a dropped `{count}` is a broken sentence, not a typo.
- **The default locale is unprefixed**: `/` is the default language, `/en/`,
  `/ar/` … the others. Retrofitting a live site therefore never changes its
  existing URLs (and its SEO).
- **One page file per route, not per language.** Astro pages live at
  `src/pages/[...lang]/<page>.astro` with `export const getStaticPaths =
  localePaths;`. Adding a language generates its pages with no new files.
- **Islands and bricks take `locale` as a prop**, never from a context or
  `localStorage`: a prerendered island must speak the language of the page
  around it. The react SPA (no URL prefix) is the exception — there the choice
  is the user's, kept in `localStorage` and shared via `LocaleProvider`.

## Two states per language: shipped vs required

`config.json` distinguishes `locales` (shipped: routed and live) from
`required` (CI blocks if they fall behind). `brotea i18n add` puts a language
in the first group only, so translating is normal work in progress: the pages
exist, `t()` falls back, CI stays green, and `brotea i18n check` reports the
percentage. `brotea i18n promote <code>` moves it into `required` — and
refuses while anything is untranslated.

The gate itself is a **test** (`src/locales/locales.test.mjs`, run by
`npm test`, therefore by CI) rather than a factory tool, because it has to run
in the project's CI where the factory does not exist. It enforces: declared
languages exist, required ones have the default's exact key set with nothing
empty, files sorted, placeholders preserved, plural forms present.

## Composer verbs

- `brotea new <slug> --stack astro [--locales en,es,fr] [--default-locale es]`
  — the fleet minimum is always included; the default must be one of it.
- `brotea i18n check [--fix]` — translation state per language; `--fix` sorts.
- `brotea i18n add <code>` — ship one more language.
- `brotea i18n promote <code>` — make it CI-required.
- `brotea i18n sync` — re-copy the runtime and refresh catalog metadata (the
  fleet-migration verb, like `brotea theme`).
- `brotea list locales`

## How bricks carry their own copy

A brick ships `feature-templates/<name>/i18n/<code>.json`. `brotea add`
merges those keys into the app's dictionaries for the languages the app
actually ships; a language the brick does not translate gets the keys empty so
dictionaries stay key-aligned and `t()` falls back. An unnamespaced collision
keeps the app's value and warns — a brick never silently rewrites project copy.

## What this does NOT cover

**User data is not translated.** Property descriptions, lead names, uploaded
content — whatever a person typed stays in the language they typed it in. This
contract is about the app's copy. Translating records is a data-model decision
per project (a `titulo_en` column, or a `traducciones` collection keyed by
record + locale) and must be designed where that data lives, not here.

Backend stacks (`api-fastapi`) are out of scope for now: they emit few
user-facing strings, and the ones they do emit (emails) are better served by
templates per locale in the sender.
