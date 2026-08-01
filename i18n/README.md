# i18n/ — the factory locale catalog

Copy is **data, not code**, exactly like a theme. Two things live here:

- `locales.json` — the fleet policy (`policy.minimum`: every project is born
  with `en` + `es`) and the metadata of every language the factory knows:
  native name, writing direction (`dir`, so RTL is a data change) and the
  `Intl` tag used for dates, numbers, currency and plural rules.
  **Adding a language to the fleet = adding an entry here. No code.**
- `runtime/` — the files the composer copies into each app: the `t()` runtime
  (`i18n.ts`), the CI gate (`locales.test.mjs`), the language switcher per
  stack, and the react-only locale hook/context. They carry a
  "generated file" header: fix them here and run `brotea i18n sync` per app,
  never in the app.

The app's own dictionaries (`src/locales/<code>.json`) live in the project's
repo — that is the source of truth, so a copy change is a reviewed PR with CI
and rollback, not a runtime lookup.

Full contract (rules, verbs, the shipped-vs-required lifecycle, what is out of
scope): `docs/i18n-contract.md`.
