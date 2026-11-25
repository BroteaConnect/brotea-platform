#!/usr/bin/env node
// unbuilt-bricks.mjs — refuse a canary that does not carry every brick of its
// family.
//
//   node scripts/unbuilt-bricks.mjs --app /tmp/check-canary
//
// The canaries the platform CI builds are composed from a list of features
// written by hand in the workflow, and a brick missing from that list is a
// brick no step type-checks or builds. It has happened twice, with `landing`
// and with `roadmap`, and both times a fresh app failed its own gate for as
// long as nobody composed one by hand. The why is in scripts/lib/unbuilt-bricks.mjs.
//
// Run it on a canary right after composing it and before installing anything:
// it reads two directories and one lockfile, so the answer comes before the
// forty seconds the build takes.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unbuilt } from './lib/unbuilt-bricks.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const die = (message) => { console.error(`✖ ${message}`); process.exit(2); };

const app = at('--app');
if (!app) die('usage: node scripts/unbuilt-bricks.mjs --app <path to a composed app>');
const lockPath = join(resolve(app), 'brotea.json');
// Exit 2, not 1: a canary that was never composed is a step that could not
// look, and that must not read as "every brick is there".
if (!existsSync(lockPath)) die(`no brotea.json in ${app}: there is no canary to ask`);
const lock = readJson(lockPath);
if (!lock.stack) die(`${lockPath} names no stack`);

// The same two rules the composer lists by: a directory with a manifest, and
// not one set aside with a `_` or a `.` in front.
const dirs = (path) => readdirSync(path).filter((d) => statSync(join(path, d)).isDirectory());
const bricks = dirs(join(ROOT, 'feature-templates'))
  .filter((d) => !d.startsWith('_') && !d.startsWith('.') && existsSync(join(ROOT, 'feature-templates', d, 'feature.json')))
  .map((d) => ({ name: d, stacks: readJson(join(ROOT, 'feature-templates', d, 'feature.json')).stacks ?? [] }));
const families = Object.fromEntries(dirs(join(ROOT, 'templates'))
  .filter((d) => existsSync(join(ROOT, 'templates', d, 'stack.json')))
  .map((d) => [d, readJson(join(ROOT, 'templates', d, 'stack.json')).family]));
if (!families[lock.stack]) die(`${lockPath} is on '${lock.stack}', which is not a stack of this catalog`);

const carried = Object.keys(lock.features ?? {});
const missing = unbuilt({ bricks, families, stack: lock.stack, carried });
const family = families[lock.stack];

if (!missing.length) {
  console.log(`✓ the ${lock.stack} canary carries every brick of the ${family} family (${carried.length}): ${carried.sort().join(', ')}`);
  process.exit(0);
}

// `::error::` is what GitHub turns into an annotation on the run; the lines
// after it are for whoever reads the log.
console.error(`::error::no step builds ${missing.join(', ')}: the ${lock.stack} canary at ${app} does not carry ${missing.length === 1 ? 'it' : 'them'}`);
console.error(`✖ ${missing.length} brick(s) of the ${family} family that no step type-checks or builds: ${missing.join(', ')}`);
console.error('\n  A brick the canary does not carry is composed by nobody, so its files are read by nothing');
console.error('  until a project installs it. Add it to the --features of the step that composed this canary.');
console.error('  If this stack cannot install it (it needs a server, or names another stack of the family),');
console.error('  it needs a built leg on a stack that can.');
process.exit(1);
