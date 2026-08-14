// The field vocabulary exists to remember four PocketBase details that have
// each cost the fleet a debugging session. These assertions are those details.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileField, compileFields, TYPES } from '../lib/fields.mjs';

test('a select carries its values, because one without them accepts nothing', () => {
  const f = compileField({ name: 'network', select: ['youtube', 'tiktok'] });
  assert.equal(f.type, 'select');
  assert.deepEqual(f.values, ['youtube', 'tiktok']);
  assert.equal(f.maxSelect, 1, 'single by default');
});

test('a relation is single unless it says otherwise', () => {
  // Without maxSelect PocketBase makes it multi-value, so a field that reads
  // as "one post" quietly holds an array.
  assert.equal(compileField({ name: 'post', relation: 'posts' }).maxSelect, 1);
  assert.equal(compileField({ name: 'tags', relation: 'tags', many: true }).maxSelect, 99);
  assert.equal(compileField({ name: 'post', relation: 'posts' }).collection, 'posts');
});

test('timestamps are added, because PocketBase 0.23 does not', () => {
  const fields = compileFields({ fields: [{ name: 'title', text: true }] });
  const names = fields.map((f) => f.name);
  assert.deepEqual(names, ['title', 'created', 'updated']);
  assert.equal(fields.find((f) => f.name === 'updated').onUpdate, true);
  assert.equal(fields.find((f) => f.name === 'created').onUpdate, undefined);
});

test('a collection may opt out of timestamps, and a hand-written one is not doubled', () => {
  assert.deepEqual(compileFields({ timestamps: false, fields: [{ name: 'a', text: true }] }).map((f) => f.name), ['a']);
  const own = compileFields({ fields: [{ name: 'created', type: 'autodate', onCreate: true }] });
  assert.equal(own.filter((f) => f.name === 'created').length, 1);
});

test('long-hand PocketBase fields pass through untouched', () => {
  // The vocabulary is a shortcut for the common case, never a wall in front of
  // the real thing.
  const raw = { name: 'weird', type: 'json', maxSize: 2000000 };
  assert.deepEqual(compileField(raw), raw);
});

test('a field with no type is refused, not guessed', () => {
  assert.throws(() => compileField({ name: 'mystery' }), /declares no type/);
  assert.throws(() => compileField({ text: true }), /needs a name/);
});

test('a field claiming two types is refused', () => {
  assert.throws(() => compileField({ name: 'x', text: true, number: true }), /is one type/);
});

test('text length and required survive the expansion', () => {
  const f = compileField({ name: 'texto', text: 120, required: true });
  assert.equal(f.max, 120);
  assert.equal(f.required, true);
});

test('every documented type compiles to something PocketBase names', () => {
  const sample = { text: true, longtext: true, number: true, bool: true, email: true, url: true, date: true, select: ['a'], relation: 'x', file: true };
  for (const kind of Object.keys(TYPES)) {
    const f = compileField({ name: 'f', [kind]: sample[kind] });
    assert.ok(typeof f.type === 'string' && f.type.length, `${kind} must produce a type`);
  }
});
