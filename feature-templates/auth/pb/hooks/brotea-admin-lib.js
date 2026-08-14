/// <reference path="../pb_data/types.d.ts" />
//
// brotea-admin-lib.js — everything the admin routes need, in a module.
//
// It is a module and not the top of brotea-admin.pb.js for one mechanical
// reason: a PocketBase route handler executes in its own isolated VM and cannot
// see the top level of the file that registered it. Helpers written next to
// `routerAdd` are a ReferenceError at request time — and PocketBase reports
// that as a generic 400, which reads like a malformed body and is not.

const guard = (e) => {
const { roleReaches } = require(`${__hooks}/brotea-roles.js`);
const auth = e.auth;
  if (!auth) return 'authentication required';
  if (!roleReaches(String(auth.get('role') || ''), 'superadmin')) return 'superadmin required';
  return null;
};

const config = () => ({
  url: ($os.getenv('BROTEA_SUPABASE_URL') || '').replace(/\/+$/, ''),
  service: $os.getenv('BROTEA_SUPABASE_SERVICE_KEY') || '',
  slug: $os.getenv('BROTEA_APP_SLUG') || '',
});

/** Supabase admin call. Returns {status, json}. Never logs the key. */
const sb = (cfg, path, method, body) => {
const res = $http.send({
    url: `${cfg.url}/auth/v1${path}`,
    method: method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg.service,
      Authorization: `Bearer ${cfg.service}`,
    },
    body: body ? JSON.stringify(body) : undefined,
    timeout: 15,
  });
  return { status: res.statusCode, json: res.json };
};

const findByEmail = (cfg, email) => {
const r = sb(cfg, '/admin/users?per_page=200');
  if (r.status !== 200) return null;
const wanted = String(email).toLowerCase();
  return (r.json.users || []).find((u) => String(u.email).toLowerCase() === wanted) || null;
};

/**
 * Read-modify-write the WHOLE `brotea` object.
 *
 * A partial update drops the roles it does not mention. Losing somebody's
 * access silently is worse than refusing to change it — and worse still,
 * nobody would notice until that person could not work.
 */
const writeBrotea = (cfg, user, mutate) => {
const meta = user.app_metadata || {};
const brotea = Object.assign({}, meta.brotea || {});
  brotea.apps = Object.assign({}, brotea.apps || {});
  mutate(brotea);
const r = sb(cfg, `/admin/users/${user.id}`, 'PUT', {
    app_metadata: Object.assign({}, meta, { brotea }),
  });
  return r;
};

/** Local, append-only trail. The platform DB is out of reach from here. */
const audit = (e, action, subject, detail) => {
  try {
  const col = $app.findCollectionByNameOrId('admin_audit');
  const row = new Record(col);
    row.set('actor', e.auth ? e.auth.email() : '');
    row.set('action', action);
    row.set('subject', subject);
    row.set('detail', detail || '');
    $app.save(row);
  } catch (err) {
    // An audit collection that does not exist must not break the grant, but
    // it must not pass unnoticed either.
    console.log(`[brotea-admin] AUDIT FAILED ${action} ${subject}: ${err}`);
  }
};

module.exports = { guard, config, sb, findByEmail, writeBrotea, audit };
