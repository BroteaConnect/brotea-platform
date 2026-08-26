// template-range.mjs — can this brick be installed on the template this app was
// scaffolded from? Pure, so the answer has tests that do not scaffold anything.
//
// The theme, the i18n runtime, the composer and every brick carry a version and
// are refused when they are too old. The TEMPLATE was the one surface with no
// version at all: `brotea.json` recorded the stack's NAME and nothing else, so a
// brick could not say "I wire into an anchor that arrived in 1.1.0" and nothing
// could refuse it. It composed, it built, and the wire silently landed nowhere —
// or worse, `insertAfterAnchor` failed hard at scaffold time and the message
// blamed the brick.
//
// A template version is a promise about what a brick may depend on: the anchors
// it wires into, the runtime files it expects to find, the render contract. Bump
// it when one of those changes, not when a colour does.

/** -1, 0 or 1. Missing parts count as 0, so "1.1" < "1.1.1". */
export function cmpVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * A range is a MINIMUM, never an exact pin — the same reading `requires` gives
 * `name@>=x.y.z`, because a brick depends on a surface existing, not on nothing
 * else having been added since.
 * @returns {string|null} the minimum, or null if the range is not a version
 */
export function parseRange(range) {
  const min = String(range ?? '').trim().replace(/^[>=^~\s]+/, '');
  return /^\d+(\.\d+){0,2}$/.test(min) ? min : null;
}

/**
 * @param {object} q
 * @param {string} [q.need]  what the brick declares, e.g. ">=1.1.0"
 * @param {string} [q.have]  what the app's lockfile records
 * @param {string} [q.stack] the stack name, for the message
 * @returns {{ok: boolean, code: 'ok'|'malformed'|'unrecorded'|'behind', reason: string|null}}
 */
export function templateVerdict({ need, have, stack = 'the app' } = {}) {
  if (!need) return { ok: true, code: 'ok', reason: null };

  const min = parseRange(need);
  if (!min) {
    return {
      ok: false,
      code: 'malformed',
      reason: `template requirement '${need}' is not a version. A typo here would silently mean "no requirement".`,
    };
  }

  if (!have) {
    // Guessing is the one thing that must not happen. Recording today's version
    // would assert the app was scaffolded from today's template, which is
    // exactly the claim nobody can make about an app scaffolded before
    // templates had versions.
    return {
      ok: false,
      code: 'unrecorded',
      reason: `this brick needs template ${stack}@>=${min}, and ${stack === 'the app' ? 'the app' : 'this app'} does not record which template version it was scaffolded from.\n`
        + `  Refusing rather than assuming: recording today's version would assert something nobody can check.\n`
        + `  Add "template": { "name": "${stack}", "version": "<the one it really has>" } to brotea.json, or re-scaffold.`,
    };
  }

  if (cmpVersions(have, min) < 0) {
    return {
      ok: false,
      code: 'behind',
      reason: `this brick needs template ${stack}@>=${min}, but this app was scaffolded from ${stack}@${have}.\n`
        + `  Refusing rather than half-installing: the wire would land on an anchor that is not there.`,
    };
  }

  return { ok: true, code: 'ok', reason: null };
}
