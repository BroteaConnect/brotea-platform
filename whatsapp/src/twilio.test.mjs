import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signature, validSignature, parseInbound, createTwilioTransport, MEDIA_BYTES_MAX } from './transports/twilio.js';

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
  assert.deepEqual(m, { from: 'whatsapp:+34600000000', to: 'whatsapp:+14155238886', text: 'hola', providerMessageId: 'SM1', hasMedia: false, media: [], profileName: null });
  assert.equal(parseInbound({ From: 'x', NumMedia: '2' }).hasMedia, true);
});

test('an inbound with media lists each item with its URL and type, capped at three', () => {
  const url = 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1';
  const m = parseInbound({ From: 'whatsapp:+34600000000', Body: '', NumMedia: '1', MediaUrl0: url, MediaContentType0: 'audio/ogg' });
  assert.equal(m.hasMedia, true);
  assert.deepEqual(m.media, [{ url, contentType: 'audio/ogg' }]);
  const form = { From: 'x', NumMedia: '5' };
  for (let i = 0; i < 5; i++) { form[`MediaUrl${i}`] = `${url}${i}`; form[`MediaContentType${i}`] = 'image/jpeg'; }
  assert.equal(parseInbound(form).media.length, 3);
  assert.deepEqual(parseInbound({ From: 'x', NumMedia: '1' }).media, []);
});

/**
 * A fake Twilio media endpoint: 307 to storage, which streams the bytes in
 * chunks; every hop's headers are kept, and so is how much of the body was
 * pulled and whether the first hop's body was cancelled.
 */
function mediaFetch({ status = 200, bytes = Buffer.from('OggS voice'), length, chunk = 4, location = 'https://media.example.s3.amazonaws.com/ME1?sig=1' } = {}) {
  const hops = [];
  const seen = { pulled: 0, cancelled: [] };
  const body = () => ({
    async *[Symbol.asyncIterator]() { for (let i = 0; i < bytes.length; i += chunk) { seen.pulled += Math.min(chunk, bytes.length - i); yield bytes.subarray(i, i + chunk); } },
  });
  const fetchImpl = async (u, init) => {
    hops.push({ u, headers: init.headers ?? {}, redirect: init.redirect });
    if (u.startsWith('https://api.twilio.com/')) {
      return { status: 307, ok: false, headers: new Headers({ location }), body: { cancel: async () => { seen.cancelled.push('first'); } } };
    }
    const headers = new Headers({ 'content-type': 'audio/ogg' });
    if (length != null) headers.set('content-length', String(length));
    return { status, ok: status >= 200 && status < 300, headers, body: body() };
  };
  return { hops, seen, fetchImpl };
}
const mediaUrl = 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1';

test('fetchMedia authenticates to Twilio, follows the 307 without the credentials, and returns the bytes', async () => {
  const { hops, seen, fetchImpl } = mediaFetch();
  const tr = createTwilioTransport({ accountSid: 'AC1', authToken: 't', from: 'whatsapp:+1' }, fetchImpl);
  const { bytes, contentType } = await tr.fetchMedia(mediaUrl);
  assert.equal(bytes.toString(), 'OggS voice');
  assert.equal(contentType, 'audio/ogg');
  assert.deepEqual(seen.cancelled, ['first']);
  assert.equal(hops.length, 2);
  assert.equal(hops[0].u, mediaUrl);
  assert.match(hops[0].headers.Authorization, /^Basic /);
  assert.equal(hops[0].redirect, 'manual');
  assert.equal(hops[1].u, 'https://media.example.s3.amazonaws.com/ME1?sig=1');
  assert.equal(hops[1].headers.Authorization, undefined);
});

test('fetchMedia refuses a non-Twilio URL, a failed hop, and a body over the cap', async () => {
  const tr = (f) => createTwilioTransport({ accountSid: 'AC1', authToken: 't', from: 'whatsapp:+1' }, f);
  await assert.rejects(tr(mediaFetch().fetchImpl).fetchMedia('https://evil.example/ME1'), /not a Twilio URL/);
  await assert.rejects(tr(mediaFetch({ status: 404 }).fetchImpl).fetchMedia(mediaUrl), /Twilio media 404/);
  await assert.rejects(tr(mediaFetch({ length: MEDIA_BYTES_MAX + 1 }).fetchImpl).fetchMedia(mediaUrl), /over the .* cap/);
  const big = mediaFetch({ bytes: Buffer.alloc(MEDIA_BYTES_MAX + 1), chunk: 1024 * 1024 });
  await assert.rejects(tr(big.fetchImpl).fetchMedia(mediaUrl), /over the .* cap/);
  // Cut as it streams: one chunk past the cap was pulled, not the whole file.
  assert.equal(big.seen.pulled, MEDIA_BYTES_MAX + 1);
});

test('fetchMedia only follows an https redirect, resolved against the Twilio URL', async () => {
  const tr = (f) => createTwilioTransport({ accountSid: 'AC1', authToken: 't', from: 'whatsapp:+1' }, f);
  await assert.rejects(tr(mediaFetch({ location: 'http://media.example/ME1' }).fetchImpl).fetchMedia(mediaUrl), /redirect is not https/);
  await assert.rejects(tr(mediaFetch({ location: 'ftp://media.example/ME1' }).fetchImpl).fetchMedia(mediaUrl), /redirect is not https/);
  const relative = mediaFetch({ location: '/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1/content' });
  // A relative location resolves under Twilio's origin, and that hop still carries no credentials.
  relative.fetchImpl = ((real) => async (u, init) => (init.headers?.Authorization ? real(u, init) : { status: 200, ok: true, headers: new Headers({ 'content-type': 'audio/ogg' }), body: (async function* () { yield Buffer.from('ok'); })() }))(relative.fetchImpl);
  const { bytes } = await tr(relative.fetchImpl).fetchMedia(mediaUrl);
  assert.equal(bytes.toString(), 'ok');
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
