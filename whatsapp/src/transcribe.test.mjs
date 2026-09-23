import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranscriber, filenameFor, GROQ_TRANSCRIPTIONS_URL, TRANSCRIPTION_MODEL } from './transcribe.js';

const KEY = 'gsk_test_secret_value';
const bytes = Buffer.from('OggS fake opus');

/** A fake Groq that records the request and answers what it is told. */
function groq(answer = { status: 200, body: { text: ' hola, quiero ver el piso ', duration: 3.21 } }) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: answer.status < 300, status: answer.status, json: async () => answer.body };
  };
  return { calls, fetch };
}

test('without a key the transcriber is disabled and says so instead of calling anyone', async () => {
  const { calls, fetch } = groq();
  for (const apiKey of [undefined, null, '']) {
    const tr = createTranscriber({ apiKey, fetch });
    assert.equal(tr.enabled, false);
    await assert.rejects(tr.transcribe({ bytes }), /not enabled/);
  }
  assert.equal(calls.length, 0);
});

test('the request is a bearer-authenticated multipart with model, language and a named audio file', async () => {
  const { calls, fetch } = groq();
  const tr = createTranscriber({ apiKey: KEY, fetch });
  assert.equal(tr.enabled, true);
  const r = await tr.transcribe({ bytes, contentType: 'audio/ogg; codecs=opus', language: 'es' });
  assert.deepEqual(r, { text: 'hola, quiero ver el piso', seconds: 3.2 });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, GROQ_TRANSCRIPTIONS_URL);
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, `Bearer ${KEY}`);
  assert.ok(init.signal instanceof AbortSignal);
  assert.ok(init.body instanceof FormData);
  assert.match(new Response(init.body).headers.get('content-type'), /^multipart\/form-data; boundary=/);
  assert.equal(init.body.get('model'), TRANSCRIPTION_MODEL);
  assert.equal(init.body.get('language'), 'es');
  assert.equal(init.body.get('response_format'), 'verbose_json');
  const file = init.body.get('file');
  assert.equal(file.name, 'voice.ogg');
  assert.equal(file.type, 'audio/ogg');
  assert.equal(Buffer.from(await file.arrayBuffer()).toString(), 'OggS fake opus');
});

test('the filename follows the content type, and Spanish is the default language', async () => {
  assert.equal(filenameFor('audio/mpeg'), 'voice.mp3');
  assert.equal(filenameFor('audio/mp4'), 'voice.m4a');
  assert.equal(filenameFor('audio/wav'), 'voice.wav');
  assert.equal(filenameFor('AUDIO/OGG; codecs=opus'), 'voice.ogg');
  assert.equal(filenameFor(''), 'voice.ogg');
  const { calls, fetch } = groq({ status: 200, body: { text: 'ok' } });
  const r = await createTranscriber({ apiKey: KEY, fetch }).transcribe({ bytes, contentType: 'audio/mpeg' });
  assert.deepEqual(r, { text: 'ok' });
  assert.equal(calls[0].init.body.get('file').name, 'voice.mp3');
  assert.equal(calls[0].init.body.get('language'), 'es');
});

test('a provider error carries the HTTP status and never the key', async () => {
  for (const status of [401, 429, 500]) {
    const { fetch } = groq({ status, body: { error: { message: `rejected ${KEY} for this request`, type: 'x' } } });
    const tr = createTranscriber({ apiKey: KEY, fetch });
    await assert.rejects(tr.transcribe({ bytes }), (e) => {
      assert.equal(e.status, status);
      assert.match(e.message, new RegExp(`^Groq ${status}: rejected \\[key\\]`));
      assert.doesNotMatch(e.message, /gsk_test_secret_value/);
      return true;
    });
  }
  const { fetch } = groq({ status: 502, body: null });
  await assert.rejects(createTranscriber({ apiKey: KEY, fetch }).transcribe({ bytes }), /Groq 502: transcription failed/);
});
