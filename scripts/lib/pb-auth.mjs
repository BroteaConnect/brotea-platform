// pb-auth.mjs — one superuser login against a PocketBase instance, and the
// only place in the factory that knows the login is rate limited.
//
// Two things this exists for, both found closing F0 of the social factory on
// 2026-08-26:
//
// - Installing the `auth` brick ENABLES PocketBase's rate limiter (it ships
//   sensible rules with the whole feature off, and `auth-provision.mjs` turns
//   it on to protect the unauthenticated /api/brotea-auth bridge). Switching it
//   on also arms the stock `*:auth` rule — **2 requests per 3 seconds** — which
//   nobody chose and which applies to the superuser login too. Measured on
//   pb-social-canary: logins 1 and 2 return 200, 3 and 4 return 429, and a
//   3.5s pause clears the window. So any tool that logs in twice in a burst
//   against the same instance now fails, and `pb-schema.mjs` run twice in a
//   row — which the F0 gate REQUIRES, idempotence being the whole assertion —
//   is exactly that tool.
// - A failed login reported no status. `✖ superuser auth failed` reads as a
//   wrong password, so a rate limit spent an afternoon looking like a
//   credentials problem. The status is now part of the failure.
//
// The limit itself is not the bug and is not weakened here: 2 logins per 3
// seconds is a good brute-force wall. The clients were wrong to treat a
// closed window as a dead end.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Trade superuser credentials for a PocketBase token, waiting out `*:auth`.
 *
 * Retries ONLY on 429: a 400 is a bad password and no amount of patience
 * fixes it. Waits just past the 3s window, then backs off, so the common case
 * (a second login moments after the first) costs one pause and not a retry
 * storm.
 *
 * @param {{url: string, email: string, password: string}} creds
 * @param {{attempts?: number, log?: (m: string) => void}} [opts]
 * @returns {Promise<{token: string|null, status: number, waited: number}>}
 *   `token` is null on failure; `status` is the last HTTP status seen (0 if
 *   the instance never answered), `waited` the milliseconds spent pausing.
 */
export async function superuserToken(creds, { attempts = 4, log } = {}) {
  const url = String(creds.url).replace(/\/+$/, '');
  let status = 0;
  let waited = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const res = await fetch(`${url}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: creds.email, password: creds.password }),
      signal: AbortSignal.timeout(20_000),
    });
    status = res.status;
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      // A 200 with no token is not a success, and callers used to read it as
      // one because they only ever looked at `.token`.
      if (data.token) return { token: data.token, status, waited };
      return { token: null, status, waited };
    }
    if (status !== 429 || attempt === attempts) break;
    // The window is 3s wide; 3.5 clears it without trusting the clocks to
    // agree. Widen it if the instance is still saying no.
    const pause = 3_500 * attempt;
    if (log) log(`rate limited by the instance (429), waiting ${pause}ms for the auth window`);
    await sleep(pause);
    waited += pause;
  }
  return { token: null, status, waited };
}

/** A one-line reason a caller can print, with the status it actually got. */
export function authFailure(status) {
  if (status === 429) return 'superuser auth is rate limited (HTTP 429) — the `*:auth` window did not clear';
  if (status === 0) return 'the instance never answered the superuser login';
  return `superuser auth failed (HTTP ${status})`;
}
