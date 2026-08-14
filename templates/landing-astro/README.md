# __PROJECT_NAME__

Landing page with a requirements form, generated from Brotea's
`landing-astro` template.

## Template placeholders (replaced by the new-project skill)
- `__PROJECT_NAME__` — human-readable project name
- `__PROJECT_SLUG__` — kebab-case slug (also the repo name)
- `__PROJECT_DESCRIPTION__` — one-sentence idea/description
- `project-slug-placeholder` — same slug, used in machine-validated name
  fields (package.json) where leading underscores are illegal

## Configuration
- `PUBLIC_REQUIREMENTS_ENDPOINT` — URL that receives the form's JSON POST
  (`{project, source, submitted_by, content}` → requirements table).
  Without it the form politely refuses to submit.

## Commands
- `npm install` · `npm run dev` · `npm run build` (output in `dist/`)

---

## Deprecated (2026-08-14)

A landing is now a brick: `brotea new <slug> --stack astro --features landing`.

This stack stays only because seven projects already declare it in their
lockfile, and a stack name in a lockfile is an identifier — removing it would
break every migration that reads them. New landings must not use it.

Being a stack of its own is exactly what kept these seven projects outside the
composer: two of them have no `brotea.json` at all, so every theme, i18n or
quality migration has to reach them by hand. Migrating one is a per-project
commit: compose the same app from `astro` + `landing`, diff, and switch the
lockfile's `stack`.
