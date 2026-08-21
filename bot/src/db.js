import pg from 'pg';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});

// Feature statuses before the implementer picks the work up. The factory is
// autonomous (proposed → analyzing → approved happen without humans), so
// human corrections are allowed anywhere in this window; a status reset to
// 'proposed' makes the orchestrator re-analyze. 'awaiting_approval' is a
// legacy state kept only so stranded rows stay reachable.
const PRE_IMPLEMENTATION = ['proposed', 'analyzing', 'awaiting_approval', 'approved'];

export async function logEvent(eventType, payload, actor = 'bot') {
  await pool.query(
    'INSERT INTO events (actor, event_type, payload) VALUES ($1, $2, $3)',
    [actor, eventType, payload],
  );
}

export async function findAllowedUser(telegramId) {
  const { rows } = await pool.query(
    'SELECT id, display_name, username FROM users WHERE telegram_id = $1 AND is_active',
    [telegramId],
  );
  return rows[0] ?? null;
}

export async function findProjectByTopic(threadId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.slug, p.name, p.status
       FROM topics t JOIN projects p ON p.id = t.project_id
      WHERE t.topic_id = $1`,
    [threadId],
  );
  return rows[0] ?? null;
}

export async function findProjectBySlug(slug) {
  const { rows } = await pool.query(
    'SELECT id, slug, name, status FROM projects WHERE slug = $1',
    [slug],
  );
  return rows[0] ?? null;
}

export async function createFeature(projectId, title, description) {
  const { rows } = await pool.query(
    `INSERT INTO features (project_id, title, description, status)
     VALUES ($1, $2, $3, 'proposed') RETURNING id`,
    [projectId, title, description],
  );
  return rows[0].id;
}

export async function listProjects() {
  const { rows } = await pool.query(
    `SELECT slug, name, status,
            (SELECT count(*) FROM features f
              WHERE f.project_id = p.id AND f.status NOT IN ('deployed','rejected')) AS open_features
       FROM projects p ORDER BY p.created_at`,
  );
  return rows;
}

export async function listOpenFeatures(projectId) {
  const { rows } = await pool.query(
    `SELECT id, title, status, pr_url FROM features
      WHERE project_id = $1 AND status NOT IN ('deployed','rejected')
      ORDER BY id`,
    [projectId],
  );
  return rows;
}

export async function projectStatus(projectId) {
  const { rows } = await pool.query(
    `SELECT status, count(*) AS n FROM features
      WHERE project_id = $1 GROUP BY status ORDER BY status`,
    [projectId],
  );
  return rows;
}

export async function productionUrl(projectId) {
  const { rows } = await pool.query(
    `SELECT url FROM deployments
      WHERE project_id = $1 AND env = 'production' AND status = 'succeeded'
        AND url IS NOT NULL
      ORDER BY id DESC LIMIT 1`,
    [projectId],
  );
  return rows[0]?.url ?? null;
}

// Emergency brake: discard a feature the factory has not started implementing.
export async function rejectFeature(featureId, userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT f.id, f.title, f.project_id, f.status, p.slug
         FROM features f JOIN projects p ON p.id = f.project_id
        WHERE f.id = $1 FOR UPDATE`,
      [featureId],
    );
    const feature = rows[0];
    if (!feature) { await client.query('ROLLBACK'); return { error: 'not_found' }; }
    if (!PRE_IMPLEMENTATION.includes(feature.status)) {
      await client.query('ROLLBACK');
      return { error: 'bad_status', status: feature.status };
    }
    await client.query(
      "UPDATE features SET status = 'rejected', updated_at = now() WHERE id = $1",
      [feature.id],
    );
    await client.query(
      "INSERT INTO events (actor, event_type, payload) VALUES ('bot', 'feature.rejected', $1)",
      [{ feature_id: feature.id, project: feature.slug, by_user: userId }],
    );
    await client.query('COMMIT');
    return { feature };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Correct the description of a not-yet-implemented feature and send it back
// to 'proposed' so the orchestrator re-analyzes it with the new information.
export async function editFeature(featureId, userId, newDescription) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, title, status FROM features WHERE id = $1 FOR UPDATE',
      [featureId],
    );
    const feature = rows[0];
    if (!feature) { await client.query('ROLLBACK'); return { error: 'not_found' }; }
    if (!PRE_IMPLEMENTATION.includes(feature.status)) {
      await client.query('ROLLBACK');
      return { error: 'bad_status', status: feature.status };
    }
    await client.query(
      "UPDATE features SET description = $2, status = 'proposed', updated_at = now() WHERE id = $1",
      [feature.id, newDescription],
    );
    await client.query(
      "INSERT INTO events (actor, event_type, payload) VALUES ('bot', 'feature.updated', $1)",
      [{ feature_id: feature.id, from_status: feature.status, by_user: userId, field: 'description' }],
    );
    await client.query('COMMIT');
    return { feature };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Ask the orchestrator to clear the block on a job that hit the 3-retry
// ceiling, so it gets re-queued. Only unblocks if it is currently blocked.
export async function requestRetry(jobId, userId) {
  const { rows } = await pool.query(`
    SELECT 1 FROM events b
     WHERE b.event_type = 'job.blocked' AND b.payload->>'job_id' = $1
       AND b.id > COALESCE((SELECT max(r.id) FROM events r
             WHERE r.event_type = 'job.retry_requested' AND r.payload->>'job_id' = $1), 0)
     LIMIT 1`, [jobId]);
  if (!rows[0]) return { error: 'not_blocked' };
  await pool.query(
    "INSERT INTO events (actor, event_type, payload) VALUES ('bot', 'job.retry_requested', $1)",
    [{ job_id: jobId, by_user: userId }],
  );
  return { ok: true };
}

// -- scheduled jobs (alerts from scripts/run-jobs.mjs) ------------------------

// The whole reason a scheduled job failed. The alert carries only its first
// line, because the reason is often a stack or a Telegram description that
// would not fit in a message with buttons.
export async function jobFailure(eventId) {
  const { rows } = await pool.query(
    `SELECT payload->>'slug' AS slug, payload->>'job' AS job, payload->>'error' AS error
       FROM events WHERE id = $1 AND event_type = 'scheduled_job.failed'`,
    [eventId],
  );
  return rows[0] ?? null;
}

// Suppress a job for a while. It stops the RUN, not only the message: a
// failure someone has already understood should not keep burning its three
// attempts a day. run-jobs.mjs reads the latest 'until' for the pair.
export async function muteJob(slug, job, hours, userId) {
  const until = new Date(Date.now() + hours * 3600_000).toISOString();
  await pool.query(
    "INSERT INTO events (actor, event_type, payload) VALUES ('bot', 'scheduled_job.muted', $1)",
    [{ slug, job, until, by_user: userId }],
  );
  return until;
}
