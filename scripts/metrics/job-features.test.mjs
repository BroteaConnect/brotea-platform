// `ctx.proposeFeature`: how a scheduled job hands the factory something to
// build (scripts/lib/job-features.mjs). These hold the three things it has to
// get right: once per request, for the job's own project, and with nothing a
// person typed becoming SQL. The statement itself was run against PostgreSQL
// 16 with schema.sql when it was written; CI has no database, so what is
// checked here is what the statement SAYS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_DESCRIPTION, MAX_TITLE, featureRequest, proposeFeatureSql, readProposed, rehearseFeatureSql,
} from '../lib/job-features.mjs';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const feature = (over = {}) => ({ request: 'req7k2m9x4p1a8z', title: 'A booking calendar', description: 'For my clients', ...over });

test('a request is checked before it is anything else', () => {
  assert.deepEqual(featureRequest(feature()), {
    request: 'req7k2m9x4p1a8z', via: 'chat', title: 'A booking calendar', description: 'For my clients',
  });
  assert.throws(() => featureRequest(feature({ request: '' })), /'request' must be the id/);
  assert.throws(() => featureRequest(feature({ request: "x' OR '1'='1" })), /'request' must be the id/);
  assert.throws(() => featureRequest(feature({ request: 42 })), /'request' must be the id/);
  assert.throws(() => featureRequest(feature({ title: '   ' })), /'title' is empty/);
  assert.throws(() => featureRequest(feature({ via: 'telegram' })), /'via' must be one of/);
  assert.throws(() => featureRequest(), /'request' must be the id/);
});

test('the title is one readable line and the description fits the table', () => {
  assert.equal(featureRequest(feature({ title: '  A panel\n\twith   the sales ' })).title, 'A panel with the sales');
  const long = featureRequest(feature({ title: 'x'.repeat(500), description: 'd'.repeat(9000) }));
  assert.equal(long.title.length, MAX_TITLE);
  assert.ok(long.title.endsWith('…'));
  assert.equal(long.description.length, MAX_DESCRIPTION);
  assert.equal(featureRequest(feature({ description: undefined })).description, '');
});

test('the feature is the row the bot writes: proposed, for the project of this slug', () => {
  const sql = proposeFeatureSql({ slug: 'pilot', job: 'chat-intake', feature: feature() });
  assert.match(sql, /INSERT INTO features \(project_id, title, description, status\)/);
  assert.match(sql, /'proposed'/);
  assert.match(sql, /SELECT id FROM projects WHERE slug = 'pilot'/);
  // The same four columns as bot/src/db.js, so the orchestrator cannot tell them apart.
  assert.match(readFileSync(`${ROOT}/bot/src/db.js`, 'utf8'), /INSERT INTO features \(project_id, title, description, status\)/);
});

test('once: the insert happens only when no event carries this request, and both are one statement', () => {
  const sql = proposeFeatureSql({ slug: 'pilot', job: 'chat-intake', feature: feature() });
  assert.match(sql, /e\.event_type = 'feature\.proposed'/);
  assert.match(sql, /e\.payload->>'request' = 'req7k2m9x4p1a8z'/);
  assert.match(sql, /e\.payload->>'slug' = 'pilot'/);
  assert.match(sql, /WHERE NOT EXISTS \(SELECT 1 FROM existing\)/);
  assert.match(sql, /INSERT INTO events \(actor, event_type, payload\)[\s\S]*FROM created c/);
  assert.equal((sql.match(/^WITH /gm) ?? []).length, 1);
});

test('once, even for two runs at the same moment: the request is locked before anybody looks', () => {
  const sql = proposeFeatureSql({ slug: 'pilot', job: 'chat-intake', feature: feature() });
  // The lock is the FIRST statement and the proposal the second and last: psql
  // sends both in one message, which the server runs as one transaction.
  const statements = sql.split(';').map((part) => part.trim());
  assert.equal(statements.length, 2);
  assert.equal(statements[0], "SELECT pg_advisory_xact_lock(hashtextextended('feature.proposed:chat:pilot:req7k2m9x4p1a8z', 0))");
  assert.ok(statements[1].startsWith('WITH project AS'));
  // Nothing in the message may end that transaction early, or the lock goes with it.
  assert.ok(!/\b(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)\b/i.test(sql));
  // The key is this request of this project through this door, and it is quoted like everything else.
  const other = proposeFeatureSql({ slug: "pi'lot", job: 'chat-intake', feature: feature() });
  assert.ok(other.includes("hashtextextended('feature.proposed:chat:pi''lot:req7k2m9x4p1a8z', 0)"));
});

test('nothing a person typed becomes SQL', () => {
  const typed = feature({
    title: "Bookings'); DROP TABLE features; --",
    description: "it's $$ here $j$ and \\ there'; DELETE FROM events; --",
  });
  const sql = proposeFeatureSql({ slug: "pi'lot", job: "in'take", feature: typed });
  // Every quote the person typed is doubled inside its literal.
  assert.ok(sql.includes("'Bookings''); DROP TABLE features; --'"));
  assert.ok(sql.includes("'it''s $$ here $j$ and \\ there''; DELETE FROM events; --'"));
  assert.ok(sql.includes("slug = 'pi''lot'"));
  // The JSON payload is dollar-quoted, so nothing in it may close the quote.
  // (The `$j$` the person typed in the description sits inside a '…' literal,
  // where a dollar is a character like any other.)
  const payload = /\$j\$(\{[\s\S]*?\})\$j\$::jsonb/.exec(sql);
  assert.ok(payload, 'the event payload is a dollar-quoted jsonb literal');
  assert.ok(!payload[1].includes('$'));
  assert.deepEqual(JSON.parse(payload[1]), {
    via: 'chat', slug: "pi'lot", job: "in'take", request: typed.request, title: typed.title,
  });
  // And a title that carries the closing tag itself cannot close it either.
  const closing = proposeFeatureSql({ slug: 'pilot', job: 'chat-intake', feature: feature({ title: 'x $j$::jsonb; DROP TABLE events; -- $$j$j$' }) });
  const inside = /\$j\$(\{[\s\S]*?\})\$j\$::jsonb \|\| jsonb_build_object/.exec(closing);
  assert.ok(inside && !inside[1].includes('$'), 'a dollar in the title reached the dollar-quoted body');
  assert.equal(JSON.parse(inside[1]).title, 'x $j$::jsonb; DROP TABLE events; -- $$j$j$');
});

test('a rehearsal reads and writes nothing', () => {
  const sql = rehearseFeatureSql({ slug: 'pilot', feature: feature() });
  assert.ok(!/INSERT|UPDATE|DELETE/i.test(sql));
  assert.match(sql, /SELECT id FROM projects WHERE slug = 'pilot'/);
  assert.match(sql, /e\.payload->>'request' = 'req7k2m9x4p1a8z'/);
  assert.throws(() => rehearseFeatureSql({ slug: 'pilot', feature: feature({ request: 'no way' }) }), /'request'/);
});

test("psql's answer is read as project, feature and whether this run created it", () => {
  assert.deepEqual(readProposed('7\t41\t1\n', 'pilot'), { project_id: 7, feature_id: 41, created: true });
  // A psql that prints every result puts the lock's blank line first.
  assert.deepEqual(readProposed('\n7\t41\t1\n', 'pilot'), { project_id: 7, feature_id: 41, created: true });
  assert.deepEqual(readProposed('7\t41\t0\n', 'pilot'), { project_id: 7, feature_id: 41, created: false });
  // A rehearsal for a request never seen: a project, and no feature yet.
  assert.deepEqual(readProposed('7\t\t0\n', 'pilot'), { project_id: 7, feature_id: null, created: false });
});

test('a slug the platform has no project for is an error, not an empty answer', () => {
  assert.throws(() => readProposed('\t\t0\n', 'ghost'), /the platform has no project 'ghost'/);
  assert.throws(() => readProposed('', 'ghost'), /no project 'ghost'/);
  assert.throws(() => readProposed(undefined, 'ghost'), /no project 'ghost'/);
});

test('the scheduler gives it to project jobs only, and a dry run cannot write through it', () => {
  const runner = readFileSync(`${ROOT}/scripts/run-jobs.mjs`, 'utf8');
  assert.match(runner, /proposeFeature: \(feature, \{ rehearse = false \} = \{\}\) => \{/);
  assert.match(runner, /if \(slug === PLATFORM\) throw new Error\('proposeFeature: a platform job has no project to propose to'\)/);
  assert.match(runner, /const rehearsed = dryRun \|\| rehearse;/);
  // The slug is the scheduler's, the one the job was found under.
  assert.match(runner, /proposeFeatureSql\(\{ slug, job: name, feature \}\)/);
});
