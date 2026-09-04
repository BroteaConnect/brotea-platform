import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signature, validSignature, parseInbound, createTwilioTransport } from './transports/twilio.js';

// The worked example from Twilio's "Validating requests" documentation.
const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
const params = { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' };
const token = '12345';

test('signature matches the documented Twilio vector', () => {
  assert.equal(signature(token, url, params), '0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
  assert.ok(validSignature(token, url, params, '0/KCTR6DLpKmkAf8muzZqo1nDgQ='));
  assert.ok(!validSignature(token, url, { ...params, Digits: '9999' }, '0/KCTR6DLpKmkAf8muzZqo1nDgQ='));
  assert.ok(!validSignature(token, url, params, undefined));
});

test('inbound form becomes the transport-agnostic shape', () => {
  const m = parseInbound({ From: 'whatsapp:+34600000000', To: 'whatsapp:+14155238886', Body: 'hola', MessageSid: 'SM1', NumMedia: '0' });
  assert.deepEqual(m, { from: 'whatsapp:+34600000000', to: 'whatsapp:+14155238886', text: 'hola', providerMessageId: 'SM1', hasMedia: false, profileName: null });
  assert.equal(parseInbound({ From: 'x', NumMedia: '2' }).hasMedia, true);
});

test('outbound posts each chunk to the Messages API with the whatsapp prefix', async () => {
  const calls = [];
  const fetchImpl = async (u, init) => { calls.push({ u, body: Object.fromEntries(init.body) }); return { ok: true, json: async () => ({ sid: `SM${calls.length}` }) }; };
  const tr = createTwilioTransport({ accountSid: 'AC1', authToken: 't', from: 'whatsapp:+1' }, fetchImpl);
  const ids = await tr.send('+34600000000', 'x'.repeat(1600) + '\n\n' + 'y'.repeat(100));
  assert.deepEqual(ids, ['SM1', 'SM2']);
  assert.equal(calls[0].u, 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
  assert.equal(calls[0].body.To, 'whatsapp:+34600000000');
  assert.equal(calls[0].body.From, 'whatsapp:+1');
});

test('a failed send surfaces Twilio\'s message', async () => {
  const fetchImpl = async () => ({ ok: false, status: 400, json: async () => ({ message: 'bad number' }) });
  const tr = createTwilioTransport({ accountSid: 'AC1', authToken: 't', from: 'whatsapp:+1' }, fetchImpl);
  await assert.rejects(tr.send('+1', 'hi'), /Twilio 400: bad number/);
});
