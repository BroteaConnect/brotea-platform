// lib.mjs — what every estate gate needs: the platform DB, the project's
// PocketBase, the deployed apps, and one way to print an assertion.
//
// Credentials are read the way the rest of the factory reads them
// (`scripts/db.sh` for DATABASE_URL, `~/.config/brotea/pb-<slug>.env` for
// PocketBase, `/etc/brotea/whatsapp.env` through `sudo -n node --env-file`).
// Nothing from them is ever printed.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { superuserToken, authFailure } from '../lib/pb-auth.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// `projects/` is gitignored and exists only in the factory's main clone. A gate
// run from a platform feature worktree (brotea-wt-*) still has to read the
// project clones there, and a symlink is not the answer: `projects/` with the
// slash ignores a directory, not a link, so the link would get committed. The
// git common dir names the main clone from any worktree.
export const FACTORY = dirname(resolve(ROOT, spawnSync('git', ['-C', ROOT, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).stdout.trim() || '.git'));
export const PROJECT_ID = 14;
export const SLUG = 'inmobiliaria';
export const APPS = {
  landing: { repo: join(FACTORY, 'projects', 'inmobiliaria'), url: 'https://inmobiliaria.brotea.dev' },
  crm: { repo: join(FACTORY, 'projects', 'inmobiliaria-crm'), url: 'https://crm-inmobiliaria.brotea.dev' },
};

// -- reporting ---------------------------------------------------------------
const results = [];
export const pass = (id, msg) => { results.push(true); console.log(`PASS  [${id}] ${msg}`); };
export const fail = (id, msg) => { results.push(false); console.log(`FAIL  [${id}] ${msg}`); };
export const check = (id, ok, okMsg, failMsg = okMsg) => (ok ? pass(id, okMsg) : fail(id, failMsg));
export function summary(phase) {
  const ok = results.filter(Boolean).length;
  console.log(`${ok === results.length ? 'PASS' : 'FAIL'}  ${phase}: ${ok}/${results.length} assertions`);
  process.exit(ok === results.length ? 0 : 1);
}
/** Only the gates named in --only run; the rest are skipped in silence. */
export function selected(argv, id) {
  const i = argv.indexOf('--only');
  if (i < 0) return true;
  return argv[i + 1].split(',').map((s) => s.trim()).includes(String(id).replace(/^G/, ''));
}
/** Mask anything that looks like a phone number before it reaches a report. */
export const mask = (s) => String(s).replace(/[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g, '…@…').replace(/\+?\d[\d\s]{7,}\d/g, '+…');

// -- platform DB -------------------------------------------------------------
/** Rows as arrays of strings, tab separated; the URL never leaves db.sh. */
export function sql(query) {
  const out = execFileSync(join(ROOT, 'scripts', 'db.sh'), ['-Aqt', '-F', '\t', '-c', query], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.split('\n').filter(Boolean).map((l) => l.split('\t'));
}
export const one = (query) => sql(query)[0]?.[0] ?? null;

// -- PocketBase --------------------------------------------------------------
export function pbCredentials(slug = SLUG) {
  const f = join(homedir(), '.config', 'brotea', `pb-${slug}.env`);
  if (!existsSync(f)) return null;
  const creds = readFileSync(f, 'utf8');
  const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  return { url: String(pick('PB_URL') || '').replace(/\/+$/, ''), email: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') };
}
export async function pocketbase(slug = SLUG) {
  const creds = pbCredentials(slug);
  if (!creds) throw new Error(`no credentials file for pb-${slug}`);
  const { token, status } = await superuserToken(creds);
  if (!token) throw new Error(`PocketBase ${slug}: ${authFailure(status)}`);
  const call = async (path) => {
    const r = await fetch(`${creds.url}${path}`, { headers: { Authorization: token }, signal: AbortSignal.timeout(20_000) });
    const text = await r.text();
    if (r.status >= 300) throw new Error(`PocketBase ${path} → ${r.status} ${text.slice(0, 120)}`);
    return text ? JSON.parse(text) : null;
  };
  return {
    url: creds.url,
    collections: async () => (await call('/api/collections?perPage=100')).items,
    getOne: (collection, id) => call(`/api/collections/${collection}/records/${encodeURIComponent(id)}`),
    /** The newest matching record (server-side sort) and how many match. */
    newest: async (collection, filter = '') => {
      const qs = new URLSearchParams({ perPage: '1', sort: '-created' });
      if (filter) qs.set('filter', filter);
      const r = await call(`/api/collections/${collection}/records?${qs}`);
      return { item: r.items?.[0] ?? null, total: Number(r.totalItems ?? 0) };
    },
    list: async (collection, filter = '', perPage = 50) => {
      const qs = new URLSearchParams({ perPage: String(perPage) });
      if (filter) qs.set('filter', filter);
      return (await call(`/api/collections/${collection}/records?${qs}`)).items;
    },
    /** Every matching record, paged through; throws rather than return a truncated list. */
    listAll: (collection, filter = '', perPage = 500) => pageAll(async (page) => {
      const qs = new URLSearchParams({ perPage: String(perPage), page: String(page) });
      if (filter) qs.set('filter', filter);
      return call(`/api/collections/${collection}/records?${qs}`);
    }),
  };
}
/**
 * Read every page a PocketBase list answers. `fetchPage(page)` returns the raw
 * list response ({items, totalItems, totalPages}). `list` above returns one
 * page and says nothing when there were more — a ledger read that way is a
 * truncated ledger that looks complete. This throws, naming both counts, when
 * what was read is not what PocketBase says exists (a row written between two
 * pages included): a gate may say "I could not read this", never count half.
 */
export async function pageAll(fetchPage, maxPages = 100) {
  const items = [];
  let totalItems = null;
  for (let page = 1; page <= maxPages; page++) {
    const r = await fetchPage(page);
    const got = Array.isArray(r?.items) ? r.items : [];
    items.push(...got);
    if (totalItems === null) totalItems = Number(r?.totalItems);
    if (!got.length || page >= Number(r?.totalPages ?? 1)) break;
  }
  if (!Number.isInteger(totalItems) || totalItems < 0) throw new Error(`PocketBase list did not report totalItems (${totalItems}) — cannot tell whether the read is complete`);
  if (items.length !== totalItems) throw new Error(`read ${items.length} of ${totalItems} record(s) — the list is truncated or moved while being read`);
  return items;
}
export const pbQuote = (s) => `'${String(s).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

// -- deployed apps -----------------------------------------------------------
export async function fetchStatus(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'manual' });
    return { status: r.status, text: await r.text().catch(() => '') };
  } catch (e) {
    return { status: 0, text: e.cause?.code || e.message };
  }
}
/** origin/main of a project checkout, fetched first so the comparison is live. */
export function originMain(repo) {
  spawnSync('git', ['-C', repo, 'fetch', '-q', 'origin', 'main'], { stdio: 'ignore' });
  return spawnSync('git', ['-C', repo, 'rev-parse', 'origin/main'], { encoding: 'utf8' }).stdout.trim();
}
export async function deployedEquals(app) {
  const { status, text } = await fetchStatus(`${app.url}/version.json`);
  if (status !== 200) return { ok: false, why: `version.json → ${status}` };
  let commit = '';
  try { commit = JSON.parse(text).commit || ''; } catch { return { ok: false, why: 'version.json is not JSON' }; }
  const main = originMain(app.repo);
  return { ok: commit === main, why: `deployed ${commit.slice(0, 12)} vs origin/main ${main.slice(0, 12)}` };
}

// -- the WhatsApp service's own environment -----------------------------------
/**
 * Runs a snippet with /etc/brotea/whatsapp.env loaded, as root, and returns
 * its stdout. The snippet must print only what a report may contain.
 */
export function withWhatsappEnv(snippet) {
  const r = spawnSync('sudo', ['-n', 'node', '--env-file=/etc/brotea/whatsapp.env', '-e', snippet], {
    encoding: 'utf8', timeout: 60_000,
  });
  if (r.status !== 0) return { ok: false, out: (r.stderr || r.stdout || '').split('\n')[0] };
  return { ok: true, out: r.stdout.trim() };
}

// -- the landing repo's scheduled jobs, rehearsed from origin/main ---------------
let lastDryRun = 0;
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 300_000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};
/**
 * Runs one job from origin/main of the landing repo in --dry-run and returns
 * {ok, out}: `ok` is the forced job's own ✓ line, never the runner's exit code.
 * run-jobs also runs every job that is DUE, not only the forced one, and each
 * job authenticates as superuser: two dry-runs in a row once tripped
 * PocketBase's auth rate limit, so the runs are spaced out.
 */
export function dryRunJob(job, prefix = 'estate-gate-') {
  const wait = Math.max(0, lastDryRun + 8_000 - Date.now());
  if (wait) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
  lastDryRun = Date.now();
  const repo = APPS.landing.repo;
  originMain(repo);
  mkdirSync(join(FACTORY, 'tmp'), { recursive: true });
  const tmp = mkdtempSync(join(FACTORY, 'tmp', prefix));
  rmSync(tmp, { recursive: true, force: true });
  run('git', ['-C', repo, 'worktree', 'add', '--detach', '-q', tmp, 'origin/main']);
  try {
    if (existsSync(join(repo, 'node_modules')) && !existsSync(join(tmp, 'node_modules'))) symlinkSync(join(repo, 'node_modules'), join(tmp, 'node_modules'));
    if (!existsSync(join(tmp, 'jobs', `${job}.mjs`))) return { ok: false, out: `origin/main has no jobs/${job}.mjs` };
    const r = run('node', [join(ROOT, 'scripts', 'run-jobs.mjs'), '--slug', SLUG, '--jobs-dir', join(tmp, 'jobs'), '--dry-run', `--force=${job}`], { cwd: FACTORY });
    return { ok: new RegExp(`✓ ${SLUG}/${job}\\b`).test(r.out), out: r.out };
  } finally {
    run('git', ['-C', repo, 'worktree', 'remove', '--force', tmp]);
    rmSync(tmp, { recursive: true, force: true });
    run('git', ['-C', repo, 'worktree', 'prune']);
  }
}
/** Only a job's own log lines, never a message body (it carries lead names). */
export const jobLines = (out, job) => out.split('\n').filter((l) => l.includes(`${SLUG}/${job}:`) || /^\[jobs\] (✓|✗|error)/.test(l)).map((l) => l.replace(/^\[jobs\]\s*/, '').trim());
