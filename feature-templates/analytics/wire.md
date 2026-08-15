# analytics — wiring notes

Wire-only feature (no pages, no components): one `<script>` in the head,
values inlined at build time per the C1 contract
(`docs/feature-service-contract.md`).

- react: Vite replaces `%PUBLIC_*%` inside `index.html` at build.
- astro: `is:inline` keeps Astro from bundling/hoisting the tag;
  `import.meta.env.PUBLIC_*` is inlined at build.

## Deploy skill

Provision the website with `scripts/umami-provision.mjs <slug> <domain>` →
website_id, then set `PUBLIC_UMAMI_WEBSITE_ID` (and optionally
`PUBLIC_UMAMI_SRC`) as **build-time** env on the Coolify app before deploying.

## Retrofit for apps that predate the composer (no anchors)

1. Add the `<script is:inline …>` line (astro variant above) inside
   `<head>` of `src/layouts/Layout.astro`.
2. Dockerfile: add the `ARG PUBLIC_UMAMI_WEBSITE_ID` / `ENV …=$…` pair
   (and SRC) before `RUN npm run build` — same pattern as
   `PUBLIC_REQUIREMENTS_ENDPOINT`. Add the `# brotea:build-args` anchor
   while there so future features wire automatically.
3. Provision + set build args + redeploy (steps as above).
