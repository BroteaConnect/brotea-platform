#!/usr/bin/env node
// check-model-agrees.mjs — does the generated model still say what the
// hand-written UI vocabulary says?
//
//   node scripts/check-model-agrees.mjs <composed-app-dir>
//
// The social calendar's `src/lib/social.ts` hand-writes NETWORKS and
// VARIANT_STATES; `pb/schema.json` declares the same strings as select values.
// Generation removes that duplication for new apps, but the brick's own file
// stays as it is until it is migrated — so until then this is the seam where
// the two copies can drift, and this asserts they have not.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: check-model-agrees.mjs <composed-app-dir>'); process.exit(64); }

const generated = readFileSync(join(dir, 'src', 'lib', 'model.ts'), 'utf8');
const handWritten = readFileSync('feature-templates/social-calendar/astro/src/lib/social.ts', 'utf8');

/** Pull the string members out of `const NAME = [...]` / `= [...] as const`. */
function members(source, name) {
  const m = source.match(new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`));
  if (!m) return null;
  return [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
}

// [hand-written name, generated name]
const PAIRS = [
  ['NETWORKS', 'VARIANTS_NETWORK'],
  ['VARIANT_STATES', 'VARIANTS_STATE'],
  ['POST_STATUSES', 'POSTS_STATUS'],
];

let bad = 0;
for (const [hand, gen] of PAIRS) {
  const a = members(handWritten, hand);
  const b = members(generated, gen);
  if (!a || !b || JSON.stringify(a) !== JSON.stringify(b)) {
    console.error(`::error::${hand} and the schema disagree: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    bad += 1;
  }
}
if (bad) process.exit(1);
console.log(`the UI vocabulary and the schema still agree (${PAIRS.length} unions)`);
