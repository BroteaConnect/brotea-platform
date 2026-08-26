// The gate every app runs on its own model. Each case is an incident: the
// fleet-wide open registration of 2026-08-14, the member who promoted himself
// to admin with one PATCH, and the collection that until 2026-08-26 no brick
// declared — which made the nightly audit's comparison vacuous for the one
// table that mattered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findings, DB_DECLARES_USERS } from '../../quality/schema-gate.mjs';

const usersOk = { name: 'users', type: 'auth', fields: [], rules: { list: 'id = @request.auth.id', view: 'id = @request.auth.id', create: null, update: null, delete: null } };
const withDb = (v = DB_DECLARES_USERS) => ({ features: { db: { version: v } } });

test('a sound model has nothing to say', () => {
  assert.deepEqual(findings(withDb(), { collections: [usersOk] }), []);
});

test('an app with no database is not asked about a users table', () => {
  assert.deepEqual(findings({ features: { analytics: { version: '1.0.0' } } }, null), []);
});

test('THE REGRESSION: a database whose users collection nobody declares', () => {
  // Undeclared means PocketBase's defaults stand and nothing re-applies
  // anything. `f4-canary` had db, auth and admin-users and no pb/ directory.
  const [f] = findings(withDb(), null);
  assert.match(f, /no pb\/schema\.json/);
  const [g] = findings(withDb(), { collections: [{ name: 'leads' }] });
  assert.match(g, /does not carry it/);
});

test('an app on a db older than the declaration is not blamed for lacking it', () => {
  // Sequencing, not leniency: the gate keys off the version that introduced the
  // capability, so syncing it before brick-sync cannot turn a repo red for
  // missing something its brick does not ship yet.
  assert.deepEqual(findings(withDb('1.2.0'), null), []);
});

test('open self-registration is refused however it is spelled', () => {
  for (const create of ['', '@request.auth.id != ""', 'public']) {
    const r = findings(withDb(), { collections: [{ ...usersOk, rules: { ...usersOk.rules, create } }] });
    assert.ok(r.some((f) => /users\.create/.test(f)), `create: ${JSON.stringify(create)} must be refused`);
  }
  const viaAccess = findings(withDb(), { collections: [{ name: 'users', type: 'auth', access: { create: 'public' } }] });
  assert.ok(viaAccess.some((f) => /users\.create/.test(f)), 'the readable spelling is checked too');
});

test('"you may edit yourself" is "you may edit your own role"', () => {
  // PocketBase rules are per RECORD, not per FIELD. Its default
  // `id = @request.auth.id` let a member PATCH the role column of their own row.
  const r = findings(withDb(), {
    collections: [{ ...usersOk, rules: { ...usersOk.rules, update: 'id = @request.auth.id' } }],
  });
  assert.equal(r.length, 1);
  assert.match(r[0], /users\.update .* per record/);
});

test('a raw empty rule must be named, not typed', () => {
  const r = findings(withDb(), { collections: [usersOk, { name: 'leads', rules: { create: '' } }] });
  assert.match(r[0], /leads\.rules\.create is "" /);
  assert.match(r[0], /"access": \{ "create": "public" \}/);
  // The named version is a decision the nightly audit can read, so it passes.
  assert.deepEqual(findings(withDb(), { collections: [usersOk, { name: 'leads', access: { create: 'public' } }] }), []);
});

test('an auth collection typed as base would be rejected by PocketBase itself', () => {
  const r = findings(withDb(), { collections: [{ ...usersOk, type: 'base' }] });
  assert.match(r[0], /"type": "auth"/);
});
