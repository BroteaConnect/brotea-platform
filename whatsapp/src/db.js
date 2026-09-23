// Data access. The tables this service owns (whatsapp_contacts,
// whatsapp_messages) live in schema.sql next to the rest of the platform.
//
// projects.id is bigint, and pg hands bigint back as a STRING. Every project
// id this module returns is cast with ::int, so an event payload says
// "project_id": 14 exactly like the jobs runner does, and a `payload @>` match
// finds both sides.
import pg from 'pg';

// `pool` is for tests: anything with pg's query(text, params).
export function createDb(databaseUrl, { pool = new pg.Pool({ connectionString: databaseUrl, max: 5 }) } = {}) {

  const logEvent = async (eventType, payload) => {
    await pool.query(
      "INSERT INTO events (actor, event_type, payload) VALUES ('whatsapp', $1, $2)",
      [eventType, JSON.stringify(payload)],
    );
  };

  /** The contact behind a phone, with the project it is allowed to talk to. */
  const findContact = async (phone) => {
    const { rows } = await pool.query(
      `SELECT c.id, c.phone, c.display_name, c.role, c.user_id, c.locale, c.project_id::int AS project_id,
              p.slug AS project_slug, p.name AS project_name
         FROM whatsapp_contacts c JOIN projects p ON p.id = c.project_id
        WHERE c.phone = $1 AND c.is_active`,
      [phone],
    );
    return rows[0] ?? null;
  };

  const loadHistory = async (contactId, turns) => {
    const { rows } = await pool.query(
      `SELECT role, content FROM whatsapp_messages
        WHERE contact_id = $1 ORDER BY id DESC LIMIT $2`,
      [contactId, turns],
    );
    return rows.reverse();
  };

  const saveMessage = async (contactId, role, content, providerMessageId = null) => {
    await pool.query(
      `INSERT INTO whatsapp_messages (contact_id, role, content, provider_message_id)
       VALUES ($1, $2, $3, $4)`,
      [contactId, role, content, providerMessageId],
    );
  };

  const createFeature = async (projectId, title, description) => {
    const { rows } = await pool.query(
      `INSERT INTO features (project_id, title, description, status)
       VALUES ($1, $2, $3, 'proposed') RETURNING id`,
      [projectId, title, description],
    );
    return rows[0].id;
  };

  const topicFor = async (projectId) => {
    const { rows } = await pool.query(
      'SELECT topic_id FROM topics WHERE project_id = $1 LIMIT 1',
      [projectId],
    );
    return rows[0]?.topic_id ?? null;
  };

  const projectBySlug = async (slug) => {
    const { rows } = await pool.query('SELECT id::int AS id, name, slug FROM projects WHERE slug = $1', [slug]);
    return rows[0] ?? null;
  };

  /** Every project with WhatsApp contacts, with how many; one row means strangers have an obvious home. */
  const contactsPerProject = async () => {
    const { rows } = await pool.query(
      `SELECT p.id::int AS id, p.name, p.slug, count(*)::int AS contacts
         FROM whatsapp_contacts c JOIN projects p ON p.id = c.project_id
        GROUP BY p.id, p.name, p.slug ORDER BY p.id`,
    );
    return rows;
  };

  // The public site and the CRM are two deployments of the same project; the
  // URL tells them apart. Latest succeeded first, an unfinished row last.
  const deployedUrl = async (projectId, crm) => {
    const { rows } = await pool.query(
      `SELECT url FROM deployments
        WHERE project_id = $1 AND status = 'succeeded' AND url IS NOT NULL
          AND (url ILIKE '%crm%') = $2
        ORDER BY finished_at DESC NULLS LAST, id DESC LIMIT 1`,
      [projectId, crm],
    );
    return rows[0]?.url ?? null;
  };
  /** The project's public site, where /privacidad lives; null when nothing succeeded yet. */
  const siteUrl = (projectId) => deployedUrl(projectId, false);
  /** The project's CRM, for the team's links; null when nothing succeeded yet. */
  const crmUrl = (projectId) => deployedUrl(projectId, true);

  /**
   * The latest event of a type left for a lead in the last `hours`:
   * { payload, created_at } or null. `match` narrows it to payloads
   * containing those keys and values (e.g. { campana_id }). The events are
   * this service's, plus the ones the estate campaign job leaves through
   * scripts/run-jobs.mjs (actor 'agent', payload via 'campaign' and job
   * 'campanas'): its CU-15 consent request is a request on record too, so a
   * yes to it counts and the reminder waits. No other agent event counts.
   */
  const latestEvent = async (eventType, leadId, hours, match = {}) => {
    const { rows } = await pool.query(
      `SELECT payload, created_at FROM events
        WHERE (actor = 'whatsapp'
               OR (actor = 'agent' AND payload->>'via' = 'campaign' AND payload->>'job' = 'campanas'))
          AND event_type = $1 AND payload->>'lead_id' = $2
          AND created_at > now() - make_interval(hours => $3)
          AND payload @> $4::jsonb
        ORDER BY id DESC LIMIT 1`,
      [eventType, String(leadId), hours, JSON.stringify(match)],
    );
    return rows[0] ?? null;
  };

  /**
   * The active agent contact behind a CRM user, with the time of their last
   * real inbound: only a Twilio turn (provider_message_id set) opens the
   * 24-hour window, so a console rehearsal can never fake one. Null when the
   * user has no active agent contact in the project.
   */
  const agentContact = async (projectId, userId) => {
    const { rows } = await pool.query(
      `SELECT c.id, c.phone, c.display_name, c.locale, c.user_id,
              (SELECT max(m.created_at) FROM whatsapp_messages m
                WHERE m.contact_id = c.id AND m.role = 'user' AND m.provider_message_id IS NOT NULL) AS last_inbound_at
         FROM whatsapp_contacts c
        WHERE c.project_id = $1 AND c.user_id = $2 AND c.role = 'agent' AND c.is_active
        ORDER BY c.id LIMIT 1`,
      [projectId, userId],
    );
    return rows[0] ?? null;
  };

  /**
   * Features a WhatsApp contact asked for (a `feature.proposed` event, actor
   * and via whatsapp, from `since` on) whose status is past the proposal,
   * one row per feature and contact, with what the contact has already been
   * told. The ids in those payloads are read as text (older ones store
   * contact_id as a JSON string) and cast only when they are digits, so a
   * malformed payload drops its row instead of failing the query.
   *
   * Each row: feature_id, title, status, pr_url, project_id, contact_id,
   * phone, display_name, locale, last_inbound_at (the last real inbound:
   * a user turn with a Twilio id, so a console turn never opens the 24-hour
   * window) and told, an array of 'stage:channel' from the ledger
   * (`feature.progress_notified`). `contactId` narrows it to one contact.
   */
  const pendingProgress = async ({ since, contactId = null }) => {
    const { rows } = await pool.query(
      `WITH asked AS (
         SELECT DISTINCT
                CASE WHEN e.payload->>'feature_id' ~ '^[0-9]{1,18}$' THEN (e.payload->>'feature_id')::bigint END AS feature_id,
                CASE WHEN e.payload->>'contact_id' ~ '^[0-9]{1,18}$' THEN (e.payload->>'contact_id')::bigint END AS contact_id
           FROM events e
          WHERE e.actor = 'whatsapp' AND e.event_type = 'feature.proposed'
            AND e.payload->>'via' = 'whatsapp' AND e.created_at >= $1::timestamptz
       )
       SELECT f.id::int AS feature_id, f.title, f.status::text AS status, f.pr_url, f.project_id::int AS project_id,
              c.id::int AS contact_id, c.phone, c.display_name, c.locale,
              (SELECT max(m.created_at) FROM whatsapp_messages m
                WHERE m.contact_id = c.id AND m.role = 'user' AND m.provider_message_id IS NOT NULL) AS last_inbound_at,
              coalesce((SELECT array_agg(DISTINCT (n.payload->>'stage') || ':' || (n.payload->>'channel'))
                          FROM events n
                         WHERE n.actor = 'whatsapp' AND n.event_type = 'feature.progress_notified'
                           AND n.payload->>'feature_id' = f.id::text AND n.payload->>'contact_id' = c.id::text), '{}') AS told
         FROM asked a
         JOIN features f ON f.id = a.feature_id
         JOIN whatsapp_contacts c ON c.id = a.contact_id
        WHERE c.is_active AND c.project_id = f.project_id
          AND f.status::text NOT IN ('proposed', 'awaiting_approval')
          AND ($2::bigint IS NULL OR c.id = $2::bigint)
        ORDER BY c.id, f.id`,
      [since, contactId],
    );
    return rows;
  };

  return {
    pool, logEvent, pendingProgress, findContact, loadHistory, saveMessage, createFeature, topicFor,
    projectBySlug, contactsPerProject, siteUrl, crmUrl, latestEvent, agentContact, end: () => pool.end(),
  };
}
