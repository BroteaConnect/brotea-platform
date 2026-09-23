#!/usr/bin/env node
// stamp-and-deploy.mjs — stamps the commit that is about to be deployed and
// launches the deploy. It is the only deploy path that leaves a verifiable
// trace.
//
//   node scripts/stamp-and-deploy.mjs <slug> <app-uuid> [--no-wait]
//
// Why the factory puts the stamp and not Coolify: Coolify does not pass the
// commit as a build-arg (only COOLIFY_URL/FQDN/BRANCH/RESOURCE_UUID) and stores
// `git_commit_sha: "HEAD"`, so the control plane does not know which code is
// being served. Here we do know: it is the repo's origin/main.
//
// It leaves TWO independent traces, and that redundancy is the point:
//   1. `deployments` in the DB: which commit we ordered to be deployed.
//   2. `PUBLIC_BUILD_COMMIT` as a BUILD variable → the app publishes
//      /version.json with the commit its bundle came from.
// If (1) and (2) do not match, the deploy had no effect and the previous
// container is still serving — the silent failure of maría-limpieza on
// 2026-08-01, which green CI and the deployment row did not catch.
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { routingPatch, PORT_BY_RENDER } from './lib/routing.mjs';
import { jsonLit } from './lib/sql-literal.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'tmp');
const [slug, appUuid, ...flags] = process.argv.slice(2);
if (!slug || !appUuid) {
  console.error('usage: stamp-and-deploy.mjs <slug> <app-uuid> [--no-wait]');
  process.exit(64);
}
const noWait = flags.includes('--no-wait');
const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
// Two things in coolify-api.mjs's contract that must be respected:
//  1. the body is passed as '@file' (curl style); inline JSON is interpreted as
//     a field filter and the request goes out WITH NO body → empty 422;
//  2. it exits != 0 when the response is not 2xx, and the error body is exactly
//     what is needed to diagnose: it has to be read, not lost.
const capi = (method, path, body) => {
  const args = [join(ROOT, 'scripts/coolify-api.mjs'), method, path];
  if (body) {
    const f = join(TMP, `body-${process.pid}.json`);
    mkdirSync(TMP, { recursive: true });
    writeFileSync(f, JSON.stringify(body));
    args.push(`@${f}`);
  }
  let out = '';
  try { out = sh('node', args); }
  catch (e) { out = String(e.stdout ?? '').trim() || String(e.message); }
  const nl = out.indexOf('\n');
  const status = Number(out.slice(5, 8));
  let data = null;
  try { data = JSON.parse(out.slice(nl + 1) || 'null'); } catch { data = { raw: out.slice(0, 300) }; }
  return { status: Number.isFinite(status) ? status : 0, data };
};

// 1. the commit we are going to deploy
// A slug is a directory name here, so '.' or '../x' must never reach join().
if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
  console.error(`✖ invalid slug ${JSON.stringify(slug)}`);
  process.exit(1);
}
// A project lives in projects/<slug>. The platform's own services are checked
// out at the root, and only the ones named here: every wt-* platform worktree
// at the root also has a .git, and a slug must never resolve to one of them.
const ROOT_SERVICES = ['requirements-api'];
const repo = [join(ROOT, 'projects', slug), ...(ROOT_SERVICES.includes(slug) ? [join(ROOT, slug)] : [])]
  .find((d) => existsSync(join(d, '.git')));
if (!repo) {
  console.error(`✖ no checkout for ${slug} in projects/${slug}`);
  process.exit(1);
}
sh('git', ['-C', repo, 'fetch', '-q', 'origin']);
const commit = sh('git', ['-C', repo, 'rev-parse', 'origin/main']);
console.log(`· ${slug} → ${commit.slice(0, 12)}`);

// 2. BUILD variable with the commit (create or update) + is_buildtime flag,
//    which the Coolify 4.1.2 API does not accept and must be set in the column
const envs = capi('GET', `/applications/${appUuid}/envs`).data ?? [];
const existing = envs.find((e) => e.key === 'PUBLIC_BUILD_COMMIT');
if (existing) {
  capi('PATCH', `/applications/${appUuid}/envs`, { key: 'PUBLIC_BUILD_COMMIT', value: commit });
  console.log('= variable de build actualizada');
} else {
  const r = capi('POST', `/applications/${appUuid}/envs`, { key: 'PUBLIC_BUILD_COMMIT', value: commit, is_preview: false });
  if (r.status >= 300) { console.error(`✖ no se pudo crear la variable: HTTP ${r.status}`); process.exit(1); }
  console.log('+ variable de build creada');
}
const uuid = (capi('GET', `/applications/${appUuid}/envs`).data ?? [])
  .find((e) => e.key === 'PUBLIC_BUILD_COMMIT')?.uuid;
if (uuid) {
  sh('docker', ['exec', 'coolify-db', 'psql', '-U', 'coolify', '-d', 'coolify', '-A', '-c',
    `UPDATE environment_variables SET is_buildtime=true WHERE uuid='${uuid}'`]);
}

// 2.5 routing pre-flight. The port the app exposes, the Traefik labels and the
//     healthcheck host all have to say the same thing, and Coolify does NOT
//     sync them by itself: changing `ports_exposes` leaves the labels pointing
//     at the old port. That is how we took rafael-news down for three minutes
//     on 2026-08-06, with a healthy container and a green deploy. The logic
//     lives in scripts/lib/routing.mjs, with a test.
//     The app's stack decides which port it must be routed to: a server stack
//     listens on 4321, and an app created from the static default is routed to
//     80 — where nobody is listening. Read from the lockfile, so it is the same
//     source of truth the composer used.
const lockPath = join(repo, 'brotea.json');
const stack = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')).stack : null;
const stackPath = stack ? join(ROOT, 'templates', stack, 'stack.json') : null;
const render = stackPath && existsSync(stackPath)
  ? JSON.parse(readFileSync(stackPath, 'utf8')).render : null;

const app = capi('GET', `/applications/${appUuid}`).data ?? {};
const patch = routingPatch(app, {
  decode: (s) => Buffer.from(s, 'base64').toString(),
  encode: (s) => Buffer.from(s).toString('base64'),
}, { port: render === 'server' ? PORT_BY_RENDER.server : null });
if (patch) {
  const r = capi('PATCH', `/applications/${appUuid}`, patch);
  if (r.status >= 300) { console.error(`✖ no se pudo corregir el enrutado: HTTP ${r.status}`); process.exit(1); }
  console.log(`= enrutado corregido: ${Object.keys(patch).join(', ')}`);
}

// 3. deploy, ALWAYS forcing the rebuild. Coolify caches the image by commit SHA
//    ("No build configuration changed & image found… Build step skipped"), and
//    a new build variable does not invalidate that cache: without `force` the
//    stamp keeps the value the image was first built with, which is exactly
//    what this script exists to prevent.
const dep = capi('GET', `/deploy?uuid=${appUuid}&force=true`);
const depUuid = dep.data?.deployments?.[0]?.deployment_uuid ?? '';
console.log(`· deployment ${depUuid || '(no uuid)'}`);

// 4. trace in the DB. Written for every deploy, including a platform service
//    that has no projects row (the chassis): the slug is in the payload.
sh(join(ROOT, 'scripts/db.sh'), ['-q', '-c',
  `INSERT INTO events (actor, event_type, payload) VALUES ('agent','deploy.stamped',
   ${jsonLit({ slug, commit, deployment: depUuid })})`]);

if (noWait || !depUuid) process.exit(0);
console.log(sh('node', [join(ROOT, 'scripts/poll-deployment.mjs'), depUuid], { timeout: 900000 }));
