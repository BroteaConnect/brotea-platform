// job-features.mjs — how a scheduled job proposes a feature to the factory.
//
// A job is a project's own code, and until 2026-11-12 it could tell the team
// something and record an event, and nothing else. The project chat needs one
// more thing: what the project's admin plants there has to become a row in
// `features`, the same row the bot writes for a proposal in Telegram and the
// WhatsApp front door writes for the project's manager (`request_feature`).
// The orchestrator picks up `proposed` rows by itself; this only writes one.
//
// It is a capability of the scheduler (`ctx.proposeFeature`, run-jobs.mjs) and
// not SQL in a job, for the reason `ctx.event` is: a job never holds the
// platform database, and what it may do to it is a short, named list.
//
// Three things it has to get right, each of which would cost a build:
//
//   · ONCE. A job that dies between writing the feature and marking its own
//     row would write it again next hour, and the factory would build the same
//     thing twice. The request's id travels in the event, and the feature is
//     only inserted when no `feature.proposed` event carries it. Insert and
//     event are one statement, so they exist together or not at all. And two
//     runs at the same moment (the hourly cron and somebody pressing retry)
//     would both look, both find nothing and both insert: so the request is
//     locked first, in the same transaction, and the second run looks only
//     after the first has finished.
//   · THE RIGHT PROJECT. The project is the one whose slug the scheduler
//     found the job under. A job cannot name another.
//   · NOTHING TYPED BECOMES SQL. Title and description are what a person
//     typed in a chat. Every value goes through lib/sql-literal.mjs.
//
// Pure: it builds the statement and reads psql's answer. Running it is the
// scheduler's business, which is also what lets it be tested without one.
import { jsonLit, strLit } from './sql-literal.mjs';

/** What `features.title` gets: one line somebody can read in a list. */
export const MAX_TITLE = 120;
/** The same cap the WhatsApp front door puts on a description. */
export const MAX_DESCRIPTION = 4000;

/** Where a request came from. Recorded in the event, so one door cannot be taken for another. */
export const VIAS = ['chat'];

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Check what a job hands over, and cut it to what the table holds. Throws on
 * anything that is not a request: a job that sends nonsense should fail, loudly,
 * rather than plant an empty feature.
 */
export function featureRequest({ request, title, description, via = 'chat' } = {}) {
  if (typeof request !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(request)) {
    throw new TypeError("proposeFeature: 'request' must be the id of the row that asks (letters, digits, - and _)");
  }
  if (!VIAS.includes(via)) throw new TypeError(`proposeFeature: 'via' must be one of ${VIAS.join(', ')}`);
  const line = oneLine(title);
  if (!line) throw new TypeError("proposeFeature: 'title' is empty");
  const body = String(description ?? '').trim();
  return {
    request,
    via,
    title: line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line,
    description: body.slice(0, MAX_DESCRIPTION),
  };
}

/**
 * What proposes a feature at most once per request: a lock on the request,
 * then the statement. psql sends both in one message, so the server runs them
 * as one transaction and the lock is held until the statement has committed.
 * The lock has to be its own statement: a statement reads the table as it was
 * when the statement began, so one that waited for the lock inside itself
 * would still not see what the run before it wrote.
 *
 * The answer is one row, tab-separated: project id, feature id, how many it
 * created. (The lock answers a blank line first, on a psql that prints every
 * result; `readProposed` skips it.)
 *
 *   project  empty when no project has this slug
 *   feature  the new feature, or the one an earlier run already created
 *   created  1 when this run created it, 0 otherwise
 */
export function proposeFeatureSql({ slug, job, feature }) {
  const { request, via, title, description } = featureRequest(feature);
  const payload = jsonLit({ via, slug, job, request, title });
  return `
SELECT pg_advisory_xact_lock(hashtextextended(${strLit(`feature.proposed:${via}:${slug}:${request}`)}, 0));
WITH project AS (
  SELECT id FROM projects WHERE slug = ${strLit(slug)}
), existing AS (
  SELECT (e.payload->>'feature_id')::bigint AS id
    FROM events e
   WHERE e.event_type = 'feature.proposed'
     AND e.payload->>'via' = ${strLit(via)}
     AND e.payload->>'slug' = ${strLit(slug)}
     AND e.payload->>'request' = ${strLit(request)}
   ORDER BY e.id
   LIMIT 1
), created AS (
  INSERT INTO features (project_id, title, description, status)
  SELECT p.id, ${strLit(title)}, ${strLit(description)}, 'proposed'
    FROM project p
   WHERE NOT EXISTS (SELECT 1 FROM existing)
  RETURNING id, project_id
), logged AS (
  INSERT INTO events (actor, event_type, payload)
  SELECT 'agent', 'feature.proposed',
         ${payload} || jsonb_build_object('feature_id', c.id, 'project_id', c.project_id)
    FROM created c
  RETURNING id
)
SELECT (SELECT id FROM project),
       coalesce((SELECT id FROM created), (SELECT id FROM existing)),
       (SELECT count(*) FROM logged)`.trim();
}

/**
 * The same question with nothing written: is there a project to propose to,
 * and was this request already proposed? What a rehearsal and a dry run ask.
 */
export function rehearseFeatureSql({ slug, feature }) {
  const { request, via } = featureRequest(feature);
  return `
SELECT (SELECT id FROM projects WHERE slug = ${strLit(slug)}),
       (SELECT (e.payload->>'feature_id')::bigint
          FROM events e
         WHERE e.event_type = 'feature.proposed'
           AND e.payload->>'via' = ${strLit(via)}
           AND e.payload->>'slug' = ${strLit(slug)}
           AND e.payload->>'request' = ${strLit(request)}
         ORDER BY e.id
         LIMIT 1),
       0`.trim();
}

/**
 * Read the one row either statement answers (`psql -Aqt -F '\t'`).
 * A project that does not exist is an error, not an empty answer: the job is
 * installed in a repository the platform has no row for, and saying nothing
 * would lose every request it ever reads.
 */
export function readProposed(out, slug) {
  const line = String(out ?? '').split('\n').find((l) => l.trim() !== '') ?? '';
  const [project, feature, created] = line.split('\t');
  if (!project) throw new Error(`proposeFeature: the platform has no project '${slug}'`);
  return {
    project_id: Number(project),
    feature_id: feature ? Number(feature) : null,
    created: Number(created) > 0,
  };
}
