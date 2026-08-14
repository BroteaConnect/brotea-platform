// access.mjs — say what you mean about access; this writes the rule.
//
// A PocketBase rule is a string evaluated per record, and the fleet has been
// hand-typing them. `projects/inmobiliaria/pb/schema.json` contains
// `@request.auth.id != ""` nineteen times, and its one deliberate exception —
// a public form that must create leads — is written as an empty string, which
// is indistinguishable from the fleet-wide hole found on 2026-08-14, where
// every instance shipped with self-registration open because `""` is
// PocketBase's default and `""` means "anyone".
//
// So a collection declares INTENT and this expands it:
//
//   "access": { "list": "signed-in", "create": "public", "update": "own" }
//
// The vocabulary is deliberately tiny. Four words cover every rule in the
// fleet today, and a fifth escape hatch carries the genuine exceptions in a way
// a reader — and a gate — can count.

/** The whole vocabulary. Anything else is a typo, not a policy. */
export const POLICIES = ['public', 'signed-in', 'own', 'role:member', 'role:admin', 'role:superadmin', 'nobody'];

/**
 * Expand one policy into the rule PocketBase evaluates.
 *
 * @param policy   one of POLICIES, or `{ raw: "<rule>" }` for a real exception
 * @param opts.owner  the field holding the owner's id, for `own`
 * @returns the rule string, or `null` for "superusers only"
 */
export function compileRule(policy, opts = {}) {
  if (policy === undefined) return null;
  if (policy === null) return null;

  // The escape hatch is an object on purpose: it cannot be typed by accident,
  // and `grep -c raw` counts how far the vocabulary is from covering reality.
  if (typeof policy === 'object') {
    if (typeof policy.raw !== 'string') {
      throw new Error(`access: expected { raw: "<rule>" }, got ${JSON.stringify(policy)}`);
    }
    return policy.raw;
  }

  switch (policy) {
    // Anyone, including anonymous. The only honest way to write it, and the
    // reason it is spelled out: an empty rule looks like an oversight because
    // usually it is one.
    case 'public':
      return '';
    case 'nobody':
      return null; // superusers only — PocketBase's `null`
    case 'signed-in':
      return '@request.auth.id != ""';
    case 'own': {
      const owner = opts.owner || 'user';
      return `@request.auth.id != "" && ${owner} = @request.auth.id`;
    }
    case 'role:member':
      // Any role at all. `authRule` already refuses the roleless, but a rule
      // that states its own requirement survives a change to `authRule`.
      return '@request.auth.role != ""';
    case 'role:admin':
      return '@request.auth.role = "admin" || @request.auth.role = "superadmin"';
    case 'role:superadmin':
      return '@request.auth.role = "superadmin"';
    default:
      throw new Error(
        `access: unknown policy '${policy}'. Use one of ${POLICIES.join(', ')}, `
        + 'or { raw: "<rule>" } for a genuine exception.',
      );
  }
}

/**
 * Turn a collection's `access` block into the five rules PocketBase wants.
 *
 * Unlisted actions default to `nobody` — superusers only. Defaulting the other
 * way is how a collection ends up readable by the internet because somebody
 * forgot a line.
 */
export function compileAccess(access = {}, opts = {}) {
  const owner = access.owner || opts.owner;
  const of = (action) => compileRule(access[action], { owner });
  return {
    listRule: of('list'),
    viewRule: of('view'),
    createRule: of('create'),
    updateRule: of('update'),
    deleteRule: of('delete'),
  };
}

/**
 * Field-level immutability, as far as PocketBase can express it.
 *
 * PocketBase has no field-level rules, so the only way to say "you may edit
 * your row but not your role" is to refuse the request when the field is
 * present at all. That is exactly the escalation found on the canary: the
 * default "you may edit yourself" made `role` editable by its owner.
 */
export function withImmutable(rule, fields = []) {
  if (!fields.length || rule === null) return rule;
  const guards = fields.map((f) => `@request.body.${f}:isset = false`).join(' && ');
  return rule === '' ? guards : `${rule} && ${guards}`;
}
