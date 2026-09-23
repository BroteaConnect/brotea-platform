import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChassis, ChassisError } from './chassis.js';

const SECRET = 'top-secret-value';
const config = { url: 'https://api.example.test/', secret: SECRET };
const payload = { lead_id: 'lead1', plantilla: 'visita.confirmacion', variables: { nombre: 'Laura' } }; // lang-sweep: allow

// A chassis that remembers the one request it got and answers with a fixed status and body.
function fakeFetch(status, body, { raw = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const text = raw ? body : JSON.stringify(body);
    return { ok: status >= 200 && status < 300, status, text: async () => text };
  };
  return { calls, fetchImpl };
}

test('a 200 resolves the parsed body, posted as JSON to /send-whatsapp with the secret in the query and a timeout', async () => {
  const ok = { ok: true, envio_id: 'e1', actividad_id: 'a1', mensaje_id: 'SM1', estado: 'enviado', via: 'free_text' };
  const { calls, fetchImpl } = fakeFetch(200, ok);
  const chassis = createChassis(config, fetchImpl);
  assert.equal(chassis.name, 'chassis');
  assert.deepEqual(await chassis.sendWhatsapp(payload), ok);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.example.test/send-whatsapp?secret=${SECRET}`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].init.body), payload);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('a 4xx or a 502 throws a ChassisError carrying the code, the text, the status and the body', async () => {
  const body = { ok: false, envio_id: 'e2', actividad_id: 'a2', estado: 'error', error: { code: 'template_not_approved', text: 'content_estado=pending for es' } };
  const chassis = createChassis(config, fakeFetch(422, body).fetchImpl);
  const err = await chassis.sendWhatsapp(payload).catch((e) => e);
  assert.ok(err instanceof ChassisError);
  assert.equal(err.code, 'template_not_approved');
  assert.equal(err.text, 'content_estado=pending for es');
  assert.equal(err.status, 422);
  assert.deepEqual(err.body, body);
  assert.match(err.message, /422/);

  const twilio = await createChassis(config, fakeFetch(502, { ok: false, error: { code: 63016, text: 'outside the allowed window' } }).fetchImpl).sendWhatsapp(payload).catch((e) => e);
  assert.equal(twilio.code, '63016');
  assert.equal(twilio.status, 502);
});

test('an answer without an error code gets chassis_<status>, and a non-JSON body is kept as text', async () => {
  const forbidden = await createChassis(config, fakeFetch(403, 'forbidden', { raw: true }).fetchImpl).sendWhatsapp(payload).catch((e) => e);
  assert.equal(forbidden.code, 'chassis_403');
  assert.equal(forbidden.text, 'forbidden');
  assert.equal(forbidden.body, null);
  const html = await createChassis(config, fakeFetch(503, '<html>gateway</html>', { raw: true }).fetchImpl).sendWhatsapp(payload).catch((e) => e);
  assert.equal(html.code, 'chassis_503');
  const empty = await createChassis(config, fakeFetch(200, '', { raw: true }).fetchImpl).sendWhatsapp(payload).catch((e) => e);
  assert.equal(empty.code, 'chassis_200');
});

test('a timeout or a network failure is a ChassisError with status 0, not a bare fetch error', async () => {
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const late = await createChassis(config, async () => { throw timeout; }).sendWhatsapp(payload).catch((e) => e);
  assert.ok(late instanceof ChassisError);
  assert.equal(late.code, 'chassis_timeout');
  assert.equal(late.status, 0);
  assert.match(late.text, /20 s/);
  const down = await createChassis(config, async () => { throw new TypeError('fetch failed'); }).sendWhatsapp(payload).catch((e) => e);
  assert.equal(down.code, 'chassis_unreachable');
  assert.match(down.text, /fetch failed/);
});

test('the secret never appears in an error, even when the answer or the failure echoes it', async () => {
  const echo = await createChassis(config, fakeFetch(403, { ok: false, error: { code: 'forbidden', text: `bad secret ${SECRET}` } }).fetchImpl).sendWhatsapp(payload).catch((e) => e);
  for (const s of [echo.message, echo.text, JSON.stringify(echo.body)]) assert.doesNotMatch(s, new RegExp(SECRET));
  const code = await createChassis(config, fakeFetch(403, { ok: false, error: { code: `bad_${SECRET}`, text: 'x' } }).fetchImpl).sendWhatsapp(payload).catch((e) => e);
  assert.equal(code.code, 'bad_[secret]');
  const url = await createChassis(config, async (u) => { throw new TypeError(`fetch failed for ${u}`); }).sendWhatsapp(payload).catch((e) => e);
  for (const s of [url.message, url.text]) assert.doesNotMatch(s, new RegExp(SECRET));
  assert.match(url.text, /\[secret\]/);
});
