# brotea — template factory CLI

Deterministic, zero-dependency composer. The agent decides **what** (stack,
features); this CLI does the **how** (copy slices, wire anchors, resolve the
`requires` DAG, record `brotea.json`). Mechanical work stays out of the LLM.

```bash
node cli/brotea.mjs new <slug> --stack <react|astro> [--features a,b] [--dir <path>]
node cli/brotea.mjs add <feature> [--app <path>]
node cli/brotea.mjs list [stacks|features]
```

## How composition works

- **Stack bases** live in `templates/<stack>/` and carry wiring **anchors**
  (comment markers like `// brotea:register`, `<!-- brotea:nav -->`).
- **Feature templates** live in `feature-templates/<name>/` with a
  `feature.json` manifest and slice folders:
  - `shared/` — copied for every stack (e.g. the React component + hook)
  - `<stack>/` — copied only for that stack (e.g. the react route, the astro page)
- Installing copies `shared/` + `<stack>/` into the app, then applies the
  manifest's `wire[<stack>]` inserts at the anchors, merges `env` into
  `.env.example`, and stamps the version into the app's `brotea.json`.

Every step is **idempotent** — re-running `add` is a no-op. `requires` is a
DAG resolved topologically (a feature auto-installs its dependencies first).

## Adding a stack or a feature = data, not code

The CLI engine never grows. A new stack is a new `templates/<stack>/` with
anchors; a new feature is a new `feature-templates/<name>/` with a manifest.
See `docs/template-factory.md` for the full design.
