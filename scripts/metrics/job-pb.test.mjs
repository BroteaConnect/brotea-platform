// PocketBase allows about 2 superuser logins per 3 seconds. The runner used to
// build one client per JOB, so a project with four due jobs logged in four
// times and the last two failed "Too Many Requests". These tests pin the rule
// the runner now follows: one client, hence one login, per project per run —
// and a failed login is never cached, so the next job still gets to retry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pbClients } from '../lib/job-pb.mjs';

const credsFor = (slug) => (slug === 'nopb' ? null : {
  PB_URL: `https://pb-${slug}.example`, PB_ADMIN_EMAIL: 'a@b.c', PB_ADMIN_PASS: 'x',
});

/** A fetch that answers logins from `logins` in turn and every record call with one empty page. */
function stubFetch(logins = []) {
  const auths = [];
  let i = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/api/collections/_superusers/auth-with-password')) {
      auths.push(url);
      const ok = logins[i++] ?? true;
      return { json: async () => (ok ? { token: 'tok' } : { message: 'Too Many Requests.' }) };
    }
    return { status: 200, text: async () => JSON.stringify({ items: [], totalPages: 1 }) };
  };
  return auths;
}

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

/** What one job does with ctx.pb: a couple of reads, some of them concurrent. */
const job = (pb) => Promise.all([
  pb.collection('leads').getFullList(),
  pb.collection('visits').getFullList(),
]);

test('two jobs of the same project in one run share one login', async () => {
  const auths = stubFetch();
  const pbClient = pbClients(credsFor);
  await job(pbClient('inmobiliaria'));
  await job(pbClient('inmobiliaria'));
  assert.equal(pbClient('inmobiliaria'), pbClient('inmobiliaria'));
  assert.equal(auths.length, 1);
});

test('a failed login is not cached: the next job logs in again', async () => {
  const auths = stubFetch([false, true]);
  const pbClient = pbClients(credsFor);
  await assert.rejects(job(pbClient('inmobiliaria')), /superuser auth failed \(Too Many Requests\.\)/);
  await job(pbClient('inmobiliaria'));
  assert.equal(auths.length, 2);
  // ...and once it has succeeded, it is not repeated.
  await job(pbClient('inmobiliaria'));
  assert.equal(auths.length, 2);
});

test('two projects log in once each, each against its own PocketBase', async () => {
  const auths = stubFetch();
  const pbClient = pbClients(credsFor);
  await job(pbClient('inmobiliaria'));
  await job(pbClient('social'));
  await job(pbClient('inmobiliaria'));
  await job(pbClient('social'));
  assert.deepEqual(auths.sort(), [
    'https://pb-inmobiliaria.example/api/collections/_superusers/auth-with-password',
    'https://pb-social.example/api/collections/_superusers/auth-with-password',
  ]);
});

test('a project without a PocketBase gets null, and its credentials are read once', () => {
  let reads = 0;
  const pbClient = pbClients((slug) => { reads++; return credsFor(slug); });
  assert.equal(pbClient('nopb'), null);
  assert.equal(pbClient('nopb'), null);
  assert.equal(reads, 1);
});
