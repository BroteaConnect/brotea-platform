// The rule compiler is the one place where a typo becomes an open door, so it
// is tested the way a lock is tested: by trying to open it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileAccess, compileRule, withImmutable, POLICIES } from '../lib/access.mjs';

test('public is an empty rule, and nothing else is', () => {
  assert.equal(compileRule('public'), '');
  // The bug this exists to prevent: `""` is PocketBase's default AND its
  // "anyone" — so an omission and a decision looked identical.
  assert.notEqual(compileRule('signed-in'), '');
  assert.notEqual(compileRule('nobody'), '');
});

test('an unlisted action is superusers-only, never open', () => {
  const rules = compileAccess({ list: 'public' });
  assert.equal(rules.listRule, '');
  for (const action of ['viewRule', 'createRule', 'updateRule', 'deleteRule']) {
    assert.equal(rules[action], null, `${action} must default closed`);
  }
});

test('signed-in is not authorization, and role:member says so out loud', () => {
  assert.equal(compileRule('signed-in'), '@request.auth.id != ""');
  assert.equal(compileRule('role:member'), '@request.auth.role != ""');
});

test('admin includes superadmin, because superadmin outranks admin', () => {
  const rule = compileRule('role:admin');
  assert.match(rule, /"admin"/);
  assert.match(rule, /"superadmin"/);
  // and the reverse is not true
  assert.doesNotMatch(compileRule('role:superadmin'), /"admin"/);
});

test('own requires a session as well as ownership', () => {
  const rule = compileRule('own', { owner: 'created_by' });
  assert.match(rule, /@request\.auth\.id != ""/);
  assert.match(rule, /created_by = @request\.auth\.id/);
  // Without the session check, an anonymous request whose body sets the owner
  // field would satisfy the comparison.
});

test('a typo is refused, not silently treated as public', () => {
  for (const typo of ['signedin', 'admin', 'Public', 'role:root', '']) {
    assert.throws(() => compileRule(typo), /unknown policy/, `'${typo}' should throw`);
  }
});

test('the escape hatch must be an object, so it cannot be typed by accident', () => {
  assert.equal(compileRule({ raw: 'estado = "publicada"' }), 'estado = "publicada"');
  assert.throws(() => compileRule({ rule: 'nope' }), /expected \{ raw/);
});

test('immutable fields are appended, and never open a closed rule', () => {
  assert.equal(
    withImmutable('@request.auth.id != ""', ['role']),
    '@request.auth.id != "" && @request.body.role:isset = false',
  );
  // a superusers-only rule stays superusers-only
  assert.equal(withImmutable(null, ['role']), null);
  // and a public rule keeps the guard rather than losing it to an empty string
  assert.equal(withImmutable('', ['role']), '@request.body.role:isset = false');
});

test('every documented policy compiles', () => {
  for (const p of POLICIES) {
    assert.doesNotThrow(() => compileRule(p, { owner: 'user' }), `${p} must compile`);
  }
});
