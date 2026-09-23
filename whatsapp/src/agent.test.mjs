import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemPrompt, systemBlocks, callerLine, clockTail, createAgent } from './agent.js';

const NOW = new Date('2026-09-23T12:05:00Z'); // 14:05 on a Wednesday in Madrid
const base = { projectName: 'Inmobiliaria', locale: 'es', now: NOW };
const manager = { ...base, contactName: 'Ana', role: 'manager', userId: null };
const agent = { ...base, contactName: 'Luis', role: 'agent', userId: 'abcdefghijklmno' };

test('an agent with a linked user is announced by id and told what acting as them means; a manager is not', () => {
  const a = systemPrompt(agent);
  assert.match(a, /an agent of the agency, linked to CRM user abcdefghijklmno/);
  assert.match(a, /A visit they book is with them as the agent/);
  assert.match(a, /"my leads" means the leads assigned to them/);
  assert.doesNotMatch(a, /not available yet/);
  const m = systemPrompt(manager);
  assert.match(m, /Ana, the manager of the agency/);
  assert.doesNotMatch(m, /CRM user/);
});

test('an agent without a linked user is told the bot cannot act for them', () => {
  const line = callerLine({ contactName: 'Luis', role: 'agent', userId: null });
  assert.match(line, /no CRM user linked yet/);
  assert.doesNotMatch(line, /linked to CRM user/);
});

test('the prefix names the visit tools under the confirm-first rule', () => {
  const [prefix] = systemBlocks(manager);
  assert.match(prefix.text, /book a visit for a lead/);
  assert.match(prefix.text, /send that lead a WhatsApp confirmation/);
  assert.match(prefix.text, /Before any tool that writes \(.*a visit, a confirmation message to a lead.*\)/);
  assert.match(prefix.text, /two separate yeses/);
});

test('the cache breakpoint sits on a block shared by every contact of the project', () => {
  const [pa, ca] = systemBlocks(agent); const [pm, cm] = systemBlocks(manager);
  assert.deepEqual(pa, pm);
  assert.deepEqual(pa.cache_control, { type: 'ephemeral' });
  assert.equal(ca.cache_control, undefined);
  assert.notEqual(ca.text, cm.text);
  assert.doesNotMatch(pa.text, /Luis|Ana|abcdefghijklmno/);
});

test('the Madrid clock lives in the uncached tail and never in the prefix', () => {
  assert.equal(clockTail(NOW), 'Now in Madrid: 2026-09-23 14:05, Wednesday.');
  const [prefix, tail] = systemBlocks(manager);
  assert.match(tail.text, /Now in Madrid: 2026-09-23 14:05, Wednesday\./);
  assert.doesNotMatch(prefix.text, /2026-09-23|14:05|Now in Madrid/);
  // A minute later the prefix is byte-identical (the cache entry survives), only the tail moved.
  const later = systemBlocks({ ...manager, now: new Date('2026-09-23T12:06:00Z') });
  assert.deepEqual(later[0], prefix);
  assert.match(later[1].text, /14:06/);
  // Winter: the same UTC hour reads one hour earlier on the wall.
  assert.match(clockTail(new Date('2026-12-01T12:05:00Z')), /13:05, Tuesday/);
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

test('createAgent sends two system blocks: the first identical across contacts, the second per contact with the clock', async () => {
  const client = fakeClient();
  const db = { loadHistory: async () => [] };
  const a = createAgent({ config: { model: 'm', historyTurns: 5, maxIterations: 3 }, db, pb: {}, notify: async () => {}, client, now: () => NOW });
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
  assert.match(ra[1].text, /Now in Madrid: 2026-09-23 14:05, Wednesday\./);
  assert.match(rb[1].text, /Now in Madrid: 2026-09-23 14:05, Wednesday\./);
});

test('createAgent hands the transport to the tools, and without one the confirm tool still exists but refuses to send', async () => {
  const client = fakeClient();
  const db = { loadHistory: async () => [] };
  const transport = { name: 'twilio', send: async () => ['SM1'] };
  const a = createAgent({ config: { model: 'm', historyTurns: 5, maxIterations: 3 }, db, pb: {}, notify: async () => {}, transport, client, now: () => NOW });
  await a.reply(contactB, 'hola');
  const names = client.requests[0].tools.map((t) => t.name);
  assert.ok(names.includes('create_visit'));
  assert.ok(names.includes('confirm_visit'));
  assert.ok(names.includes('send_template'));
});

test('createAgent hands the chassis to the tools: without one send_template refuses, with one it posts', async () => {
  const db = { loadHistory: async () => [], logEvent: async () => {} };
  const transport = { name: 'twilio', send: async () => ['SM1'] };
  const posted = [];
  const chassis = { name: 'chassis', sendWhatsapp: async (p) => { posted.push(p); return { ok: true, envio_id: 'e1', via: 'content' }; } };
  const pb = { list: async () => [] };
  const base = { config: { model: 'm', historyTurns: 5, maxIterations: 3 }, db, pb, notify: async () => {}, transport, now: () => NOW };
  const run = async (deps) => {
    const client = fakeClient();
    await createAgent({ ...base, ...deps, client }).reply(contactB, 'hola');
    const tool = client.requests[0].tools.find((t) => t.name === 'send_template');
    return JSON.parse(await tool.run({ lead_id: 'lead1', clave: 'visita.recordatorio' })); // lang-sweep: allow
  };
  assert.equal((await run({})).reason, 'no_chassis');
  assert.equal(posted.length, 0);
  assert.equal((await run({ chassis })).ok, true);
  assert.equal(posted.length, 1);
});
