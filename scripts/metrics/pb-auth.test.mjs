// The superuser login is the first call every PocketBase tool makes, so the
// question it has to answer correctly is not "did it work" but "is this a
// closed door or a closed window". Getting that wrong cost an afternoon:
// `*:auth` allows 2 logins per 3 seconds, and a 429 was reported as
// `✖ superuser auth failed` — which reads exactly like a wrong password.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { superuserToken, authFailure } from '../lib/pb-auth.mjs';

const CREDS = { url: 'https://pb.example/', email: 'a@b.c', password: 'x' };

/** A fetch that answers with each status in turn, recording what it was sent. */
function stubFetch(statuses) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const status = statuses[calls.length - 1] ?? 500;
    return {
      status,
      ok: status >= 200 && status < 300,
      json: async () => (status === 200 ? { token: 'tok' } : { message: 'no' }),
    };
  };
  return calls;
}

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

test('a first-try login returns its token and waits for nothing', async () => {
  const calls = stubFetch([200]);
  const { token, status, waited } = await superuserToken(CREDS);
  assert.equal(token, 'tok');
  assert.equal(status, 200);
  assert.equal(waited, 0);
  assert.equal(calls.length, 1);
  // The trailing slash in the url must not become a double slash in the path.
  assert.equal(calls[0].url, 'https://pb.example/api/collections/_superusers/auth-with-password');
});

test('a 429 is a closed window, so it waits and tries again', async () => {
  const calls = stubFetch([429, 200]);
  const { token, waited } = await superuserToken(CREDS);
  assert.equal(token, 'tok');
  assert.equal(calls.length, 2);
  // Past the 3s window, or the retry is just a second failure.
  assert.ok(waited > 3000, `waited ${waited}ms, which does not clear a 3s window`);
});

test('a 400 is a wrong password, and patience does not fix it', async () => {
  const calls = stubFetch([400, 200]);
  const { token, status, waited } = await superuserToken(CREDS);
  assert.equal(token, null);
  assert.equal(status, 400);
  assert.equal(waited, 0);
  assert.equal(calls.length, 1, 'a bad credential must not be retried');
});

test('it gives up rather than retrying forever, and says 429 when it does', async () => {
  const calls = stubFetch([429, 429]);
  const { token, status } = await superuserToken(CREDS, { attempts: 2 });
  assert.equal(token, null);
  assert.equal(status, 429);
  assert.equal(calls.length, 2);
  assert.match(authFailure(status), /rate limited/);
});

test('a 200 carrying no token is a failure, not a success', async () => {
  stubFetch([200]);
  globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => ({}) });
  const { token, status } = await superuserToken(CREDS);
  assert.equal(token, null);
  assert.equal(status, 200);
});

test('the failure line names the status, so a limit never reads as a password', () => {
  assert.match(authFailure(429), /429/);
  assert.match(authFailure(400), /400/);
  assert.match(authFailure(0), /never answered/);
});
