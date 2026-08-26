#!/usr/bin/env node
// auth-provision.mjs — turn on Brotea SSO for one app (C1 resource
// supabase-auth/app-client). Idempotent: run it as many times as you like.
//
//   node scripts/auth-provision.mjs <slug> [--check]
//   node scripts/auth-provision.mjs <slug> --require-mfa-from superadmin
//
// `--require-mfa-from` obliges a role and everything above it to carry a second
// factor. Enrolment (/auth/security, auth@>=1.6.0) has to exist and be USED
// first: this refuses anyone at that level who has no factor, and it refuses
// them everywhere the instance serves.
//
// What it does, in order:
//   1. refuses if the Supabase project still allows public sign-up (an open
//      identity provider is the same hole as an open PocketBase, one level up)
//   2. gives pb-<slug> a persistent /pb_hooks volume and the runtime env the
//      bridge needs
//   3. installs pb/hooks/brotea-auth.pb.js from the auth brick
//   4. shapes the users collection: supabase_id + role, no self-registration,
//      and authRule so a roleless account cannot log in even if one exists
//   5. proves the bridge is live by rejecting a bogus token with 401
//
// Prints PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_ANON_KEY for
// provision-services.mjs. Credentials are read from
// ~/.config/brotea/supabase.env and never printed.
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('-'));
const checkOnly = args.includes('--check');
// The app's public origin, e.g. https://crm-inmobiliaria.brotea.dev. Needed
// because an app may share another app's PocketBase (`service_slugs`), so the
// instance slug does not always name the site people actually visit.
// `indexOf` returns -1 when the flag is absent, and -1 + 1 is 0 — which quietly
// takes the slug as the origin. Ask first.
const redirectIdx = args.indexOf('--redirect');
const redirectOrigin = (redirectIdx === -1 ? '' : args[redirectIdx + 1] || '').replace(/\/+$/, '');
// Roles are keyed by the name the bridge is told to answer to, and that name
// defaults to the POCKETBASE slug — not the app's. It matters when apps share
// an instance (`service_slugs`): a CRM on its storefront's PocketBase is
// `inmobiliaria` to the bridge, so `auth-grant --app inmobiliaria` is what
// opens it. One instance can only answer to one name; `--app-slug` exists for
// when that name should not be the instance's.
const appSlugIdx = args.indexOf('--app-slug');
const appSlug = appSlugIdx === -1 ? null : args[appSlugIdx + 1] || null;
if (!slug) {
  console.error('usage: auth-provision.mjs <slug> [--redirect <origin>] [--check]');
  console.error('                          [--admin|--no-admin] [--require-mfa-from superadmin|admin|member]');
  process.exit(64);
}

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
// `projects/` is a working directory, not repository content, so it lives only
// in the main checkout while this script often runs from a worktree.
const MAIN = existsSync(join(ROOT, 'projects'))
  ? ROOT
  : join(execSync('git rev-parse --path-format=absolute --git-common-dir', { cwd: ROOT, encoding: 'utf8' }).trim(), '..');
const NAME = `pb-${slug}`;
const HOOKS_DIR = join(ROOT, 'feature-templates', 'auth', 'pb', 'hooks');
// Both files, always: the route requires the roles module at request time, so
// shipping one without the other is a bridge that 400s on the first real login.
const HOOK_FILES = ['brotea-auth.pb.js', 'brotea-roles.js'];
// The admin routes are opt-in per instance, because enabling them means putting
// Supabase's SERVICE key on that PocketBase — the key that can make anyone an
// administrator of every app in the fleet. It belongs in the one app that
// administers, and nowhere else.
//
// Which is why they ship with `admin-users` and not with `auth`: an app that
// has the screen has the routes, an app that does not have neither, and the
// decision is a line in a lockfile instead of a flag somebody remembered to
// pass. `--admin` below only still exists for an instance with no lockfile at
// all, where nothing can decide on its behalf.
const ADMIN_HOOKS_DIR = join(ROOT, 'feature-templates', 'admin-users', 'pb', 'hooks');
const ADMIN_HOOKS = ['brotea-admin.pb.js', 'brotea-admin-lib.js'];
const enableAdmin = args.includes('--admin');
const disableAdmin = args.includes('--no-admin');
// Who must carry a second factor on this instance: 'superadmin' | 'admin' |
// 'member', or absent for nobody. A LEVEL rather than a switch because the
// populations are different decisions: superadmin is the credential that
// reaches every app in the fleet and belongs to the team, while an app admin is
// a client's own staff on a live system.
//
// ORDER MATTERS AND IT IS NOT REVERSIBLE FROM A PHONE. Setting this refuses
// anyone at that level who has no factor enrolled, so enrolment comes first:
// the screen is at /auth/security in any app carrying auth@>=1.6.0. Turning it
// on before the people it names have enrolled locks them out of every app the
// instance serves.
const MFA_LEVELS = ['superadmin', 'admin', 'member'];
const requireMfaFrom = (() => {
  const i = args.indexOf('--require-mfa-from');
  if (i < 0) return null;
  const level = args[i + 1];
  if (!MFA_LEVELS.includes(level)) {
    console.error(`✖ --require-mfa-from takes one of: ${MFA_LEVELS.join(', ')} (got '${level ?? ''}')`);
    console.error('  A typo here would silently mean "nobody is obliged", which is the answer that hides the problem.');
    process.exit(64);
  }
  return level;
})();
const log = (m) => console.log(`[auth:${slug}] ${m}`);
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };
const sh = (cmd) => (execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// -- 0. credentials -------------------------------------------------------------
const credFile = join(homedir(), '.config', 'brotea', 'supabase.env');
if (!existsSync(credFile)) {
  die(`missing ${credFile} — it must define SUPABASE_URL and SUPABASE_ANON_KEY (0600)`);
}
const creds = readFileSync(credFile, 'utf8');
const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1]?.trim();
const SUPABASE_URL = (pick('SUPABASE_URL') || '').replace(/\/+$/, '');
const ANON_KEY = pick('SUPABASE_ANON_KEY');
if (!SUPABASE_URL || !ANON_KEY) die('supabase.env must define SUPABASE_URL and SUPABASE_ANON_KEY');

// -- 1. the identity provider must not be open --------------------------------
// GoTrue publishes this without authentication, so there is no excuse for not
// looking. `disable_signup: false` means anybody who finds the publishable key
// can mint themselves a Brotea identity — and the whole fleet trusts Brotea
// identities. This check is the reason this script can be run by an agent.
const settings = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: ANON_KEY } })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);
if (!settings) die(`cannot read ${SUPABASE_URL}/auth/v1/settings — wrong URL or key?`);
// `!== true`, not `=== false`: if GoTrue ever renames or omits this field,
// `undefined === false` is false and the guard the whole design leans on would
// pass silently. A check that can only fail closed is worth one character.
if (settings.disable_signup !== true) {
  die('the Supabase project does not report sign-up as closed (disable_signup='
    + JSON.stringify(settings.disable_signup) + '). Turn it off (Authentication → '
    + 'Providers → "Allow new users to sign up") before any app trusts this identity plane.');
}
log('identity provider: sign-up closed ✓');

// -- 2. the app's PocketBase ----------------------------------------------------
const token = process.env.COOLIFY_API_TOKEN;
if (!token) die('COOLIFY_API_TOKEN is not set');
const capi = async (method, path, body) => {
  const r = await fetch(`http://localhost:8000/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};

const apps = await capi('GET', '/applications');
const app = (Array.isArray(apps.data) ? apps.data : []).find((a) => a.name === NAME);
if (!app) die(`${NAME} does not exist — run scripts/pocketbase-provision.mjs ${slug} first`);
const DOMAIN = (app.fqdn || `https://${NAME}.brotea.dev`).replace(/^https?:\/\//, '').split(',')[0];
const PB = `https://${DOMAIN}`;

if (checkOnly) {
  const probe = await fetch(`${PB}/api/brotea-auth`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: 'not-a-real-token' }),
  });
  if (probe.status !== 401) die(`bridge check: expected 401 for a bogus token, got ${probe.status}`);
  log('bridge live and rejecting invalid tokens ✓');

  // The route answering is the cheap half. The rules are what actually protect
  // the data, and they are exactly what a partial run or a hand-edit in the
  // admin UI leaves wrong — so re-read them instead of assuming.
  const cred = join(homedir(), '.config', 'brotea', `pb-${slug}.env`);
  if (!existsSync(cred)) die(`missing ${cred}`);
  const src = readFileSync(cred, 'utf8');
  const p = (k) => (src.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  const su = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: p('PB_ADMIN_EMAIL'), password: p('PB_ADMIN_PASS') }),
  }).then((r) => r.json());
  if (!su.token) die('superuser auth failed');
  const live = await fetch(`${PB}/api/collections/users`, { headers: { Authorization: su.token } })
    .then((r) => r.json());
  const want = {
    createRule: null, updateRule: null, deleteRule: null, authRule: "role != ''",
  };
  const wrong = Object.entries(want).filter(([k, v]) => JSON.stringify(live[k]) !== JSON.stringify(v));
  if (live.authToken?.duration !== 3600) wrong.push(['authToken.duration', 3600]);
  if (wrong.length) {
    die(`users collection drifted: ${wrong.map(([k, v]) => `${k} should be ${JSON.stringify(v)} (is ${JSON.stringify(k === 'authToken.duration' ? live.authToken?.duration : live[k])})`).join('; ')}`);
  }
  log('users rules and session lifetime as declared ✓');
  process.exit(0);
}

// -- 2a. /pb_hooks volume -------------------------------------------------------
let needsRedeploy = false;
const storages = await capi('GET', `/applications/${app.uuid}/storages`);
if ((storages.data?.persistent_storages ?? []).some((s) => s.mount_path === '/pb_hooks')) {
  log('hooks volume exists');
} else {
  const r = await capi('POST', `/applications/${app.uuid}/storages`, {
    type: 'persistent', name: `${NAME}-hooks`, mount_path: '/pb_hooks',
  });
  if (r.status >= 300) die(`hooks volume: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  log('hooks volume added');
  needsRedeploy = true;
}

// -- 2b. runtime env (NOT build args: PocketBase reads these at boot) -----------
const envs = await capi('GET', `/applications/${app.uuid}/envs`);
const have = Object.fromEntries((Array.isArray(envs.data) ? envs.data : []).map((e) => [e.key, e.value]));
const wanted = {
  BROTEA_SUPABASE_URL: SUPABASE_URL,
  BROTEA_SUPABASE_ANON_KEY: ANON_KEY,
  BROTEA_APP_SLUG: appSlug || slug,
};
if (requireMfaFrom) {
  wanted.BROTEA_REQUIRE_MFA_FROM = requireMfaFrom;
  log(`! ${requireMfaFrom} and above must carry a second factor on this instance`);
  log('  anyone at that level with no factor enrolled is refused from now on');
}
if (enableAdmin) {
  const service = pick('SUPABASE_SERVICE_KEY');
  if (!service) die('supabase.env has no SUPABASE_SERVICE_KEY — cannot enable the admin routes');
  wanted.BROTEA_SUPABASE_SERVICE_KEY = service;
  log('! this instance will hold the Supabase SERVICE key: it can grant access to every app');
}
for (const [key, value] of Object.entries(wanted)) {
  if (have[key] === value) continue;
  // Coolify 4.1.2 rejects `is_build_time` on this endpoint (the fleet flips
  // that column directly in coolify-db when it needs a build arg). These three
  // are RUNTIME env — PocketBase reads them at boot — so the minimal body that
  // provision-services.mjs already uses in production is exactly right here.
  const method = key in have ? 'PATCH' : 'POST';
  const r = await capi(method, `/applications/${app.uuid}/envs`, { key, value, is_preview: false });
  if (r.status >= 300) die(`env ${key}: ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  log(`env ${key} set`);
  needsRedeploy = true;
}

if (needsRedeploy) {
  const dep = await capi('GET', `/deploy?uuid=${app.uuid}&force=true`);
  const depUuid = dep.data?.deployments?.[0]?.deployment_uuid;
  if (!depUuid) die(`deploy trigger: ${JSON.stringify(dep.data).slice(0, 150)}`);
  log(`redeploying ${depUuid}`);
  const poll = sh(`node ${ROOT}/scripts/poll-deployment.mjs ${depUuid} 2>&1 | tail -1`);
  if (!poll.includes('finished')) die(`deploy: ${poll}`);
  for (let i = 0; i < 30; i++) {
    try { if ((await fetch(`${PB}/api/health`)).status === 200) break; } catch { /* not up yet */ }
    await sleep(5000);
  }
}

// -- 3. install the hook --------------------------------------------------------
const container = sh(`docker ps --format '{{.Names}}' | grep '^${app.uuid}' | head -1`);
if (!container) die('running container not found');
// Hooks are a brick capability now, and `pb-hooks.mjs` owns installing them:
// it copies what the app's lockfile declares, removes what no brick declares
// any more, and records brick@version and a hash per file so drift is a
// question with an answer. This script used to do its own `docker cp`, which is
// exactly why the running bridge was invisible to the lockfile.
const appRepo = join(MAIN, 'projects', slug);
if (existsSync(join(appRepo, 'brotea.json'))) {
  const out = sh(`node ${ROOT}/scripts/pb-hooks.mjs ${slug} ${appRepo}`);
  log(out.split('\n').pop() || 'hooks installed');
} else {
  // An instance whose app has no lockfile (a canary, a shared PocketBase whose
  // app lives elsewhere) still needs the bridge, so fall back to copying the
  // auth brick's own hooks directly.
  const files = enableAdmin ? [...HOOK_FILES, ...ADMIN_HOOKS] : HOOK_FILES;
  const dirFor = (f) => (ADMIN_HOOKS.includes(f) ? ADMIN_HOOKS_DIR : HOOKS_DIR);
  for (const f of files) sh(`docker cp ${join(dirFor(f), f)} ${container}:/pb_hooks/${f}`);
  if (!enableAdmin) {
    // Removing the file is the only way to be sure the routes are gone: a hook
    // left behind keeps answering, and "we stopped provisioning it" is not the
    // same as "it is not there".
    sh(`docker exec ${container} sh -c 'rm -f ${ADMIN_HOOKS.map((f) => `/pb_hooks/${f}`).join(' ')}'`);
  }
  log(`hook installed (${files.join(', ')}) — no lockfile, copied directly`);
}
// PocketBase watches pb_hooks and restarts itself; give it a moment either way.
sh(`docker restart ${container}`);
for (let i = 0; i < 30; i++) {
  try { if ((await fetch(`${PB}/api/health`)).status === 200) break; } catch { /* restarting */ }
  await sleep(2000);
}

// -- 4. shape the users collection ---------------------------------------------
const pbCred = join(homedir(), '.config', 'brotea', `pb-${slug}.env`);
if (!existsSync(pbCred)) die(`missing ${pbCred}`);
const pbc = readFileSync(pbCred, 'utf8');
const pbPick = (k) => (pbc.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
const auth = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identity: pbPick('PB_ADMIN_EMAIL'), password: pbPick('PB_ADMIN_PASS') }),
}).then((r) => r.json());
if (!auth.token) die('superuser auth failed');
const H = { 'Content-Type': 'application/json', Authorization: auth.token };

const users = await fetch(`${PB}/api/collections/users`, { headers: H }).then((r) => r.json());
const fields = users.fields ?? [];
const byName = new Map(fields.map((f) => [f.name, f]));
if (!byName.has('supabase_id')) {
  byName.set('supabase_id', { name: 'supabase_id', type: 'text', required: false, presentable: false });
}
// The values ARE the closed role set. A field that does not list `superadmin`
// rejects the save, the bridge answers 409, and the failure looks like an
// e-mail collision — three steps away from the actual cause. Kept in sync on
// every run, not only at creation, because instances predate roles.
const ROLE_VALUES = ['superadmin', 'admin', 'member'];
const roleField = byName.get('role');
if (!roleField) {
  byName.set('role', { name: 'role', type: 'select', required: false, maxSelect: 1, values: ROLE_VALUES });
} else if (ROLE_VALUES.some((v) => !(roleField.values || []).includes(v))) {
  byName.set('role', { ...roleField, values: ROLE_VALUES });
}
const patch = {
  fields: [...byName.values()],
  // Only the bridge creates users. This is the rule that was found open across
  // the whole fleet on 2026-08-14 (events id 1521) — never leave it as "".
  createRule: null,
  // A valid identity with no role in this app cannot hold a session here, even
  // if a record for it exists. Without this, enabling SSO hands every Brotea
  // identity an account in every app.
  authRule: "role != ''",
  // NOBODY edits their own user record — not even themselves.
  //
  // PocketBase rules are per RECORD, not per field, so PocketBase's own default
  // (`id = @request.auth.id`, "you may edit yourself") lets a `member` PATCH
  // `role: "admin"` onto their own row and become an administrator with one
  // request. Proven on the canary on 2026-08-14 before this line existed. The
  // same hole let a user rewrite `supabase_id` and point their record at
  // somebody else's identity.
  //
  // Nothing legitimate is lost: the bridge writes name, email and role on every
  // sign-in through the DAO, which does not go through these rules at all.
  updateRule: null,
  deleteRule: null,
};
// Only PATCH when something actually differs: every collection update writes a
// migration file, and re-sending an identical shape makes PocketBase log a
// UNIQUE constraint error on _migrations.file for no reason at all.
const alreadyShaped =
  ROLE_VALUES.every((v) => (byName.get('role').values || []).includes(v)) &&
  (users.fields ?? []).some((f) => f.name === 'role' && ROLE_VALUES.every((v) => (f.values || []).includes(v))) &&
  users.createRule === null &&
  users.authRule === "role != ''" &&
  users.updateRule === null &&
  users.deleteRule === null &&
  byName.size === fields.length;
const applied = alreadyShaped
  ? users
  : await fetch(`${PB}/api/collections/users`, {
    method: 'PATCH', headers: H, body: JSON.stringify(patch),
  }).then((r) => r.json());
if (applied.createRule !== null || applied.authRule !== "role != ''"
  || applied.updateRule !== null || applied.deleteRule !== null) {
  die(`users collection did not take the rules: ${JSON.stringify(applied).slice(0, 200)}`);
}
// A unique index on supabase_id: two records for one identity is a silent
// account split, and the bridge would keep picking whichever comes first.
const indexes = applied.indexes ?? [];
if (!indexes.some((i) => i.includes('supabase_id'))) {
  const r = await fetch(`${PB}/api/collections/users`, {
    method: 'PATCH', headers: H,
    body: JSON.stringify({
      indexes: [...indexes, `CREATE UNIQUE INDEX \`idx_users_supabase_id\` ON \`users\` (\`supabase_id\`) WHERE \`supabase_id\` != ''`],
    }),
  }).then((res) => res.json());
  if (!(r.indexes ?? []).some((i) => i.includes('supabase_id'))) die('could not create the supabase_id index');
}
log('users collection: supabase_id + role, no self-registration, no self-edit, authRule set ✓');

// -- 4a-bis. the admin trail ---------------------------------------------------------
// A grant with no record of who made it is a grant nobody owns. The platform DB
// is out of reach from a PocketBase hook, so the trail lives here, locally, and
// is superuser-only to read: it names people.
if (enableAdmin) {
  const existing = await fetch(`${PB}/api/collections/admin_audit`, { headers: H });
  if (existing.status === 404) {
    const r = await fetch(`${PB}/api/collections`, {
      method: 'POST', headers: H,
      body: JSON.stringify({
        name: 'admin_audit',
        type: 'base',
        fields: [
          { name: 'actor', type: 'text', required: true },
          { name: 'action', type: 'text', required: true },
          { name: 'subject', type: 'text', required: true },
          { name: 'detail', type: 'text' },
          { name: 'created', type: 'autodate', onCreate: true },
        ],
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
      }),
    });
    if (r.status >= 300) die(`admin_audit: ${r.status} ${(await r.text()).slice(0, 160)}`);
    log('admin_audit collection created (superuser-only)');
  }
}

// -- 4b. session lifetime ---------------------------------------------------------
// PocketBase's default auth token lasts 5 DAYS. Since roles come from upstream,
// that is how long a revoked person keeps working access in the worst case —
// they simply stop opening the app. One hour bounds the damage without being
// felt: the brick re-bridges on every page load anyway, and on a 401.
const TOKEN_SECONDS = 3600;
if (applied.authToken?.duration !== TOKEN_SECONDS) {
  const r = await fetch(`${PB}/api/collections/users`, {
    method: 'PATCH', headers: H,
    body: JSON.stringify({ authToken: { ...(applied.authToken ?? {}), duration: TOKEN_SECONDS } }),
  }).then((res) => res.json());
  if (r.authToken?.duration !== TOKEN_SECONDS) die('could not set the auth token duration');
  log(`session lifetime ${TOKEN_SECONDS}s (was ${applied.authToken?.duration ?? '?'}s)`);
}

// -- 4c. rate limits --------------------------------------------------------------
// /api/brotea-auth is unauthenticated by necessity and makes an outbound call to
// Supabase per request: without a limit it is a free amplifier pointed at our
// own identity provider. PocketBase ships sensible rules but with the whole
// feature DISABLED, which is easy to mistake for "configured".
const pbSettings = await fetch(`${PB}/api/settings`, { headers: H }).then((r) => r.json());
const rules = pbSettings.rateLimits?.rules ?? [];
// 60/min per client: still a real wall for anyone spraying tokens — every
// attempt costs an outbound call to Supabase — while leaving room for a gate
// that legitimately crosses the bridge a dozen times in a burst. A limit that
// blocks our own verification is a limit that gets switched off.
const BRIDGE_RULE = { label: '/api/brotea-auth', audience: '', duration: 60, maxRequests: 60 };
const hasBridgeRule = rules.some((r) => r.label === BRIDGE_RULE.label
  && r.maxRequests === BRIDGE_RULE.maxRequests && r.duration === BRIDGE_RULE.duration);
if (!pbSettings.rateLimits?.enabled || !hasBridgeRule) {
  const r = await fetch(`${PB}/api/settings`, {
    method: 'PATCH', headers: H,
    body: JSON.stringify({
      rateLimits: {
        ...pbSettings.rateLimits,
        enabled: true,
        rules: [BRIDGE_RULE, ...rules.filter((r) => r.label !== BRIDGE_RULE.label)],
      },
    }),
  }).then((res) => res.json());
  if (!r.rateLimits?.enabled) die('could not enable rate limits');
  log(`rate limits on, bridge capped at ${BRIDGE_RULE.maxRequests} req/min per client`);
}

// -- 4d. the app's callback must be on Supabase's redirect allow-list -------------
// Supabase only ever redirects to URLs on this list. An app missing from it
// signs in fine and then dies at the very last hop, with an error that points
// at the app instead of at a project setting nobody remembers exists. So the
// app registers itself, here, every time it is provisioned.
const PAT = pick('SUPABASE_PAT');
const REF = pick('SUPABASE_PROJECT_REF');
const origin = redirectOrigin
  || (() => {
    const web = (Array.isArray(apps.data) ? apps.data : []).find((a) => a.name === slug);
    const fqdn = (web?.fqdn || '').split(',')[0].trim();
    return fqdn || `https://${slug}.brotea.dev`;
  })();
if (!/^https:\/\/[^/]+$/.test(origin)) die(`refusing a redirect origin that is not an absolute https URL: '${origin}'`);
if (!PAT || !REF) {
  log('! supabase.env has no SUPABASE_PAT/PROJECT_REF — redirect allow-list NOT updated');
  log(`  add these by hand or social sign-in will fail for ${origin}`);
} else {
  const mgmt = async (method, body) => {
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
      method,
      headers: { Authorization: `Bearer ${PAT}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const cfg = await mgmt('GET');
  if (cfg.status !== 200) die(`cannot read the Supabase config: ${cfg.status}`);
  const list = String(cfg.data.uri_allow_list ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  // Two entries: the default-language route and the prefixed ones the i18n
  // contract generates (/en/auth/callback, and every language added later).
  const want = [`${origin}/auth/callback`, `${origin}/*/auth/callback`];
  const missing = want.filter((u) => !list.includes(u));
  if (!missing.length) log('redirect allow-list already covers this app');
  else {
    const merged = [...list, ...missing].sort();
    const r = await mgmt('PATCH', { uri_allow_list: merged.join(',') });
    if (r.status >= 300) die(`redirect allow-list: ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
    const back = await mgmt('GET');
    const stored = String(back.data.uri_allow_list ?? '');
    if (!want.every((u) => stored.includes(u))) die('redirect allow-list did not store the app callbacks');
    log(`redirect allow-list += ${missing.join(', ')}`);
  }
}

// -- 5. prove the bridge answers -------------------------------------------------
const probe = await fetch(`${PB}/api/brotea-auth`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ access_token: 'not-a-real-token' }),
});
if (probe.status !== 401) {
  die(`bridge: expected 401 for a bogus token, got ${probe.status} — is the hook loaded?`);
}
log('bridge live and rejecting invalid tokens ✓');

console.log(`PUBLIC_SUPABASE_URL=${SUPABASE_URL}`);
console.log(`PUBLIC_SUPABASE_ANON_KEY=${ANON_KEY}`);
