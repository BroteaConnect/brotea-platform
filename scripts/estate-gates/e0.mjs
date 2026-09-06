#!/usr/bin/env node
// e0.mjs — the runnable E0 gate of the estate agency build-out.
//
// Plan: docs/estate-buildout.md — E0 ("baseline and the first real write").
// G1–G6 are the baseline the plan stands on; G7–G9 are T15's open F1: a
// note, a logged contact and a stage change written from the manager's phone,
// each proved twice — the `events` row the agent left and the PocketBase row
// it claims to have written.
//
// Gate catalog:
//   G1  both apps answer 200 and /version.json equals origin/main
//   G2  PocketBase answers with the five baseline collections
//   G3  brotea-whatsapp is active
//   G4  the Twilio sender is ONLINE with its webhook on wa.brotea.dev
//   G5  at least one whatsapp.replied event exists
//   G6  https://wa.brotea.dev/healthz answers 200 through the proxy
//   G7  lead.note_added (via whatsapp) with its actividades row
//   G8  lead.contact_logged with its row and ultimo_contacto moved
//   G9  lead.stage_changed with leads.etapa equal to the event's `to`
//
// Usage: node scripts/estate-gates/e0.mjs [--only 1,2,5]
// Output: one PASS/FAIL line per assertion, then a summary; exit 0 only if
// every selected assertion passed. Nothing from any credentials file is
// printed; phone numbers are masked.
import { spawnSync } from 'node:child_process';
import {
  APPS, check, deployedEquals, fail, fetchStatus, mask, one, pass, pocketbase, selected, sql, summary, withWhatsappEnv,
} from './lib.mjs';

const argv = process.argv.slice(2);
const BASELINE = ['leads', 'propiedades', 'propietarios', 'actividades', 'settings'];

// G1
if (selected(argv, 'G1')) {
  for (const [name, app] of Object.entries(APPS)) {
    const { status } = await fetchStatus(app.url + '/');
    const v = await deployedEquals(app);
    check('G1', status === 200 && v.ok, `${name} 200, ${v.why}`, `${name} → ${status}; ${v.why}`);
  }
}

// G2
let pb = null;
if (selected(argv, 'G2')) {
  try {
    pb = await pocketbase();
    const names = (await pb.collections()).map((c) => c.name);
    const missing = BASELINE.filter((n) => !names.includes(n));
    check('G2', missing.length === 0, `PocketBase answers with ${BASELINE.join(', ')}`, `missing collections: ${missing.join(', ')}`);
  } catch (e) {
    fail('G2', e.message);
  }
}

// G3
if (selected(argv, 'G3')) {
  const r = spawnSync('systemctl', ['is-active', 'brotea-whatsapp'], { encoding: 'utf8' });
  check('G3', r.stdout.trim() === 'active', 'brotea-whatsapp is active', `brotea-whatsapp is ${r.stdout.trim() || 'unknown'}`);
}

// G4
if (selected(argv, 'G4')) {
  const r = withWhatsappEnv(`
    const auth = 'Basic ' + Buffer.from(process.env.TWILIO_ACCOUNT_SID + ':' + process.env.TWILIO_AUTH_TOKEN).toString('base64');
    const from = process.env.TWILIO_WHATSAPP_FROM;
    fetch('https://messaging.twilio.com/v2/Channels/Senders?Channel=whatsapp&PageSize=20', { headers: { Authorization: auth } })
      .then((x) => x.json())
      .then((j) => { const s = (j.senders || []).find((x) => x.sender_id === from); console.log(s ? s.status + ' ' + (s.webhook?.callback_url || '-') : 'sender not found'); });
  `);
  const ok = r.ok && /^ONLINE\b/.test(r.out) && r.out.includes('https://wa.brotea.dev/whatsapp/twilio');
  check('G4', ok, `sender ${r.out}`, `sender: ${r.ok ? r.out : 'env not readable (' + r.out + ')'}`);
}

// G5
if (selected(argv, 'G5')) {
  const n = Number(one("select count(*) from events where actor='whatsapp' and event_type='whatsapp.replied'"));
  check('G5', n >= 1, `${n} whatsapp.replied event(s)`, 'no whatsapp.replied event yet');
}

// G6
if (selected(argv, 'G6')) {
  const { status, text } = await fetchStatus('https://wa.brotea.dev/healthz');
  check('G6', status === 200 && text.trim() === 'ok', 'wa.brotea.dev/healthz → 200 ok', `healthz → ${status} ${text.slice(0, 40)}`);
}

// G7–G9 need PocketBase; reuse the client from G2 or open one.
// A PocketBase that does not answer fails every gate that needs it, one line
// each: the first E0 verification printed one FAIL for G7 and then said nothing
// about G8 and G9, and a gate that is skipped in silence is a gate that reads
// as passed to anyone counting the lines.
const PB_GATES = ['G7', 'G8', 'G9'].filter((g) => selected(argv, g));
if (PB_GATES.length && !pb) {
  try { pb = await pocketbase(); } catch (e) { for (const g of PB_GATES) fail(g, `not verifiable: ${e.message}`); }
}

const latest = (type) => sql(`select payload->>'lead_id', payload->>'activity_id', payload->>'to', created_at
  from events where actor='whatsapp' and event_type='${type}' and payload->>'via'='whatsapp' order by id desc limit 1`)[0];

// G7
if (pb && selected(argv, 'G7')) {
  const ev = latest('lead.note_added');
  if (!ev) fail('G7', 'no lead.note_added event via whatsapp');
  else {
    try {
      const act = await pb.getOne('actividades', ev[1]);
      check('G7', act.tipo === 'nota' && act.lead === ev[0], `note ${ev[1]} on lead ${ev[0]} (${ev[3]})`, `activity ${ev[1]} is ${act.tipo} on ${act.lead}, event says nota on ${ev[0]}`);
    } catch (e) { fail('G7', `event names activity ${ev[1]} but PocketBase says: ${e.message}`); }
  }
}

// G8
if (pb && selected(argv, 'G8')) {
  const ev = latest('lead.contact_logged');
  if (!ev) fail('G8', 'no lead.contact_logged event via whatsapp');
  else {
    try {
      const act = await pb.getOne('actividades', ev[1]);
      const lead = await pb.getOne('leads', ev[0]);
      const moved = lead.ultimo_contacto && new Date(String(lead.ultimo_contacto).replace(' ', 'T')) >= new Date(new Date(ev[3]).getTime() - 120_000);
      check('G8', act.lead === ev[0] && act.direccion === 'saliente' && moved,
        `contact ${act.tipo} logged on lead ${ev[0]}, ultimo_contacto moved`,
        `activity ${ev[1]}: lead ${act.lead}, direccion ${act.direccion}, ultimo_contacto ${lead.ultimo_contacto || 'empty'}`);
    } catch (e) { fail('G8', `event names activity ${ev[1]} but PocketBase says: ${e.message}`); }
  }
}

// G9
if (pb && selected(argv, 'G9')) {
  const ev = latest('lead.stage_changed');
  if (!ev) fail('G9', 'no lead.stage_changed event via whatsapp');
  else {
    try {
      const lead = await pb.getOne('leads', ev[0]);
      check('G9', lead.etapa === ev[2], `lead ${ev[0]} is in ${lead.etapa} as the event says`, `lead ${ev[0]} is in ${lead.etapa}, event says ${ev[2]} (a later change is fine only if a later event explains it)`);
    } catch (e) { fail('G9', `event names lead ${ev[0]} but PocketBase says: ${e.message}`); }
  }
}

pass('G0', mask(`gates ran against ${APPS.landing.url}, ${APPS.crm.url}, ${pb ? pb.url : 'no PocketBase'}`));
summary('E0');
