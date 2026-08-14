#!/usr/bin/env node
// kuma-monitor-delete.mjs — remove the Uptime Kuma monitor(s) of a URL or of a
// deleted project. Without this, deleting a project leaves its monitor behind
// and Kuma starts paging the team about a site that is *meant* to be gone.
// Usage: node scripts/kuma-monitor-delete.mjs <url-or-substring> [--exact] [--list]
//
// --exact matches the whole name or URL instead of a substring. Automated
// callers MUST use it: on 2026-08-13 deleting the project "landing" also
// deleted the monitor of the live project "maria-landing-empresa-limpieza",
// because its name merely *contains* "landing". Substring stays the default
// for humans grepping monitors by hand.
//
// Same socket.io gotchas as kuma-monitor.mjs (memory uptime-kuma-headless-ops):
// Kuma 2.x has no REST API, the Origin header must match, handlers register
// ~2.5 s after connect and monitorList arrives late after login.
import { io } from 'socket.io-client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const [needle, ...flags] = process.argv.slice(2);
const listOnly = flags.includes('--list');
const exact = flags.includes('--exact');
if (!needle && !listOnly) {
  console.error('usage: kuma-monitor-delete.mjs <url-or-substring> [--exact] [--list]');
  process.exit(64);
}

// Kuma stores what it was given, so https://x.dev and https://x.dev/ are the
// same monitor; compare them as equal instead of missing the deletion.
const norm = (s) => String(s || '').trim().replace(/\/+$/, '');
const matches = (m) => exact
  ? norm(m.url) === norm(needle) || norm(m.name) === norm(needle)
  : (m.url || '').includes(needle) || (m.name || '').includes(needle);

const creds = readFileSync(join(homedir(), '.config', 'brotea', 'uptime-kuma.env'), 'utf8');
const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
const base = pick('KUMA_URL');
const socket = io(base, { transports: ['websocket'], timeout: 10000, extraHeaders: { Origin: base } });
setTimeout(() => { console.error('✖ timeout'); process.exit(1); }, 60000);

let monitors = {};
socket.on('monitorList', (list) => { monitors = list || {}; });
const call = (event, ...args) => new Promise((resolve, reject) =>
  socket.emit(event, ...args, (r) =>
    (r && r.ok === false) ? reject(new Error(`${event}: ${r.msg}`)) : resolve(r)));

socket.on('connect_error', (e) => { console.error(`✖ connect: ${e.message}`); process.exit(1); });
socket.on('connect', async () => {
  try {
    await new Promise((r) => setTimeout(r, 2500));
    const login = await call('login', { username: pick('KUMA_USER'), password: pick('KUMA_PASS'), token: '' });
    if (!login?.token) { console.error('✖ login failed'); process.exit(1); }
    await new Promise((r) => setTimeout(r, 5000));

    const all = Object.values(monitors);
    if (listOnly && !needle) {
      for (const m of all) console.log(`${m.id}\t${m.active ? 'activo ' : 'pausado'}\t${m.name}\t${m.url}`);
      process.exit(0);
    }
    const hits = all.filter(matches);
    if (!hits.length) { console.log(`= sin monitores que coincidan con '${needle}'`); process.exit(0); }
    for (const m of hits) {
      if (listOnly) { console.log(`${m.id}\t${m.name}\t${m.url}`); continue; }
      await call('deleteMonitor', m.id);
      console.log(`- monitor ${m.id} eliminado (${m.name} → ${m.url})`);
    }
    process.exit(0);
  } catch (e) {
    console.error(`✖ ${e.message}`);
    process.exit(1);
  }
});
