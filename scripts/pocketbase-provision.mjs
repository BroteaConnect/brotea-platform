#!/usr/bin/env node
// pocketbase-provision.mjs — per-app PocketBase instance on Coolify (C1
// resource pocketbase/instance): docker-image app `pb-<slug>` in the app's
// Coolify project, persistent /pb_data volume, https://pb-<slug>.brotea.dev,
// headless superuser (credentials 0600, never printed). Idempotent.
// Usage: node scripts/pocketbase-provision.mjs <slug>
// Prints PB_URL=… on success.
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const slug = process.argv[2];
if (!slug) { console.error('usage: pocketbase-provision.mjs <slug>'); process.exit(64); }
const NAME = `pb-${slug}`;
const DOMAIN = `pb-${slug}.brotea.dev`;
const SERVER = 'l28ktf74sdnjqoi4f5y198xw';
const IMAGE = 'ghcr.io/muchobien/pocketbase';

const sh = (cmd, opts = {}) => (execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }) || '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`[pb:${slug}] ${m}`);
const token = process.env.COOLIFY_API_TOKEN;
if (!token) { console.error('COOLIFY_API_TOKEN is not set'); process.exit(1); }
const capi = async (method, path, body) => {
  const r = await fetch(`http://localhost:8000/api/v1${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};

// -- 1. app's Coolify project (same project as the web app) ---------------------
const projects = await capi('GET', '/projects');
let proj = (Array.isArray(projects.data) ? projects.data : []).find((p) => p.name === slug);
if (!proj) {
  const r = await capi('POST', '/projects', { name: slug });
  if (r.status >= 300) { console.error(`✖ project: ${r.status}`); process.exit(1); }
  proj = r.data;
}

// -- 2. docker-image application --------------------------------------------------
const apps = await capi('GET', '/applications');
let app = (Array.isArray(apps.data) ? apps.data : []).find((a) => a.name === NAME);
if (app) log(`app exists ${app.uuid}`);
else {
  const r = await capi('POST', '/applications/dockerimage', {
    project_uuid: proj.uuid,
    server_uuid: SERVER,
    environment_name: 'production',
    docker_registry_image_name: IMAGE,
    docker_registry_image_tag: 'latest',
    ports_exposes: '8090',
    domains: `https://${DOMAIN}`,
    name: NAME,
    instant_deploy: false,
  });
  if (r.status >= 300) { console.error(`✖ app: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); process.exit(1); }
  app = r.data;
  log(`app created ${app.uuid}`);
}

// -- 3. persistent volume -----------------------------------------------------------
const storages = await capi('GET', `/applications/${app.uuid}/storages`);
const haveVol = (storages.data?.persistent_storages ?? []).some((s) => s.mount_path === '/pb_data');
if (haveVol) log('volume exists');
else {
  const r = await capi('POST', `/applications/${app.uuid}/storages`, {
    type: 'persistent', name: `${NAME}-data`, mount_path: '/pb_data',
  });
  if (r.status >= 300) { console.error(`✖ storage: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); process.exit(1); }
  log('volume added');
}

// -- 4. deploy + health (skip the deploy when already live) ----------------------------
let alreadyHealthy = false;
try { alreadyHealthy = (await fetch(`https://${DOMAIN}/api/health`)).status === 200; } catch {}
if (!alreadyHealthy) {
const dep = await capi('GET', `/deploy?uuid=${app.uuid}`);
const depUuid = dep.data?.deployments?.[0]?.deployment_uuid;
if (!depUuid) { console.error(`✖ deploy trigger: ${JSON.stringify(dep.data).slice(0, 150)}`); process.exit(1); }
log(`deploying ${depUuid}`);
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const poll = sh(`node ${ROOT}/scripts/poll-deployment.mjs ${depUuid} 2>&1 | tail -1`);
if (!poll.includes('finished')) { console.error(`✖ deploy: ${poll}`); process.exit(1); }
let healthy = false;
for (let i = 0; i < 30; i++) {
  try { if ((await fetch(`https://${DOMAIN}/api/health`)).status === 200) { healthy = true; break; } } catch {}
  await sleep(5000);
}
if (!healthy) { console.error('✖ health timeout'); process.exit(1); }
} // !alreadyHealthy
log('healthy');

// -- 5. superuser (headless, idempotent via upsert) ---------------------------------------
const credFile = join(homedir(), '.config', 'brotea', `pb-${slug}.env`);
let email = `admin@${slug}.brotea.dev`;
let pass;
if (existsSync(credFile)) {
  const src = readFileSync(credFile, 'utf8');
  email = (src.match(/^PB_ADMIN_EMAIL=(.*)$/m) || [])[1] || email;
  pass = (src.match(/^PB_ADMIN_PASS=(.*)$/m) || [])[1];
}
if (!pass) {
  pass = randomBytes(18).toString('base64url');
  writeFileSync(credFile, `PB_URL=https://${DOMAIN}\nPB_ADMIN_EMAIL=${email}\nPB_ADMIN_PASS=${pass}\n`, { mode: 0o600 });
  log(`credentials written to ${credFile} (0600)`);
}
// Coolify names docker-image containers <uuid>-<timestamp> — resolve it live.
const container = sh(`docker ps --format '{{.Names}}' | grep '^${app.uuid}' | head -1`);
if (!container) { console.error('✖ running container not found'); process.exit(1); }
sh(`docker exec ${container} pocketbase superuser upsert ${email} '${pass}' --dir /pb_data`);
log('superuser ready');

// -- 6. close self-registration BEFORE anyone can find the instance ------------------
// PocketBase ships `users.createRule = ""`, which means ANYONE on the internet
// may register — and since app collections typically grant CRUD to
// `@request.auth.id != ""`, a stranger who signed up would read and write the
// app's data. Three instances sat like that for weeks (events id 1521). Fixing
// them one by one was a sweep; this is the fix: no instance is ever born open.
const su = await fetch(`https://${DOMAIN}/api/collections/_superusers/auth-with-password`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identity: email, password: pass }),
}).then((r) => r.json()).catch(() => ({}));
if (!su.token) { console.error('✖ superuser auth failed — cannot close self-registration'); process.exit(1); }
const usersCol = await fetch(`https://${DOMAIN}/api/collections/users`, {
  headers: { Authorization: su.token },
}).then((r) => r.json());
if (usersCol.createRule !== null) {
  const closed = await fetch(`https://${DOMAIN}/api/collections/users`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: su.token },
    body: JSON.stringify({ createRule: null }),
  }).then((r) => r.json());
  if (closed.createRule !== null) { console.error('✖ could not close self-registration'); process.exit(1); }
  log('self-registration closed (users.createRule = null)');
} else {
  log('self-registration already closed');
}

console.log(`PB_URL=https://${DOMAIN}`);
