UPDATE features SET status = 'analyzing', updated_at = now()
WHERE id = 1 AND status = 'proposed'
RETURNING id, status;

INSERT INTO events (actor, event_type, payload)
VALUES ('agent', 'feature.analysis_started',
        '{"feature_id": 1, "project_id": 1, "project_slug": "hola-mundo", "title": "añadir emojis saludando a hola-mundo"}'::jsonb)
RETURNING id;
