import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { buildApp } from './server.js';
import { signature } from './transports/twilio.js';
import { loadConfig } from './config.js';

const config = {
  publicUrl: 'https://wa.example.test', twilio: { authToken: 'secret' }, historyTurns: 5,
};

async function withServer(fn) {
  const events = [];
  const db = {
    logEvent: async (t, p) => { events.push({ t, p }); },
    findContact: async () => null,
    contactsPerProject: async () => [],
    loadHistory: async () => [], saveMessage: async () => {},
  };
  const app = buildApp(config, { db, agents: { reply: async () => 'x' }, transport: { send: async () => {} }, log: () => {} });
  const srv = createServer((req, res) => app(req, res));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try { await fn(base, events); } finally { srv.close(); }
}

const form = { From: 'whatsapp:+10000000000', Body: 'hi', MessageSid: 'SM1', NumMedia: '0' };
const post = (base, headers) => fetch(`${base}/whatsapp/twilio`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(form),
});

test('health check answers', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/healthz`);
    assert.equal(r.status, 200);
  });
});

test('a webhook without a valid signature is refused before anything runs', async () => {
  await withServer(async (base, events) => {
    assert.equal((await post(base, {})).status, 403);
    assert.equal((await post(base, { 'X-Twilio-Signature': 'nope' })).status, 403);
    assert.equal(events.length, 0);
  });
});

test('a signed webhook is acknowledged with empty TwiML and handled', async () => {
  await withServer(async (base, events) => {
    const sig = signature('secret', 'https://wa.example.test/whatsapp/twilio', form);
    const r = await post(base, { 'X-Twilio-Signature': sig });
    assert.equal(r.status, 200);
    assert.match(await r.text(), /<Response><\/Response>/);
    await new Promise((res) => setTimeout(res, 20));
    assert.equal(events[0].t, 'whatsapp.unknown_sender');
  });
});

test('config fails fast and names what is missing', () => {
  assert.throws(() => loadConfig({}), /DATABASE_URL/);
  assert.throws(() => loadConfig({ DATABASE_URL: 'x' }), /TWILIO_ACCOUNT_SID/);
  assert.throws(() => loadConfig({ DATABASE_URL: 'x', WHATSAPP_PROVIDER: 'pigeon' }), /WHATSAPP_PROVIDER/);
  const c = loadConfig({ DATABASE_URL: 'x', WHATSAPP_PROVIDER: 'console' });
  assert.equal(c.model, 'claude-opus-5');
  assert.equal(c.port, 8790);
  assert.equal(c.listenHost, '127.0.0.1');
  assert.equal(loadConfig({ DATABASE_URL: 'x', WHATSAPP_PROVIDER: 'console', LISTEN_HOST: '10.0.0.1' }).listenHost, '10.0.0.1');
});
