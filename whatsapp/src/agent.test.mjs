import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemPrompt, systemBlocks, callerLine, createAgent } from './agent.js';

const base = { projectName: 'Inmobiliaria', locale: 'es' };
const manager = { ...base, contactName: 'Ana', role: 'manager', userId: null };
const agent = { ...base, contactName: 'Luis', role: 'agent', userId: 'abcdefghijklmno' };

test('an agent with a linked user is announced by id, a manager is not', () => {
  const a = systemPrompt(agent);
  assert.match(a, /an agent of the agency, linked to CRM user abcdefghijklmno/);
  assert.match(a, /say it is not available yet/);
  const m = systemPrompt(manager);
  assert.match(m, /Ana, the manager of the agency/);
  assert.doesNotMatch(m, /CRM user/);
});

test('an agent without a linked user is told the bot cannot act for them', () => {
  const line = callerLine({ contactName: 'Luis', role: 'agent', userId: null });
  assert.match(line, /no CRM user linked yet/);
  assert.doesNotMatch(line, /linked to CRM user/);
});

test('the cache breakpoint sits on a block shared by every contact of the project', () => {
  const [pa, ca] = systemBlocks(agent); const [pm, cm] = systemBlocks(manager);
  assert.deepEqual(pa, pm);
  assert.deepEqual(pa.cache_control, { type: 'ephemeral' });
  assert.equal(ca.cache_control, undefined);
  assert.notEqual(ca.text, cm.text);
  assert.doesNotMatch(pa.text, /Luis|Ana|abcdefghijklmno/);
});

test('the prefix speaks the contact locale and falls back to Spanish', () => {
  assert.match(systemBlocks({ ...manager, locale: 'en' })[0].text, /Answer in English/);
  assert.match(systemBlocks({ ...manager, locale: 'xx' })[0].text, /Answer in Spanish/);
});

// A client that remembers what it was asked and answers with a fixed text.
function fakeClient() {
  const requests = [];
  const final = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] };
  return {
    requests,
    beta: { messages: { toolRunner: (req) => { requests.push(req); return (async function* () { yield final; })(); } } },
  };
}
const contactA = { id: 7, phone: '+34600000000', display_name: 'Ana', role: 'manager', locale: 'es', project_id: 14, project_name: 'Inmobiliaria' };
const contactB = { id: 8, phone: '+34600000001', display_name: 'Luis', role: 'agent', user_id: 'abcdefghijklmno', locale: 'es', project_id: 14, project_name: 'Inmobiliaria' };

test('createAgent sends two system blocks: the first identical across contacts, the second per contact', async () => {
  const client = fakeClient();
  const db = { loadHistory: async () => [] };
  const a = createAgent({ config: { model: 'm', historyTurns: 5, maxIterations: 3 }, db, pb: {}, notify: async () => {}, client });
  assert.equal(await a.reply(contactA, 'hola'), 'ok');
  assert.equal(await a.reply(contactB, 'hola'), 'ok');
  const [ra, rb] = client.requests.map((r) => r.system);
  assert.equal(ra.length, 2);
  assert.deepEqual(ra[0], rb[0]);
  assert.equal(ra[0].cache_control.type, 'ephemeral');
  assert.equal(ra[1].cache_control, undefined);
  assert.notEqual(ra[1].text, rb[1].text);
  assert.match(rb[1].text, /abcdefghijklmno/);
  assert.doesNotMatch(ra[1].text, /abcdefghijklmno/);
});
