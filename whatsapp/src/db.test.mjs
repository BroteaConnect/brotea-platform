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
