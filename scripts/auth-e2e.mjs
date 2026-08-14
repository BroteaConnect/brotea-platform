#!/usr/bin/env node
// auth-e2e.mjs — the gate that `auth-provision.mjs` cannot be: it signs in for
// real. Creates two throwaway Supabase identities, walks the whole chain
// (Supabase sign-in -> bridge -> PocketBase session), asserts the refusals are
// refusals, and deletes everything it made — in Supabase AND in PocketBase.
//
//   node scripts/auth-e2e.mjs <slug>
//
// It exists because the unit tests were green while the bridge answered 400 to
// every real login: a PocketBase handler runs in an isolated VM and could not
// see the helpers defined at the top of its own file. Only a real token found
// that. Run it after provisioning an instance, and after touching the hook.
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { execSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const env = readFileSync(join(homedir(), '.config', 'brotea', 'supabase.env'), 'utf8');
const pick = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1].trim();
const SB = pick('SUPABASE_URL');
const ANON = pick('SUPABASE_ANON_KEY');
const SERVICE = pick('SUPABASE_SERVICE_KEY');
const slug = process.argv[2];
if (!slug) { console.error('usage: auth-e2e.mjs <slug>'); process.exit(64); }
const PB = `https://pb-${slug}.brotea.dev`;

const admin = (path, init = {}) =>
  fetch(`${SB}/auth/v1${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, ...init.headers },
  });

// TOTP by hand: enrolling a factor and then computing a real code is the only
// way to prove the second factor is enforced rather than merely offered.
const b32 = (s) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, '0');
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
};
const totp = (secret, t = Math.floor(Date.now() / 1000)) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(t / 30)));
  const h = createHmac('sha1', b32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
};


const PASSWORD = 'canary-' + Math.random().toString(36).slice(2) + 'Aa1!';
const users = [
  { email: `sso-e2e-member@brotea.dev`, app_metadata: { brotea: { apps: { [slug]: 'member' } } }, expect: 200 },
  // Deliberately NOT `staff: true`. A crash between creation and cleanup would
  // leave an identity that is admin in EVERY app of the fleet, on the real
  // identity plane. The staff→admin-everywhere rule is pure logic and is pinned
  // in feature-templates/auth/tests/bridge.test.mjs, where it costs nothing.
  { email: `sso-e2e-admin@brotea.dev`, app_metadata: { brotea: { apps: { [slug]: 'admin' } } }, expect: 200, role: 'admin' },
  { email: `sso-e2e-nobody@brotea.dev`, app_metadata: {}, expect: 403 },
];

let failures = 0;
/**
 * Cross the bridge, tolerating a rate-limit bounce.
 *
 * The bridge is deliberately rate-limited and this gate crosses it a dozen
 * times in a burst, so a 429 here says something about the gate's pace, not
 * about the system under test. Retry, and keep the signal about auth.
 */
const bridge = async (token) => {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${PB}/api/brotea-auth`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token }),
    });
    if (r.status !== 429 || attempt === 2) return { status: r.status, body: await r.json().catch(() => ({})) };
    await new Promise((res) => setTimeout(res, 20000));
  }
};


/**
 * One superuser session, reused.
 *
 * PocketBase's default rate limit is 2 auth requests per 3 seconds, and this
 * gate authenticates several times in a burst. A rate-limited login returns 429
 * with no token, the next call goes out unauthenticated, and the failure
 * surfaces as a 403 on an unrelated DELETE — which reads like a permissions bug
 * and is not one. Cache the token, and back off if it is ever refused.
 */
let superToken = null;
async function superuser() {
  if (superToken) return superToken;
  const cred = readFileSync(join(homedir(), '.config', 'brotea', `pb-${slug}.env`), 'utf8');
  const pick = (k) => (cred.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') }),
    });
    if (r.status === 200) { superToken = (await r.json()).token; return superToken; }
    await new Promise((res) => setTimeout(res, 3500));
  }
  throw new Error('superuser auth kept failing (rate limited?)');
}


const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✖'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const created = [];
const pbRecordIds = [];

/**
 * Start from a clean slate upstream.
 *
 * A run that dies mid-way leaves its identities behind, and the next run then
 * fails on `email_exists` — a red gate that says nothing about the system under
 * test. Sweeping first makes the gate re-runnable, which is the property that
 * decides whether anyone actually runs it.
 */
async function forget(email) {
  const list = await admin('/admin/users?per_page=200').then((r) => r.json()).catch(() => ({}));
  for (const u of list.users ?? []) {
    if (String(u.email).toLowerCase() === email.toLowerCase()) {
      await admin(`/admin/users/${u.id}`, { method: 'DELETE' });
    }
  }
  // The local projection outlives the identity, and it keeps the `supabase_id`
  // of the deleted one — so the next run is answered with 409 "this address
  // already belongs to another account here". Which is the adoption guard
  // working correctly, on garbage this gate left behind.
  const token = await superuser();
  const found = await fetch(
    `${PB}/api/collections/users/records?filter=${encodeURIComponent(`email="${email}"`)}`,
    { headers: { Authorization: token } },
  ).then((r) => r.json()).catch(() => ({}));
  for (const rec of found.items ?? []) {
    await fetch(`${PB}/api/collections/users/records/${rec.id}`, {
      method: 'DELETE', headers: { Authorization: token },
    });
  }
}
for (const u of users) {
  await forget(u.email);
  const r = await admin('/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email: u.email, password: PASSWORD, email_confirm: true, app_metadata: u.app_metadata }),
  });
  const body = await r.json();
  if (!r.ok) { check(`create ${u.email}`, false, `${r.status} ${JSON.stringify(body).slice(0, 150)}`); continue; }
  created.push(body.id);
  u.id = body.id;
  check(`identity created: ${u.email}`, true, `sub ${body.id.slice(0, 8)}…`);
}

for (const u of users.filter((x) => x.id)) {
  // 1. sign in at Supabase exactly like the brick's signInWithPassword does
  const t = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON },
    body: JSON.stringify({ email: u.email, password: PASSWORD }),
  });
  const token = await t.json();
  check(`supabase sign-in: ${u.email}`, t.ok && !!token.access_token, t.ok ? '' : JSON.stringify(token).slice(0, 150));
  if (!token.access_token) continue;

  // 2. cross the bridge
  const b = await fetch(`${PB}/api/brotea-auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: token.access_token }),
  });
  const bridged = await b.json();
  check(`bridge ${u.email} -> ${u.expect}`, b.status === u.expect, `got ${b.status} ${JSON.stringify(bridged).slice(0, 120)}`);

  if (bridged.record?.id) pbRecordIds.push(bridged.record.id);
  if (b.ok) { u.pbToken = bridged.token; u.pbId = bridged.record.id; u.accessToken = token.access_token; }

  if (u.expect === 200 && b.ok) {
    const wantRole = u.role ?? 'member';
    check(`  role projected (${wantRole})`, bridged.record?.role === wantRole, `role=${bridged.record?.role}`);
    check('  email projected', bridged.record?.email === u.email, bridged.record?.email);
    // 3. the PocketBase token must actually work
    const me = await fetch(`${PB}/api/collections/users/records?perPage=1`, {
      headers: { Authorization: bridged.token },
    });
    check('  pocketbase token is usable', me.status === 200, `status ${me.status}`);
    // 4. second sign-in must reuse the record, not fork it
    const again = await fetch(`${PB}/api/brotea-auth`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token.access_token }),
    });
    const twice = await again.json();
    check('  second sign-in reuses the same record', twice.record?.id === bridged.record?.id,
      `${bridged.record?.id} vs ${twice.record?.id}`);
  }
}

// 5. the record cannot promote itself. PocketBase rules are per RECORD, so the
//    default "you may edit yourself" was a one-request path from member to
//    admin — and a way to point your row at somebody else's identity.
const promo = users.find((u) => u.expect === 200);
if (promo?.pbToken && promo?.pbId) {
  const attack = await fetch(`${PB}/api/collections/users/records/${promo.pbId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: promo.pbToken },
    body: JSON.stringify({ role: 'admin' }),
  });
  check('self-promotion refused', attack.status === 403 || attack.status === 404, `got ${attack.status}`);
  const hijack = await fetch(`${PB}/api/collections/users/records/${promo.pbId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: promo.pbToken },
    body: JSON.stringify({ supabase_id: '00000000-0000-0000-0000-000000000000' }),
  });
  check('identity rewrite refused', hijack.status === 403 || hijack.status === 404, `got ${hijack.status}`);
}

// 6. a second factor, once enrolled, cannot be skipped. Supabase issues a
//    perfectly live token at aal1 to anyone who signs in with a password and
//    never completes their challenge — so "MFA is on" protects nothing unless
//    the bridge checks. This enrols a real factor and tries the bypass.
const mfaUser = users.find((u) => u.expect === 200 && u.role === 'admin');
if (mfaUser?.id) {
  const asUser = (path, token, init = {}) => fetch(`${SB}/auth/v1${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${token}`, ...init.headers },
  });
  const signIn = () => fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON },
    body: JSON.stringify({ email: mfaUser.email, password: PASSWORD }),
  }).then((r) => r.json());

  const t1 = await signIn();
  const factor = await asUser('/factors', t1.access_token, {
    method: 'POST', body: JSON.stringify({ factor_type: 'totp', friendly_name: 'e2e' }),
  }).then((r) => r.json());
  if (!factor.id) check('enrol a TOTP factor', false, JSON.stringify(factor).slice(0, 120));
  else {
    const ch = await asUser(`/factors/${factor.id}/challenge`, t1.access_token, { method: 'POST' }).then((r) => r.json());
    const ver = await asUser(`/factors/${factor.id}/verify`, t1.access_token, {
      method: 'POST', body: JSON.stringify({ challenge_id: ch.id, code: totp(factor.totp.secret) }),
    }).then((r) => r.json());
    check('TOTP factor verified', !!ver.access_token, ver.access_token ? '' : JSON.stringify(ver).slice(0, 120));

    if (ver.access_token) {
      const bridgeWith = async (token) => (await bridge(token)).status;
      const live = await asUser('/user', t1.access_token).then((r) => r.status);
      check('  the aal1 token is still valid upstream', live === 200, `GET /user -> ${live}`);
      check('  ...and the bridge refuses it anyway', await bridgeWith(t1.access_token) === 403);
      check('  the aal2 token is accepted', await bridgeWith(ver.access_token) === 200);
      const t2 = await signIn();
      check('  signing in and skipping the challenge does not work', await bridgeWith(t2.access_token) === 403);
    }
  }
}

// 7. MIGRATION: a local account that predates SSO is adopted, not duplicated.
//    Every migrated app starts with records whose only tie to the identity is
//    the e-mail; without adoption the first SSO login of every operator dies on
//    PocketBase's unique index with a 409.
{
  const email = `sso-e2e-legacy@brotea.dev`;
  const su = { token: await superuser() };
  const H = { 'Content-Type': 'application/json', Authorization: su.token };
  const legacyPass = `${PASSWORD}-legacy`;
  const pre = await fetch(`${PB}/api/collections/users/records`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ email, password: legacyPass, passwordConfirm: legacyPass, role: 'member', verified: true }),
  }).then((r) => r.json());
  check('a pre-SSO account exists locally', !!pre.id, pre.id ? `${pre.id} (no supabase_id)` : JSON.stringify(pre).slice(0, 120));

  if (pre.id) {
    const ident = await admin('/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email, password: PASSWORD, email_confirm: true,
        app_metadata: { brotea: { apps: { [slug]: 'member' } } },
      }),
    }).then((r) => r.json());
    const tok = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON },
      body: JSON.stringify({ email, password: PASSWORD }),
    }).then((r) => r.json());
    const b = await bridge(tok.access_token);
    const got = b.body;
    check('  the first SSO login adopts it instead of colliding', b.status === 200, `${b.status} ${JSON.stringify(got).slice(0, 90)}`);
    check('  ...keeping the SAME record', got.record?.id === pre.id, `${pre.id} vs ${got.record?.id}`);

    // and an account already tied to somebody else is NOT adoptable
    const other = await admin('/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email: `sso-e2e-thief@brotea.dev`, password: PASSWORD, email_confirm: true,
        app_metadata: { brotea: { apps: { [slug]: 'member' } } },
      }),
    }).then((r) => r.json());
    await fetch(`${PB}/api/collections/users/records/${pre.id}`, {
      method: 'PATCH', headers: H, body: JSON.stringify({ email: `sso-e2e-thief@brotea.dev` }),
    });
    const thiefTok = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON },
      body: JSON.stringify({ email: `sso-e2e-thief@brotea.dev`, password: PASSWORD }),
    }).then((r) => r.json());
    const steal = await bridge(thiefTok.access_token);
    check('  a record already claimed is never handed over', steal.status !== 200 || steal.body?.record?.id !== pre.id,
      `status ${steal.status}`);

    await fetch(`${PB}/api/collections/users/records/${pre.id}`, { method: 'DELETE', headers: H });
    for (const id of [ident.id, other.id].filter(Boolean)) await admin(`/admin/users/${id}`, { method: 'DELETE' });
  }
}

// 8. Revoking reaches the APP, not just the identity plane. Roles are projected
//    onto a local record on every sign-in, and that projection outlives the
//    grant: without a sweep, an offboarded person keeps working access.
//    Measured in ROWS, not status codes — a PocketBase list rule filters the
//    result set and answers 200 either way, which is exactly how a broken
//    revocation looks green.
{
  const victim = users.find((u) => u.expect === 200 && u.pbToken);
  if (victim) {
    const rows = async (token) => {
      const r = await fetch(`${PB}/api/collections/users/records`, { headers: { Authorization: token } });
      const j = await r.json().catch(() => ({}));
      return j.totalItems ?? -1;
    };
    const before = await rows(victim.pbToken);
    execSync(`node ${new URL('.', import.meta.url).pathname}auth-grant.mjs ${victim.email} --revoke-all`, { encoding: 'utf8' });
    const after = await rows(victim.pbToken);
    check('revoking upstream neuters the live session', before > 0 && after === 0, `${before} rows -> ${after}`);
    const again = await bridge(victim.accessToken);
    check('  and the bridge refuses to re-issue', again.status === 403, `got ${again.status}`);
  }
}

// 9. a token from nowhere is refused
const bogus = await bridge('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake.fake');
check('forged token refused with 401', bogus.status === 401, `got ${bogus.status}`);

// -- cleanup ------------------------------------------------------------------
// The PocketBase projections outlive the identities that made them, and one of
// them carries role=admin. Leaving it behind would mean the test grants
// standing access every time it runs.
if (pbRecordIds.length) {
  const su = { token: await superuser() };
  for (const id of pbRecordIds) {
    const r = await fetch(`${PB}/api/collections/users/records/${id}`, {
      method: 'DELETE', headers: { Authorization: su.token },
    });
    check(`pocketbase record deleted ${id}`, r.status === 204, `status ${r.status}`);
  }
}

for (const id of created) {
  const r = await admin(`/admin/users/${id}`, { method: 'DELETE' });
  check(`identity deleted ${id.slice(0, 8)}…`, r.ok, r.ok ? '' : `status ${r.status}`);
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
