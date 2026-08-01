# newsletter — wiring notes

Self-contained frontend feature. No backend required to build/run; it POSTs
`{ email }` to `NEWSLETTER_ENDPOINT` (default `/api/newsletter`) when submitted.

What `brotea add newsletter` does:

- **shared/** → `src/features/newsletter/` (React component + `useNewsletter` hook)
- **react/** → `src/features/newsletter/route.tsx`, registered in
  `src/features/registry.tsx` (anchors `brotea:imports` / `brotea:register`)
- **astro/** → `src/pages/newsletter.astro` (island via `client:load`), nav link
  inserted in `src/components/Nav.astro` (anchor `brotea:nav`)
- **env** → appends `NEWSLETTER_ENDPOINT` to `.env.example`

Idempotent: re-running is a no-op. To point at a real backend, set
`NEWSLETTER_ENDPOINT` (or pass `endpoint` prop to `<NewsletterForm />`).
