#!/usr/bin/env node
// audit-rules.mjs — is any database in the fleet standing open?
//
//   node scripts/audit-rules.mjs            report every instance
//   node scripts/audit-rules.mjs --check    exit 1 if anything is wrong
//   node scripts/audit-rules.mjs <slug>     one instance
//
// On 2026-08-14 every PocketBase in the fleet had `users.createRule = ""` —
// anyone on the internet could register — and because business collections were
// gated with `@request.auth.id != ""`, a stranger who signed up could read a
// client's leads. It had been that way for weeks. It was found by attacking the
// CRM by hand, which is not a strategy.
//
// This is the check that would have found it on its own. It reads what the
// instances actually SERVE and compares it to what the app DECLARES in its
// `pb/schema.json`. That distinction is the whole point:
//
//   - An open rule the schema declares (`create: "public"` on a contact form)
//     is a decision. It is reported as such and does not fail the check.
//   - An open rule nobody declared is drift, and drift is how three databases
//     stood open for weeks.
//
// A gate that shouts about decisions somebody already took is a gate people
// learn to ignore, and then it is worth nothing on the day it is right.
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { compileAccess, withImmutable } from './lib/access.mjs';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const only = args.find((a) => !a.startsWith('-'));

const HERE = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
// `projects/` is a working directory, not repository content, so it exists only
// in the main checkout — and this tool is frequently run from a worktree while
// somebody is mid-change. Follow git back to the real root instead of reporting
// every app as undeclared.
const ROOT = (() => {
  if (existsSync(join(HERE, 'projects'))) return HERE;
  try {
    const common = execSync('git rev-parse --path-format=absolute --git-common-dir', {
      cwd: HERE, encoding: 'utf8',
    }).trim();
    return join(common, '..');
  } catch {
    return HERE;
  }
})();
const CONFIG = join(homedir(), '.config', 'brotea');
const log = (m) => console.log(m);

/** The rules an auth collection must have, and why each one matters. */
const AUTH_EXPECTATIONS = [
  {
    key: 'createRule',
    ok: (v) => v === null,
    say: 'self-registration is OPEN — anyone on the internet can create an account',
  },
  {
    key: 'updateRule',
    ok: (v) => v === null || String(v).includes(':isset'),
    say: 'a user can edit their own record, which includes their own role',
  },
  {
    key: 'deleteRule',
    ok: (v) => v === null,
    say: 'a user can delete their own account record',
  },
];

const instances = readdirSync(CONFIG)
  .filter((f) => /^pb-.+\.env$/.test(f))
  .map((f) => f.replace(/^pb-|\.env$/g, ''))
  .filter((slug) => !only || slug === only)
  .sort();

if (!instances.length) {
  console.error(only ? `no credentials for pb-${only}` : 'no PocketBase instances found');
  process.exit(1);
}

let problems = 0;
let checked = 0;

for (const slug of instances) {
  const src = readFileSync(join(CONFIG, `pb-${slug}.env`), 'utf8');
  const pick = (k) => (src.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  const PB = pick('PB_URL');

  let token;
  try {
    const auth = await fetch(`${PB}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') }),
    }).then((r) => r.json());
    token = auth.token;
  } catch {
    log(`? ${slug}: unreachable`);
    continue;
  }
  if (!token) { log(`? ${slug}: superuser auth failed`); continue; }

  const cols = await fetch(`${PB}/api/collections?perPage=200`, { headers: { Authorization: token } })
    .then((r) => r.json())
    .catch(() => ({}));
  const list = (cols.items ?? []).filter((c) => !c.system);
  checked++;

  // What the app says it wants, if it says anything.
  const declared = new Map();
  const schemaPath = join(ROOT, 'projects', slug, 'pb', 'schema.json');
  if (existsSync(schemaPath)) {
    try {
      const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
      for (const col of schema.collections ?? []) {
        if (!col.access) continue;
        const rules = compileAccess(col.access);
        rules.updateRule = withImmutable(rules.updateRule, col.immutable ?? []);
        declared.set(col.name, rules);
      }
    } catch (err) {
      log(`? ${slug}: could not read its schema (${err.message})`);
    }
  }

  const found = [];
  const decided = [];
  for (const col of list) {
    const want = declared.get(col.name);
    if (want) {
      // Declared: the question is drift, not openness. An open rule that the
      // schema asks for is a decision somebody wrote down.
      for (const [key, expected] of Object.entries(want)) {
        if (JSON.stringify(col[key]) !== JSON.stringify(expected)) {
          found.push(`${col.name}.${key} = ${JSON.stringify(col[key])} — the schema declares ${JSON.stringify(expected)}`);
        } else if (expected === '') {
          decided.push(`${col.name}.${key} is open, and declared`);
        }
      }
      continue;
    }
    if (col.type === 'auth') {
      for (const e of AUTH_EXPECTATIONS) {
        if (!e.ok(col[e.key])) found.push(`${col.name}.${e.key} = ${JSON.stringify(col[e.key])} — ${e.say}`);
      }
    } else {
      for (const action of ['createRule', 'updateRule', 'deleteRule']) {
        if (col[action] === '') {
          found.push(`${col.name}.${action} = "" — anyone may ${action.replace('Rule', '')}, and no schema declares it`);
        }
      }
    }
  }

  if (!found.length) {
    log(`✓ ${slug}: ${list.length} collection(s), nothing open that was not declared`);
    for (const d of decided) log(`    · ${d}`);
  } else {
    log(`✖ ${slug}:`);
    for (const f of found) log(`    ${f}`);
    for (const d of decided) log(`    · ${d}`);
    problems += found.length;
  }
}

log(`\n${checked} instance(s) checked, ${problems} finding(s)`);
if (checkOnly && problems) {
  console.error('✖ a rule that grants access to anyone must be a decision, not a default');
  process.exit(1);
}
