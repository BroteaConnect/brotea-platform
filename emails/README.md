# emails

The transactional email the factory sends, as source rather than as pastes into
a dashboard.

```
emails/
  src/          react.email components — the skeleton, the copy loader, the six templates
  i18n/         the copy, in Spanish and English, as data
  dist/         the rendered HTML, committed: this is what gets applied
  tests/        assertions that run against dist/, with nothing installed
  render.mjs    sources → dist  (`--check` fails if dist is stale)
```

```bash
node emails/render.mjs                 # rewrite dist/
node emails/render.mjs --check         # fail if dist is stale or over budget
node --test emails/tests/*.test.mjs    # what CI runs
node scripts/apply-mail-templates.mjs  # put them in the identity plane
```

## The three constraints that shaped this

**One slot per email type, no locale dimension.** Supabase stores one body per
type and offers no per-language variant. So each email is bilingual in itself —
Spanish line, English echo — exactly as the brand's email system prescribes. An
English reader never receives a Spanish-only instruction, and nobody has to
guess a language we do not know at send time.

**5000 characters.** That is the size of the field the body is stored in. A
designed email is mostly inline CSS, so the budget is real: the largest of ours
is 3,691. `render.mjs` refuses anything over 4,600 and the tests refuse it
again, because finding out from a 422 halfway through an apply is worse.

The single biggest saving was dropping `<Preview>` from the component library:
it pads the preview line with ~350 zero-width entities, which was **half** of a
rendered template. The hand-rolled hidden `<div>` says the same thing to the
inbox in 130 characters.

**An inbox has no base URL.** Images are absolute `https://api.brotea.dev/assets/email/…`,
served by the requirements API — the only host in the fleet that is ours and
already monitored. A relative path, a `data:` URI or a Drive link all fail in a
mail client, each in its own way.

## What is deliberately not here

- **Webfonts.** PP Neue Machina is the brand face and no mail client can be
  relied on to load it; Arial and Courier New are what the design's own
  react.email package already settled on.
- **A CSS framework, or `<style>` blocks.** Gmail's app strips embedded styles
  for non-Google accounts. Everything is inline.
- **Copy in the components.** It lives in `i18n/*.json`, like every other
  string in the factory — which is also the one place the language sweep leaves
  alone, because Spanish belongs in a dictionary and not in a component.

## Adding or changing an email

1. Edit the copy in `i18n/es.json` **and** `i18n/en.json` (same keys, sorted).
2. If it is a new type, add it to `TEMPLATES` in `src/templates.tsx` with the Go
   variables Supabase gives that type — and only those: `{{ .NewEmail }}` exists
   in the email-change template alone, and used elsewhere it reaches the reader
   as literal braces.
3. `node emails/render.mjs`, then `node --test emails/tests/*.test.mjs`.
4. `node scripts/apply-mail-templates.mjs` — it writes, reads back, and refuses
   to report success on anything the project did not keep.

## Previewing

`npx email dev` from this directory opens the react.email preview server on
port 3000. It is a convenience, not the build: the artifact this factory ships
is what `render.mjs` writes, which is what CI checks and what the apply script
sends.
