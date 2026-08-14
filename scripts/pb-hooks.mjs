#!/usr/bin/env node
// pb-hooks.mjs — install the server-side half of the bricks an app has.
//
//   node scripts/pb-hooks.mjs <slug> [repo-path]           install
//   node scripts/pb-hooks.mjs <slug> [repo-path] --check   is it what we think?
//
// A brick can ship files, collections, access rules, copy, env and wiring. What
// it could not ship was BEHAVIOUR: the auth bridge is a PocketBase hook, and it
// reached its instance through a bespoke `docker cp` inside auth-provision.mjs.
// So the running code was invisible to the lockfile, to CI and to
// `quality check` — `inmobiliaria-crm` pinned auth@1.1.0 while the catalog was
// at 1.3.0 and nobody could say which hook was actually answering requests.
//
// Hooks are now a brick capability like any other. A brick with
// `pb/hooks/*.js` gets them installed here, and the instance keeps a manifest
// naming the brick, its version and the sha256 of every file — so drift is a
// question with an answer rather than an assumption.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const positional = args.filter((a) => !a.startsWith('-'));
const slug = positional[0];
if (!slug) { console.error('usage: pb-hooks.mjs <slug> [repo-path] [--check]'); process.exit(64); }

const HERE = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
// The catalog is wherever this script lives — a worktree has its own copy, and
// running a worktree's script should test that worktree's bricks.
const ROOT = HERE;
// `projects/` is a working directory, not repository content, so it only exists
// in the main checkout. Follow git back to it.
const MAIN = existsSync(join(HERE, 'projects'))
  ? HERE
  : join(execSync('git rev-parse --path-format=absolute --git-common-dir', { cwd: HERE, encoding: 'utf8' }).trim(), '..');
const repo = positional[1] || join(MAIN, 'projects', slug);
const MANIFEST = '/pb_hooks/.brotea-hooks.json';

const log = (m) => console.log(`[hooks:${slug}] ${m}`);
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };
const sh = (cmd) => (execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || '').trim();
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 12);

const lockPath = join(repo, 'brotea.json');
if (!existsSync(lockPath)) die(`no brotea.json in ${repo}`);
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

// What the app's bricks say they run server-side.
const wanted = [];
for (const [name, meta] of Object.entries(lock.features ?? {})) {
  const dir = join(ROOT, 'feature-templates', name, 'pb', 'hooks');
  if (!existsSync(dir)) continue;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    wanted.push({ brick: name, version: meta.version, file, path: join(dir, file), sha: sha(join(dir, file)) });
  }
}

if (!wanted.length) { log('no brick ships hooks'); process.exit(0); }

// The instance. Its container name is assigned by Coolify at deploy time, so it
// is resolved live rather than remembered.
const token = process.env.COOLIFY_API_TOKEN;
if (!token) die('COOLIFY_API_TOKEN is not set');
const apps = await fetch('http://localhost:8000/api/v1/applications', {
  headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
}).then((r) => r.json());
const app = (Array.isArray(apps) ? apps : []).find((a) => a.name === `pb-${slug}`);
if (!app) die(`pb-${slug} does not exist`);
const container = sh(`docker ps --format '{{.Names}}' | grep '^${app.uuid}' | head -1`);
if (!container) die('the instance is not running');

const readManifest = () => {
  try {
    return JSON.parse(sh(`docker exec ${container} sh -c 'cat ${MANIFEST} 2>/dev/null || echo "{}"'`) || '{}');
  } catch {
    return {};
  }
};

if (checkOnly) {
  // HASH WHAT IS RUNNING, not what the manifest claims. The manifest is written
  // by this script and would happily agree with itself: a hook edited inside the
  // container passed the check while answering requests with different code.
  const listing = sh(`docker exec ${container} sh -c 'sha256sum /pb_hooks/*.js 2>/dev/null || true'`);
  const running = new Map(
    listing.split('\n').filter(Boolean).map((line) => {
      const [digest, path] = line.trim().split(/\s+/);
      return [path.split('/').pop(), digest.slice(0, 12)];
    }),
  );
  const live = readManifest();
  const problems = [];
  for (const h of wanted) {
    const actual = running.get(h.file);
    if (!actual) problems.push(`${h.file} is declared by ${h.brick}@${h.version} and is NOT on the instance`);
    else if (actual !== h.sha) {
      const claimed = (live.hooks ?? []).find((x) => x.file === h.file);
      problems.push(`${h.file} is running ${actual}, the catalog has ${h.sha}`
        + (claimed ? ` and the instance claims ${claimed.sha} (${claimed.brick}@${claimed.version})` : ''));
    }
  }
  for (const file of running.keys()) {
    if (wanted.some((h) => h.file === file)) continue;
    const claimed = (live.hooks ?? []).find((x) => x.file === file);
    if (claimed) {
      // A neighbour app on a shared instance, not an intruder.
      log(`· ${file} belongs to ${claimed.brick}@${claimed.version}, installed by another app`);
      continue;
    }
    problems.push(`${file} is on the instance and nothing accounts for it`);
  }
  if (problems.length) {
    for (const p of problems) log(`✖ ${p}`);
    die('the code answering requests is not the code the lockfile describes');
  }
  log(`${wanted.length} hook(s) match the catalog ✓`);
  process.exit(0);
}

for (const h of wanted) sh(`docker cp ${h.path} ${container}:/pb_hooks/${h.file}`);

// Anything the instance carries that no brick declares is left over from a
// brick that was removed. Leaving it means routes that answer for a feature the
// app no longer has.
//
// Except when the instance is SHARED. Two apps can sit on one PocketBase
// (`service_slugs`), and then this app's lockfile is not the whole truth: the
// estate agency's storefront and its CRM share `pb-inmobiliaria`, and only the
// CRM declares auth. Removing "unknown" hooks there would delete a live
// client's sign-in bridge because the wrong app happened to deploy last.
//
// So a hook installed by a brick this app does not have is reported, never
// removed. Only a hook from a brick this app DOES have — an old file from a
// version that no longer ships it — is cleaned up.
const live = readManifest();
const ourBricks = new Set(wanted.map((h) => h.brick));
for (const got of live.hooks ?? []) {
  if (wanted.some((h) => h.file === got.file)) continue;
  if (!ourBricks.has(got.brick)) {
    log(`! ${got.file} belongs to ${got.brick}, which this app does not have — leaving it`);
    log('  (another app probably shares this instance; removing it would break that app)');
    continue;
  }
  sh(`docker exec ${container} sh -c 'rm -f /pb_hooks/${got.file}'`);
  log(`removed ${got.file} — ${got.brick} no longer ships it`);
}

// Keep entries that belong to bricks this app does not have: on a shared
// instance the manifest is the union of what every app installed, and dropping
// somebody else's line would make the next `--check` call their hook an
// intruder.
const foreign = (live.hooks ?? []).filter(
  (got) => !ourBricks.has(got.brick) && !wanted.some((h) => h.file === got.file),
);
const manifest = {
  written: new Date().toISOString(),
  hooks: [
    ...wanted.map(({ brick, version, file, sha: s }) => ({ brick, version, file, sha: s })),
    ...foreign,
  ],
};
// Copied as a file rather than piped: `sh()` ignores stdin, so a heredoc into
// `docker exec` silently wrote nothing — and an empty manifest reads exactly
// like "no hooks installed", which is the answer that hides the problem.
const staging = join(tmpdir(), `brotea-hooks-${slug}.json`);
writeFileSync(staging, `${JSON.stringify(manifest, null, 2)}\n`);
sh(`docker cp ${staging} ${container}:${MANIFEST}`);
rmSync(staging, { force: true });
sh(`docker restart ${container}`);
log(`installed ${wanted.length} hook(s): ${wanted.map((h) => `${h.file} (${h.brick}@${h.version})`).join(', ')}`);
