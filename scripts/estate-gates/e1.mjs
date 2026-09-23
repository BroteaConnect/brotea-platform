#!/usr/bin/env node
// e1.mjs — the runnable E1 gate of the estate agency build-out.
//
// Plan: docs/estate-buildout.md — E1 ("the data model the automations stand
// on"); the model itself is the analyst's contract (tmp/estate-e1-analysis.md
// while it lives, docs/estate-buildout.md once documented). Everything is
// measured on MERGED MAIN and the LIVE instance: the schema file is read from
// origin/main of the landing repo, the CRM types from origin/main of the CRM
// repo, the tests run in ephemeral worktrees of origin/main, and the model is
// applied to pb-inmobiliaria with the file origin/main declares — never a
// worktree, never a checkout.
//
// Gate catalog (one PASS/FAIL line per bullet):
//   G1  pb/schema.json on origin/main declares the E1 model: the four new
//       collections and every new field with its type, the exact value set of
//       every select (a missing OR an extra value is a drift: values replace
//       the live ones wholesale) and the target of every relation; every
//       relation targets a collection declared EARLIER in the file, so
//       pb-schema.mjs never defers one (the order is printed); every new
//       collection's `access` names all five actions; `envios.delete` compiles
//       to superusers only (null); `users` is untouched — its five rules equal
//       what production carries today
//   G2  pb-schema.mjs applied twice from the file origin/main declares: SCHEMA
//       OK both times, no `~` (deferred relation) line on either run, the
//       schema after run 2 equals the schema after run 1 (fields and rules),
//       and no field or rule that existed before run 1 was dropped or nulled
//   G3  the live instance carries every field of the model, with the exact
//       select values and relations resolved to the right collection
//   G4  the live API rules of every collection the file declares are exactly
//       what the file declares (compiled through scripts/lib/access.mjs), and
//       `users.createRule` is null live (self-signup stays closed)
//   G5  the CRM's src/crm/api.ts on origin/main declares every new type and
//       every new field on the interface that owns it, and does not type
//       `canal_preferido` as `Canal` (the activity kind)
//   G6  the CRM's unit tests (the `logic` workflow) pass on origin/main
//   G7  the landing's locales.test passes on origin/main
//
// Usage: node scripts/estate-gates/e1.mjs [--only 1,3] [--no-apply]
//   --no-apply  never touches the instance: G2 is reported as not run. For a
//               sweep on an instance that must not be written to right now.
// Output: one PASS/FAIL line per assertion, then a summary; exit 0 only if
// every selected assertion passed. Nothing from any credentials file is printed.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileAccess } from '../lib/access.mjs';
import { compileFields } from '../lib/fields.mjs';
import { APPS, ROOT, SLUG, check, fail, originMain, pass, pocketbase, selected, summary } from './lib.mjs';

const argv = process.argv.slice(2);
const NO_APPLY = argv.includes('--no-apply');

// -- the model E1 promises ----------------------------------------------------
// Field → what must be true of it in the file and live. `select` is the EXACT
// value set (every value present, none extra); `relation` names the target
// collection; `type` is the PocketBase type (`text` also accepts `editor`).
// Existing fields that E1 must KEEP are listed too (propietarios.email), so a
// rewrite of a collection cannot pass by dropping one.
const CANAL_MENSAJE = ['email', 'whatsapp'];
const MODEL = {
  leads: {
    asignado: { relation: 'users' },
    canal_preferido: { select: CANAL_MENSAJE },
    idioma: { select: ['es', 'en'] },
  },
  propietarios: {
    email: { type: 'email' },
    consentimiento: { type: 'bool' },
    consentimiento_en: { type: 'date' },
  },
  actividades: { campana: { relation: 'campanas' } },
  visitas: {
    lead: { relation: 'leads' }, propiedad: { relation: 'propiedades' }, agente: { relation: 'users' },
    cuando: { type: 'date' },
    resultado: { select: ['pendiente', 'confirmada', 'realizada', 'no_show', 'cancelada', 'reprogramada'] },
    notas: { type: 'text' },
  },
  plantillas: {
    clave: { type: 'text' }, nombre: { type: 'text' }, // lang-sweep: allow — production identifiers
    canal: { select: CANAL_MENSAJE }, categoria: { select: ['utility', 'marketing'] },
    asunto_es: { type: 'text' }, asunto_en: { type: 'text' },
    cuerpo_es: { type: 'text' }, cuerpo_en: { type: 'text' },
    variables: { type: 'json' }, evento: { type: 'text' },
    estado: { select: ['borrador', 'aprobada', 'retirada'] },
    version: { type: 'number' },
    content_sid: { type: 'text' },
    content_estado: { select: ['unsubmitted', 'received', 'pending', 'approved', 'rejected', 'paused', 'disabled'] },
    content_motivo: { type: 'text' },
  },
  campanas: {
    nombre: { type: 'text' }, plantilla: { relation: 'plantillas' }, segmento: { type: 'json' }, // lang-sweep: allow — production identifiers
    lote_diario: { type: 'number' }, intervalo_min: { type: 'number' },
    hora_desde: { type: 'text' }, hora_hasta: { type: 'text' },
    inicio: { type: 'date' },
    estado: { select: ['borrador', 'programada', 'en_curso', 'pausada', 'completada', 'cancelada'] },
    ultimo_envio_en: { type: 'date' }, informe: { type: 'json' },
  },
  envios: {
    lead: { relation: 'leads' }, campana: { relation: 'campanas' }, plantilla: { relation: 'plantillas' }, // lang-sweep: allow — production identifiers
    plantilla_version: { type: 'number' }, actividad: { relation: 'actividades' },
    canal: { select: CANAL_MENSAJE },
    estado: { select: ['registrado', 'enviado', 'entregado', 'abierto', 'click', 'error', 'simulado'] },
    variables: { type: 'json' }, mensaje_id: { type: 'text' },
    enviado_en: { type: 'date' }, entregado_en: { type: 'date' }, abierto_en: { type: 'date' },
    click_en: { type: 'date' }, error_en: { type: 'date' },
    error_codigo: { type: 'text' }, error_texto: { type: 'text' },
  },
};
const NEW_COLLECTIONS = ['visitas', 'plantillas', 'campanas', 'envios'];
const RULES = ['list', 'view', 'create', 'update', 'delete'];
// `users` rules. E1 left them as production carried them (list/view = self);
// E4 opened list/view to every signed-in colleague for the CRM's agent picker
// (its own commit, 2026-09-23), so either value is the model — but create/
// update/delete stay null, which is what keeps self-signup closed.
const USERS_RULES = {
  list: ['id = @request.auth.id', '@request.auth.id != ""'],
  view: ['id = @request.auth.id', '@request.auth.id != ""'],
  create: [null], update: [null], delete: [null],
};

// What the CRM's api.ts must name for the UI to be able to see the model.
// Fields are checked INSIDE the interface that owns them, not anywhere in the
// file: `consentimiento` already exists on Lead, so a file-wide match would
// pass with Propietario still blind to it.
const CRM_TYPES = {
  names: ['Visita', 'Plantilla', 'Campana', 'Envio', 'Usuario', 'VisitaResultado', 'CanalMensaje', 'Idioma', 'PlantillaEstado', 'ContentEstado', 'Segmento'], // lang-sweep: allow — production identifiers
  fields: {
    Lead: ['asignado', 'canal_preferido', 'idioma'],
    Propietario: ['consentimiento', 'consentimiento_en'],
    Actividad: ['campana'],
    Plantilla: ['content_estado'],
    Campana: ['lote_diario', 'hora_desde'],
    Envio: ['plantilla_version', 'error_codigo'],
  },
  // `Canal` is the activity kind (nota|llamada|email|whatsapp|visita); the
  // preferred channel of a lead is `CanalMensaje` (email|whatsapp). `\b` keeps
  // `CanalMensaje` from matching.
  wrongType: /canal_preferido\??:\s*Canal\b/,
};

// -- helpers -------------------------------------------------------------------
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 600_000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};
const lastLines = (s, n = 3) => s.split('\n').filter(Boolean).slice(-n).join(' | ');
/** A file as it is on origin/main — the merged truth, not the checkout. */
function fileOnMain(repo, path) {
  originMain(repo); // fetches
  const r = spawnSync('git', ['-C', repo, 'show', `origin/main:${path}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}
const liveRule = (col, name) => col?.[`${name}Rule`] ?? null;
const showRule = (v) => (v === null ? '(null — superuser only)' : `'${v}'`);

/**
 * collection → entry → string. Fields are "type:sortedValues:maxSelect:required:
 * relationTarget"; `@rules` holds the five API rules. Rules belong in here
 * because nulling one is the catastrophic schema failure — pb-schema.mjs sends
 * all five on every PATCH — and a snapshot that only looked at fields could not
 * see it happen. No ids, no timestamps.
 */
function snapshot(collections) {
  const nameById = Object.fromEntries(collections.map((c) => [c.id, c.name]));
  const out = {};
  for (const col of collections) {
    if (col.system) continue;
    const fields = {};
    for (const f of col.fields ?? []) {
      const values = Array.isArray(f.values) ? [...f.values].sort().join('|') : '';
      const target = f.type === 'relation' ? (nameById[f.collectionId] || f.collectionId) : '';
      fields[f.name] = `${f.type}:${values}:${f.maxSelect ?? ''}:${f.required ? 1 : 0}:${target}`;
    }
    fields['@rules'] = RULES.map((r) => `${r}=${liveRule(col, r) === null ? '(null)' : liveRule(col, r)}`).join(' ~ ');
    out[col.name] = fields;
  }
  return out;
}
function snapshotDiff(a, b) {
  const diffs = [];
  for (const col of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const fa = a[col] ?? {}; const fb = b[col] ?? {};
    for (const f of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
      if (fa[f] !== fb[f]) diffs.push(`${col}.${f}: '${fa[f] ?? '(absent)'}' vs '${fb[f] ?? '(absent)'}'`);
    }
  }
  return diffs;
}
/** Anything that was there before and is not there (or not the same) after. */
function dropped(before, after) {
  const lost = [];
  for (const [col, fields] of Object.entries(before)) {
    if (!after[col]) { lost.push(`${col}: collection gone`); continue; }
    for (const [f, v] of Object.entries(fields)) {
      if (f === '@rules') {
        // A rule may be rewritten by a deliberate declaration; it may never
        // become null (superuser-only) as a side effect of an additive apply.
        const wasNull = v.split(' ~ ').filter((r) => r.endsWith('=(null)')).map((r) => r.split('=')[0]);
        const isNull = after[col]['@rules'].split(' ~ ').filter((r) => r.endsWith('=(null)')).map((r) => r.split('=')[0]);
        for (const r of isNull) if (!wasNull.includes(r)) lost.push(`${col}.${r}Rule was nulled`);
      } else if (!(f in after[col])) lost.push(`${col}.${f} dropped`);
      else if (after[col][f].split(':')[0] !== v.split(':')[0]) lost.push(`${col}.${f} changed type`);
    }
  }
  return lost;
}

/**
 * What the file declares, expanded through the same vocabulary pb-schema.mjs
 * uses: shorthand fields become PocketBase fields and `access` compiles to the
 * five rules (the landing declares `access`; `users` still spells `rules`).
 */
function declaredModel(schema) {
  const out = {};
  for (const col of schema.collections ?? []) {
    const fields = {};
    for (const f of compileFields(col)) fields[f.name] = f;
    const compiled = col.access ? compileAccess(col.access) : null;
    const rules = Object.fromEntries(RULES.map((r) => [r, compiled ? (compiled[`${r}Rule`] ?? null) : (col.rules?.[r] ?? null)]));
    out[col.name] = { fields, rules };
  }
  return out;
}
/** One field against its MODEL promise; '' when it keeps it, else why not. */
function fieldMismatch(want, f, nameById = null) {
  if (!f) return 'missing';
  if (want.relation) {
    if (f.type !== 'relation') return `type ${f.type}, wanted relation`;
    const target = nameById ? (nameById[f.collectionId] || f.collectionId) : f.collection;
    return target === want.relation ? '' : `relation to '${target}', wanted '${want.relation}'`;
  }
  if (want.select) {
    if (f.type !== 'select') return `type ${f.type}, wanted select`;
    const have = f.values ?? [];
    const missing = want.select.filter((v) => !have.includes(v));
    const extra = have.filter((v) => !want.select.includes(v));
    const why = [];
    if (missing.length) why.push(`select lacks ${missing.join(', ')}`);
    if (extra.length) why.push(`select has extra ${extra.join(', ')}`);
    return why.join(' and ');
  }
  if (want.type === 'text' && ['text', 'editor'].includes(f.type)) return '';
  return f.type === want.type ? '' : `type ${f.type}, wanted ${want.type}`;
}
function modelMismatches(byName, nameById = null) {
  const bad = [];
  for (const [col, fields] of Object.entries(MODEL)) {
    const live = byName[col];
    if (!live) { bad.push(`${col}: collection missing`); continue; }
    for (const [name, want] of Object.entries(fields)) {
      const why = fieldMismatch(want, live[name], nameById);
      if (why) bad.push(`${col}.${name}: ${why}`);
    }
  }
  return bad;
}

// -- G1: the file on origin/main ----------------------------------------------
let schema = null;
const needsSchema = ['G1', 'G2', 'G4'].filter((g) => selected(argv, g));
if (needsSchema.length) {
  const text = fileOnMain(APPS.landing.repo, 'pb/schema.json');
  if (!text) for (const g of needsSchema) fail(g, 'origin/main of the landing repo has no pb/schema.json');
  else {
    try { schema = JSON.parse(text); } catch (e) { for (const g of needsSchema) fail(g, `pb/schema.json on origin/main is not JSON: ${e.message}`); }
  }
}
if (schema && selected(argv, 'G1')) {
  const declared = declaredModel(schema);
  const byName = Object.fromEntries(Object.entries(declared).map(([n, c]) => [n, c.fields]));

  // The model: collections, fields, exact select values, relation targets.
  const bad = modelMismatches(byName);
  check('G1', bad.length === 0,
    `pb/schema.json on origin/main declares ${NEW_COLLECTIONS.join(', ')} and the new fields on leads, propietarios, actividades`,
    `pb/schema.json on origin/main: ${bad.join('; ')}`);

  // Order: pb-schema.mjs resolves a relation target by name when it reaches the
  // collection; a target declared later is deferred to a second pass (`~` line)
  // and a target never declared is dropped in silence. Both are impossible
  // when every relation points backwards.
  const order = (schema.collections ?? []).map((c) => c.name);
  const forward = [];
  const seen = new Set();
  for (const col of schema.collections ?? []) {
    for (const f of Object.values(declared[col.name].fields)) {
      if (f.type !== 'relation') continue;
      if (!seen.has(f.collection)) forward.push(`${col.name}.${f.name} → '${f.collection}' (${order.includes(f.collection) ? 'declared later' : 'not declared'})`);
    }
    seen.add(col.name);
  }
  check('G1', forward.length === 0,
    `collection order ${order.join(' → ')}: every relation targets an earlier collection (no second pass possible)`,
    `collection order ${order.join(' → ')}: ${forward.join('; ')}`);

  // Access: a missing action compiles to `nobody` and 403s the UI, so every new
  // collection must spell all five. `envios.delete` must be the one deliberate
  // `nobody`: compileRule('nobody') is null — superusers only — and that is
  // what the compiled rule is asserted on, not the spelling.
  const incomplete = [];
  for (const name of NEW_COLLECTIONS) {
    const col = (schema.collections ?? []).find((c) => c.name === name);
    if (!col) { incomplete.push(`${name}: not declared`); continue; }
    if (!col.access) { incomplete.push(`${name}: no access block${col.rules ? ' (spells rules instead)' : ''}`); continue; }
    const missing = RULES.filter((r) => col.access[r] === undefined);
    if (missing.length) incomplete.push(`${name}.access lacks ${missing.join(', ')}`);
  }
  check('G1', incomplete.length === 0,
    `every new collection's access block names all five actions (${RULES.join(', ')})`,
    `access blocks on origin/main: ${incomplete.join('; ')}`);
  const envios = declared.envios;
  check('G1', !!envios && envios.rules.delete === null,
    "envios.delete compiles to null (nobody — delivery evidence is not erasable from the browser)",
    envios ? `envios.delete compiles to ${showRule(envios.rules.delete)}, wanted null (nobody)` : 'envios is not declared');

  // `users`: list/view are self (E1) or signed-in (E4); create/update/delete stay null.
  const users = declared.users;
  const moved = users ? RULES.filter((r) => !USERS_RULES[r].includes(users.rules[r])).map((r) => `${r}: ${showRule(users.rules[r])} vs ${USERS_RULES[r].map(showRule).join(' or ')}`) : [];
  check('G1', !!users && moved.length === 0,
    `users rules on origin/main: list/view ${users ? showRule(users.rules.list) : '?'}, create/update/delete null (self-signup closed)`,
    users ? `users rules moved on origin/main: ${moved.join(' | ')}` : 'users is not declared');
}

// -- G2: apply twice, drop nothing ----------------------------------------------
let pb = null;
const needsPb = ['G2', 'G3', 'G4'].some((g) => selected(argv, g));
if (needsPb) { try { pb = await pocketbase(); } catch (e) { for (const g of ['G2', 'G3', 'G4']) if (selected(argv, g)) fail(g, `not verifiable: ${e.message}`); } }

mkdirSync(join(ROOT, 'tmp'), { recursive: true });
if (pb && schema && selected(argv, 'G2')) {
  if (NO_APPLY) fail('G2', 'not run: --no-apply (the instance was not to be written to)');
  else {
    // The file applied is the one origin/main carries, written to tmp/ under the
    // factory root: never a worktree's copy.
    const schemaFile = join(ROOT, 'tmp', `estate-e1-schema-${process.pid}.json`);
    writeFileSync(schemaFile, JSON.stringify(schema));
    try {
      const before = snapshot(await pb.collections());
      const first = sh('node', [join(ROOT, 'scripts', 'pb-schema.mjs'), SLUG, schemaFile]);
      const after1 = snapshot(await pb.collections());
      const second = sh('node', [join(ROOT, 'scripts', 'pb-schema.mjs'), SLUG, schemaFile]);
      const after2 = snapshot(await pb.collections());
      const okBoth = first.ok && first.out.includes('SCHEMA OK') && second.ok && second.out.includes('SCHEMA OK');
      check('G2', okBoth, 'pb-schema.mjs applies the model twice (SCHEMA OK, SCHEMA OK)', `run 1: ${lastLines(first.out)} — run 2: ${lastLines(second.out)}`);
      const soft = [...first.out.split('\n'), ...second.out.split('\n')].filter((l) => /^\s*~ /.test(l));
      check('G2', soft.length === 0, 'no relation was deferred to a second pass on either run', soft.join(' | '));
      const diffs = snapshotDiff(after1, after2);
      check('G2', diffs.length === 0, 'the schema after run 2 is identical to the schema after run 1 (fields and rules)', diffs.join(' | '));
      const lost = dropped(before, after1);
      check('G2', lost.length === 0, `nothing that existed before run 1 was dropped or nulled (${Object.keys(before).length} collections compared)`, lost.join('; '));
    } finally { rmSync(schemaFile, { force: true }); }
  }
}

// -- G3 / G4: the live instance --------------------------------------------------
if (pb && (selected(argv, 'G3') || selected(argv, 'G4'))) {
  const live = await pb.collections();
  const nameById = Object.fromEntries(live.map((c) => [c.id, c.name]));
  const byName = Object.fromEntries(live.map((c) => [c.name, Object.fromEntries((c.fields ?? []).map((f) => [f.name, f]))]));
  const colByName = Object.fromEntries(live.map((c) => [c.name, c]));
  if (selected(argv, 'G3')) {
    const bad = modelMismatches(byName, nameById);
    check('G3', bad.length === 0, `pb-${SLUG} carries every E1 field with its exact select values, relations resolved`, `live instance: ${bad.join('; ')}`);
  }
  if (selected(argv, 'G4')) {
    if (schema) {
      const declared = declaredModel(schema);
      for (const [name, { rules }] of Object.entries(declared)) {
        const col = colByName[name];
        const wrong = RULES.map((r) => ({ r, live: liveRule(col, r), want: rules[r] }))
          .filter((x) => x.live !== x.want).map((x) => `${x.r}: live ${showRule(x.live)} vs declared ${showRule(x.want)}`);
        check('G4', !!col && wrong.length === 0, `${name}'s five API rules are exactly what pb/schema.json declares`, col ? `${name}: ${wrong.join(' | ')}` : `${name} does not exist live`);
      }
    }
    // Its own line, independent of the file: the one rule whose drift opens
    // self-signup to the internet.
    const users = colByName.users;
    check('G4', !!users && liveRule(users, 'create') === null,
      'users.createRule is null live (self-signup stays closed)',
      users ? `users.createRule is ${showRule(liveRule(users, 'create'))} live, wanted null` : 'users does not exist live');
  }
}

// -- G5: the CRM's types on origin/main ---------------------------------------------
if (selected(argv, 'G5')) {
  const api = fileOnMain(APPS.crm.repo, 'src/crm/api.ts') ?? '';
  /** The text of one exported declaration: from its `interface|type Name` to the next `export`. */
  const declaration = (name) => {
    const m = new RegExp(`\\b(interface|type)\\s+${name}\\b`).exec(api);
    if (!m) return null;
    const next = api.indexOf('\nexport ', m.index);
    return api.slice(m.index, next < 0 ? api.length : next);
  };
  const missing = [];
  for (const n of CRM_TYPES.names) if (!declaration(n)) missing.push(`type ${n}`);
  for (const [owner, fields] of Object.entries(CRM_TYPES.fields)) {
    const body = declaration(owner);
    if (!body) { missing.push(`${owner}.{${fields.join(', ')}} (${owner} not declared)`); continue; }
    for (const f of fields) if (!new RegExp(`\\b${f}\\??:`).test(body)) missing.push(`${owner}.${f}`);
  }
  check('G5', api && missing.length === 0,
    `src/crm/api.ts on origin/main declares ${CRM_TYPES.names.join(', ')} and every new field on its owner`,
    api ? `src/crm/api.ts on origin/main lacks ${missing.join(', ')}` : 'origin/main of the CRM has no src/crm/api.ts');
  const wrong = CRM_TYPES.wrongType.exec(api);
  check('G5', !wrong, 'canal_preferido is not typed as Canal (the activity kind)', `src/crm/api.ts types \`${wrong?.[0]}\` — wanted CanalMensaje`);
}

// -- G6 / G7: tests on origin/main, in an ephemeral worktree ------------------------
/**
 * Runs `fn(dir)` inside a detached worktree of origin/main.
 *
 * node_modules is the clone's, symlinked. That is safe HERE and only here: the
 * worktree lives under tmp/ (gitignored), nothing in it is ever staged or
 * committed, and it is removed in `finally` before this function returns. The
 * same symlink in a FEATURE worktree is a trap (memory: worktree-node_modules-
 * symlink): `.gitignore`'s `node_modules/` — with the slash — ignores a
 * directory, not a symlink, so `git add -A` commits the link and the Docker
 * build breaks on a green CI.
 */
function onMain(repo, fn) {
  originMain(repo);
  const tmp = mkdtempSync(join(ROOT, 'tmp', 'estate-e1-'));
  rmSync(tmp, { recursive: true, force: true });
  sh('git', ['-C', repo, 'worktree', 'add', '--detach', '-q', tmp, 'origin/main']);
  try {
    if (existsSync(join(repo, 'node_modules')) && !existsSync(join(tmp, 'node_modules'))) symlinkSync(join(repo, 'node_modules'), join(tmp, 'node_modules'));
    return fn(tmp);
  } finally {
    // Always — the tests may throw. `sh` never throws (spawnSync), so the
    // remove runs whatever happened above; rmSync unlinks the symlink without
    // following it; prune drops the clone's bookkeeping for the gone path.
    sh('git', ['-C', repo, 'worktree', 'remove', '--force', tmp]);
    rmSync(tmp, { recursive: true, force: true });
    sh('git', ['-C', repo, 'worktree', 'prune']);
  }
}
if (selected(argv, 'G6')) {
  const r = onMain(APPS.crm.repo, (dir) => {
    const files = execFileSync('sh', ['-c', 'ls src/lib/*.test.mjs src/crm/*.test.mjs src/features/today/*.test.mjs src/features/informes/*.test.mjs src/integrations/*.test.mjs 2>/dev/null'], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean);
    return sh('node', ['--import', './scripts/ts-test-register.mjs', '--test', ...files], { cwd: dir });
  });
  const m = r.out.match(/# pass (\d+)[\s\S]*# fail (\d+)/);
  check('G6', r.ok && m && m[2] === '0', `CRM unit tests on origin/main: ${m ? `${m[1]} pass, ${m[2]} fail` : 'green'}`, `CRM unit tests on origin/main: ${m ? `${m[1]} pass, ${m[2]} fail` : lastLines(r.out)}`);
}
if (selected(argv, 'G7')) {
  const r = onMain(APPS.landing.repo, (dir) => sh('node', ['--test', 'src/locales/locales.test.mjs'], { cwd: dir }));
  const m = r.out.match(/# pass (\d+)[\s\S]*# fail (\d+)/);
  check('G7', r.ok && m && m[2] === '0', `landing locales.test on origin/main: ${m ? `${m[1]} pass, ${m[2]} fail` : 'green'}`, `landing locales.test on origin/main: ${m ? `${m[1]} pass, ${m[2]} fail` : lastLines(r.out)}`);
}

pass('G0', `gates ran against origin/main of ${APPS.landing.repo.split('/').pop()} and ${APPS.crm.repo.split('/').pop()}, ${pb ? pb.url : 'no PocketBase'}${NO_APPLY ? ', --no-apply' : ''}`);
summary('E1');
