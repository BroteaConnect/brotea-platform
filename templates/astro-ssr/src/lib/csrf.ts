// Double-submit CSRF, the whole of it.
//
// Astro's own origin check cannot be used behind the node adapter (see the
// comment in astro.config.mjs: it compares the browser's domain against the
// container's `http://localhost` and answers 403 to every post), so this is the
// protection, not a second layer on top of one.
//
// How it works: the server puts a random token in a cookie the page can read,
// every form echoes it back in a hidden field, and a request whose two copies
// disagree is refused. A third-party site can make a browser SEND the cookie;
// it cannot READ it, so it cannot fill in the field.
//
// Self-contained on purpose — no relative imports — which is what lets
// `node --test` load it through load-ts.mjs without a build.
import { randomBytes, timingSafeEqual } from 'node:crypto';

/** Readable by the page: its value is not secret to someone already on it. */
export const CSRF_COOKIE = 'brotea_csrf';
export const CSRF_FIELD = 'csrf';

export const newCsrf = (): string => randomBytes(24).toString('base64url');

/** Constant-time, and false for anything that is not two equal-length strings. */
export function csrfMatches(fromCookie: unknown, fromForm: unknown): boolean {
  if (typeof fromCookie !== 'string' || typeof fromForm !== 'string') return false;
  // timingSafeEqual throws on different lengths, so the length is checked
  // first — and a length difference is not a secret worth protecting.
  if (fromCookie.length === 0 || fromCookie.length !== fromForm.length) return false;
  return timingSafeEqual(Buffer.from(fromCookie), Buffer.from(fromForm));
}
