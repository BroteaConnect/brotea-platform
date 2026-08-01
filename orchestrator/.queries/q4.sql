INSERT INTO events (actor, event_type, payload)
VALUES ('agent', 'notification.sent',
        '{"topic_id": 41, "kind": "feature_analysis", "message_id": 57, "summary": "Sent feature 1 analysis (plan + use-case diagram PNG) to hola-mundo topic; awaiting human approval."}'::jsonb)
RETURNING id;
