#!/usr/bin/env node
// provision-services.mjs — the C1 contract, deploy-side. Reads the project's
// brotea.json lockfile, provisions every platform service its installed
// features declare (Umami website, GlitchTip project), injects the resulting
// values as build-time Coolify envs, and always ensures an Uptime Kuma
// monitor for the app URL. Idempotent at every step.
//
// Idempotent in what it leaves behind, not in what a run does: when a brick on
// the app's PocketBase ships hooks, pb-hooks.mjs and auth-provision.mjs restart
// that PocketBase on every run, changed or not. And nothing in this script
// keeps two runs apart: no lock, no lease, no read of `events`. Two
// overlapping runs crash-looped pb-inmobiliaria for three hours on 2026-09-06
// (event `estate.incident`), so the caller holds the rule: at most once per
// deploy, never while another session might be running it for the same
// project, never twice in a row (.claude/skills/deploy/SKILL.md, step 2;
// docs/platform.md). The caller cannot see every other caller, so that lowers
// the risk and does not remove it: the project lease of chassis v2 (D-0020)
// is what will hold it here.
//
// Usage: node scripts/provision-services.mjs <slug> <domain> <app-uuid> [repo-path]
//   repo-path defaults to projects/<slug>. Requires COOLIFY_API_TOKEN in env.
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [slug, domain, appUuid, repoArg] = process.argv.slice(2);
if (!slug || !domain || !appUuid) {
  console.error('usage: provision-services.mjs <slug> <domain> <app-uuid> [repo-path]');
  process.exit(64);
}
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const repo = repoArg || join(ROOT, 'projects', slug);
const sh = (cmd) => (execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || '').trim();
const log = (m) => console.log(`[provision:${slug}] ${m}`);

// -- 1. read the lockfile ------------------------------------------------------
const lockPath = join(repo, 'brotea.json');
if (!existsSync(lockPath)) {
  console.error(`✖ no brotea.json in ${repo} — nothing to provision (C2 lockfile required)`);
  process.exit(1);
}
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const features = Object.entries(lock.features ?? {});

// -- 2. provision each declared service and collect env values ------------------
// Provisioners print KEY=value on stdout; each maps a `from` name to a value.
// A lockfile may alias a service to another app's slug (shared resources —
// e.g. a CRM using its sibling storefront's PocketBase):
//   "service_slugs": { "pocketbase": "inmobiliaria" }
const slugFor = (service) => lock.service_slugs?.[service] ?? slug;
const PROVISIONERS = {
  'umami/website': () => {
    const out = sh(`node ${ROOT}/scripts/umami-provision.mjs ${slugFor('umami')} ${domain}`);
    return { website_id: (out.match(/WEBSITE_ID=(.*)/) || [])[1] };
  },
  'glitchtip/project': () => {
    const out = sh(`node ${ROOT}/scripts/glitchtip-provision.mjs ${slugFor('glitchtip')}`);
    return { dsn: (out.match(/DSN=(.*)/) || [])[1] };
  },
  'pocketbase/instance': () => {
    const out = sh(`node ${ROOT}/scripts/pocketbase-provision.mjs ${slugFor('pocketbase')}`);
    return { url: (out.match(/PB_URL=(.*)/) || [])[1] };
  },
  // Brotea SSO: the app's PocketBase learns to trade a Brotea identity for one
  // of its own sessions. Runs against the SAME instance the db brick uses, so
  // it honours `service_slugs` too — a CRM sharing its storefront's PocketBase
  // shares its user table, which is the intent.
  'supabase-auth/app-client': () => {
    const out = sh(`node ${ROOT}/scripts/auth-provision.mjs ${slugFor('pocketbase')} --redirect https://${domain}`);
    return {
      url: (out.match(/PUBLIC_SUPABASE_URL=(.*)/) || [])[1],
      anon_key: (out.match(/PUBLIC_SUPABASE_ANON_KEY=(.*)/) || [])[1],
    };
  },
};

const wanted = {}; // env key -> { value, build }
for (const [featName, meta] of features) {
  const manifestPath = join(ROOT, 'feature-templates', featName, 'feature.json');
  if (!existsSync(manifestPath)) { log(`! feature '${featName}' has no template manifest — skipped`); continue; }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  for (const envDef of manifest.env ?? []) {
    if (envDef.default !== undefined) wanted[envDef.key] = { value: envDef.default, build: !!envDef.build };
  }
  for (const svc of manifest.services ?? []) {
    const provision = PROVISIONERS[`${svc.name}/${svc.resource}`];
    if (!provision) { log(`! no provisioner for ${svc.name}/${svc.resource} — skipped`); continue; }
    const values = provision();
    log(`${svc.name}/${svc.resource} provisioned`);
    for (const envDef of svc.env ?? []) {
      const value = values[envDef.from];
      if (!value) { console.error(`✖ ${svc.name} did not yield '${envDef.from}'`); process.exit(1); }
      wanted[envDef.key] = { value, build: !!envDef.build };
    }
  }
}

// -- 3. Coolify envs (create missing, flip build-time via coolify-db) -----------
const token = process.env.COOLIFY_API_TOKEN;
if (!token) { console.error('COOLIFY_API_TOKEN is not set'); process.exit(1); }
const capi = async (method, path, body) => {
  const res = await fetch(`http://localhost:8000/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};

const cur = await capi('GET', `/applications/${appUuid}/envs`);
const have = new Map((Array.isArray(cur.data) ? cur.data : []).map((e) => [e.key, e]));
const buildtimeUuids = [];
for (const [key, { value, build }] of Object.entries(wanted)) {
  const e = have.get(key);
  if (e) { log(`= env ${key}`); if (build) buildtimeUuids.push(e.uuid); continue; }
  const r = await capi('POST', `/applications/${appUuid}/envs`, { key, value, is_preview: false });
  if (r.status >= 300) { console.error(`✖ env ${key}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`); process.exit(1); }
  log(`+ env ${key}`);
  if (build) buildtimeUuids.push(r.data.uuid);
}
if (buildtimeUuids.length) {
  // The API rejects any is_build_time field in 4.1.2 — flip the column directly.
  sh(`docker exec coolify-db psql -U coolify -d coolify -A -c "UPDATE environment_variables SET is_buildtime=true WHERE uuid IN ('${buildtimeUuids.join("','")}')"`);
  log(`build-time flag on ${buildtimeUuids.length} env(s)`);
}

// -- 3b. the app's data model -------------------------------------------------------
// Nothing applied it. A brick could declare collections, the composer could
// merge them into `pb/schema.json`, and the database would never hear about it
// until somebody remembered to run pb-schema.mjs by hand — which makes a model
// change impossible to migrate across the fleet, and that is the entire premise
// of the lockfile.
//
// Additive and idempotent by design: re-applying an unchanged model is a no-op,
// verified against the estate agency's live instance.
const schemaPath = join(repo, 'pb', 'schema.json');
if (existsSync(schemaPath) && lock.features?.db) {
  const pbSlug = slugFor('pocketbase');
  log(`applying the data model to pb-${pbSlug}`);
  const out = sh(`node ${ROOT}/scripts/pb-schema.mjs ${pbSlug} ${schemaPath}`);
  if (!out.includes('SCHEMA OK')) {
    console.error(`✖ schema: ${out.split('\n').slice(-3).join(' ')}`);
    process.exit(1);
  }
  log('data model applied');
}

// -- 3c. the server-side half of the app's bricks -----------------------------------
// A brick can ship behaviour, not only files: `pb/hooks/*.js` reaches the
// instance here, with brick@version and a hash recorded per file. Before this,
// the only brick with server code copied it from a bespoke script, and the
// running code was invisible to the lockfile.
if (lock.features?.db) {
  const hooks = sh(`node ${ROOT}/scripts/pb-hooks.mjs ${slug} ${repo}`);
  const line = hooks.split('\n').filter(Boolean).pop();
  if (line) log(line.replace(/^\[hooks:[^\]]+\]\s*/, ''));
}

// -- 4. uptime monitor (universal, no manifest needed) ---------------------------
const kuma = sh(`node ${ROOT}/scripts/kuma-monitor.mjs ${slug} https://${domain}`);
log(kuma.includes('+ monitor') ? 'kuma monitor added' : 'kuma monitor exists');

console.log(`PROVISIONED envs=${Object.keys(wanted).length} buildtime=${buildtimeUuids.length}`);
