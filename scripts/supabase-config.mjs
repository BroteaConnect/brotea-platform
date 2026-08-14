#!/usr/bin/env node
// supabase-config.mjs — apply config/supabase-auth.json to the Brotea identity
// plane, idempotently, through the Management API.
//
//   node scripts/supabase-config.mjs            apply what differs
//   node scripts/supabase-config.mjs --check    report drift, change nothing (exit 1 if any)
//
// Why this exists: everything it sets — Google, SMTP, session lifetimes,
// password policy, redirect allow-list — is otherwise a click in a dashboard.
// Clicks are not reviewable, not versioned and not repeatable, and the whole
// fleet's access depends on them. The policy is data (config/supabase-auth.json),
// the secrets stay in ~/.config/brotea/, and this script is the only thing that
// touches the project.
//
// Credentials, all 0600 and never printed:
//   supabase.env      SUPABASE_PAT, SUPABASE_PROJECT_REF
//   brevo.env         SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS
//   google-oauth.env  GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET  (optional)
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CFG = join(ROOT, 'config', 'supabase-auth.json');
const checkOnly = process.argv.includes('--check');
const log = (m) => console.log(`[supabase-config] ${m}`);
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };

const envFile = (name) => {
  const p = join(homedir(), '.config', 'brotea', name);
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
};
const from = (src, key) => (src?.match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1]?.trim();

const sb = envFile('supabase.env') ?? die('missing ~/.config/brotea/supabase.env');
const PAT = from(sb, 'SUPABASE_PAT');
const REF = from(sb, 'SUPABASE_PROJECT_REF');
if (!PAT || !REF) die('supabase.env needs SUPABASE_PAT and SUPABASE_PROJECT_REF');

const manifest = JSON.parse(readFileSync(CFG, 'utf8'));

// -- secrets, folded in only if their file exists --------------------------------
// A missing credential is a skipped feature with a loud line, never a silent
// half-configuration: turning Google on without a client id would break every
// sign-in button in the fleet.
const wanted = { ...manifest.settings };
// Applied in a second, tolerated pass: Supabase answers 402 for these on the
// Free plan, and one paid-tier setting must not block the other eighteen.
const proWanted = { ...(manifest.settings_pro_plan ?? {}) };
const secretKeys = new Set();

const brevo = envFile('brevo.env');
if (brevo && from(brevo, 'SMTP_HOST')) {
  Object.assign(wanted, {
    smtp_host: from(brevo, 'SMTP_HOST'),
    smtp_port: from(brevo, 'SMTP_PORT'),
    smtp_user: from(brevo, 'SMTP_USER'),
    smtp_pass: from(brevo, 'SMTP_PASS'),
    smtp_admin_email: manifest.smtp_admin_email ?? 'no-reply@brotea.dev',
    smtp_sender_name: manifest.smtp_sender_name ?? 'Brotea',
  });
  secretKeys.add('smtp_pass');
} else {
  log('! brevo.env has no SMTP_HOST — leaving mail on Supabase\'s shared sender (2 emails/hour)');
}

const google = envFile('google-oauth.env');
if (google && from(google, 'GOOGLE_CLIENT_ID')) {
  wanted.external_google_client_id = from(google, 'GOOGLE_CLIENT_ID');
  wanted.external_google_secret = from(google, 'GOOGLE_CLIENT_SECRET');
  secretKeys.add('external_google_secret');
} else if (wanted.external_google_enabled) {
  delete wanted.external_google_enabled;
  log('! no google-oauth.env — Google stays OFF (enabling it without a client id breaks every sign-in button)');
}

// -- read what the project has today ---------------------------------------------
const api = async (method, body) => {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
    method,
    headers: { Authorization: `Bearer ${PAT}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};

const current = await api('GET');
if (current.status !== 200) die(`cannot read the project config: ${current.status} ${JSON.stringify(current.data).slice(0, 200)}`);

// -- the redirect allow-list is MERGED, never replaced ---------------------------
// auth-provision.mjs appends one entry per app to this same list. A script that
// overwrote it would silently un-authorize every app the next time it ran, and
// the symptom (social sign-in dies at the last redirect) points nowhere near here.
const currentList = String(current.data.uri_allow_list ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const mergedList = [...new Set([...currentList, ...(manifest.uri_allow_list_base ?? [])])].sort();
if (mergedList.join(',') !== currentList.join(',')) wanted.uri_allow_list = mergedList.join(',');

// -- diff -------------------------------------------------------------------------
const HIDDEN = new Set(['smtp_pass', 'smtp_user', 'external_google_secret', 'external_google_client_id']);
const mask = (k, v) => {
  if (!HIDDEN.has(k)) return JSON.stringify(v);
  return v === null || v === undefined || v === '' ? '(unset)' : `(${String(v).length} chars)`;
};
const drift = [];
for (const [k, v] of Object.entries(wanted)) {
  const now = current.data[k];
  // the API returns secrets masked or null, so a secret is compared by presence
  const same = secretKeys.has(k) ? now !== null && now !== undefined && now !== '' : JSON.stringify(now) === JSON.stringify(v);
  if (!same) drift.push({ key: k, from: now, to: v });
}

if (!drift.length) {
  log('project matches the manifest ✓');
  process.exit(0);
}

for (const d of drift) {
  console.log(`  ${d.key.padEnd(50)} ${mask(d.key, d.from)}  ->  ${mask(d.key, d.to)}`);
}

if (checkOnly) {
  console.error(`\n✖ ${drift.length} setting(s) drifted from config/supabase-auth.json`);
  process.exit(1);
}

// -- apply --------------------------------------------------------------------------
/**
 * Converge the project onto a set of settings, and prove it by reading back.
 *
 * Three Supabase behaviours make a single PATCH insufficient, and none of them
 * is documented anywhere we control:
 *   - paid-tier fields answer 402, and a bulk PATCH is all-or-nothing, so one
 *     gated field would block every other;
 *   - some fields are refused until another exists (`rate_limit_email_sent`
 *     needs custom SMTP), so order matters;
 *   - the SMTP block is only *stored* when sent together, even though each
 *     field alone is accepted with a 200.
 * Encoding those rules would mean maintaining Supabase's internals. Instead:
 * try, read back, retry what did not stick, and give up loudly.
 */
async function converge(wantedMap, label) {
  const applied = [];
  const refused = {};
  let remaining = Object.keys(wantedMap);

  for (let attempt = 0; attempt < 3 && remaining.length; attempt++) {
    // The whole batch first: it is the only shape that stores grouped fields.
    // (The SMTP block is accepted field by field with a 200 and stored by
    // NONE of them — only the complete group sticks.)
    const bulk = await api('PATCH', Object.fromEntries(remaining.map((k) => [k, wantedMap[k]])));
    if (bulk.status >= 300 && bulk.status !== 401 && bulk.status !== 402) {
      die(`${label} PATCH failed: ${bulk.status} ${JSON.stringify(bulk.data).slice(0, 300)}`);
    }

    const now = (await api('GET')).data;
    const stuck = remaining.filter((k) => !stored(now, k, wantedMap[k]));
    applied.push(...remaining.filter((k) => !stuck.includes(k)));
    if (!stuck.length) { remaining = []; break; }

    // Something blocked the batch. Probe each key alone to find out WHICH —
    // a plan-gated field must be dropped so it stops poisoning the group it
    // happens to share a request with.
    const blockers = [];
    for (const k of stuck) {
      const one = await api('PATCH', { [k]: wantedMap[k] });
      if (one.status === 401 || one.status === 402) {
        refused[k] = one.data?.message ?? `HTTP ${one.status}`;
        blockers.push(k);
      }
    }
    remaining = stuck.filter((k) => !blockers.includes(k));
    // No blocker found and nothing moved: retrying the same batch will not help.
    if (!blockers.length && remaining.length === stuck.length && attempt > 0) break;
  }

  const after = (await api('GET')).data;
  const left = remaining.filter((k) => !stored(after, k, wantedMap[k]));
  applied.push(...remaining.filter((k) => !left.includes(k)));
  return {
    applied,
    refused: [...Object.keys(refused), ...left.filter((k) => !(k in refused))]
      .map((k) => ({ key: k, why: refused[k] ?? 'not stored' })),
  };
}

/** Is the value actually in the project now? Secrets come back masked or null. */
function stored(config, key, want) {
  const now = config[key];
  if (secretKeys.has(key)) return now !== null && now !== undefined && now !== '';
  return JSON.stringify(now) === JSON.stringify(want);
}

const wantedDrift = Object.fromEntries(drift.map((d) => [d.key, d.to]));
const main = await converge(wantedDrift, 'settings');
log(`applied ${main.applied.length} setting(s) ✓`);

const after = (await api('GET')).data;
const proDrift = Object.fromEntries(
  Object.entries(proWanted).filter(([k, v]) => !stored(after, k, v)),
);
const pro = await converge(proDrift, 'paid-tier');
if (pro.applied.length) log(`applied ${pro.applied.length} paid-tier setting(s) ✓`);

// Never silent: a control we believe we have and do not is worse than one we
// know is missing.
const refused = [...main.refused, ...pro.refused];
for (const r of refused) log(`! NOT applied — ${r.key}: ${String(r.why).slice(0, 120)}`);
if (refused.length) {
  log('  compensating control: PocketBase sessions last 1h and re-check the role upstream on every page load');
}

const final = (await api('GET')).data;
if (final.disable_signup !== true) die('sign-up is OPEN after this run — refusing to report success');
log('sign-up still closed ✓');
if (main.refused.some((r) => r.key.startsWith('smtp_'))) {
  die('custom SMTP did not stick — magic links would fall back to 2 emails/hour');
}
