#!/usr/bin/env node
// pb-hooks.mjs — install the server-side half of the bricks an app has, and
// answer whether the code running on an instance is the code we think it is.
//
//   node scripts/pb-hooks.mjs <slug> [repo-path]           install
//   node scripts/pb-hooks.mjs <slug> [repo-path] --check   is it what we think?
//   node scripts/pb-hooks.mjs --all --check [--json]       the whole fleet
//
// <slug> may name a PROJECT or an INSTANCE. It used to have to be the instance,
// while the two callers that install passed the project, and those are the same
// string only until an app uses `service_slugs` to share another app's
// PocketBase. Both spellings resolve here now — see scripts/lib/hook-drift.mjs
// for the twelve days of silence that bought this paragraph.
//
// A brick can ship files, collections, access rules, copy, env and wiring. What
// it could not ship was BEHAVIOUR: the auth bridge is a PocketBase hook, and it
// reached its instance through a bespoke `docker cp` inside auth-provision.mjs,
// invisible to the lockfile, to CI and to `quality check`.
//
// Hooks are a brick capability now. A brick with `pb/hooks/*.js` gets them
// installed here, and the instance keeps a manifest naming the brick, its
// version and the sha256 of every file — so drift is a question with an answer
// rather than an assumption.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { planFor, classifyHooks, describeHooks, unclaimedInstances } from './lib/hook-drift.mjs';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const everywhere = args.includes('--all');
const asJson = args.includes('--json');
const positional = args.filter((a) => !a.startsWith('-'));
const target = positional[0];
if (!target && !everywhere) {
  console.error('usage: pb-hooks.mjs <slug> [repo-path] [--check]  |  pb-hooks.mjs --all --check [--json]');
  process.exit(64);
}
if (everywhere && !checkOnly) {
  // Installing across the fleet restarts every PocketBase in it. That is a
  // deploy, and a deploy is not something a flag should do by accident.
  console.error('✖ --all is a read-only sweep; pass --check');
  process.exit(64);
}

const HERE = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
// The catalog is wherever this script lives — a worktree has its own copy, and
// running a worktree's script should test that worktree's bricks.
const ROOT = HERE;
// `projects/` is a working directory, not repository content, so it only exists
// in the main checkout. Follow git back to it.
const MAIN = existsSync(join(HERE, 'projects'))
  ? HERE
  : join(execSync('git rev-parse --path-format=absolute --git-common-dir', { cwd: HERE, encoding: 'utf8' }).trim(), '..');
const MANIFEST = '/pb_hooks/.brotea-hooks.json';
const CONFIG = join(homedir(), '.config', 'brotea');

const out = [];
const log = (m) => (asJson ? out.push(m) : console.log(m));
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };
const sh = (cmd) => (execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || '').trim();
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 12);
const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

// -- what the catalog ships ----------------------------------------------------
// The version is the CATALOG's, never the lockfile's. Installing copies today's
// files, so labelling them with the app's recorded brick version would write a
// manifest that lies — and that mislabelling is what made a stale auth hook read
// as a migration backlog instead of a live exposure.
const catalog = (brick) => {
  const dir = join(ROOT, 'feature-templates', brick, 'pb', 'hooks');
  if (!existsSync(dir)) return null;
  const manifest = readJson(join(ROOT, 'feature-templates', brick, 'feature.json'));
  return {
    version: manifest?.version ?? '?',
    hooks: readdirSync(dir).filter((f) => f.endsWith('.js')).sort()
      .map((file) => ({ file, sha: sha(join(dir, file)), path: join(dir, file) })),
  };
};

// -- who is on which instance --------------------------------------------------
const apps = [];
const projectsDir = join(MAIN, 'projects');
for (const slug of existsSync(projectsDir) ? readdirSync(projectsDir).sort() : []) {
  const lock = readJson(join(projectsDir, slug, 'brotea.json'));
  if (lock) apps.push({ slug, repo: join(projectsDir, slug), lock });
}
// An explicit repo path wins over the checkout of the same app, so a worktree
// can be provisioned before its branch is merged.
if (positional[1]) {
  const repo = positional[1].replace(/\/$/, '');
  const lock = readJson(join(repo, 'brotea.json'));
  if (!lock) die(`no brotea.json in ${repo}`);
  const slug = basename(repo);
  const at = apps.findIndex((a) => a.slug === slug);
  if (at >= 0) apps[at] = { slug, repo, lock }; else apps.push({ slug, repo, lock });
}

const plan = planFor(apps, catalog);
const credentialled = existsSync(CONFIG)
  ? readdirSync(CONFIG).filter((f) => /^pb-.+\.env$/.test(f)).map((f) => f.replace(/^pb-|\.env$/g, '')).sort()
  : [];

// -- pick the instances to look at ---------------------------------------------
let instances;
if (everywhere) {
  // Every instance that has credentials, plus any the plan knows about — an
  // instance running hooks nobody declares is the case worth catching.
  instances = [...new Set([...credentialled, ...[...plan.keys()].filter((i) => plan.get(i).wanted.length)])].sort();
} else if (plan.has(target)) {
  instances = [target];
} else {
  const app = apps.find((a) => a.slug === target);
  const resolved = app && [...plan.keys()].find((i) => plan.get(i).apps.includes(app.slug));
  if (resolved) instances = [resolved];
  else if (credentialled.includes(target)) {
    // It exists, but no lockfile in the fleet targets it. Saying "no brick ships
    // hooks" and exiting 0 here is the false all-clear this tool was built to
    // stop, so it is an error with a name instead.
    die(`${target} is an instance no lockfile targets — nothing declares what it should run`);
  } else die(`no project or instance called '${target}'`);
}

// -- the instances, live -------------------------------------------------------
const token = process.env.COOLIFY_API_TOKEN;
if (!token) die('COOLIFY_API_TOKEN is not set');
const deployed = await fetch('http://localhost:8000/api/v1/applications', {
  headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
}).then((r) => r.json()).catch(() => []);
const uuidOf = new Map((Array.isArray(deployed) ? deployed : []).map((a) => [a.name, a.uuid]));

const containerFor = (instance) => {
  const uuid = uuidOf.get(`pb-${instance}`);
  if (!uuid) return { error: `pb-${instance} does not exist` };
  const name = sh(`docker ps --format '{{.Names}}' | grep '^${uuid}' | head -1`);
  return name ? { name } : { error: `pb-${instance} is not running` };
};

const runningIn = (container) => new Map(
  sh(`docker exec ${container} sh -c 'sha256sum /pb_hooks/*.js 2>/dev/null || true'`)
    .split('\n').filter(Boolean).map((line) => {
      const [digest, path] = line.trim().split(/\s+/);
      return [path.split('/').pop(), digest.slice(0, 12)];
    }),
);
const manifestIn = (container) => {
  try {
    return JSON.parse(sh(`docker exec ${container} sh -c 'cat ${MANIFEST} 2>/dev/null || echo "{}"'`) || '{}');
  } catch {
    return {};
  }
};

// -- check ---------------------------------------------------------------------
if (checkOnly) {
  const report = { checked: [], holes: [], unreachable: [], ok: true };
  for (const instance of instances) {
    const entry = plan.get(instance) ?? { instance, apps: [], declaring: [], wanted: [], conflicts: [] };
    const container = containerFor(instance);
    if (container.error) {
      report.unreachable.push({ instance, why: container.error });
      log(`? ${instance}: ${container.error}`);
      continue;
    }
    const verdict = classifyHooks({ wanted: entry.wanted, running: runningIn(container.name), manifest: manifestIn(container.name) });
    const findings = describeHooks({ instance, verdict, conflicts: entry.conflicts });

    if (!entry.declaring.length) {
      // Credentials but nothing declaring: not a pass and not a failure. A hole
      // you can see beats a green tick you cannot trust.
      report.holes.push({ instance, why: 'no lockfile declares a brick with hooks', running: verdict.unaccounted.map((h) => h.file) });
      log(`· ${instance}: nothing declares hooks here${verdict.unaccounted.length ? ` (${verdict.unaccounted.length} running)` : ''}`);
      continue;
    }
    report.checked.push({ instance, apps: entry.apps, declaring: entry.declaring, ok: verdict.ok, findings });
    if (verdict.ok) log(`✓ ${instance}: ${entry.wanted.length} hook(s) match the catalog, declared by ${entry.declaring.join(', ')}`);
    else {
      report.ok = false;
      log(`✖ ${instance} (${entry.declaring.join(', ')}):`);
      for (const f of findings) log(`    ${f}`);
    }
  }

  for (const instance of unclaimedInstances(plan, credentialled)) {
    if (report.holes.some((h) => h.instance === instance) || !instances.includes(instance)) continue;
    report.holes.push({ instance, why: 'no lockfile targets it' });
  }

  if (asJson) console.log(JSON.stringify({ ...report, log: out }, null, 2));
  if (!report.ok) {
    if (!asJson) console.error('✖ the code answering requests is not the code the catalog describes');
    process.exit(1);
  }
  process.exit(0);
}

// -- install -------------------------------------------------------------------
const instance = instances[0];
const entry = plan.get(instance);
if (!entry?.wanted.length) { log(`[hooks:${instance}] no brick ships hooks`); process.exit(0); }
if (entry.conflicts.length) die(`${instance}: ${entry.conflicts.join('; ')}`);

const container = containerFor(instance);
if (container.error) die(container.error);

const sourceOf = (h) => join(ROOT, 'feature-templates', h.brick, 'pb', 'hooks', h.file);
for (const h of entry.wanted) sh(`docker cp ${sourceOf(h)} ${container.name}:/pb_hooks/${h.file}`);

// Anything the instance carries that no brick declares is left over from a brick
// that was removed, and leaving it means routes that answer for a feature the
// app no longer has. But the union is what decides that now: two apps can sit on
// one PocketBase, and under the old per-app reading, removing "unknown" hooks
// would have deleted a live client's sign-in bridge because the wrong app
// happened to deploy last. A file belonging to a brick nobody on this instance
// has is still reported rather than removed — deleting live auth code needs a
// human, not an inference.
const live = manifestIn(container.name);
const ourBricks = new Set(entry.wanted.map((h) => h.brick));
for (const got of live.hooks ?? []) {
  if (entry.wanted.some((h) => h.file === got.file)) continue;
  if (!ourBricks.has(got.brick)) {
    log(`[hooks:${instance}] ! ${got.file} belongs to ${got.brick}, which no app on this instance has — leaving it`);
    continue;
  }
  sh(`docker exec ${container.name} sh -c 'rm -f /pb_hooks/${got.file}'`);
  log(`[hooks:${instance}] removed ${got.file} — ${got.brick} no longer ships it`);
}

const foreign = (live.hooks ?? []).filter(
  (got) => !ourBricks.has(got.brick) && !entry.wanted.some((h) => h.file === got.file),
);
const manifest = {
  written: new Date().toISOString(),
  instance,
  apps: entry.declaring,
  hooks: [
    ...entry.wanted.map(({ brick, version, file, sha: s }) => ({ brick, version, file, sha: s })),
    ...foreign,
  ],
};
// Copied as a file rather than piped: `sh()` ignores stdin, so a heredoc into
// `docker exec` silently wrote nothing — and an empty manifest reads exactly
// like "no hooks installed", which is the answer that hides the problem.
const staging = join(tmpdir(), `brotea-hooks-${instance}.json`);
writeFileSync(staging, `${JSON.stringify(manifest, null, 2)}\n`);
sh(`docker cp ${staging} ${container.name}:${MANIFEST}`);
rmSync(staging, { force: true });
sh(`docker restart ${container.name}`);
log(`[hooks:${instance}] installed ${entry.wanted.length} hook(s): ${entry.wanted.map((h) => `${h.file} (${h.brick}@${h.version})`).join(', ')}`);
