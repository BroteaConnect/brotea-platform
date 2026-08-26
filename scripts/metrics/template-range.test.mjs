// The template was the last surface of the chassis with no version. These are
// the four answers the composer can give a brick that asks for one, and the
// only dangerous one is a yes it cannot justify.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmpVersions, parseRange, templateVerdict } from '../lib/template-range.mjs';

test('a brick that does not care is never refused', () => {
  assert.deepEqual(templateVerdict({ have: '1.0.0' }), { ok: true, code: 'ok', reason: null });
  assert.equal(templateVerdict({ need: null, have: undefined }).ok, true);
});

test('a range is a minimum, never an exact pin', () => {
  assert.equal(parseRange('>=1.1.0'), '1.1.0');
  assert.equal(parseRange('1.1.0'), '1.1.0', 'a bare version reads as >= too, like `requires` does');
  assert.equal(parseRange('^2.0'), '2.0');
  assert.equal(templateVerdict({ need: '>=1.0.0', have: '2.3.0' }).ok, true, 'newer satisfies older');
});

test('an app on an older template is refused, and told what it has', () => {
  const v = templateVerdict({ need: '>=1.1.0', have: '1.0.0', stack: 'astro' });
  assert.equal(v.ok, false);
  assert.equal(v.code, 'behind');
  assert.match(v.reason, /needs template astro@>=1\.1\.0, but this app was scaffolded from astro@1\.0\.0/);
});

test('an unrecorded template version is refused, NOT assumed to be current', () => {
  // Every app in the fleet predates this field. Backfilling it with today's
  // version would assert they were scaffolded from today's template, which is
  // the one claim nobody can check — and a lockfile that lies is worse than a
  // lockfile that is missing something.
  const v = templateVerdict({ need: '>=1.1.0', have: undefined, stack: 'astro' });
  assert.equal(v.ok, false);
  assert.equal(v.code, 'unrecorded');
  assert.match(v.reason, /does not record which template version/);
  assert.match(v.reason, /re-scaffold/);
});

test('a malformed requirement is refused, because a typo would mean "no requirement"', () => {
  // The same failure `render` had before #73: a value the composer does not
  // understand quietly becoming a no-op.
  for (const need of ['latest', '>=', 'v1.2.0', 'astro@1.0.0']) {
    const v = templateVerdict({ need, have: '9.9.9' });
    assert.equal(v.ok, false, `'${need}' must not pass`);
    assert.equal(v.code, 'malformed');
  }
});

test('cmpVersions treats missing parts as zero', () => {
  assert.equal(cmpVersions('1.1', '1.1.1'), -1);
  assert.equal(cmpVersions('1.10.0', '1.9.0'), 1, 'not a string compare');
  assert.equal(cmpVersions('2.0.0', '2.0.0'), 0);
});
