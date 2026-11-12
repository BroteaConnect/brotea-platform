// version-gate.mjs — did anything a project INSTALLS change without its version
// changing? Pure: the caller injects the file list and the two manifests.
//
// This exists because of two blocked apps that were nobody's mistake. `f4-canary`
// carries `auth`'s `callback.astro` and `admin-users`' `users.astro` from an
// EARLIER TREE of the same version: the SSR locale fix (`localeOf` instead of
// `Astro.props`, `unknownLocale` for a 404) landed on both files without a
// version bump. Nothing was wrong with the code; what was wrong is that two
// different files were both truthfully called 1.3.0.
//
// The damage is delayed and quiet. While a brick sits at the head version,
// `brick-sync` has nothing to migrate and never compares. The day the brick is
// bumped for an unrelated reason, the comparison point freezes at "the last tree
// at 1.3.0" — and every app that installed an earlier one is suddenly blocked by
// a difference that has been there for weeks. Both of f4-canary's blocks
// appeared that way, minutes apart, from a bump that touched neither file.
//
// A version is a promise that two copies with the same number are the same
// bytes. This is the gate that keeps it.

// Which parts of a versioned directory actually reach an app. `wire.md`,
// `README.md` and `tests/` never do — they are read by humans and by CI, never
// copied — and forcing a bump for a README is how a gate teaches people to bump
// meaninglessly, after which the number stops meaning anything at all.
//
// The rule differs by kind, so each kind carries its own. A brick is a set of
// named directories the composer knows how to copy; a template and a theme are
// copied whole, so for them the question is what is EXCLUDED.

/** A brick: only these directories are installed into an app or its instance. */
export const BRICK_INSTALLED = (rel) => /^(shared|astro|astro-ssr|react|i18n|pb)\//.test(rel);

/** A template or a theme: copied whole, minus what is only for readers. */
export const TREE_INSTALLED = (rel) => !/(^|\/)(README\.md|.*\.test\.mjs)$/.test(rel);

/**
 * The part of a brick's MANIFEST that reaches an app. The manifest is not
 * copied, but since 2026-11-12 the composer writes two of its keys into the
 * app's lockfile: the leaf the brick offers to the project chat and its
 * maturity (`chat`, `stage`). The chat reads them from there and from nowhere
 * else, so two apps carrying the same version with different leaves is the
 * same broken promise as two different files under one number.
 */
export const BRICK_CARRIED = (manifest) => ({ stage: manifest?.stage ?? null, chat: manifest?.chat ?? null });

/** JSON with its keys in order, so that reordering a block is not read as changing it. */
const stable = (value) => JSON.stringify(value, (_, v) => (
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
    : v
));

/**
 * @param {object} io
 * @param {string[]} io.changed  repo-relative paths changed against the base
 * @param {Array<{prefix: string, manifest: string, label: string, installed: (rel: string) => boolean}>} io.kinds
 *   where versioned things live, e.g. {prefix: 'feature-templates/', manifest: 'feature.json'}
 * @param {(path: string) => string|null} io.versionAt  version in the BASE tree, null if absent
 * @param {(path: string) => string|null} io.versionNow version in the working tree
 * @param {(path: string) => object|null} [io.manifestAt]  the manifest in the BASE tree, for a kind
 *   that declares `carried`: the part of its manifest an app ends up holding
 * @param {(path: string) => object|null} [io.manifestNow] the manifest in the working tree
 * @returns {Array<{unit: string, label: string, version: string, files: string[]}>} offenders
 */
export function unbumped({ changed, kinds, versionAt, versionNow, manifestAt, manifestNow }) {
  const byUnit = new Map();

  for (const path of changed ?? []) {
    const kind = (kinds ?? []).find((k) => path.startsWith(k.prefix));
    if (!kind) continue;
    const rest = path.slice(kind.prefix.length);
    const slash = rest.indexOf('/');
    if (slash < 0) continue; // a file directly in the directory, not inside a unit
    const unit = rest.slice(0, slash);
    const inside = rest.slice(slash + 1);
    // The manifest itself is not "installed", but a change to it is exactly what
    // a bump looks like — so it never counts as evidence that a bump is owed.
    // With one exception: the part of it the composer copies into the app.
    if (inside === kind.manifest) {
      if (!kind.carried || !manifestAt || !manifestNow) continue;
      const before = manifestAt(path);
      const after = manifestNow(path);
      if (!before || !after || stable(kind.carried(before)) === stable(kind.carried(after))) continue;
    } else if (!kind.installed(inside)) continue;
    const key = `${kind.prefix}${unit}`;
    if (!byUnit.has(key)) byUnit.set(key, { unit, label: kind.label, manifest: `${key}/${kind.manifest}`, files: [] });
    byUnit.get(key).files.push(path);
  }

  const offenders = [];
  for (const [, entry] of byUnit) {
    const before = versionAt(entry.manifest);
    const after = versionNow(entry.manifest);
    // A brand-new unit has no version to bump — it is version 1 of itself.
    if (before === null || before === undefined) continue;
    if (before !== after) continue;
    offenders.push({ unit: entry.unit, label: entry.label, version: after ?? '?', files: entry.files.sort() });
  }
  return offenders.sort((a, b) => a.unit.localeCompare(b.unit));
}

/** One line a human can act on: what changed, and which number has to move. */
export function describeUnbumped(o) {
  return `${o.label} '${o.unit}' still says ${o.version}, but ${o.files.length} installed file(s) changed:\n`
    + o.files.map((f) => `      ${f}`).join('\n');
}
