SELECT f.id, f.project_id, f.title, f.description, f.status, f.diagram_url,
       p.slug, p.name, p.status AS project_status, p.repo_url,
       t.topic_id AS telegram_topic_id
FROM features f
JOIN projects p ON p.id = f.project_id
LEFT JOIN topics t ON t.project_id = p.id
WHERE f.id = 1;
