// The factory has exactly one way of talking to a human, and for a month it
// was losing text without saying so. `notify-telegram.sh` sent every field
// with `curl -F`, and -F reads its value as a mini-language rather than as
// data: a leading '@' or '<' means "read this file", and a ';' begins
// content-type parameters. So a digest containing
//
//     un hueco se declara; nunca se cuenta como cero   // lang-sweep: allow
//
// went on the wire cut at the semicolon. When the cut left valid HTML the
// message was DELIVERED truncated and the script printed `sent:`; when it left
// a tag open Telegram answered 400 and the job died. The fleet metrics digest
// failed every Monday for a month for exactly that reason.
//
// This asserts the round trip against a local stub, so it proves what reaches
// the wire rather than that the source still contains a flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const SCRIPT = join(dirname(dirname(fileURLToPath(import.meta.url))), 'notify-telegram.sh');

// Minimal multipart reader: enough to recover one field's raw value.
const fieldOf = (body, name) => {
  const m = body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`));
  return m ? m[1] : null;
};

// Serves one request as Telegram would, and reports what it actually received.
const withStub = async (fn) => {
  let seen = null;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen = body;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
    return seen;
  } finally {
    server.close();
  }
};

const send = (base, message) => new Promise((resolve, reject) => {
  execFile('bash', [SCRIPT, '17', message], {
    env: {
      ...process.env,
      TELEGRAM_API_BASE: base,
      TELEGRAM_BOT_TOKEN: 'stub-token',
      TELEGRAM_CHAT_ID: '-1000000000000',
    },
  }, (err, stdout, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stdout)));
});

// Each of these broke, or would have broken, a real message.
const CASES = [
  // the exact Telegram payload that was being truncated in production
  ['a semicolon does not end the message', 'un hueco se declara; nunca se cuenta como cero'], // lang-sweep: allow
  ['a semicolon inside a tag keeps the tag closed', '<i>hueco declarado; nunca cero.</i>'],
  ['a leading < is text, not a filename', '<b>Metricas de la flota</b>'],
  ['a leading @ is text, not an upload', '@brotea deployed'],
  ['newlines and unicode survive', 'linea 1\nlinea 2 — 6.3% · 33 clones'],
];

for (const [title, message] of CASES) {
  test(`notify-telegram: ${title}`, async () => {
    const body = await withStub((base) => send(base, message));
    assert.ok(body, 'the stub received no request at all');
    assert.equal(fieldOf(body, 'text'), message);
  });
}

test('notify-telegram: the topic reaches the request as a thread id', async () => {
  const body = await withStub((base) => send(base, 'plain'));
  assert.equal(fieldOf(body, 'message_thread_id'), '17');
});
