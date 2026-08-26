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
 *     superadmin: true,                             // may grant and revoke access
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
  // Superadmin is a FLEET fact, not an app one: it is the right to hand out
  // access, and access is handed out across apps. It therefore outranks a
  // per-app entry — being told "member in toby" cannot take away the ability to
  // administer who may enter toby. There is deliberately no way to be
  // superadmin in one app only; that would be a second, weaker kind of
  // superadmin and nobody would remember which was which.
  if (brotea.superadmin === true) return 'superadmin';
  if (Object.prototype.hasOwnProperty.call(apps, slug)) {
    const explicit = typeof apps[slug] === 'string' ? apps[slug].trim() : '';
    // Per-app entries may only say `admin` or `member`. A per-app "superadmin"
    // would be a second, weaker kind of superadmin — one that can hand out
    // access in one app but not another — and nobody would remember which was
    // which. It resolves to no access rather than to a lesser role, so the
    // mistake is loud.
    return GRANTABLE_PER_APP.includes(explicit) ? explicit : '';
  }
  return brotea.staff === true ? 'admin' : '';
}

/**
 * Roles this bridge will mint a token for. Anything else is a 403.
 *
 * Closed and ordered, strongest first. A closed set is what lets a rule say
 * `role = "admin"` and mean something: an open one would make every rule a
 * guess about what strings exist.
 */
const ALLOWED_ROLES = ['superadmin', 'admin', 'member'];

/** What a per-app grant may say. Superadmin is fleet-wide or nothing. */
const GRANTABLE_PER_APP = ['admin', 'member'];

/** Does `role` reach at least `needed`? Ranks come from ALLOWED_ROLES order. */
function roleReaches(role, needed) {
  const have = ALLOWED_ROLES.indexOf(role);
  const want = ALLOWED_ROLES.indexOf(needed);
  return have !== -1 && want !== -1 && have <= want;
}

/** A display name, in the order of least-bad fallback. */
function displayName(user) {
  const meta = (user && user.user_metadata) || {};
  return String(meta.full_name || meta.name || (user && user.email) || '').slice(0, 100);
}

/**
 * Does this sign-in satisfy the second-factor policy?
 *
 * The hole this closes: Supabase issues a perfectly valid token at `aal1` when
 * a user signs in with a password and simply never completes their TOTP
 * challenge. A bridge that only asks "is this token live?" therefore accepts a
 * session that skipped the second factor — so turning MFA on at the project
 * protects nothing here. A control you believe you have and do not.
 *
 * Two rules, and the first one is the important one:
 *
 *  1. If the identity has a VERIFIED factor enrolled, the session must be
 *     `aal2`. Enrolling MFA and then bypassing it must be impossible; anything
 *     else makes enrolment decorative.
 *  2. Optionally, an identity strong enough to be OBLIGED and carrying no
 *     factor at all is refused. The obligation is a LEVEL, not a boolean:
 *     `BROTEA_REQUIRE_MFA_FROM=superadmin` obliges only the role that can hand
 *     out access across the whole fleet, `=admin` obliges administrators too,
 *     `=member` obliges everyone. Unset obliges nobody.
 *
 *     A level rather than a switch because the population matters. Superadmin
 *     is the credential that reaches every app there is, and it belongs to the
 *     team; an app admin is a client's own staff on a live system. Those two
 *     are not the same decision and a boolean cannot tell them apart.
 *
 *     The boolean it replaces read `role === 'admin'`, which exempted
 *     `superadmin` — the strongest role skipping the strictest check, and the
 *     one identity that can grant itself into every app in the fleet.
 *     `roleReaches` is the whole fix.
 *
 * @param claims  the token's own claims (already proven live upstream)
 * @param user    the Supabase user object, whose `factors` say what is enrolled
 * @param role    the role this identity holds in THIS app
 * @param requireFrom  the weakest role obliged to carry a factor, or '' for none
 * @returns null when the sign-in may proceed, or a reason string
 */
function mfaVerdict(claims, user, role, requireFrom) {
  const aal = String((claims && claims.aal) || 'aal1');
  // A missing `factors` means NO factors, not a broken response: Supabase omits
  // the field entirely when the user has none, and only includes it once one is
  // enrolled (verified on the canary — treating its absence as "cannot verify"
  // locked out every user without MFA, which is almost everyone).
  //
  // The shape guard that does work lives in the caller: a response without
  // `id` is answered with 401 before this function is ever reached, so a truly
  // broken payload cannot arrive here looking like an unenrolled user.
  const factors = (user && Array.isArray(user.factors)) ? user.factors : [];
  const verified = factors.filter((f) => f && f.status === 'verified');

  if (verified.length && aal !== 'aal2') return 'second factor not completed';

  // `true` is the boolean this argument used to be, kept meaning what it meant
  // — obliging administrators — so an instance that still carries
  // BROTEA_REQUIRE_MFA_FOR_ADMIN=true does not silently stop enforcing.
  const from = requireFrom === true ? 'admin' : String(requireFrom || '');
  if (from && ALLOWED_ROLES.includes(from) && roleReaches(role, from) && !verified.length) {
    return 'this application requires a second factor for your role';
  }
  return null;
}

module.exports = {
  resolveRole, displayName, mfaVerdict, roleReaches, ALLOWED_ROLES, GRANTABLE_PER_APP,
};
