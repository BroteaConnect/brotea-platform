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
  { email: `sso-e2e-staff@brotea.dev`, app_metadata: { brotea: { staff: true } }, expect: 200, role: 'admin' },
  { email: `sso-e2e-nobody@brotea.dev`, app_metadata: {}, expect: 403 },
];

let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✖'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const created = [];
const pbRecordIds = [];
for (const u of users) {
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
  if (b.ok) { u.pbToken = bridged.token; u.pbId = bridged.record.id; }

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
      const bridgeWith = async (token) => (await fetch(`${PB}/api/brotea-auth`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: token }),
      })).status;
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
  const cred = readFileSync(join(homedir(), '.config', 'brotea', `pb-${slug}.env`), 'utf8');
  const p = (k) => (cred.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  const su = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: p('PB_ADMIN_EMAIL'), password: p('PB_ADMIN_PASS') }),
  }).then((r) => r.json());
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
    const b = await fetch(`${PB}/api/brotea-auth`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: tok.access_token }),
    });
    const got = await b.json();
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
    const steal = await fetch(`${PB}/api/brotea-auth`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: thiefTok.access_token }),
    });
    check('  a record already claimed is never handed over', steal.status !== 200 || (await steal.json()).record?.id !== pre.id,
      `status ${steal.status}`);

    await fetch(`${PB}/api/collections/users/records/${pre.id}`, { method: 'DELETE', headers: H });
    for (const id of [ident.id, other.id].filter(Boolean)) await admin(`/admin/users/${id}`, { method: 'DELETE' });
  }
}

// 8. a token from nowhere is refused
const bogus = await fetch(`${PB}/api/brotea-auth`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake.fake' }),
});
check('forged token refused with 401', bogus.status === 401, `got ${bogus.status}`);

// -- cleanup ------------------------------------------------------------------
// The PocketBase projections outlive the identities that made them, and one of
// them carries role=admin. Leaving it behind would mean the test grants
// standing access every time it runs.
if (pbRecordIds.length) {
  const cred = readFileSync(join(homedir(), '.config', 'brotea', `pb-${slug}.env`), 'utf8');
  const p = (k) => (cred.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  const su = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: p('PB_ADMIN_EMAIL'), password: p('PB_ADMIN_PASS') }),
  }).then((r) => r.json());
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
