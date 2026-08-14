#!/usr/bin/env node
// backup-chassis.mjs — nightly backup of everything stateful on the factory
// host, into /home/ubuntu/backups/YYYY-MM-DD/ with 7-day retention.
//
// Covers, discovering targets dynamically (new apps join automatically):
//   1. every PocketBase instance (safe zip via its /api/backups + docker cp)
//   2. every service Postgres container (postgres-*: umami, glitchtip, …)
//   3. coolify-db (deploy-plane config)
//   4. the platform DB (DATABASE_URL, dumped from a postgres:16-alpine)
//   5. Uptime Kuma's sqlite
//   6. ~/.config/brotea credential files (tar, 0600)
//
// On any failure: notify the Telegram alerts topic and exit non-zero.
// Local-disk only for now — off-site (object storage) is the documented next
// step once a bucket exists.
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, mkdirSync, rmSync, chmodSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = '/home/ubuntu/backups';
const stamp = new Date().toISOString().slice(0, 10);
const DEST = join(BASE, stamp);
const KEEP_DAYS = 7;
const ALERTS_TOPIC = '19';

const sh = (cmd, opts = {}) => (execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }) || '').trim();
const log = (m) => console.log(`[backup] ${m}`);
const errors = [];
const step = async (name, fn) => {
  try { await fn(); log(`✓ ${name}`); }
  catch (e) { errors.push(`${name}: ${e.message.slice(0, 160)}`); console.error(`✖ ${name}: ${e.message.slice(0, 200)}`); }
};

mkdirSync(DEST, { recursive: true });

// -- 1. PocketBase instances (one env file per instance) --------------------------
const credDir = join(homedir(), '.config', 'brotea');
for (const f of readdirSync(credDir).filter((f) => /^pb-.*\.env$/.test(f))) {
  const slug = f.replace(/^pb-|\.env$/g, '');
  await step(`pocketbase ${slug}`, async () => {
    const creds = readFileSync(join(credDir, f), 'utf8');
    const pick = (k) => creds.match(new RegExp(`^${k}=(.*)$`, 'm'))[1];
    const PB = pick('PB_URL');
    const auth = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') }),
    }).then((r) => r.json());
    if (!auth.token) throw new Error('auth failed');
    const name = `auto_${stamp.replaceAll('-', '')}.zip`;
    const res = await fetch(`${PB}/api/backups`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth.token },
      body: JSON.stringify({ name }),
    });
    if (res.status >= 300 && res.status !== 400) throw new Error(`create: ${res.status}`); // 400 = already exists today
    // Resolve THIS instance's container by its Coolify app uuid
    // (docker-image containers are named <uuid>-<timestamp>).
    const apps = await fetch('http://localhost:8000/api/v1/applications', {
      headers: { Authorization: `Bearer ${process.env.COOLIFY_API_TOKEN}`, Accept: 'application/json' },
    }).then((r) => r.json());
    const app = (Array.isArray(apps) ? apps : []).find((a) => a.name === `pb-${slug}`);
    if (!app) throw new Error(`coolify app pb-${slug} not found`);
    const container = sh(`docker ps --format '{{.Names}}' | grep '^${app.uuid}' | head -1`);
    if (!container) throw new Error('container not running');
    sh(`docker cp ${container}:/pb_data/backups/${name} ${DEST}/pocketbase-${slug}.zip`);
    if (statSync(`${DEST}/pocketbase-${slug}.zip`).size < 1000) throw new Error('zip too small');
  });
}

// -- 2. service Postgres containers ------------------------------------------------
// Coolify services name their DB postgres-<uuid> or postgresql-<uuid>
const pgContainers = sh(`docker ps --format '{{.Names}}' | grep -E '^postgres(ql)?-' || true`).split('\n').filter(Boolean);
for (const c of pgContainers) {
  await step(`postgres ${c}`, () => {
    sh(`docker exec ${c} sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > ${DEST}/${c}.sql`);
    if (statSync(`${DEST}/${c}.sql`).size < 1000) throw new Error('dump too small');
  });
}

// -- 3. coolify-db -------------------------------------------------------------------
await step('coolify-db', () => {
  sh(`docker exec coolify-db pg_dump -U coolify coolify > ${DEST}/coolify-db.sql`);
  if (statSync(`${DEST}/coolify-db.sql`).size < 1000) throw new Error('dump too small');
});

// -- 4. platform DB (DATABASE_URL never printed) ---------------------------------------
await step('platform-db', () => {
  // the platform server is PG 17 — the client must be >= 17
  sh(`docker run --rm --network host -e DATABASE_URL postgres:17-alpine sh -c 'pg_dump "$DATABASE_URL"' > ${DEST}/platform-db.sql`,
    { env: { ...process.env } });
  if (statSync(`${DEST}/platform-db.sql`).size < 1000) throw new Error('dump too small');
});

// -- 5. Uptime Kuma sqlite ---------------------------------------------------------------
await step('uptime-kuma', () => {
  const c = sh(`docker ps --format '{{.Names}} {{.Image}}' | grep uptime-kuma | awk '{print $1}' | head -1`);
  if (!c) throw new Error('container not found');
  sh(`docker cp ${c}:/app/data/kuma.db ${DEST}/kuma.db`);
});

// -- 6. credentials ------------------------------------------------------------------------
await step('credentials', () => {
  sh(`tar -C ${homedir()}/.config -czf ${DEST}/brotea-credentials.tgz brotea`);
  chmodSync(`${DEST}/brotea-credentials.tgz`, 0o600);
});

// -- retention ---------------------------------------------------------------------------------
for (const d of readdirSync(BASE).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) {
  if ((Date.now() - new Date(d).getTime()) / 86400000 > KEEP_DAYS) {
    rmSync(join(BASE, d), { recursive: true, force: true });
    log(`retention: removed ${d}`);
  }
}

// -- report ------------------------------------------------------------------------------------
const size = sh(`du -sh ${DEST} | cut -f1`);
if (errors.length) {
  try {
    sh(`${ROOT}/scripts/notify-telegram.sh ${ALERTS_TOPIC} "🔴 Backup del chasis con fallos (${stamp}): ${errors.join(' | ').replaceAll('"', "'")}"`); // lang-sweep: allow — Telegram payload
  } catch {}
  console.error(`BACKUP INCOMPLETE (${errors.length} errors)`);
  process.exit(1);
}
if (existsSync(`${ROOT}/scripts/db.sh`)) {
  try {
    sh(`${ROOT}/scripts/db.sh -c "INSERT INTO events (actor, event_type, payload) VALUES ('agent','chassis.backup_completed','{\\"date\\":\\"${stamp}\\",\\"size\\":\\"${size}\\"}'::jsonb)"`);
  } catch {}
}
console.log(`BACKUP OK ${DEST} (${size})`);
