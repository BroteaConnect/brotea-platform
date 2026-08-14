#!/usr/bin/env node
// auth-grant.mjs — who exists, and who may do what, in the Brotea identity plane.
//
//   node scripts/auth-grant.mjs --list
//   node scripts/auth-grant.mjs <email> --superadmin               may grant and revoke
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
import { readFileSync, existsSync, readdirSync } from 'node:fs';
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

/**
 * Revocation has to reach the APPS, not only the identity plane.
 *
 * Roles are projected onto a local PocketBase record on every sign-in, and that
 * projection outlives the grant: clearing `app_metadata` upstream leaves
 * `role=admin` sitting on the record, `authRule = "role != ''"` still passing,
 * and any break-glass password ever issued still working. An offboarding
 * command that does not offboard is worse than none, because it is believed.
 *
 * So: clear the role AND rotate the local password. Rotating it changes the
 * record's tokenKey, which invalidates every live PocketBase session for that
 * person immediately — not within the hour, immediately.
 *
 * @param slugs which instances to sweep; empty means every one the box knows.
 */
async function sweepLocalAccounts(email, slugs = []) {
  const dir = join(homedir(), '.config', 'brotea');
  const files = readdirSync(dir)
    .filter((f) => /^pb-.+\.env$/.test(f))
    .filter((f) => !slugs.length || slugs.includes(f.replace(/^pb-|\.env$/g, '')));
  const swept = [];
  for (const file of files) {
    const slug = file.replace(/^pb-|\.env$/g, '');
    const src = readFileSync(join(dir, file), 'utf8');
    const p = (k) => (src.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
    let su;
    try {
      su = await fetch(`${p('PB_URL')}/api/collections/_superusers/auth-with-password`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identity: p('PB_ADMIN_EMAIL'), password: p('PB_ADMIN_PASS') }),
      }).then((r) => r.json());
    } catch {
      log(`! ${slug}: unreachable — its local account was NOT revoked`);
      continue;
    }
    if (!su?.token) { log(`! ${slug}: superuser auth failed — its local account was NOT revoked`); continue; }
    const H = { 'Content-Type': 'application/json', Authorization: su.token };
    const found = await fetch(
      `${p('PB_URL')}/api/collections/users/records?filter=${encodeURIComponent(`email="${email}"`)}`,
      { headers: H },
    ).then((r) => r.json()).catch(() => ({}));
    for (const rec of found.items ?? []) {
      const dead = randomBytes(30).toString('base64url');
      const r = await fetch(`${p('PB_URL')}/api/collections/users/records/${rec.id}`, {
        method: 'PATCH', headers: H,
        body: JSON.stringify({ role: '', password: dead, passwordConfirm: dead }),
      });
      if (r.status >= 300) { log(`! ${slug}: could not revoke ${rec.id} (${r.status})`); continue; }
      swept.push(slug);
    }
  }
  return swept;
}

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
  const bits = [
    b.superadmin === true ? 'SUPERADMIN (grants access)' : null,
    b.staff === true ? 'STAFF (admin everywhere)' : null,
    ...apps,
  ].filter(Boolean);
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
// Fleet-wide or nothing: there is no per-app superadmin, because a superadmin
// who can hand out access in one app and not another is a distinction nobody
// keeps straight.
if (flag('--superadmin')) { brotea.superadmin = true; changed = true; }
if (flag('--not-superadmin')) { delete brotea.superadmin; changed = true; }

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
  delete brotea.superadmin;
  delete brotea.staff;
  brotea.apps = {};
  changed = true;
}

// Upstream first, then the apps: if the sweep fails halfway, the identity has
// already lost the grant, so a later sign-in cannot re-project the role.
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

// -- reach the apps ---------------------------------------------------------------------
if (flag('--revoke-all') || flag('--disable') || (app && flag('--revoke'))) {
  const swept = await sweepLocalAccounts(email, app && flag('--revoke') ? [app] : []);
  log(swept.length
    ? `local account cleared and password rotated in: ${[...new Set(swept)].join(', ')} ✓`
    : 'no local account found in any app (nothing to clear)');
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
