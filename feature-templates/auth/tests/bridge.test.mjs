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

test('a role invented in metadata never mints a session', () => {
  // The closed set is the whole point: a per-app entry saying "root" — or
  // "superadmin", which IS a real role but is not grantable per app — resolves
  // to a string the bridge will not accept.
  for (const invented of ['root', 'owner', 'Admin']) {
    assert.equal(ALLOWED_ROLES.includes(resolveRole({ brotea: { apps: { a: invented } } }, 'a')), false);
  }
});

test('superadmin cannot be granted per app', () => {
  // Fleet-wide or nothing: a per-app superadmin could hand out access in one
  // app and not another, which is a distinction nobody would keep straight.
  assert.equal(resolveRole({ brotea: { apps: { a: 'superadmin' } } }, 'a'), '');
  assert.equal(resolveRole({ brotea: { superadmin: true } }, 'a'), 'superadmin');
});

test('an explicit empty per-app entry still locks a staff member out', () => {
  assert.equal(resolveRole({ brotea: { staff: true, apps: { a: '' } } }, 'a'), '');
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

test('the obligation refuses an admin with no second factor at all', () => {
  assert.match(String(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'admin', 'admin')), /second factor/);
  // …and leaves everybody weaker alone
  assert.equal(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'member', 'admin'), null);
});

test('THE REGRESSION: the strongest role must not skip the strictest check', () => {
  // The obligation used to be a boolean tested as `role === 'admin'`, and since
  // 1.3.0 a fleet superadmin resolves to 'superadmin'. So the one identity that
  // can grant itself into every app in the fleet was the one exempted from
  // carrying a second factor.
  assert.match(String(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'superadmin', 'admin')), /second factor/);
});

test('the obligation is a level, so the team can be held to it before clients are', () => {
  // superadmin is the credential that reaches every app there is and belongs to
  // the team; an app admin is a client's own staff on a live system. A boolean
  // cannot tell those two apart, which is why this is a role and not a switch.
  const none = { factors: [] };
  assert.match(String(mfaVerdict({ aal: 'aal1' }, none, 'superadmin', 'superadmin')), /second factor/);
  assert.equal(mfaVerdict({ aal: 'aal1' }, none, 'admin', 'superadmin'), null, 'clients are not obliged yet');
  assert.equal(mfaVerdict({ aal: 'aal1' }, none, 'member', 'superadmin'), null);

  // …and 'member' obliges the whole app.
  for (const role of ['superadmin', 'admin', 'member']) {
    assert.match(String(mfaVerdict({ aal: 'aal1' }, none, role, 'member')), /second factor/, role);
  }
});

test('an unset or unknown level obliges nobody', () => {
  // A typo must mean "no requirement" loudly rather than "everyone", which
  // would lock out an entire app on a misspelling.
  for (const level of ['', undefined, null, false, 'ADMIN', 'owner', 'true']) {
    assert.equal(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'superadmin', level), null, String(level));
  }
});

test('the boolean it replaced still means what it meant', () => {
  // An instance may still carry BROTEA_REQUIRE_MFA_FOR_ADMIN=true. Silently
  // ceasing to enforce would be the worst possible way to ship this.
  assert.match(String(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'admin', true)), /second factor/);
  assert.equal(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'member', true), null);
});

test('a missing aal claim is read as aal1, never as satisfied', () => {
  assert.equal(mfaVerdict({}, withFactor, 'admin', false), 'second factor not completed');
  assert.equal(mfaVerdict(null, withFactor, 'admin', false), 'second factor not completed');
});

test('the obligation still applies to a user with an empty factor list', () => {
  assert.match(String(mfaVerdict({ aal: 'aal1' }, { factors: [] }, 'admin', 'admin')), /second factor/);
});

// -- superadmin ------------------------------------------------------------------
// The right to hand out access. It is a FLEET fact, so it outranks per-app
// entries: being told "member in toby" cannot take away the ability to
// administer who may enter toby.

const { roleReaches } = require('../pb/hooks/brotea-roles.js');

test('a superadmin is superadmin everywhere', () => {
  const meta = { brotea: { superadmin: true } };
  assert.equal(resolveRole(meta, 'anything'), 'superadmin');
  assert.equal(resolveRole(meta, 'another-app'), 'superadmin');
});

test('superadmin outranks a per-app entry, including an empty one', () => {
  const meta = { brotea: { superadmin: true, apps: { toby: 'member', 'client-hr': '' } } };
  assert.equal(resolveRole(meta, 'toby'), 'superadmin');
  assert.equal(resolveRole(meta, 'client-hr'), 'superadmin');
});

test('superadmin is required literally, like staff', () => {
  assert.equal(resolveRole({ brotea: { superadmin: 'yes' } }, 'app'), '');
  assert.equal(resolveRole({ brotea: { superadmin: 1 } }, 'app'), '');
});

test('the role set stays closed and ordered, strongest first', () => {
  assert.deepEqual(ALLOWED_ROLES, ['superadmin', 'admin', 'member']);
});

test('roleReaches ranks by that order and refuses anything outside it', () => {
  assert.equal(roleReaches('superadmin', 'admin'), true);
  assert.equal(roleReaches('admin', 'admin'), true);
  assert.equal(roleReaches('member', 'admin'), false);
  assert.equal(roleReaches('admin', 'superadmin'), false);
  // an unknown role never reaches anything — no "root", no typo'd "Admin"
  assert.equal(roleReaches('root', 'member'), false);
  assert.equal(roleReaches('', 'member'), false);
  assert.equal(roleReaches('admin', 'nonsense'), false);
});
