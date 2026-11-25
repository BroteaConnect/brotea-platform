#!/usr/bin/env node
// unbuilt-bricks.mjs — refuse a canary that does not carry every brick its
// stack can install.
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
//
// It answers for the canary it is given and for no other. A brick this
// canary's stack cannot install (it needs a server, or names another stack) is
// not asked of it; that such a brick is built by SOME leg is held by
// scripts/metrics/unbuilt-bricks.test.mjs, which reads the legs out of the
// workflow.
//
// Exit 0: nothing is missing. 1: a brick is, and it is named. 2: the question
// could not be asked (no canary, a lockfile that does not parse, a stack this
// catalog does not have), which must never read as 0 and is not 1 either.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installs, unbuilt } from './lib/unbuilt-bricks.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const die = (message) => { console.error(`✖ ${message}`); process.exit(2); };
const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { return die(`cannot read ${path}: ${e.message}`); }
};

const app = at('--app');
if (!app) die('usage: node scripts/unbuilt-bricks.mjs --app <path to a composed app>');
const lockPath = join(resolve(app), 'brotea.json');
if (!existsSync(lockPath)) die(`no brotea.json in ${app}: there is no canary to ask`);
const lock = readJson(lockPath);
if (!lock || typeof lock !== 'object' || typeof lock.stack !== 'string' || !lock.stack) die(`${lockPath} names no stack`);

// The catalog, listed by the composer's own rule (cli/brotea.mjs,
// `listFeatures`): a directory with a manifest, and not one set aside with a
// `_` or a `.` in front. A template is a directory with a stack.json.
const FEATURES = join(ROOT, 'feature-templates');
const TEMPLATES = join(ROOT, 'templates');
const bricks = readdirSync(FEATURES)
  .filter((d) => !d.startsWith('_') && !d.startsWith('.') && existsSync(join(FEATURES, d, 'feature.json')))
  .map((d) => {
    const m = readJson(join(FEATURES, d, 'feature.json'));
    return { name: d, stacks: m.stacks ?? [], render: m.render };
  });
const stacks = Object.fromEntries(readdirSync(TEMPLATES)
  .filter((d) => existsSync(join(TEMPLATES, d, 'stack.json')))
  .map((d) => {
    const m = readJson(join(TEMPLATES, d, 'stack.json'));
    return [d, { family: m.family, render: m.render }];
  }));
if (!Object.hasOwn(stacks, lock.stack)) die(`${lockPath} is on '${lock.stack}', which is not a stack of this catalog`);

const carried = Object.keys(lock.features ?? {});
const missing = unbuilt({ bricks, stacks, stack: lock.stack, carried });

if (!missing.length) {
  // What is counted is what the stack installs, not what the lockfile holds:
  // an entry the catalog does not know would otherwise pad the number.
  const wanted = bricks.filter((b) => installs(b, lock.stack, stacks)).map((b) => b.name).sort();
  console.log(`✓ the ${lock.stack} canary carries the ${wanted.length} brick(s) its stack installs: ${wanted.join(', ')}`);
  process.exit(0);
}

// `::error::` is what GitHub turns into an annotation on the run; the lines
// after it are for whoever reads the log.
console.error(`::error::no step builds ${missing.join(', ')}: the ${lock.stack} canary at ${app} does not carry ${missing.length === 1 ? 'it' : 'them'}`);
console.error(`✖ ${missing.length} brick(s) the ${lock.stack} stack installs and this canary does not carry: ${missing.join(', ')}`);
console.error('\n  A brick the canary does not carry is composed by nobody, so its files are read by');
console.error('  nothing until a project installs it. Add it to the --features of the step that');
console.error('  composed this canary.');
process.exit(1);
