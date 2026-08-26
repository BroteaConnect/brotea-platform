#!/usr/bin/env node
// pb-schema.mjs — declarative, idempotent PocketBase schema apply.
// The project keeps its collections in a pb/schema.json; this script makes
// the instance match it (create or update). Relations reference target
// collections BY NAME and are resolved to ids here.
//
// Usage: node scripts/pb-schema.mjs <slug> <schema.json>
//   Credentials come from ~/.config/brotea/pb-<slug>.env.
//
// schema.json shape:
//   { "collections": [ { "name", "type"?: "base"|"auth",
//       "fields": [ { name, type, ...opts, "collection"?: "<target name>" } ],
//       "rules": { list, view, create, update, delete } } ] }
// Notes: the fields array is the DESIRED full set for those names — existing
// extra fields are left untouched (additive by default; removals are a
// deliberate manual act, never a side effect).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { compileAccess, withImmutable } from './lib/access.mjs';
import { compileFields } from './lib/fields.mjs';
import { superuserToken, authFailure } from './lib/pb-auth.mjs';

const [slug, schemaPath] = process.argv.slice(2);
if (!slug || !schemaPath) { console.error('usage: pb-schema.mjs <slug> <schema.json>'); process.exit(64); }

const creds = readFileSync(join(homedir(), '.config', 'brotea', `pb-${slug}.env`), 'utf8');
const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
const PB = pick('PB_URL');

// Applying the same schema twice in a row is the normal way to prove it is
// idempotent, and two logins in a burst are exactly what `*:auth` refuses —
// see scripts/lib/pb-auth.mjs.
const auth = await superuserToken(
  { url: PB, email: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') },
  { log: (m) => console.error(`· ${m}`) },
);
if (!auth.token) { console.error(`✖ ${authFailure(auth.status)}`); process.exit(1); }
const H = { 'Content-Type': 'application/json', Authorization: auth.token };

const api = async (method, path, body) => {
  const r = await fetch(`${PB}${path}`, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};

const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
const idByName = {};
const existing = await api('GET', '/api/collections?perPage=200');
for (const c of existing.data.items ?? []) idByName[c.name] = c.id;

for (const col of schema.collections) {
  // resolve relation targets by name (two passes handle forward references:
  // relations to not-yet-created collections are added on the second sweep)
  // The field vocabulary expands first: shorthand becomes PocketBase fields,
  // and the timestamps PocketBase will not create are added. Long-hand fields
  // pass through, so an existing schema is unaffected.
  const declared = compileFields(col);
  const fields = declared.filter((f) => {
    if (f.type === 'relation' && !idByName[f.collection]) {
      console.log(`  ~ ${col.name}.${f.name}: target '${f.collection}' not created yet (second pass)`);
      return false;
    }
    return true;
  }).map((f) => {
    if (f.type !== 'relation') return f;
    const { collection, ...rest } = f;
    return { ...rest, collectionId: idByName[collection] };
  });
  // Two ways to say the same thing, and the newer one is the readable one:
  //   "access": { "list": "signed-in", "create": "public" }   ← intent
  //   "rules":  { "list": "@request.auth.id != \"\"" }          ← the string
  // `access` wins where both exist; `rules` stays for the exceptions that have
  // not been expressed as policy yet.
  const rules = col.rules ?? {};
  const compiled = col.access ? compileAccess(col.access) : null;
  const ruleOf = (action, key) => {
    if (compiled) return compiled[key];
    return rules[action] ?? null;
  };
  const immutable = col.immutable ?? [];
  const body = {
    name: col.name,
    type: col.type ?? 'base',
    fields,
    listRule: ruleOf('list', 'listRule'),
    viewRule: ruleOf('view', 'viewRule'),
    createRule: ruleOf('create', 'createRule'),
    // PocketBase has no field-level rules: the only way to say "edit your row
    // but not your role" is to refuse a request that carries the field at all.
    updateRule: withImmutable(ruleOf('update', 'updateRule'), immutable),
    deleteRule: ruleOf('delete', 'deleteRule'),
  };
  if (idByName[col.name]) {
    // additive update: merge desired fields over existing by name
    const cur = (await api('GET', `/api/collections/${col.name}`)).data;
    const byName = new Map(cur.fields.map((f) => [f.name, f]));
    for (const f of fields) byName.set(f.name, { ...(byName.get(f.name) ?? {}), ...f });
    const r = await api('PATCH', `/api/collections/${col.name}`, { ...body, fields: [...byName.values()] });
    if (r.status >= 300) { console.error(`✖ ${col.name}: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); process.exit(1); }
    console.log(`= ${col.name} updated`);
  } else {
    const r = await api('POST', '/api/collections', body);
    if (r.status >= 300) { console.error(`✖ ${col.name}: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); process.exit(1); }
    idByName[col.name] = r.data.id;
    console.log(`+ ${col.name} created`);
  }
}

// second pass for forward relations
let needsSecond = false;
for (const col of schema.collections) {
  for (const f of col.fields ?? []) {
    if (f.type === 'relation') needsSecond = true;
  }
}
if (needsSecond) {
  for (const col of schema.collections) {
    const rels = (col.fields ?? []).filter((f) => f.type === 'relation');
    if (!rels.length) continue;
    const cur = (await api('GET', `/api/collections/${col.name}`)).data;
    const byName = new Map(cur.fields.map((f) => [f.name, f]));
    let changed = false;
    for (const f of rels) {
      if (!byName.has(f.name) && idByName[f.collection]) {
        const { collection, ...rest } = f;
        byName.set(f.name, { ...rest, collectionId: idByName[collection] });
        changed = true;
      }
    }
    if (changed) {
      const r = await api('PATCH', `/api/collections/${col.name}`, { fields: [...byName.values()] });
      if (r.status >= 300) { console.error(`✖ ${col.name} (pass 2): ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); process.exit(1); }
      console.log(`= ${col.name} relations completed`);
    }
  }
}
console.log('SCHEMA OK');
