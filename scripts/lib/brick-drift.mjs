// brick-drift.mjs — deciding whether upgrading a brick in an app would lose
// something. Pure: the callers inject the readers, so the decision is testable
// without a git repository or a fleet.
//
// The question is narrow and the wording matters. We can prove that an app's
// copy of a brick file is byte-identical to what the brick shipped at the
// version the lockfile records. We CANNOT prove the opposite means a human
// edited it: `f4-canary` differs from `admin-users@1.0.0` because it was
// installed from an earlier tree of that same version, before the SSR locale
// fix landed without a version bump. Both readings end at the same decision —
// refuse — but only one of them is a fact, so only that one is reported.

/**
 * @param {object} io
 * @param {Map<string,string>} io.owned    app-relative path -> source path at the recorded version
 * @param {Set<string>}        io.shipsNow app-relative paths the CURRENT version ships
 * @param {(rel: string) => string|null} io.shippedAt content the brick shipped, identity already substituted
 * @param {(rel: string) => string|null} io.current   the app's content today, or null if absent
 * @returns {{identical: string[], differs: string[], absent: string[], lost: string[]}}
 *   `lost` is what an upgrade would overwrite: a file that differs AND that the
 *   new version still ships. A file the new version dropped is safe — nothing
 *   copies over it. A file that differs but whose two versions are identical is
 *   still lost: re-copying puts the original back over whatever is there.
 */
export function classifyFiles({ owned, shipsNow, shippedAt, current }) {
  const identical = []; const differs = []; const absent = [];
  for (const rel of owned.keys()) {
    const actual = current(rel);
    if (actual === null || actual === undefined) { absent.push(rel); continue; }
    const shipped = shippedAt(rel);
    if (shipped !== null && shipped !== undefined && shipped === actual) identical.push(rel);
    else differs.push(rel);
  }
  return { identical, differs, absent, lost: differs.filter((rel) => shipsNow.has(rel)) };
}

/**
 * The composer's identity substitution, applied to a brick's source so the
 * comparison means "is this the file we installed" rather than "does this file
 * still contain the markers".
 */
export function applyIdentity(text, project = {}) {
  return String(text)
    .split('__PROJECT_NAME__').join(project.name ?? '')
    .split('__PROJECT_SLUG__').join(project.slug ?? '')
    .split('__PROJECT_DESCRIPTION__').join(project.description ?? '');
}

/** One line a human can act on: what is behind, and what blocks it. */
export function describe({ brick, have, want, lost }) {
  return lost.length
    ? `${brick} ${have} → ${want} blocked: ${lost.join(', ')} differ(s) from the recorded version`
    : `${brick} ${have} → ${want}`;
}
