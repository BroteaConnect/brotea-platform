#!/usr/bin/env node
// auth-breakglass.mjs — the way back in when the identity plane is unreachable.
//
//   node scripts/auth-breakglass.mjs <slug> --email <address>   open the door
//   node scripts/auth-breakglass.mjs <slug> --email <address> --revoke  close it
//   node scripts/auth-breakglass.mjs <slug> --list              who has a door open
//
// Why this exists: identities live at Supabase now, and every app's sign-in
// starts there. If Supabase is down, suspended or misconfigured, NOBODY can
// enter any app — the PocketBase records exist but carry random passwords that
// no human has ever seen. A plan B that has never been written down is not a
// plan B.
//
// What it does: sets a fresh random password on an existing PocketBase user
// record and prints it ONCE. The person then signs in with the app's emergency
// form, which talks to PocketBase directly and never touches Supabase.
//
// What it deliberately does NOT do: grant roles. The record keeps whatever role
// it already had, and `users.authRule = "role != ''"` still applies — an
// emergency is not a reason to become an administrator. Roles are
// scripts/auth-grant.mjs's job, and that one needs Supabase to be up.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('-'));
const value = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1] ?? null; };
const email = value('--email');
const revoke = args.includes('--revoke');
const listOnly = args.includes('--list');
if (!slug || (!email && !listOnly)) {
  console.error('usage: auth-breakglass.mjs <slug> --email <address> [--revoke] | --list');
  process.exit(64);
}

const log = (m) => console.log(`[breakglass:${slug}] ${m}`);
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };

const credFile = join(homedir(), '.config', 'brotea', `pb-${slug}.env`);
if (!existsSync(credFile)) die(`missing ${credFile}`);
const creds = readFileSync(credFile, 'utf8');
const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
const PB = pick('PB_URL');

const auth = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identity: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') }),
}).then((r) => r.json()).catch(() => ({}));
if (!auth.token) die('superuser auth failed — is the instance up?');
const H = { 'Content-Type': 'application/json', Authorization: auth.token };

const users = await fetch(`${PB}/api/collections/users/records?perPage=200`, { headers: H }).then((r) => r.json());

if (listOnly) {
  for (const u of users.items ?? []) {
    console.log(`  ${String(u.email).padEnd(34)} role=${u.role || '(none)'}  breakglass=${u.breakglass_at || '—'}`);
  }
  process.exit(0);
}

const user = (users.items ?? []).find((u) => String(u.email).toLowerCase() === email.toLowerCase());
if (!user) {
  die(`no PocketBase record for ${email} in ${slug}.\n`
    + '  Emergency access can only reopen a door that already exists: the record is\n'
    + '  created the first time that identity signs in normally. There is no way to\n'
    + '  bootstrap a brand-new operator while the identity plane is down, and\n'
    + '  pretending otherwise would be the more dangerous design.');
}
if (!user.role) die(`${email} has no role in ${slug} — refusing (authRule would reject the session anyway)`);

const password = revoke ? randomBytes(30).toString('base64url') : randomBytes(12).toString('base64url');
const r = await fetch(`${PB}/api/collections/users/records/${user.id}`, {
  method: 'PATCH', headers: H,
  body: JSON.stringify({ password, passwordConfirm: password }),
});
if (r.status >= 300) die(`could not set the password: ${r.status} ${(await r.text()).slice(0, 160)}`);

if (revoke) {
  // Not "no password" — PocketBase auth records must have one. A long random
  // value nobody has seen is the same thing in practice, and it keeps the
  // account usable through the normal SSO path.
  log('emergency password replaced with an unknowable one ✓');
  process.exit(0);
}

// Prove it before printing it: an emergency credential that turns out not to
// work is worse than none, because it is discovered during the emergency.
const test = await fetch(`${PB}/api/collections/users/auth-with-password`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identity: email, password }),
});
if (test.status !== 200) die(`the password was set but sign-in failed (${test.status}) — not printing a credential that does not work`);

console.log('');
console.log(`  ${email}   role=${user.role}`);
console.log(`  ${password}`);
console.log('');
log('valid until you run --revoke. It reaches this app ONLY, and only through');
log('the emergency form — every other app keeps needing Supabase.');
