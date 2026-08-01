UPDATE features
SET status = 'awaiting_approval',
    diagram_url = 'projects/hola-mundo/analysis/1.png',
    updated_at = now()
WHERE id = 1 AND status = 'analyzing'
RETURNING id, status, diagram_url;

INSERT INTO events (actor, event_type, payload)
VALUES ('agent', 'feature.analyzed',
        '{"feature_id": 1, "project_id": 1, "project_slug": "hola-mundo", "title": "añadir emojis saludando a hola-mundo", "summary": "Static Astro landing; no model/schema changes needed. Plan: add waving emoji constant in src/pages/index.astro frontmatter, render in hero h1 inside an aria-labeled span and optionally in the title tag, verify with npm test (astro check || astro build) and npm run build in a worktree on feature/anadir-emojis-saludando. Risks: UTF-8 encoding, screen-reader announcement, cross-platform glyphs, title SEO noise, scope ambiguity. Package: projects/hola-mundo/analysis/1.md; diagram: projects/hola-mundo/analysis/1.png. Status set to awaiting_approval."}'::jsonb)
RETURNING id;
