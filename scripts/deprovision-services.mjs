#!/usr/bin/env node
// deprovision-services.mjs — the mirror of provision-services.mjs: removes the
// chassis resources a project owns, all keyed by its slug.
//   · Uptime Kuma monitor   (otherwise it PAGES the team about a site that is
//                            meant to be gone — this is the urgent one)
//   · Umami website         (analytics clutter)
//   · GlitchTip project     (error-tracking clutter)
//
// Usage: node scripts/deprovision-services.mjs <slug> [--url <url>]… [--dry-run]
// Never fails the caller: a leftover resource is a nuisance, not a reason to
// abort a deletion halfway. Every outcome is printed.
//
// The slug is NOT a safe key for Kuma monitors, in both directions: it once
// deleted a live project's monitor whose name merely contained the slug
// ("landing" → "maria-landing-empresa-limpieza"), and it misses monitors whose
// name is the domain rather than the slug (arbol-madre's monitor is "app").
// So callers pass the project's deployment URLs with --url and every match is
// exact; the slug is only a last-resort fallback when no URL is known.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [slug, ...flags] = process.argv.slice(2);
const dry = flags.includes('--dry-run');
const urls = flags.flatMap((f, i) => (f === '--url' && flags[i + 1] ? [flags[i + 1]] : []));
if (!slug) {
  console.error('usage: deprovision-services.mjs <slug> [--url <url>]… [--dry-run]');
  process.exit(64);
}

const env = (file) => {
  const p = join(homedir(), '.config', 'brotea', file);
  if (!existsSync(p)) return null;
  const c = readFileSync(p, 'utf8');
  return (k) => (c.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
};
const say = (m) => console.log(`  ${m}`);

// -- Uptime Kuma (socket.io only; the dedicated script owns the gotchas) -----
// One --exact pass per key: URLs when the caller knows them, else the slug.
for (const needle of (urls.length ? urls : [slug])) {
  try {
    const out = execFileSync('node', [join(ROOT, 'scripts/kuma-monitor-delete.mjs'), needle,
      '--exact', ...(dry ? ['--list'] : [])], { encoding: 'utf8', timeout: 90000 });
    say(`kuma (${needle}): ${out.trim() || 'sin monitor'}`);
  } catch (e) {
    say(`kuma (${needle}): ✖ ${String(e.message).split('\n')[0]}`);
  }
}

// -- Umami (websites live under the team, not under /api/websites) -----------
try {
  const u = env('umami.env');
  if (!u) throw new Error('sin umami.env');
  const base = u('UMAMI_URL');
  const auth = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: u('UMAMI_USER'), password: u('UMAMI_PASS') }),
  }).then((r) => r.json());
  const H = { Authorization: `Bearer ${auth.token}` };
  const list = await fetch(`${base}/api/teams/${u('UMAMI_TEAM_ID')}/websites?pageSize=100`, { headers: H })
    .then((r) => r.json());
  const hit = (list.data || []).find((w) => w.name === slug);
  if (!hit) say('umami: sin sitio');
  else if (dry) say(`umami: eliminaría ${hit.name} (${hit.id})`);
  else {
    const r = await fetch(`${base}/api/websites/${hit.id}`, { method: 'DELETE', headers: H });
    say(`umami: ${r.status === 200 ? 'sitio eliminado' : `✖ HTTP ${r.status}`}`);
  }
} catch (e) { say(`umami: ✖ ${e.message}`); }

// -- GlitchTip ---------------------------------------------------------------
try {
  const g = env('glitchtip.env');
  if (!g) throw new Error('sin glitchtip.env');
  const base = g('GLITCHTIP_URL');
  const H = { Authorization: `Bearer ${g('GLITCHTIP_TOKEN')}`, Accept: 'application/json' };
  const list = await fetch(`${base}/api/0/projects/`, { headers: H }).then((r) => r.json());
  const hit = (Array.isArray(list) ? list : []).find((p) => p.slug === slug);
  if (!hit) say('glitchtip: sin proyecto');
  else if (dry) say(`glitchtip: eliminaría ${hit.slug}`);
  else {
    const org = hit.organization?.slug || 'brotea';
    const r = await fetch(`${base}/api/0/projects/${org}/${hit.slug}/`, { method: 'DELETE', headers: H });
    say(`glitchtip: ${r.status === 204 ? 'proyecto eliminado' : `✖ HTTP ${r.status}`}`);
  }
} catch (e) { say(`glitchtip: ✖ ${e.message}`); }
