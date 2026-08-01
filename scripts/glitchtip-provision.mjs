#!/usr/bin/env node
// glitchtip-provision.mjs — idempotent per-app project provisioning (C1).
// Usage: node glitchtip-provision.mjs <slug>
// Prints DSN=<public dsn> (client-side key, public by design). The API token
// comes from ~/.config/brotea/glitchtip.env and is never printed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const slug = process.argv[2];
if (!slug) { console.error('usage: glitchtip-provision.mjs <slug>'); process.exit(64); }

const creds = readFileSync(join(homedir(), '.config', 'brotea', 'glitchtip.env'), 'utf8');
const base = creds.match(/^GLITCHTIP_URL=(.*)$/m)[1];
const token = creds.match(/^GLITCHTIP_TOKEN=(.*)$/m)[1];
const ORG = 'brotea';
const TEAM = 'factory';

const api = async (method, path, body) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (res.status >= 300) { console.error(`✖ ${method} ${path}: HTTP ${res.status} ${JSON.stringify(data).slice(0, 150)}`); process.exit(1); }
  return data;
};

const projects = await api('GET', `/api/0/organizations/${ORG}/projects/`);
let proj = Array.isArray(projects) && projects.find((p) => p.slug === slug || p.name === slug);
if (!proj) {
  proj = await api('POST', `/api/0/teams/${ORG}/${TEAM}/projects/`, { name: slug, platform: 'javascript' });
  console.error(`· project created for ${slug}`);
} else console.error(`· project exists for ${slug}`);

const keys = await api('GET', `/api/0/projects/${ORG}/${proj.slug}/keys/`);
const dsn = keys[0] && keys[0].dsn && keys[0].dsn.public;
if (!dsn) { console.error('✖ no DSN on project'); process.exit(1); }

// Alerts must reach the team: ensure the telegram-relay webhook alert
// (requirements-api /glitchtip-webhook → the project's Telegram topic).
const secret = (creds.match(/^GLITCHTIP_WEBHOOK_SECRET=(.*)$/m) || [])[1];
if (secret) {
  const alerts = await api('GET', `/api/0/projects/${ORG}/${proj.slug}/alerts/`);
  if (!(Array.isArray(alerts) && alerts.some((a) => a.name === 'telegram-relay'))) {
    await api('POST', `/api/0/projects/${ORG}/${proj.slug}/alerts/`, {
      name: 'telegram-relay',
      timespanMinutes: 5,
      quantity: 1,
      uptime: false,
      alertRecipients: [{
        recipientType: 'webhook',
        url: `https://api.brotea.dev/glitchtip-webhook?project=${proj.slug}&secret=${secret}`,
      }],
    });
    console.error('· telegram-relay alert created');
  } else console.error('· telegram-relay alert exists');
} else console.error('! GLITCHTIP_WEBHOOK_SECRET missing — alert not wired');

console.log(`DSN=${dsn}`);
