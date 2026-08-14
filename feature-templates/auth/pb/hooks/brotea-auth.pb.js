/// <reference path="../pb_data/types.d.ts" />
//
// brotea-auth.pb.js — the bridge between one Brotea identity (Supabase Auth)
// and this app's PocketBase.
//
// Why a bridge at all: PocketBase can be an OAuth2/OIDC *client* but never a
// provider, and a collection rule can only evaluate `@request.auth` of its own
// instance. So SSO cannot mean "apps stop having users" — it means each app
// keeps a local user record that is *derived* from the central identity.
// This route is that derivation, and it is the only way such a record is born.
//
//   POST /api/brotea-auth   { "access_token": "<supabase access token>" }
//     200 -> { token, record }   a normal PocketBase auth token; every existing
//                                rule and client keeps working unchanged
//     401 -> the token is not valid for the Brotea project
//     403 -> valid identity, but no role in THIS app
//
// The access token is never trusted on its face: it is handed back to Supabase
// (`GET /auth/v1/user`), which is the only party that can say whether it is
// live, unexpired and unrevoked. That costs one HTTP call per login — not per
// request — and it means this instance holds no signing secret at all. A
// leaked hook file leaks nothing.
//
// Runtime configuration (Coolify env vars on the pb-<slug> application, set by
// scripts/auth-provision.mjs — NOT build args, PocketBase reads them at boot):
//   BROTEA_SUPABASE_URL       https://<ref>.supabase.co
//   BROTEA_SUPABASE_ANON_KEY  the publishable key (public by design)
//   BROTEA_APP_SLUG           which app this instance serves, e.g. "inmobiliaria-crm"

/**
 * Which role does this identity hold in this app?
 *
 * Source of truth is Supabase's `app_metadata`, which — unlike `user_metadata`
 * — can only be written with the service key. A user cannot promote themselves
 * by editing their own profile, which is exactly why authorization reads this
 * and nothing else.
 *
 *   app_metadata.brotea = {
 *     staff: true,                                  // Brotea team member
 *     apps: { "inmobiliaria-crm": "admin", "toby": "member" }
 *   }
 *
 * An explicit per-app entry always wins — including an empty one, which is how
 * a staff member is deliberately kept out of one app. Otherwise staff are
 * admins everywhere (the point of the whole exercise), and everybody else needs
 * to be named.
 *
 * Exported for the unit test; the PocketBase VM ignores module.exports.
 */
function resolveRole(appMetadata, slug) {
  const brotea = (appMetadata && appMetadata.brotea) || {};
  const apps = brotea.apps || {};
  if (Object.prototype.hasOwnProperty.call(apps, slug)) {
    const explicit = apps[slug];
    return typeof explicit === 'string' ? explicit.trim() : '';
  }
  return brotea.staff === true ? 'admin' : '';
}

/** Roles this bridge will mint a token for. Anything else is a 403. */
const ALLOWED_ROLES = ['admin', 'member'];

/** A display name, in the order of least-bad fallback. */
function displayName(user) {
  const meta = user.user_metadata || {};
  return String(meta.full_name || meta.name || user.email || '').slice(0, 100);
}

if (typeof routerAdd === 'function') {
  routerAdd('POST', '/api/brotea-auth', (e) => {
    const SUPABASE_URL = ($os.getenv('BROTEA_SUPABASE_URL') || '').replace(/\/+$/, '');
    const ANON_KEY = $os.getenv('BROTEA_SUPABASE_ANON_KEY') || '';
    const SLUG = $os.getenv('BROTEA_APP_SLUG') || '';
    if (!SUPABASE_URL || !ANON_KEY || !SLUG) {
      // Misconfiguration must not read as "wrong password" to the user, and
      // must not leak which of the three is missing.
      console.log('[brotea-auth] refusing: incomplete configuration');
      return e.json(503, { message: 'auth bridge not configured' });
    }

    const body = new DynamicModel({ access_token: '' });
    try {
      e.bindBody(body);
    } catch (err) {
      return e.json(400, { message: 'invalid body' });
    }
    const accessToken = String(body.access_token || '');
    if (!accessToken) return e.json(400, { message: 'access_token is required' });

    // 1. Ask Supabase who this is. Its answer is the only authentication here.
    let res;
    try {
      res = $http.send({
        url: `${SUPABASE_URL}/auth/v1/user`,
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}`, apikey: ANON_KEY },
        timeout: 10,
      });
    } catch (err) {
      console.log(`[brotea-auth] supabase unreachable: ${err}`);
      return e.json(503, { message: 'identity provider unreachable' });
    }
    if (res.statusCode !== 200) return e.json(401, { message: 'invalid identity token' });

    const user = res.json || {};
    const sub = String(user.id || '');
    const email = String(user.email || '');
    if (!sub) return e.json(401, { message: 'invalid identity token' });

    // 2. Authorize. A valid Brotea identity is not by itself an account here:
    //    without this check, enabling SSO would silently hand everyone in the
    //    project a user record in every app of the fleet.
    const role = resolveRole(user.app_metadata, SLUG);
    if (ALLOWED_ROLES.indexOf(role) === -1) {
      return e.json(403, { message: 'no access to this application' });
    }

    // 3. Find or create the local projection of that identity.
    const collection = $app.findCollectionByNameOrId('users');
    let record;
    try {
      record = $app.findFirstRecordByFilter('users', 'supabase_id = {:sub}', { sub });
    } catch (err) {
      record = null; // not found — PocketBase throws instead of returning null
    }
    if (!record) {
      record = new Record(collection);
      record.set('supabase_id', sub);
      // The local password is never used and never leaves this line: sign-in
      // happens at Supabase. It exists because PocketBase auth records require
      // one, and it is random so it can never be guessed into a second door.
      record.setPassword($security.randomString(40));
    }
    record.setEmail(email);
    record.set('name', displayName(user));
    record.set('role', role); // re-read on every login: revoking upstream lands here
    record.setVerified(true); // Supabase already verified the address
    try {
      $app.save(record);
    } catch (err) {
      // The realistic cause is PocketBase's unique index on email: a second
      // Brotea identity carrying an address that already belongs to a local
      // record. Saying so beats a 500 that looks like an outage.
      console.log(`[brotea-auth] cannot save user ${sub}: ${err}`);
      return e.json(409, { message: 'this address already belongs to another account here' });
    }

    // 4. Hand back a normal PocketBase token: existing clients and every
    //    collection rule keep working with no idea SSO was involved.
    return e.json(200, {
      token: record.newAuthToken(),
      record: {
        id: record.id,
        email: record.email(),
        name: record.get('name'),
        role: record.get('role'),
      },
    });
  });
}

if (typeof module !== 'undefined') module.exports = { resolveRole, displayName, ALLOWED_ROLES };
