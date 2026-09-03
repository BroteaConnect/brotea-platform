// catalog-history.mjs — what a versioned catalog entry (a template, a theme, a
// brick) shipped at each version, recovered from the factory's own git history.
//
// The commit that SET a version is not the tree an app installed from: a later
// commit can change the files without bumping (the version gate now refuses
// that, but the history before it is what it is). So the tree for a version is
// the commit just before the NEXT bump — the last state at that number — and
// for the current version it is HEAD.
//
// Not pure (it runs git), so it stays thin: list the versions, name a ref per
// version, read a file at a ref. The decisions live in brick-drift.mjs.

/**
 * @param {(argv: string[]) => string} git  runs git in the factory root, output trimmed
 * @param {string} manifest  repo-relative path of the manifest carrying `version`
 * @returns {{version: string, ref: string}[]} oldest first, one entry per version
 */
export function versionsOf(git, manifest) {
  let shas = [];
  try { shas = git(['log', '--format=%H', '--', manifest]).split('\n').filter(Boolean); } catch { return []; }
  // newest first from git; walk it so each version's ref is its LAST tree.
  const out = [];
  let next = null; // the newest sha seen with a DIFFERENT version
  for (let i = 0; i < shas.length; i += 1) {
    let v;
    try { v = JSON.parse(git(['show', `${shas[i]}:${manifest}`])).version ?? null; } catch { v = null; }
    if (v === null) continue;
    const last = out[out.length - 1];
    if (last && last.version === v) { last.first = shas[i]; continue; }
    out.push({ version: v, ref: next ? `${next}^` : 'HEAD', first: shas[i] });
    next = shas[i];
  }
  return out.reverse().map(({ version, ref }) => ({ version, ref }));
}

/** The file at `ref`, untrimmed, or null if it was not there. */
export function fileAt(gitRaw, ref, path) {
  try { return gitRaw(['show', `${ref}:${path}`]); } catch { return null; }
}
