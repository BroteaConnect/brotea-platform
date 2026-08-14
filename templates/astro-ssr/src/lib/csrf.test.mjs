// The CSRF check is the only thing standing between a form and a third-party
// site, because Astro's own origin check cannot run behind this adapter. So it
// is tested, and every assertion here is a way it could pass when it should
// not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { CSRF_COOKIE, CSRF_FIELD, csrfMatches, newCsrf } = await loadTs(new URL('./csrf.ts', import.meta.url));

test('a token matches itself and nothing else', () => {
  const token = newCsrf();
  assert.equal(csrfMatches(token, token), true);
  assert.equal(csrfMatches(token, newCsrf()), false);
});

test('missing halves never match', () => {
  const token = newCsrf();
  // A request with no cookie, or a form with no field, is exactly the shape of
  // a cross-site post. Neither may pass by comparing undefined to undefined.
  assert.equal(csrfMatches(undefined, token), false);
  assert.equal(csrfMatches(token, undefined), false);
  assert.equal(csrfMatches(undefined, undefined), false);
  assert.equal(csrfMatches('', ''), false);
  assert.equal(csrfMatches(null, null), false);
});

test('a length difference is refused rather than thrown', () => {
  // timingSafeEqual throws on unequal lengths; a throw inside the middleware is
  // a 500, and a 500 on every post is indistinguishable from an outage.
  assert.equal(csrfMatches('short', 'muchlongervalue'), false);
});

test('a form value that is not a string is refused', () => {
  // FormData.get() returns a File for a file input, and `File == string` is
  // never true — but it must not throw either.
  assert.equal(csrfMatches(newCsrf(), new File([], 'x')), false);
});

test('tokens are unguessable and stable in shape', () => {
  const many = new Set(Array.from({ length: 200 }, newCsrf));
  assert.equal(many.size, 200, 'every token is distinct');
  for (const t of many) assert.match(t, /^[A-Za-z0-9_-]{32}$/);
});

test('the cookie and field names are what the middleware and forms agree on', () => {
  assert.equal(CSRF_COOKIE, 'brotea_csrf');
  assert.equal(CSRF_FIELD, 'csrf');
});
