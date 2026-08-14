#!/usr/bin/env node
// auth-grant.mjs — who exists, and who may do what, in the Brotea identity plane.
//
//   node scripts/auth-grant.mjs --list
//   node scripts/auth-grant.mjs <email> --staff                    admin in every app
//   node scripts/auth-grant.mjs <email> --app <slug> --role admin|member
//   node scripts/auth-grant.mjs <email> --app <slug> --revoke      out of that app
//   node scripts/auth-grant.mjs <email> --revoke-all               offboarding: no roles anywhere
//   node scripts/auth-grant.mjs <email> --disable                  offboarding: cannot sign in at all
//   node scripts/auth-grant.mjs <email> --enable
//
// This is the day-to-day operation the whole design rests on, and without it
// "we never touch auth again" ends at the first new hire. Everything it writes
// lands in `app_metadata.brotea`, the one place a user cannot edit — see
// feature-templates/auth/pb/hooks/brotea-roles.js for how it is read.
//
// Roles are re-read on every sign-in AND every session restore, and PocketBase
// sessions last an hour, so a revocation here reaches every app within the hour
// — sooner if the person so much as reloads a page.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] ?? null; };
const email = args.find((a) => a.includes('@'));

const log = (m) => console.log(`[auth-grant] ${m}`);
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };

const credFile = join(homedir(), '.config', 'brotea', 'supabase.env');
if (!existsSync(credFile)) die(`missing ${credFile}`);
const creds = readFileSync(credFile, 'utf8');
const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1]?.trim();
const URL_ = (pick('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE = pick('SUPABASE_SERVICE_KEY');
if (!URL_ || !SERVICE) die('supabase.env needs SUPABASE_URL and SUPABASE_SERVICE_KEY');

const api = async (path, init = {}) => {
  const r = await fetch(`${URL_}/auth/v1${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      apikey: SERVICE,
      Authorization: `Bearer ${SERVICE}`,
      ...init.headers,
    },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) die(`${init.method ?? 'GET'} ${path}: ${r.status} ${JSON.stringify(data).slice(0, 200)}`);
  return data;
};

/** Every identity, paged. The fleet's population is small; keep it simple. */
async function allUsers() {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const { users = [] } = await api(`/admin/users?page=${page}&per_page=200`);
    out.push(...users);
    if (users.length < 200) break;
  }
  return out;
}

const broteaOf = (u) => (u.app_metadata?.brotea ?? {});
const describe = (u) => {
  const b = broteaOf(u);
  const apps = Object.entries(b.apps ?? {}).map(([k, v]) => `${k}=${v || '(none)'}`);
  const bits = [b.staff === true ? 'STAFF (admin everywhere)' : null, ...apps].filter(Boolean);
  const state = u.banned_until && new Date(u.banned_until) > new Date() ? ' [DISABLED]' : '';
  return `${u.email.padEnd(34)} ${bits.join(', ') || '(no access anywhere)'}${state}`;
};

// -- list ------------------------------------------------------------------------
if (flag('--list') || !email) {
  if (!email && !flag('--list')) log('no e-mail given — listing');
  const users = await allUsers();
  if (!users.length) log('no identities yet');
  for (const u of users.sort((a, b) => a.email.localeCompare(b.email))) console.log('  ' + describe(u));
  process.exit(0);
}

// -- find or create ----------------------------------------------------------------
const users = await allUsers();
let user = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());

if (!user) {
  if (flag('--revoke') || flag('--revoke-all') || flag('--disable')) die(`no identity for ${email}`);
  // A password is required and deliberately unknowable: people sign in with
  // Google or a magic link. It exists so the account is complete, not so it is
  // used — and `disable_signup` means this script is the ONLY way in.
  user = await api('/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password: randomBytes(24).toString('base64url'),
      email_confirm: true,
      app_metadata: { brotea: {} },
    }),
  });
  log(`identity created for ${email}`);
}

// -- mutate app_metadata.brotea ------------------------------------------------------
// Read-modify-write the whole `brotea` object: a partial update would drop the
// roles it does not mention, and losing somebody's access silently is worse
// than refusing to change it.
const brotea = { ...broteaOf(user) };
brotea.apps = { ...(brotea.apps ?? {}) };
let changed = false;

if (flag('--staff')) { brotea.staff = true; changed = true; }
if (flag('--not-staff')) { delete brotea.staff; changed = true; }

const app = value('--app');
if (app) {
  if (flag('--revoke')) {
    // An explicit empty string, not a deletion: for a staff member that is the
    // only way to say "everywhere except here" (see brotea-roles.js).
    brotea.apps[app] = '';
    changed = true;
  } else {
    const role = value('--role');
    if (!['admin', 'member'].includes(role)) die('--role must be admin or member');
    brotea.apps[app] = role;
    changed = true;
  }
}

if (flag('--revoke-all')) {
  delete brotea.staff;
  brotea.apps = {};
  changed = true;
}

if (changed) {
  const updated = await api(`/admin/users/${user.id}`, {
    method: 'PUT',
    body: JSON.stringify({ app_metadata: { ...user.app_metadata, brotea } }),
  });
  // Trust nothing: a metadata write that silently no-ops would hand out access
  // nobody granted, or keep access somebody revoked.
  const back = broteaOf(updated);
  if (JSON.stringify(back) !== JSON.stringify(brotea)) {
    die(`metadata did not store: wanted ${JSON.stringify(brotea)}, got ${JSON.stringify(back)}`);
  }
  user = updated;
}

// -- enable / disable -----------------------------------------------------------------
if (flag('--disable') || flag('--enable')) {
  const ban = flag('--disable') ? '876000h' : 'none'; // 100 years, or lifted
  user = await api(`/admin/users/${user.id}`, {
    method: 'PUT',
    body: JSON.stringify({ ban_duration: ban }),
  });
  log(flag('--disable') ? 'identity DISABLED (cannot sign in anywhere)' : 'identity enabled');
}

console.log('  ' + describe(user));
if (changed) {
  log('roles are re-read on every sign-in and session restore; PocketBase sessions last 1h,');
  log('so this reaches every app within the hour — sooner if they reload a page.');
}
