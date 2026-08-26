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
//     403 -> valid identity, but no role in THIS app — or a second factor that
//            was enrolled and then skipped (see brotea-roles.js)
//
// The access token is never trusted on its face: it is handed back to Supabase
// (`GET /auth/v1/user`), which is the only party that can say whether it is
// live, unexpired and unrevoked. That costs one HTTP call per login — not per
// request — and it means this instance holds no signing secret at all. A
// leaked hook file leaks nothing.
//
// The role decision itself lives in brotea-roles.js — see that file for why.
//
// Runtime configuration (Coolify env vars on the pb-<slug> application, set by
// scripts/auth-provision.mjs — NOT build args, PocketBase reads them at boot):
//   BROTEA_SUPABASE_URL       https://<ref>.supabase.co
//   BROTEA_SUPABASE_ANON_KEY  the publishable key (public by design)
//   BROTEA_APP_SLUG           which app this instance serves, e.g. "inmobiliaria-crm"

// The guard keeps the file requirable outside PocketBase (tooling, syntax
// checks) without registering anything.
if (typeof routerAdd === 'function') {
  routerAdd('POST', '/api/brotea-auth', (e) => {
    // Inside the handler on purpose: this callback runs in its own isolated VM
    // and cannot see the top level of this file. A helper defined out there is
    // a ReferenceError at request time — and only at request time.
    const { resolveRole, displayName, mfaVerdict, ALLOWED_ROLES } = require(`${__hooks}/brotea-roles.js`);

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

    // 2b. Second factor. The claims are read WITHOUT verifying the signature,
    //     which is sound only because step 1 already made Supabase vouch for
    //     this exact token: what is inside it is then Supabase's own word.
    let claims = {};
    try {
      claims = $security.parseUnverifiedJWT(accessToken);
    } catch (err) {
      return e.json(401, { message: 'invalid identity token' });
    }
    const mfaProblem = mfaVerdict(
      claims,
      user,
      role,
      // A level: 'superadmin' | 'admin' | 'member'. The old boolean is still
      // honoured so an instance carrying it keeps enforcing what it enforced.
      $os.getenv('BROTEA_REQUIRE_MFA_FROM')
        || ($os.getenv('BROTEA_REQUIRE_MFA_FOR_ADMIN') === 'true' ? 'admin' : ''),
    );
    if (mfaProblem) {
      console.log(`[brotea-auth] mfa refused for ${sub}: ${mfaProblem}`);
      return e.json(403, { message: mfaProblem });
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
      // MIGRATION: an app that existed before SSO already has local accounts,
      // and their e-mail is the only thing tying them to the identity that is
      // now signing in. Adopt such a record instead of creating a second one —
      // PocketBase's unique index on email would reject it anyway, so the
      // alternative is not "two accounts", it is "the first SSO login of every
      // migrated operator fails with a 409".
      //
      // Only UNCLAIMED records are adoptable (`supabase_id = ''`): a record
      // already tied to another identity must never change hands, or an
      // attacker who can register the same address upstream would inherit
      // somebody else's account.
      try {
        const orphan = $app.findFirstRecordByFilter(
          'users',
          "email = {:email} && supabase_id = ''",
          { email },
        );
        if (orphan) {
          orphan.set('supabase_id', sub);
          record = orphan;
          console.log(`[brotea-auth] adopted pre-SSO account ${orphan.id} for ${email}`);
        }
      } catch (err) {
        // not found — fall through and create
      }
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
