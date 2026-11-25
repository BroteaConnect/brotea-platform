// unbuilt-bricks.mjs — which bricks of a canary's family is it not carrying?
// Pure: the caller injects the catalog, the stacks and the lockfile's features.
//
// The platform CI type-checks and builds one composed app per family ("A
// composed app passes its own gate", and the same for react), and what goes
// into that app is a list typed by hand in the workflow. A brick that is not on
// the list is composed by nobody, so nothing reads its files: `landing` 1.1.0
// failed `astro check` on every fresh app for weeks (found 2026-09-03), and
// `roadmap` 1.1.0 did the same until 2026-11-25, each of them one name missing
// from that list. The step's own comment said it built "every astro brick", and
// four were not in it.
//
// So the list is not trusted to be complete. The catalog is asked which bricks
// install on the canary's family, and the canary's lockfile is asked which ones
// it carries.

/**
 * @param {object} io
 * @param {Array<{name: string, stacks: string[]}>} io.bricks  every brick of the catalog
 * @param {Record<string, string>} io.families  stack name -> family, one entry per template
 * @param {string} io.stack    the stack the canary was composed on
 * @param {string[]} io.carried  the bricks in the canary's lockfile, `requires` included
 * @returns {string[]} the bricks that install on a stack of the canary's family
 *   and are not in the canary, sorted.
 *
 * A brick fits by FAMILY or by one stack's NAME (`"stacks": ["astro"]` is every
 * stack of the family, `["astro-ssr"]` is that one alone), and both count here:
 * a brick that only a server stack can install is still a brick of this family
 * that no step builds, and saying so is the point. The answer to that one is a
 * built leg on a stack that can install it, never leaving it out in silence.
 */
export function unbuilt({ bricks, families, stack, carried }) {
  const family = families?.[stack] ?? stack;
  const ofFamily = new Set([family, ...Object.keys(families ?? {}).filter((s) => families[s] === family)]);
  const have = new Set(carried ?? []);
  return (bricks ?? [])
    .filter((b) => (b.stacks ?? []).some((s) => ofFamily.has(s)))
    .map((b) => b.name)
    .filter((name) => !have.has(name))
    .sort();
}
