#!/usr/bin/env node
// umami-provision.mjs — idempotent per-app website provisioning (C1 contract).
// Usage: node umami-provision.mjs <slug> <domain>
// Prints WEBSITE_ID=<uuid> on stdout (not a secret). Admin credentials come
// from ~/.config/brotea/umami.env and are never printed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const [slug, domain] = process.argv.slice(2);
if (!slug || !domain) { console.error('usage: umami-provision.mjs <slug> <domain>'); process.exit(64); }

const creds = readFileSync(join(homedir(), '.config', 'brotea', 'umami.env'), 'utf8');
const base = creds.match(/^UMAMI_URL=(.*)$/m)[1];
const user = creds.match(/^UMAMI_USER=(.*)$/m)[1];
const pass = creds.match(/^UMAMI_PASS=(.*)$/m)[1];
// Websites live in the shared team so every team member sees them.
const teamId = (creds.match(/^UMAMI_TEAM_ID=(.*)$/m) || [])[1];

const api = async (method, path, token, body) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (res.status >= 300) { console.error(`✖ ${method} ${path}: HTTP ${res.status}`); process.exit(1); }
  return data;
};

const { token } = await api('POST', '/api/auth/login', null, { username: user, password: pass });
// Umami paginates website listings; search covers name and domain.
const listPath = teamId ? `/api/teams/${teamId}/websites` : '/api/websites';
const found = await api('GET', `${listPath}?query=${encodeURIComponent(domain)}&pageSize=200`, token);
const list = Array.isArray(found) ? found : (found.data || []);
let site = list.find((w) => w.domain === domain || w.name === slug);
if (!site) {
  // The team endpoint is read-only (405 on POST): create personally, then
  // transfer into the team so the whole team sees it.
  site = await api('POST', '/api/websites', token, { name: slug, domain });
  console.error(`· website created for ${slug} (${domain})`);
  if (teamId && !site.teamId) {
    await api('POST', `/api/websites/${site.id}/transfer`, token, { teamId });
    console.error('· transferred to team');
  }
} else {
  console.error(`· website exists for ${slug} (${domain})`);
}
console.log(`WEBSITE_ID=${site.id}`);
