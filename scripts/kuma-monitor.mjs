#!/usr/bin/env node
// kuma-monitor.mjs — idempotently ensure an Uptime Kuma HTTP monitor exists
// for a URL, attached to the 'Telegram · alerts' notification.
// Usage: node scripts/kuma-monitor.mjs <name> <url>
// Prints MONITOR_ID=<id>. Credentials come from ~/.config/brotea/uptime-kuma.env.
//
// Kuma 2.x has no REST API — management is socket.io only. Gotchas handled
// here (see memory uptime-kuma-headless-ops): the Origin header must match,
// handlers register ~2.5 s after connect, and monitorList arrives late after
// login (wait ≥5 s or an existing monitor looks missing and gets re-added).
import { io } from 'socket.io-client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const [name, url] = process.argv.slice(2);
if (!name || !url) { console.error('usage: kuma-monitor.mjs <name> <url>'); process.exit(64); }

const creds = readFileSync(join(homedir(), '.config', 'brotea', 'uptime-kuma.env'), 'utf8');
const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
const base = pick('KUMA_URL');
const user = pick('KUMA_USER');
const pass = pick('KUMA_PASS');
if (!base || !user || !pass) { console.error('incomplete uptime-kuma.env'); process.exit(1); }

const socket = io(base, { transports: ['websocket'], timeout: 10000, extraHeaders: { Origin: base } });
const deadline = setTimeout(() => { console.error('✖ timeout'); process.exit(1); }, 60000);

let monitors = {};
let notifList = [];
socket.on('monitorList', (list) => { monitors = list || {}; });
socket.on('notificationList', (list) => { notifList = list || []; });

const call = (event, ...args) => new Promise((resolve, reject) =>
  socket.emit(event, ...args, (r) =>
    (r && r.ok === false) ? reject(new Error(`${event}: ${r.msg}`)) : resolve(r)));

socket.on('connect_error', (e) => { console.error(`✖ connect: ${e.message}`); process.exit(1); });

socket.on('connect', async () => {
  try {
    await new Promise((r) => setTimeout(r, 2500));
    const login = await call('login', { username: user, password: pass, token: '' });
    if (!login || login.ok === false || !login.token) { console.error('✖ login failed'); process.exit(1); }
    await new Promise((r) => setTimeout(r, 5000));

    const existing = Object.values(monitors).find((m) => m.url === url);
    if (existing) {
      console.log(`= monitor exists`);
      console.log(`MONITOR_ID=${existing.id}`);
    } else {
      const notif = notifList.find((n) => n.name === 'Telegram · alerts');
      const added = await call('add', {
        type: 'http', name, url, method: 'GET', interval: 60, retryInterval: 60,
        resendInterval: 0, maxretries: 2, timeout: 30,
        accepted_statuscodes: ['200-299'], upsideDown: false,
        expiryNotification: true, ignoreTls: false, conditions: [],
        notificationIDList: notif ? { [notif.id]: true } : {},
      });
      console.log(`+ monitor added`);
      console.log(`MONITOR_ID=${added && added.monitorID}`);
    }
    clearTimeout(deadline);
    socket.close();
    process.exit(0);
  } catch (e) {
    console.error(`✖ ${e.message}`);
    process.exit(1);
  }
});
