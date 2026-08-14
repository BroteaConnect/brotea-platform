// Unit tests for the authorization decision behind the PocketBase bridge.
//
// `brotea-roles.js` is a plain CommonJS module that the hook `require()`s from
// inside its handler (a PocketBase handler runs in an isolated VM and cannot
// see its own file's top level — that mistake cost one 400 in the canary). The
// same file is what node loads here, so what is tested is what runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveRole, displayName, ALLOWED_ROLES } = require('../pb/hooks/brotea-roles.js');

test('a Brotea staff member is admin in any app', () => {
  assert.equal(resolveRole({ brotea: { staff: true } }, 'inmobiliaria-crm'), 'admin');
  assert.equal(resolveRole({ brotea: { staff: true } }, 'anything-else'), 'admin');
});

test('an explicit per-app role wins over staff', () => {
  const meta = { brotea: { staff: true, apps: { toby: 'member' } } };
  assert.equal(resolveRole(meta, 'toby'), 'member');
  assert.equal(resolveRole(meta, 'other'), 'admin');
});

test('an explicit empty role locks a staff member out of one app', () => {
  // This is the only way to say "everywhere except here", so it must not be
  // swallowed by the staff fallback.
  const meta = { brotea: { staff: true, apps: { 'client-hr': '' } } };
  assert.equal(resolveRole(meta, 'client-hr'), '');
});

test('a client user only reaches the apps they are named in', () => {
  const meta = { brotea: { apps: { 'inmobiliaria-crm': 'member' } } };
  assert.equal(resolveRole(meta, 'inmobiliaria-crm'), 'member');
  assert.equal(resolveRole(meta, 'document-manager'), '');
});

test('an identity with no brotea metadata has no role anywhere', () => {
  for (const meta of [undefined, null, {}, { brotea: {} }, { brotea: { apps: {} } }]) {
    assert.equal(resolveRole(meta, 'any-app'), '');
  }
});

test('metadata cannot smuggle a role through a non-string value', () => {
  // A truthy object in `apps[slug]` must not become a role by accident.
  assert.equal(resolveRole({ brotea: { apps: { app: { admin: true } } } }, 'app'), '');
  assert.equal(resolveRole({ brotea: { apps: { app: true } } }, 'app'), '');
});

test('staff:true is required literally, not merely truthy', () => {
  assert.equal(resolveRole({ brotea: { staff: 'yes' } }, 'app'), '');
  assert.equal(resolveRole({ brotea: { staff: 1 } }, 'app'), '');
});

test('only admin and member ever mint a session', () => {
  assert.deepEqual(ALLOWED_ROLES, ['admin', 'member']);
  // whatever resolveRole returns for junk must fall outside that list
  assert.equal(ALLOWED_ROLES.includes(resolveRole({ brotea: { apps: { a: 'superadmin' } } }, 'a')), false);
});

test('the display name degrades to the address, never to undefined', () => {
  assert.equal(displayName({ user_metadata: { full_name: 'Ada' }, email: 'a@b.c' }), 'Ada');
  assert.equal(displayName({ user_metadata: { name: 'Ada' } }), 'Ada');
  assert.equal(displayName({ email: 'a@b.c' }), 'a@b.c');
  assert.equal(displayName({}), '');
});

// -- second factor ---------------------------------------------------------------
// The hole these pin down: Supabase happily issues a live token at `aal1` when
// someone signs in with a password and never completes their TOTP challenge.

const { mfaVerdict } = require('../pb/hooks/brotea-roles.js');
const withFactor = { factors: [{ id: 'f1', status: 'verified' }] };

test('enrolling MFA and then skipping it is refused', () => {
  assert.equal(mfaVerdict({ aal: 'aal1' }, withFactor, 'admin', false), 'second factor not completed');
  assert.equal(mfaVerdict({}, withFactor, 'member', false), 'second factor not completed');
});

test('a completed second factor passes', () => {
  assert.equal(mfaVerdict({ aal: 'aal2' }, withFactor, 'admin', false), null);
});

test('an unverified factor does not lock anybody out', () => {
  // half-finished enrolment is not enrolment: refusing here would strand
  // whoever abandoned the flow midway
  const half = { factors: [{ id: 'f1', status: 'unverified' }] };
  assert.equal(mfaVerdict({ aal: 'aal1' }, half, 'admin', false), null);
});

test('without factors, aal1 is all there is — and it passes by default', () => {
  assert.equal(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'admin', false), null);
});

test('a user with no factors field is treated as unenrolled, not as broken', () => {
  // Supabase omits `factors` entirely until one is enrolled. Reading its
  // absence as "cannot verify" locks out everyone without MFA — measured on the
  // canary, where it refused every sign-in.
  for (const u of [{}, null, { factors: 'nope' }]) {
    assert.equal(mfaVerdict({ aal: 'aal1' }, u, 'admin', false), null);
  }
});

test('the strict flag refuses an admin with no second factor at all', () => {
  assert.match(String(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'admin', true)), /administrators/);
  // …and leaves everybody else alone
  assert.equal(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'member', true), null);
});

test('a missing aal claim is read as aal1, never as satisfied', () => {
  assert.equal(mfaVerdict({}, withFactor, 'admin', false), 'second factor not completed');
  assert.equal(mfaVerdict(null, withFactor, 'admin', false), 'second factor not completed');
});

test('the strict flag still applies to a user with an empty factor list', () => {
  assert.match(String(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'admin', true)), /administrators/);
});
