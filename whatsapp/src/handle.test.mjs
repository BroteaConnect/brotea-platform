import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from './handle.js';

const contact = { id: 7, phone: '+34600000000', display_name: 'Ana', role: 'manager', locale: 'es', project_id: 14, project_slug: 'inmobiliaria', project_name: 'Inmobiliaria' };

function fakeDb() {
  const events = []; const messages = [];
  return {
    events, messages,
    logEvent: async (t, p) => { events.push({ t, p }); },
    findContact: async (phone) => (phone === contact.phone ? contact : null),
    loadHistory: async () => messages.map(({ role, content }) => ({ role, content })),
    saveMessage: async (id, role, content) => { messages.push({ id, role, content }); },
  };
}
const fakeTransport = () => { const sent = []; return { sent, send: async (to, text) => { sent.push({ to, text }); } }; };
const config = { historyTurns: 30 };
// The real handler resolves PocketBase credentials per project slug from
// ~/.config/brotea; tests must not depend on what this machine has.
const pocketBaseFor = (slug) => (slug === 'inmobiliaria' ? { slug } : null);

test('unknown senders get nothing back and leave an event', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'x' }, log: () => {} });
  const r = await h.handle({ from: 'whatsapp:+10000000000', text: 'hola' }, tr);
  assert.equal(r, null);
  assert.equal(tr.sent.length, 0);
  assert.equal(db.events[0].t, 'whatsapp.unknown_sender');
  assert.equal(db.events[0].p.phone, '+10000000000');
});

test('a known contact is answered, both turns remembered, and the reply logged', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const agents = { reply: async (c, text) => `eco: ${text}` };
  const h = createHandler({ config, db, pocketBaseFor, agents, log: () => {} });
  const r = await h.handle({ from: 'whatsapp:+34600000000', text: '  leads sin contactar ' }, tr);
  assert.equal(r, 'eco: leads sin contactar');
  assert.deepEqual(tr.sent, [{ to: '+34600000000', text: 'eco: leads sin contactar' }]);
  assert.deepEqual(db.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(db.events.at(-1).t, 'whatsapp.replied');
});

test('messages from one phone are answered in order, each seeing the previous', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const agents = { reply: async (c, text) => { await new Promise((r) => setTimeout(r, text === 'a' ? 30 : 1)); return `${(await db.loadHistory()).length}:${text}`; } };
  const h = createHandler({ config, db, pocketBaseFor, agents, log: () => {} });
  const [a, b] = await Promise.all([
    h.handle({ from: contact.phone, text: 'a' }, tr),
    h.handle({ from: contact.phone, text: 'b' }, tr),
  ]);
  assert.equal(a, '1:a');
  assert.equal(b, '3:b');
});

test('an agent failure becomes a fixed apology and an event, not silence', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { throw new Error('boom'); } }, log: () => {} });
  await h.handle({ from: contact.phone, text: 'hola' }, tr);
  assert.equal(tr.sent.length, 1);
  assert.equal(db.events.at(-1).t, 'whatsapp.reply_failed');
  assert.match(db.events.at(-1).p.error, /boom/);
});

test('an empty or media-only message gets the fixed answer without a model call', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  let called = 0;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { called++; return 'x'; } }, log: () => {} });
  await h.handle({ from: contact.phone, text: '', hasMedia: true }, tr);
  assert.equal(called, 0);
  assert.equal(tr.sent.length, 1);
});

test('the transport that answers the turn is the one the agent gets to send with', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  let seen;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async (c, text, deps) => { seen = deps; return 'x'; } }, log: () => {} });
  await h.handle({ from: contact.phone, text: 'hola' }, tr);
  assert.equal(seen.transport, tr);
  assert.deepEqual(seen.pb, { slug: 'inmobiliaria' });
});
