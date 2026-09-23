#!/usr/bin/env node
// e5.mjs — the runnable E5 gate of the estate agency build-out.
//
// Plan: docs/estate-buildout.md — E5 ("the message repository, deliveries 1
// and 2"). Delivery 1 is individual sends with real tracking, delivery 2 is
// campaigns. As in E0–E4 every assertion reads a real row or a real provider
// answer — the `plantillas` and `envios` rows on the live PocketBase, the
// chassis at api.brotea.dev, Twilio's own status for a message and for a
// Content template, and the `events` trail — never a claim in code.
//
// Gate catalog:
//   G1  the repository: ≥ 30 live `plantillas` rows with unique claves, both (lang-sweep: allow)
//       bodies written, every {{placeholder}} declared in `variables` and the
//       same set in es and en, canal + categoria set, version ≥ 1, the six
//       claves the plan names present; `pb/plantillas.json` on origin/main of (lang-sweep: allow)
//       the landing repo is the data those rows were seeded from
//   G2  the chassis answers and signs: POST /send-whatsapp, /send-email,
//       /content/sync refuse without the secret (403, not 404);
//       POST /twilio-status refuses an unsigned callback (403) and accepts one
//       signed with the account's auth token for the exact public URL (200)
//   G3  Ajustes → Plantillas exists on origin/main of the CRM (a Plantillas (lang-sweep: allow)
//       screen and `plantillas.` copy in both locales) and the deployed CRM
//       serves origin/main
//   G4  one WhatsApp send to a test lead reached `entregado`: the latest
//       `envios` row (canal whatsapp) of a lead whose phone is an active
//       whatsapp_contacts row of project 14 is entregado/abierto/click with
//       entregado_en and mensaje_id, its actividad is an outbound row on the
//       same lead, Twilio's own status for that SID is delivered/read, and a
//       whatsapp.status_received event carries the SID
//   G5  one email send to a test lead reached `entregado`: same row shape
//       with canal email, and Brevo's `delivered` webhook event (actor brevo,
//       email.event_received) names the same message id
//   G6  BAJA flips consent: the latest lead.consent_revoked event names a test
//       lead whose row now has consentimiento = false with text and date
//   G7  the E4 templates were submitted to Twilio Content and their state read
//       back: each of visita.confirmacion, lead.nuevo, visita.briefing,
//       visita.cierre, propiedad.encaja carries a content_sid whose
//       content_estado equals Twilio's answer today; `approved` passes,
//       received/pending is reported "pending approval at Twilio" by name,
//       anything else fails
//   G8  the bot's confirmation path goes through the chassis: origin/main of
//       the platform posts confirm_visit to /send-whatsapp with the
//       visita.confirmacion template; a whatsapp.sent event for that clave is
//       reported when one exists
//   G9  delivery 2 — a one-recipient campaign completed with its report event
//       (campanas row estado completada + informe, event campana.completada);
//       reported "not started" by name while no campaign and no jobs/campanas.mjs exist.
//       AND (G9b) the report agrees with the ledger it describes: the gate
//       recomputes how many leads the campaign actually reached from the
//       `envios` rows themselves and refuses to take `informe.alcanzados` on
//       trust. This half exists because the chassis writes the `envios` row
//       BEFORE it calls Twilio and patches it to `error` when the provider
//       refuses — so a row linking a lead to a campaign proves only that a
//       send was ATTEMPTED, and an accounting query that ignores `estado`
//       reports somebody who was never messaged as contacted. See
//       ./campaign-accounting.mjs, where the verdict is a pure function and
//       every branch is tested without writing to production PocketBase.
//       G9b runs on EVERY completada row, so one with an empty informe fails
//       by name instead of being skipped. It counts PEOPLE, not rows: reached
//       = distinct leads with a row in a sent state (enviado|entregado|
//       abierto|click), and a lead with two sent-state rows in one campaign
//       fails as "messaged N times — idempotency broken". Every lead in a
//       sent state must be in informe.intentados_ids. The ledger is judged
//       as of the report: a row that went enviado → error AFTER the
//       completion time (a late Twilio failed/undelivered callback, e.g.
//       63016) counts as sent for the check and is reported as a NOTE of its
//       own — the report was true when written; only a refusal known at
//       report time makes an over-claim a FAIL. The envios read pages
//       through every record and fails by name on a truncated read.
//   G10 delivery 2 — CU-15 (the consent campaign against the 216 imported real
//       leads) has genuinely SENT: exactly one campanas row carries the CU-15
//       marker, at least one campana.* event names its id and at least one
//       envios row names it as its campana. The TRAIL is read before the
//       estado, so a campaign that has sent while its row still says borrador
//       fails as an inconsistency instead of passing for a quiet note — that
//       is the false negative that matters on the one campaign nobody may run
//       by accident. A CU-15 in borrador with NO trail is reported by name as
//       armed and unrun, awaiting the owner's yes in Telegram topic 331: it is
//       a reserved owner decision and the gate never asks for it. No row at
//       all is "delivery 2 not started"; several matching rows is a failure,
//       because an identifier is only as good as its uniqueness. Counting
//       every campana.* event instead — what this gate used to do — makes a
//       one-recipient rehearsal campaign (G9) read as "CU-15 left a trail".
//       The total is still reported, as information, not as an assertion. A
//       read that fails stops G10 after its failure line: a gate may say "I
//       could not read this" and may never say anything about what it did not
//       read. The verdict itself is ./cu15.mjs, pure and unit-tested.
//   G11 both apps serve origin/main and the chassis /health is 200
//
// Contracts the gate reads (an implementation that prints something else fails):
//   plantillas.variables      JSON array of placeholder names, positional order
//   placeholders in bodies    {{name}}, name = [a-z0-9_]+
//   envios.mensaje_id         the provider id (Twilio SID / email Message-ID)
//   events (actor chassis)    whatsapp.sent {lead_id, envio_id, plantilla, via, mensaje_id}
//   events (actor twilio)     whatsapp.status_received {mensaje_id, status}
//   events (actor brevo)      email.event_received {event, message_id}
//   events (whatsapp|chassis) lead.consent_revoked {lead_id, via}
//   events                    campana.completada {campana_id, informe}; its
//                             created_at is the completion time G9b judges
//                             the ledger against (fallback informe.completada_en)
//   campanas.informe (v1)     {v: 1, alcanzados: whole number of DISTINCT
//                             leads in a sent state, intentados_ids: [lead id]
//                             REQUIRED — the idempotency ledger, a superset of
//                             every lead in a sent state, completada_en?,
//                             excluidos?: [{lead, code}], aparcados?: [],
//                             revision_humana?: []}; any other v fails by name
//   envios.estado             sent = enviado|entregado|abierto|click;
//                             registrado = unresolved, error = refused,
//                             simulado = rehearsal — none of those three is
//                             ever counted as reached (never rank-compare)
//   envios.error_en           when a row became error (fallback updated); after
//                             the completion time = a late failure, a NOTE
//   campanas.nombre           CU-15 IS the row whose nombre contains 'CU-15' (lang-sweep: allow)
//                             (case-insensitive), and EXACTLY ONE row may
//                             carry that marker — it is the gate's only handle
//                             on the consent campaign, so whoever creates it
//                             must name it that way, and whoever names a
//                             rehearsal 'Ensayo CU-15' or a second attempt
//                             'CU-15 v2' has taken the handle away: G10 then
//                             refuses to pick one rather than guess
//   envios.campana            the campaign a send belongs to; a campaign with
//                             no envios row has sent nothing, whatever its estado
//   twilio-status signature   X-Twilio-Signature over `${CHASSIS_URL}/twilio-status`
//
// Usage: node scripts/estate-gates/e5.mjs [--only 1,2,7]
// Output: one PASS/FAIL line per assertion (NOTE for a named "pending" or
// "not started"), then a summary; exit 0 only if every selected assertion
// passed. Nothing from any credentials file is printed; phone numbers, email
// addresses and lead names never reach the report.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { APPS, ROOT, check, deployedEquals, fail, fetchStatus, mask, one, originMain, pass, pbQuote, pocketbase, selected, sql, summary, withWhatsappEnv } from './lib.mjs';
import { cu15Verdict, findCu15 } from './cu15.mjs';
import { accountingVerdict, campaignsToCheck, enviosFilter } from './campaign-accounting.mjs';

const argv = process.argv.slice(2);
const CHASSIS = 'https://api.brotea.dev';
const REQUIRED_CLAVES = ['visita.confirmacion', 'lead.nuevo', 'visita.briefing', 'visita.cierre', 'propiedad.encaja'];
const E4_CLAVES = REQUIRED_CLAVES;
const MIN_TEMPLATES = 30;
const DELIVERED = new Set(['entregado', 'abierto', 'click']);
const PLACEHOLDER = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;

/** A snippet for withWhatsappEnv: CommonJS, so no top-level await — an async IIFE that prints `error <message>` on failure. */
const snippet = (body) => `(async () => {${body}})().catch((e) => { console.log('error ' + e.message); process.exit(1); });`;
const note = (id, msg) => console.log(`NOTE  [${id}] ${msg}`);
const placeholders = (s) => [...String(s || '').matchAll(PLACEHOLDER)].map((m) => m[1]);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const normPhone = (s) => String(s || '').replace(/[^\d+]/g, '');
/** A file on origin/main of a repo, or null. */
function onMain(repo, path) {
  const r = spawnSync('git', ['-C', repo, 'show', `origin/main:${path}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}
async function post(url, body, headers = {}) {
  try {
    const r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(20_000) });
    return r.status;
  } catch (e) { return 0; }
}

// Every PocketBase-backed gate fails on its own line when the instance does not answer.
const PB_GATES = ['G1', 'G4', 'G5', 'G6', 'G7', 'G9', 'G10'].filter((g) => selected(argv, g));
let pb = null;
if (PB_GATES.length) {
  try { pb = await pocketbase(); } catch (e) { for (const g of PB_GATES) fail(g, `not verifiable: ${e.message}`); }
}
/**
 * Ids of the leads a rehearsal may write to. Two kinds, and never any other:
 *   - a lead whose phone is an active WhatsApp contact of the project (an
 *     agent or the manager writing to themselves), and
 *   - a lead the factory itself created for a rehearsal, marked in its name
 *     with `(borrar)` — the convention every estate rehearsal already uses
 *     ("Prueba E4 (gate G5, borrar)").
 * The second kind exists because the unknown-sender path — the only way to
 * exercise consent end to end — creates a lead with NO contact row, so the
 * first rule could never see the very lead the rehearsal had just made. The
 * safety property is unchanged: one of the 216 imported clients is neither a
 * contact nor named `(borrar)`, so it stays out of reach.
 */
const REHEARSAL_NAME = /\(borrar\)/i;
async function testLeadIds() {
  const phones = sql("select phone from whatsapp_contacts where project_id=14 and is_active").map((r) => normPhone(r[0]));
  const leads = await pb.list('leads', 'telefono != ""', 500);
  return leads.filter((l) => {
    if (REHEARSAL_NAME.test(String(l.nombre ?? ''))) return true;
    const p = normPhone(l.telefono);
    return p && phones.some((c) => c === p || c === `+34${p}` || `+34${p}` === c);
  }).map((l) => l.id);
}
/** The latest envios row of one channel on any test lead, newest first. */
async function latestEnvio(canal, ids) {
  if (!ids.length) return null;
  const filter = `canal = "${canal}" && (${ids.map((id) => `lead = "${id}"`).join(' || ')})`;
  const rows = await pb.list('envios', filter, 200);
  return rows.sort((x, y) => String(y.created).localeCompare(String(x.created)))[0] || null;
}

// -- G1: the repository ---------------------------------------------------------------------
if (pb && selected(argv, 'G1')) {
  let rows = [];
  try { rows = await pb.list('plantillas', '', 200); } catch (e) { fail('G1', `plantillas not readable: ${e.message}`); } // lang-sweep: allow
  const claves = rows.map((r) => r.clave); // lang-sweep: allow
  const dupes = claves.filter((c, i) => claves.indexOf(c) !== i); // lang-sweep: allow
  check('G1', rows.length >= MIN_TEMPLATES && dupes.length === 0, `${rows.length} live plantillas rows, claves unique`, `${rows.length} live plantillas rows (need ${MIN_TEMPLATES}); duplicate claves: ${[...new Set(dupes)].join(', ') || 'none'}`); // lang-sweep: allow
  const bad = [];
  for (const r of rows) {
    const declared = Array.isArray(r.variables) ? r.variables : [];
    const es = placeholders(r.cuerpo_es); const en = placeholders(r.cuerpo_en);
    const reasons = [];
    if (!String(r.cuerpo_es || '').trim() || !String(r.cuerpo_en || '').trim()) reasons.push('a body is empty');
    if (!['email', 'whatsapp'].includes(r.canal)) reasons.push('no canal');
    if (!['utility', 'marketing'].includes(r.categoria)) reasons.push('no categoria');
    if (!(Number(r.version) >= 1)) reasons.push('version < 1');
    if (!sameSet([...new Set(es)], [...new Set(en)])) reasons.push('es/en placeholders differ');
    const undeclared = [...new Set([...es, ...en])].filter((p) => !declared.includes(p));
    if (undeclared.length) reasons.push(`undeclared {{${undeclared.join('}}, {{')}}}`);
    if (r.canal === 'email' && (!String(r.asunto_es || '').trim() || !String(r.asunto_en || '').trim())) reasons.push('email without a subject');
    if (reasons.length) bad.push(`${r.clave}: ${reasons.join(', ')}`);
  }
  check('G1', rows.length > 0 && bad.length === 0, `every row is bilingual with its placeholders declared, canal, categoria and version set`, `${bad.length} row(s) fail the shape: ${bad.slice(0, 4).join(' | ')}${bad.length > 4 ? ' | …' : ''}`);
  const missing = REQUIRED_CLAVES.filter((c) => !claves.includes(c));
  check('G1', missing.length === 0, `the plan's claves are present: ${REQUIRED_CLAVES.join(', ')}`, `missing claves: ${missing.join(', ')}`); // lang-sweep: allow
  originMain(APPS.landing.repo);
  const data = onMain(APPS.landing.repo, 'pb/plantillas.json');
  const seed = onMain(APPS.landing.repo, 'pb/plantillas.mjs');
  let seeded = [];
  try { seeded = data ? JSON.parse(data).map((r) => r.clave) : []; } catch { seeded = []; }
  const notLive = seeded.filter((c) => !claves.includes(c));
  check('G1', Boolean(seed) && seeded.length >= MIN_TEMPLATES && notLive.length === 0, `pb/plantillas.json (${seeded.length} rows) and pb/plantillas.mjs are on origin/main and every seeded clave is live`, !seed ? 'no pb/plantillas.mjs on origin/main of the landing repo' : !data ? 'no pb/plantillas.json on origin/main' : `pb/plantillas.json has ${seeded.length} rows; not live: ${notLive.slice(0, 5).join(', ') || 'none'}`); // lang-sweep: allow
}

// -- G2: the chassis answers and signs ----------------------------------------------------------
if (selected(argv, 'G2')) {
  const json = { 'Content-Type': 'application/json' };
  for (const path of ['/send-whatsapp', '/send-email', '/content/sync']) {
    const s = await post(`${CHASSIS}${path}`, '{}', json);
    check('G2', s === 403, `POST ${path} without the secret → 403`, `POST ${path} without the secret → ${s || 'no answer'} (expected 403)`);
  }
  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const unsigned = await post(`${CHASSIS}/twilio-status`, new URLSearchParams({ MessageSid: 'SM' + '0'.repeat(32), MessageStatus: 'delivered' }).toString(), form);
  check('G2', unsigned === 403, 'POST /twilio-status without a signature → 403', `POST /twilio-status without a signature → ${unsigned || 'no answer'} (expected 403)`);
  // The signed probe runs with the service env loaded so the auth token never
  // leaves the snippet; it prints the HTTP status and nothing else.
  const signed = withWhatsappEnv(snippet(`
    const { createHmac } = require('node:crypto');
    const url = ${JSON.stringify(`${CHASSIS}/twilio-status`)};
    const params = { AccountSid: process.env.TWILIO_ACCOUNT_SID, MessageSid: 'SM' + '0'.repeat(32), MessageStatus: 'delivered', From: process.env.TWILIO_WHATSAPP_FROM };
    const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
    const sig = createHmac('sha1', process.env.TWILIO_AUTH_TOKEN).update(data).digest('base64');
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': sig }, body: new URLSearchParams(params), signal: AbortSignal.timeout(20000) });
    console.log(r.status);
  `.replace(/^\s+/gm, '')));
  check('G2', signed.ok && signed.out === '200', 'POST /twilio-status signed for the public URL with an unknown SID → 200', `signed POST /twilio-status → ${signed.ok ? signed.out : `not runnable: ${signed.out}`} (expected 200)`);
}

// -- G3: Ajustes → Plantillas -------------------------------------------------------------------
if (selected(argv, 'G3')) {
  const crm = APPS.crm;
  originMain(crm.repo);
  const files = spawnSync('git', ['-C', crm.repo, 'ls-tree', '-r', '--name-only', 'origin/main', 'src'], { encoding: 'utf8' }).stdout.split('\n');
  const screen = files.find((f) => /src\/.*[Pp]lantillas.*\.tsx$/.test(f));
  const es = onMain(crm.repo, 'src/locales/es.json'); const en = onMain(crm.repo, 'src/locales/en.json');
  const keys = (s) => { try { return Object.keys(JSON.parse(s || '{}')); } catch { return []; } };
  const esKeys = keys(es).filter((k) => k.startsWith('plantillas.')); const enKeys = keys(en).filter((k) => k.startsWith('plantillas.')); // lang-sweep: allow
  check('G3', Boolean(screen) && esKeys.length > 0 && sameSet(esKeys, enKeys), `origin/main of the CRM has ${screen} and ${esKeys.length} plantillas.* keys in both locales`, `screen ${screen || 'missing'}; plantillas.* keys es ${esKeys.length} / en ${enKeys.length}`); // lang-sweep: allow
  const d = await deployedEquals(crm);
  check('G3', d.ok, `deployed CRM serves origin/main (${d.why})`, `deployed CRM ≠ origin/main (${d.why})`);
}

// -- G4 / G5: one send per channel reached entregado --------------------------------------------------
async function deliveredRow(id, canal, ids) {
  const row = await latestEnvio(canal, ids);
  if (!row) { fail(id, `no envios row with canal = ${canal} on a test lead (${ids.length} lead(s) whose phone is an active contact)`); return null; }
  const ok = DELIVERED.has(row.estado) && Boolean(row.entregado_en) && Boolean(row.mensaje_id);
  check(id, ok, `envios ${row.id} (${canal}) on lead ${row.lead} is ${row.estado}, entregado_en ${row.entregado_en} (${row.created})`, `envios ${row.id} (${canal}) on lead ${row.lead}: estado ${row.estado || 'empty'}, entregado_en ${row.entregado_en || 'empty'}, mensaje_id ${row.mensaje_id ? 'set' : 'empty'}${row.error_codigo ? `, error ${row.error_codigo}` : ''} (${row.created})`);
  if (!row.actividad) fail(id, `envios ${row.id} has no actividad linked`);
  else {
    try {
      const act = await pb.getOne('actividades', row.actividad);
      check(id, act.lead === row.lead && act.direccion === 'saliente', `its activity ${act.id} is outbound ${act.tipo} on the same lead, estado_envio ${act.estado_envio}`, `activity ${act.id}: lead ${act.lead} vs ${row.lead}, direccion ${act.direccion}`);
    } catch (e) { fail(id, `envios names activity ${row.actividad} but PocketBase says: ${e.message}`); }
  }
  return ok ? row : null;
}
if (pb && (selected(argv, 'G4') || selected(argv, 'G5') || selected(argv, 'G6'))) {
  let ids = [];
  try { ids = await testLeadIds(); } catch (e) { ids = []; fail('G4', `leads not readable: ${e.message}`); }
  if (selected(argv, 'G4')) {
    const row = await deliveredRow('G4', 'whatsapp', ids);
    if (row) {
      const sid = String(row.mensaje_id);
      const tw = /^[SM]M[0-9a-f]{32}$/.test(sid) ? withWhatsappEnv(snippet(`
        const a = 'Basic ' + Buffer.from(process.env.TWILIO_ACCOUNT_SID + ':' + process.env.TWILIO_AUTH_TOKEN).toString('base64');
        const r = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + process.env.TWILIO_ACCOUNT_SID + '/Messages/${sid}.json', { headers: { Authorization: a }, signal: AbortSignal.timeout(20000) });
        const j = await r.json().catch(() => ({}));
        console.log(r.status + ' ' + (j.status || j.message || ''));
      `.replace(/^\s+/gm, ''))) : { ok: false, out: 'mensaje_id is not a Twilio message SID' };
      const status = tw.ok ? tw.out.split(' ')[1] : '';
      check('G4', tw.ok && ['delivered', 'read'].includes(status), `Twilio reports ${status} for that SID`, `Twilio: ${tw.ok ? tw.out : tw.out}`);
      const ev = one(`select count(*) from events where actor='twilio' and event_type='whatsapp.status_received' and payload->>'mensaje_id'='${sid.replace(/'/g, '')}'`);
      check('G4', Number(ev) >= 1, `${ev} whatsapp.status_received event(s) for that SID`, `no whatsapp.status_received event for that SID (the callback never reached /twilio-status)`);
    }
  }
  if (selected(argv, 'G5')) {
    const row = await deliveredRow('G5', 'email', ids);
    if (row) {
      const mid = String(row.mensaje_id).replace(/'/g, '');
      const ev = one(`select count(*) from events where actor='brevo' and event_type='email.event_received' and payload->>'event'='delivered' and payload->>'message_id'='${mid}'`);
      check('G5', Number(ev) >= 1, `Brevo's delivered webhook (${ev} event(s)) names that message id`, `no email.event_received delivered event for that message id`);
    }
  }
  // -- G6: BAJA flips consent -------------------------------------------------------------------
  if (selected(argv, 'G6')) {
    const ev = sql(`select coalesce(payload->>'lead_id',''), coalesce(payload->>'via',''), created_at from events where event_type='lead.consent_revoked' and actor in ('whatsapp','chassis') order by id desc limit 1`)[0];
    if (!ev) fail('G6', 'no lead.consent_revoked event (a BAJA/STOP from a test lead)');
    else if (!ids.includes(ev[0])) fail('G6', `the latest lead.consent_revoked names lead ${ev[0]}, which is not a test lead (${ev[2]})`);
    else {
      try {
        const lead = await pb.getOne('leads', ev[0]);
        check('G6', lead.consentimiento === false && Boolean(lead.consentimiento_en) && Boolean(String(lead.consentimiento_texto || '').trim()), `lead ${ev[0]} revoked consent via ${ev[1]}: consentimiento false, recorded ${lead.consentimiento_en} (${ev[2]})`, `lead ${ev[0]}: consentimiento ${lead.consentimiento}, consentimiento_en ${lead.consentimiento_en || 'empty'}, text ${lead.consentimiento_texto ? 'set' : 'empty'}`);
      } catch (e) { fail('G6', `event names lead ${ev[0]} but PocketBase says: ${e.message}`); }
    }
  }
}

// -- G7: the E4 templates at Twilio Content ----------------------------------------------------------
if (pb && selected(argv, 'G7')) {
  let rows = [];
  try { rows = await pb.list('plantillas', `canal = "whatsapp" && (${E4_CLAVES.map((c) => `clave = "${c}"`).join(' || ')})`, 50); } catch (e) { fail('G7', `plantillas not readable: ${e.message}`); } // lang-sweep: allow
  for (const clave of E4_CLAVES) {
    const row = rows.find((r) => r.clave === clave); // lang-sweep: allow
    if (!row) { fail('G7', `${clave}: no WhatsApp plantillas row`); continue; } // lang-sweep: allow
    if (!/^HX[0-9a-f]{32}$/.test(String(row.content_sid || ''))) { fail('G7', `${clave}: not submitted to Twilio Content (content_sid ${row.content_sid ? 'malformed' : 'empty'}, content_estado ${row.content_estado || 'empty'})`); continue; }
    const tw = withWhatsappEnv(snippet(`
      const a = 'Basic ' + Buffer.from(process.env.TWILIO_ACCOUNT_SID + ':' + process.env.TWILIO_AUTH_TOKEN).toString('base64');
      const r = await fetch('https://content.twilio.com/v1/Content/${row.content_sid}/ApprovalRequests', { headers: { Authorization: a }, signal: AbortSignal.timeout(20000) });
      const j = await r.json().catch(() => ({}));
      console.log(r.status + ' ' + (j.whatsapp?.status || j.message || 'unknown'));
    `.replace(/^\s+/gm, '')));
    const live = tw.ok ? tw.out.split(' ').slice(1).join(' ') : '';
    if (!tw.ok) { fail('G7', `${clave}: Twilio not reachable (${tw.out})`); continue; }
    if (live !== row.content_estado) { fail('G7', `${clave}: the row says ${row.content_estado || 'empty'}, Twilio says ${live} (not read back)`); continue; }
    if (live === 'approved') pass('G7', `${clave}: approved at Twilio Content (${row.content_sid}), row in sync`);
    else if (['received', 'pending'].includes(live)) note('G7', `${clave}: pending approval at Twilio (${live}, ${row.content_sid}); row in sync — Meta's calendar, not the factory's`);
    else fail('G7', `${clave}: Twilio says ${live}${row.content_motivo ? ` — ${String(row.content_motivo).slice(0, 120)}` : ''}`);
  }
}

// -- G8: the bot's confirmation goes through the chassis ------------------------------------------------
if (selected(argv, 'G8')) {
  originMain(ROOT);
  const tools = onMain(ROOT, 'whatsapp/src/tools.js') || '';
  const viaChassis = /send-whatsapp/.test(tools) && /visita\.confirmacion/.test(tools);
  check('G8', viaChassis, 'origin/main whatsapp/src/tools.js confirms a visit through /send-whatsapp with the visita.confirmacion template', 'whatsapp/src/tools.js on origin/main does not post the confirmation to /send-whatsapp');
  const ev = sql(`select coalesce(payload->>'via',''), coalesce(payload->>'lead_id',''), created_at from events where actor='chassis' and event_type='whatsapp.sent' and payload->>'plantilla'='visita.confirmacion' order by id desc limit 1`)[0];
  if (ev) pass('G8', `latest visita.confirmacion left through the chassis via ${ev[0]} for lead ${ev[1]} (${ev[2]})`);
  else note('G8', 'no whatsapp.sent event for visita.confirmacion yet (the template is not approved or no visit was confirmed since)');
}

// -- G9 / G10: delivery 2 ---------------------------------------------------------------------------------
if (pb && selected(argv, 'G9')) {
  originMain(APPS.landing.repo);
  const job = onMain(APPS.landing.repo, 'jobs/campanas.mjs');
  // null means NOT READ; [] would mean read and empty. The two must never be
  // confused — reporting a network blip as "no campaign exists" is the same
  // lie G10 was already hardened against.
  let rows = null;
  try { rows = await pb.listAll('campanas', '', 200); } catch (e) { fail('G9', `campanas not readable: ${e.message}`); }
  if (rows) {
    if (!job && rows.length === 0) note('G9', 'delivery 2 not started: no jobs/campanas.mjs on origin/main and no campanas row');
    else {
      // Every id that reaches a SQL string or a filter is a record id first.
      const { check: completed, bad } = campaignsToCheck(rows);
      for (const c of bad) fail('G9', `campanas row with id ${JSON.stringify(c.id)} is not a record id — refusing to query with it`);
      const done = completed.filter((c) => c.informe && Object.keys(c.informe).length);
      const ev = done.length ? one(`select count(*) from events where event_type='campana.completada' and payload->>'campana_id' in (${done.map((c) => `'${c.id}'`).join(',')})`) : '0';
      check('G9', Boolean(job) && done.length >= 1 && Number(ev) >= 1, `${done.length} campaign(s) completada with a report and ${ev} campana.completada event(s); jobs/campanas.mjs on origin/main`, `jobs/campanas.mjs ${job ? 'present' : 'missing'}; ${rows.length} campanas row(s), ${done.length} completada with a report, ${ev} report event(s)`);

      // G9b — the report must agree with the ledger it describes.
      //
      // The assertion above only asks that a report EXISTS. That is what let a
      // campaign count a lead it never messaged: the chassis writes the
      // `envios` row before it calls Twilio, so a refused send still leaves a
      // row naming the lead and the campaign. Here the gate recomputes the
      // number from the ledger and refuses to take the report's word for it.
      //
      // Every completada row, not only the ones with an informe: a finished
      // campaign that reports nothing is exactly what the verdict fails by name.
      // The ledger is read whole (listAll pages and throws on truncation), and
      // the completion time comes from the campana.completada event so a
      // Twilio failure that arrived after the report is not called a lie.
      for (const c of completed) {
        let envios = null;
        try { envios = await pb.listAll('envios', enviosFilter(c.id, pbQuote), 500); } catch (e) { fail('G9', `envios of campaign ${c.id} not readable in full: ${e.message}`); }
        if (!envios) continue;
        const completedAt = Number(one(`select coalesce(round(extract(epoch from max(created_at)) * 1000)::bigint::text, '') from events where event_type='campana.completada' and payload->>'campana_id'='${c.id}'`)) || undefined;
        const { level, message, notes } = accountingVerdict(c, envios, { completedAt });
        ({ pass, fail, note })[level]('G9', mask(message));
        for (const n of notes) note('G9', mask(n));
      }
    }
  }
}
// The CU-15 verdict is a pure function in ./cu15.mjs: it takes the row, the
// number of campana.* events naming it and the number of envios rows that name
// it as their campana, and returns one of pass/fail/note. Keeping it out of
// this file is what makes every branch testable — including the ones nobody
// may create on production PocketBase to see them.
if (pb && selected(argv, 'G10')) {
  const total = one("select count(*) from events where event_type like 'campana.%'");
  let rows = null;   // null means NOT READ; [] would mean read and empty, and the two must never be confused
  try { rows = await pb.list('campanas', '', 200); } catch (e) { fail('G10', `campanas not readable: ${e.message}`); }
  // A gate may say "I could not read this". It may never go on to say
  // something about what it did not read: the old shape fell through to
  // rows = [] and reported a network blip, in words, as "the campaign was
  // never created".
  if (rows) {
    // Information, not an assertion: the rehearsal campaign's trail stays
    // visible without being counted as evidence about CU-15.
    note('G10', `${total} campana.* event(s) in total across every campaign (${rows.length} campanas row(s)) — this line asserts nothing about CU-15`);
    const { row: cu15, matches } = findCu15(rows);
    if (matches.length > 1) fail('G10', `${matches.length} campanas rows match the CU-15 marker (${matches.map((c) => c.id).join(', ')}) — the identifier is only as good as its uniqueness, so the gate refuses to pick one`);
    else if (!cu15) note('G10', 'delivery 2 not started: no campanas row whose nombre contains CU-15 (the consent campaign does not exist yet)');
    else {
      const id = String(cu15.id).replace(/'/g, '');
      const ev = Number(one(`select count(*) from events where event_type like 'campana.%' and payload->>'campana_id'='${id}'`));
      let envios = null;
      try { envios = await pb.list('envios', `campana = "${id}"`, 200); } catch (e) { fail('G10', `envios of CU-15 (${id}) not readable: ${e.message}`); }
      if (envios) {
        const { level, message } = cu15Verdict(cu15, { events: ev, sent: envios.length });
        ({ pass, fail, note })[level]('G10', message);
      }
    }
  }
}

// -- G11: deployed = merged -----------------------------------------------------------------------------
if (selected(argv, 'G11')) {
  for (const [name, app] of Object.entries(APPS)) {
    const d = await deployedEquals(app);
    check('G11', d.ok, `${name} serves origin/main (${d.why})`, `${name} ≠ origin/main (${d.why})`);
  }
  const h = await fetchStatus(`${CHASSIS}/health`);
  check('G11', h.status === 200, 'chassis /health → 200', `chassis /health → ${h.status || h.text}`);
}

pass('G0', mask('gates ran against origin/main of inmobiliaria, inmobiliaria-crm and the platform, the live PocketBase, the chassis, Twilio and the platform events table'));
summary('E5');
