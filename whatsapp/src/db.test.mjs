import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from './db.js';

// A pool that answers every query with `rows` and remembers what it was asked.
const fakePool = (rows = []) => {
  const calls = [];
  return { calls, query: async (text, params) => { calls.push({ text: text.replace(/\s+/g, ' ').trim(), params }); return { rows }; } };
};

test('latestEvent reads this service\'s events and the campaign job\'s, nothing else, with every value as a parameter', async () => {
  const row = { payload: { lead_id: 'lead000000000001', text: 'campaign consent text' }, created_at: new Date() };
  const pool = fakePool([row]);
  const db = createDb('unused', { pool });
  assert.equal(await db.latestEvent('lead.consent_requested', 'lead000000000001', 720), row);
  const [{ text, params }] = pool.calls;
  // The one agent-actor event that counts is the campaign runner's (run-jobs.mjs
  // record(): actor 'agent', payload { slug, job, ...payload } with via 'campaign').
  assert.match(text, /WHERE \(actor = 'whatsapp' OR \(actor = 'agent' AND payload->>'via' = 'campaign' AND payload->>'job' = 'campanas'\)\) AND event_type = \$1 AND payload->>'lead_id' = \$2/);
  // An agent event without via campaign (any other job, the orchestrator) never matches.
  assert.doesNotMatch(text, /actor = 'agent' AND event_type/);
  assert.doesNotMatch(text, /actor IN/);
  assert.deepEqual(params, ['lead.consent_requested', 'lead000000000001', 720, '{}']);
});

test('latestEvent passes the payload match as JSON and returns null on no row', async () => {
  const pool = fakePool([]);
  const db = createDb('unused', { pool });
  assert.equal(await db.latestEvent('campana.reply_notice', 7, 24, { campana_id: 'c1', notified: true }), null);
  assert.deepEqual(pool.calls[0].params, ['campana.reply_notice', '7', 24, '{"campana_id":"c1","notified":true}']);
});

test('pendingProgress follows WhatsApp requests since a date, guards every cast and passes values as parameters', async () => {
  const pool = fakePool([]);
  const db = createDb('unused', { pool });
  await db.pendingProgress({ since: '2026-09-24T00:00:00.000Z' });
  await db.pendingProgress({ since: '2026-09-24T00:00:00.000Z', contactId: 7 });
  const [{ text, params }, second] = pool.calls;
  assert.deepEqual(params, ['2026-09-24T00:00:00.000Z', null]);
  assert.deepEqual(second.params, ['2026-09-24T00:00:00.000Z', 7]);
  // Only this service's feature.proposed via whatsapp, from `since` on.
  assert.match(text, /e\.actor = 'whatsapp' AND e\.event_type = 'feature\.proposed' AND e\.payload->>'via' = 'whatsapp' AND e\.created_at >= \$1::timestamptz/);
  // A cast only runs on digits: a string or malformed id never fails the query.
  assert.match(text, /CASE WHEN e\.payload->>'feature_id' ~ '\^\[0-9\]\{1,18\}\$' THEN \(e\.payload->>'feature_id'\)::bigint END/);
  assert.match(text, /CASE WHEN e\.payload->>'contact_id' ~ '\^\[0-9\]\{1,18\}\$' THEN \(e\.payload->>'contact_id'\)::bigint END/);
  // The contact is active and belongs to the feature's project; a proposal is never news.
  assert.match(text, /c\.is_active AND c\.project_id = f\.project_id/);
  assert.match(text, /f\.status::text NOT IN \('proposed', 'awaiting_approval'\)/);
  // The window is opened only by a real inbound, and the ledger is matched as text.
  assert.match(text, /m\.role = 'user' AND m\.provider_message_id IS NOT NULL/);
  assert.match(text, /n\.event_type = 'feature\.progress_notified' AND n\.payload->>'feature_id' = f\.id::text AND n\.payload->>'contact_id' = c\.id::text/);
  assert.match(text, /\$2::bigint IS NULL OR c\.id = \$2::bigint/);
});
