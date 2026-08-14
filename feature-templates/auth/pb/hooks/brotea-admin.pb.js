/// <reference path="../pb_data/types.d.ts" />
//
// brotea-admin.pb.js — granting and revoking access, from a browser, without
// ever putting the key that can do it in a browser.
//
// Handing out access needs Supabase's SERVICE key: `app_metadata` is writable
// with nothing else, which is precisely why authorization reads it. A panel
// that called Supabase directly would need that key in a static bundle, and the
// key that decides who is an administrator of every app in the fleet would be
// one "view source" away.
//
// So the panel talks to PocketBase and PocketBase talks to Supabase:
//
//   POST /api/brotea-admin/list                          -> every identity + its roles
//   POST /api/brotea-admin/grant  { email, app, role }    -> role in one app
//   POST /api/brotea-admin/grant  { email, superadmin }   -> fleet-wide
//   POST /api/brotea-admin/revoke { email, app? }         -> one app, or everywhere
//   POST /api/brotea-admin/invite { email }               -> create + magic link
//
// Every route requires a PocketBase session whose role is `superadmin`, which
// only `brotea-auth.pb.js` can mint and only Supabase metadata can cause. And
// every route is a no-op unless BROTEA_SUPABASE_SERVICE_KEY is set on THIS
// instance: the key lives in the one app that administers, not in every app.

if (typeof routerAdd === 'function') {
  // One handler, and it takes NOTHING from this scope. A route callback is
  // re-evaluated in a fresh VM: it sees its own parameter and the globals, and
  // nothing else. A `handler(action)` factory looked tidy and produced
  // `ReferenceError: action is not defined` on every request — reported, as
  // always, as a generic 400. So the action comes from the URL.
  const handler = (e) => {
    const {
      guard, config, sb, findByEmail, writeBrotea, audit,
    } = require(`${__hooks}/brotea-admin-lib.js`);
    const action = String(e.request.url.path).split('/').filter(Boolean).pop();

    const denied = guard(e);
    if (denied) return e.json(403, { message: denied });

    const cfg = config();
    if (!cfg.url || !cfg.service) {
      return e.json(503, { message: 'this instance is not configured to administer identities' });
    }

    const body = new DynamicModel({ email: '', app: '', role: '', superadmin: false });
    if (action !== 'list') {
      try {
        e.bindBody(body);
      } catch (err) {
        return e.json(400, { message: 'invalid body' });
      }
    }

    if (action === 'list') {
      const r = sb(cfg, '/admin/users?per_page=200');
      if (r.status !== 200) return e.json(502, { message: 'identity provider unreachable' });
      // Only what a panel needs. No tokens, no identities payload, no metadata
      // beyond the roles themselves.
      const users = (r.json.users || []).map((u) => ({
        email: u.email,
        created: u.created_at,
        last_sign_in: u.last_sign_in_at,
        disabled: !!u.banned_until,
        brotea: (u.app_metadata || {}).brotea || {},
      }));
      return e.json(200, { users });
    }

    const email = String(body.email || '').trim();
    if (!email) return e.json(400, { message: 'email is required' });

    if (action === 'invite') {
      const existing = findByEmail(cfg, email);
      if (existing) return e.json(409, { message: 'that identity already exists' });
      const created = sb(cfg, '/admin/users', 'POST', {
        email,
        email_confirm: true,
        password: $security.randomString(32),
        app_metadata: { brotea: {} },
      });
      if (created.status >= 300) return e.json(502, { message: 'could not create the identity' });
      audit(e, 'invite', email, '');
      // Sign-up is closed, so creating the identity IS the enrolment. The link
      // is a convenience and may fail on its own (mail is a separate system);
      // report that without pretending the invite failed.
      const link = sb(cfg, '/magiclink', 'POST', { email });
      return e.json(200, { created: true, mailed: link.status < 300 });
    }

    const user = findByEmail(cfg, email);
    if (!user) return e.json(404, { message: 'no such identity' });

    if (action === 'grant') {
      const wantsSuper = body.superadmin === true;
      const app = String(body.app || '').trim();
      const role = String(body.role || '').trim();
      if (wantsSuper) {
        const r = writeBrotea(cfg, user, (b) => { b.superadmin = true; });
        if (r.status >= 300) return e.json(502, { message: 'could not write the grant' });
        audit(e, 'grant.superadmin', email, '');
        return e.json(200, { ok: true });
      }
      const { GRANTABLE_PER_APP } = require(`${__hooks}/brotea-roles.js`);
      if (!app) return e.json(400, { message: 'app is required' });
      if (GRANTABLE_PER_APP.indexOf(role) === -1) {
        return e.json(400, { message: `role must be one of ${GRANTABLE_PER_APP.join(', ')}` });
      }
      const r = writeBrotea(cfg, user, (b) => { b.apps[app] = role; });
      if (r.status >= 300) return e.json(502, { message: 'could not write the grant' });
      audit(e, 'grant', email, `${app}=${role}`);
      return e.json(200, { ok: true });
    }

    if (action === 'revoke') {
      const app = String(body.app || '').trim();
      const r = writeBrotea(cfg, user, (b) => {
        if (app) {
          // An explicit empty string, not a deletion: for staff that is the only
          // way to say "everywhere except here".
          b.apps[app] = '';
        } else {
          delete b.superadmin;
          delete b.staff;
          b.apps = {};
        }
      });
      if (r.status >= 300) return e.json(502, { message: 'could not write the revocation' });
      audit(e, app ? 'revoke' : 'revoke.all', email, app);
      // NOTE: this clears the grant upstream. The local projection in every
      // OTHER app still carries the old role until that person signs in again
      // there — `scripts/auth-grant.mjs --revoke-all` is what sweeps the fleet,
      // and a browser cannot reach the other instances' superuser credentials.
      return e.json(200, { ok: true, sweep_required: !app });
    }

    return e.json(404, { message: 'unknown action' });
  };

  for (const action of ['list', 'grant', 'revoke', 'invite']) {
    routerAdd('POST', `/api/brotea-admin/${action}`, handler, $apis.requireAuth());
  }
}
