// unbuilt-bricks.mjs — which bricks does no step of the platform CI build?
// Pure: the callers inject the catalog, the stacks, a lockfile's features and
// the text of the workflow.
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
// So the list is not trusted to be complete. Two questions, because one canary
// cannot answer for another:
//
//   unbuilt   asked of ONE canary: which bricks could its stack install that it
//             does not carry? This is the name somebody forgot to add.
//   homeless  asked of the CATALOG: which bricks install on no stack the
//             workflow builds a canary on? A brick that needs a server while
//             only static stacks are built is the case. No list can carry it,
//             so it needs a leg, and the answer says so instead of leaving it
//             out in silence.
//
// Both empty is the property: every brick is in some canary that is
// type-checked and built.

/**
 * Can this stack install this brick? The composer's own two refusals
 * (cli/brotea.mjs, `installFeature`): a brick has to name the stack or its
 * family, and a brick that needs a server is refused on a static stack.
 *
 * @param {{name: string, stacks?: string[], render?: string}} brick
 * @param {string} stack
 * @param {Record<string, {family: string, render: string}>} stacks  one entry per template
 */
export function installs(brick, stack, stacks) {
  // `hasOwn`, not a lookup: a lockfile that says its stack is `toString` must
  // not find one on Object.prototype and read as a stack with no bricks.
  const meta = stacks && Object.hasOwn(stacks, stack) ? stacks[stack] : null;
  if (!meta) return false;
  const named = brick?.stacks ?? [];
  if (!named.includes(stack) && !named.includes(meta.family)) return false;
  return !(brick.render === 'server' && meta.render !== 'server');
}

/**
 * The bricks one canary's stack can install and the canary does not carry.
 *
 * @param {object} io
 * @param {Array<{name: string, stacks?: string[], render?: string}>} io.bricks  every brick of the catalog
 * @param {Record<string, {family: string, render: string}>} io.stacks
 * @param {string} io.stack      the stack the canary was composed on
 * @param {string[]} io.carried  the bricks in the canary's lockfile, `requires` included
 * @returns {string[]} sorted names
 */
export function unbuilt({ bricks, stacks, stack, carried }) {
  const have = new Set(carried ?? []);
  return (bricks ?? [])
    .filter((b) => installs(b, stack, stacks) && !have.has(b.name))
    .map((b) => b.name)
    .sort();
}

/**
 * The bricks no built stack can install: whatever the canaries carry, nothing
 * type-checks or builds these. A brick whose `stacks` names nothing in the
 * catalog is one of them too.
 *
 * @param {object} io
 * @param {Array<{name: string, stacks?: string[], render?: string}>} io.bricks
 * @param {Record<string, {family: string, render: string}>} io.stacks
 * @param {string[]} io.built  the stacks the workflow builds a canary on
 * @returns {string[]} sorted names
 */
export function homeless({ bricks, stacks, built }) {
  return (bricks ?? [])
    .filter((b) => !(built ?? []).some((stack) => installs(b, stack, stacks)))
    .map((b) => b.name)
    .sort();
}

/**
 * The legs of a workflow that BUILD a canary, read from its text: a step that
 * composes an app (`brotea.mjs new <slug> --stack <stack> … --dir <dir>`), asks
 * this check about that same app (`unbuilt-bricks.mjs --app <dir>`) and runs
 * its gate (`npm test`). A step that composes without asking, or asks about an
 * app it did not compose, or never runs the gate, is not one.
 *
 * Read from the workflow so that there is no second list of legs to keep true:
 * removing a leg un-builds its stack here in the same edit.
 *
 * @param {string} workflow  the text of .github/workflows/ci.yml
 * @returns {Array<{step: string, stack: string, app: string}>}
 */
export function builtLegs(workflow) {
  // Comments first: the one above a step belongs to the previous step once the
  // text is cut at `- name:`, and a comment may quote any of these commands.
  const code = String(workflow ?? '').split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')
    .replace(/\\\n\s*/g, ' ');           // a command continued over several lines is one command
  const legs = [];
  for (const chunk of code.split(/\n\s*- (?=name:|uses:)/).slice(1)) {
    if (!/\bnpm test\b/.test(chunk)) continue;
    const step = /^name:\s*(.+)/.exec(chunk)?.[1]?.trim() ?? '';
    const composed = new Map();          // --dir -> --stack
    for (const [, rest] of chunk.matchAll(/brotea\.mjs new \S+([^\n]*)/g)) {
      const stack = / --stack (\S+)/.exec(rest)?.[1];
      const dir = / --dir (\S+)/.exec(rest)?.[1];
      if (stack && dir) composed.set(dir, stack);
    }
    for (const [, app] of chunk.matchAll(/unbuilt-bricks\.mjs --app (\S+)/g)) {
      if (composed.has(app)) legs.push({ step, stack: composed.get(app), app });
    }
  }
  return legs;
}
