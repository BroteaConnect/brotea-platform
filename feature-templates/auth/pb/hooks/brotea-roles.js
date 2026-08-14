// brotea-roles.js — the authorization decision of the whole fleet, alone in a
// file so it can be tested.
//
// It lives apart from the route for a mechanical reason worth remembering: a
// PocketBase route handler is executed in its own isolated VM and CANNOT see
// anything defined at the top level of its own file. Helpers reached that way
// raise `ReferenceError` at request time — green everywhere until the first
// real request. So the handler `require()`s this module from inside itself,
// and `node --test` requires exactly the same file.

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
  const meta = (user && user.user_metadata) || {};
  return String(meta.full_name || meta.name || (user && user.email) || '').slice(0, 100);
}

module.exports = { resolveRole, displayName, ALLOWED_ROLES };
