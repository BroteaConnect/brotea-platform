#!/usr/bin/env node
// e4.mjs — the runnable E4 gate of the estate agency build-out.
//
// Plan: docs/estate-buildout.md — E4 ("wave 1 of Cartera Viva"). Every
// automation is proved by a real row or a real message event, never by the
// code that claims to produce it: the `events` row the service left and the
// PocketBase row it says it wrote, read side by side, as E0 does. Jobs are
// judged by running them from origin/main in --dry-run against the live data.
//
// Gate catalog (the skill's five assertions, each with the rows that prove it):
//   G1  visits as data: the live `visitas` collection carries the model; the
//       latest visita.created event via whatsapp resolves to a visitas row on
//       the same lead with `cuando` set; the latest visita.confirmacion event
//       resolves to an outbound actividades row on that lead; the 09:00 agenda
//       job, dry-run from origin/main, reports today's visits by count
//   G2  the matcher job, dry-run from origin/main against the live data,
//       reports ≥ 1 candidate for a published property
//   G3  an inbound from the test number created a lead: the latest lead.created
//       event via whatsapp resolves to a leads row with origen = whatsapp, and a
//       consent request was logged for it
//   G4  an audio inbound produced a text turn: the latest whatsapp.transcribed
//       event carries a non-empty transcript and a whatsapp.replied event
//       follows it for the same contact — or "not runnable" by name while
//       GROQ_API_KEY is missing from the service env
//   G5  one WhatsApp contact per agent (≥ 1 active `agent` contact for the
//       project) and `asignado` set on the latest lead the web form created
//       since the phase opened, resolving to a users row
//
// Contracts the gate reads (an implementation that prints something else fails):
//   agenda dry-run log line   `agenda: <n> visit(s) today`
//   matcher dry-run log line  `matcher: <n> candidate(s) for <propiedad id>`
//   events (actor whatsapp, payload.via = whatsapp): visita.created
//     {visit_id, lead_id}; visita.confirmacion {visit_id, lead_id, activity_id};
//     lead.created {lead_id, origen}; lead.consent_requested {lead_id};
//     whatsapp.transcribed {contact_id, chars}
//
// Usage: node scripts/estate-gates/e4.mjs [--only 1,2,5]
// Output: one PASS/FAIL line per assertion, then a summary; exit 0 only if
// every selected assertion passed. Nothing from any credentials file is
// printed; phone numbers and lead names never reach the report.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { APPS, FACTORY, ROOT, check, fail, mask, one, originMain, pass, pocketbase, selected, sql, summary, withWhatsappEnv } from './lib.mjs';

const argv = process.argv.slice(2);
const SITE = APPS.landing;
const VISIT_FIELDS = ['lead', 'propiedad', 'agente', 'cuando', 'resultado'];

const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 300_000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};
/** The latest event of a type left by the WhatsApp service, with the payload keys the gate reads. */
const latest = (type, keys) => sql(`select ${keys.map((k) => `coalesce(payload->>'${k}', '')`).join(', ')}, created_at, id
  from events where actor='whatsapp' and event_type='${type}' and payload->>'via'='whatsapp' order by id desc limit 1`)[0];
/** Runs one job from origin/main of the landing repo in --dry-run and returns the run-jobs output. */
let lastDryRun = 0;
function dryRun(job) {
  const wait = Math.max(0, lastDryRun + 8_000 - Date.now());
  if (wait) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
  lastDryRun = Date.now();
  originMain(SITE.repo);
  mkdirSync(join(FACTORY, 'tmp'), { recursive: true });
  const tmp = mkdtempSync(join(FACTORY, 'tmp', 'estate-e4-'));
  rmSync(tmp, { recursive: true, force: true });
  sh('git', ['-C', SITE.repo, 'worktree', 'add', '--detach', '-q', tmp, 'origin/main']);
  try {
    if (existsSync(join(SITE.repo, 'node_modules')) && !existsSync(join(tmp, 'node_modules'))) symlinkSync(join(SITE.repo, 'node_modules'), join(tmp, 'node_modules'));
    if (!existsSync(join(tmp, 'jobs', `${job}.mjs`))) return { ok: false, out: `origin/main has no jobs/${job}.mjs` };
    // run-jobs also runs every job that is DUE, not only the forced one, and each
    // job authenticates as superuser: two dry-runs in a row once tripped
    // PocketBase's auth rate limit on the matcher while the agenda was fine.
    // The gate therefore judges the forced job by its own ✓ line, never by the
    // runner's exit code, and spaces the runs out.
    const r = sh('node', [join(ROOT, 'scripts', 'run-jobs.mjs'), '--slug', 'inmobiliaria', '--jobs-dir', join(tmp, 'jobs'), '--dry-run', `--force=${job}`], { cwd: FACTORY });
    return { ok: new RegExp(`✓ inmobiliaria/${job}\\b`).test(r.out), out: r.out };
  } finally {
    sh('git', ['-C', SITE.repo, 'worktree', 'remove', '--force', tmp]);
    rmSync(tmp, { recursive: true, force: true });
    sh('git', ['-C', SITE.repo, 'worktree', 'prune']);
  }
}
/** Only the job's own log lines, never the message body (it carries lead names). */
const jobLines = (out, job) => out.split('\n').filter((l) => l.includes(`inmobiliaria/${job}:`) || /^\[jobs\] (✓|✗|error)/.test(l)).map((l) => l.replace(/^\[jobs\]\s*/, '').trim());

// Every PocketBase-backed gate fails on its own line when the instance does not answer.
const PB_GATES = ['G1', 'G3', 'G5'].filter((g) => selected(argv, g));
let pb = null;
if (PB_GATES.length) {
  try { pb = await pocketbase(); } catch (e) { for (const g of PB_GATES) fail(g, `not verifiable: ${e.message}`); }
}

// -- G1: visits as data ------------------------------------------------------------------
if (pb && selected(argv, 'G1')) {
  const cols = await pb.collections();
  const visitas = cols.find((c) => c.name === 'visitas');
  const missing = visitas ? VISIT_FIELDS.filter((f) => !(visitas.fields || visitas.schema || []).some((x) => x.name === f)) : VISIT_FIELDS;
  check('G1', visitas && missing.length === 0, `live visitas collection carries ${VISIT_FIELDS.join(', ')}`, visitas ? `live visitas lacks ${missing.join(', ')}` : 'no visitas collection on the live instance');

  const ev = latest('visita.created', ['visit_id', 'lead_id']);
  if (!ev) fail('G1', 'no visita.created event via whatsapp (a visit created from the bot)');
  else {
    try {
      const v = await pb.getOne('visitas', ev[0]);
      const when = v.cuando || '';
      check('G1', v.lead === ev[1] && Boolean(when), `visit ${ev[0]} created from the bot for ${ev[1]}, scheduled for ${when} (${ev[2]})`, `visit ${ev[0]}: its record names ${v.lead}, the event ${ev[1]}; date ${when || 'empty'}`);
    } catch (e) { fail('G1', `event names visit ${ev[0]} but PocketBase says: ${e.message}`); }
  }

  const conf = sql(`select coalesce(payload->>'visit_id',''), coalesce(payload->>'lead_id',''), coalesce(payload->>'activity_id',''), created_at
    from events where event_type='visita.confirmacion' order by id desc limit 1`)[0];
  if (!conf) fail('G1', 'no visita.confirmacion event (the confirmation never went out)');
  else {
    try {
      const act = await pb.getOne('actividades', conf[2]);
      check('G1', act.lead === conf[1] && act.direccion === 'saliente', `visita.confirmacion for visit ${conf[0]} logged as outbound ${act.tipo} on lead ${conf[1]} (${conf[3]})`, `activity ${conf[2]}: lead ${act.lead} vs ${conf[1]}, direccion ${act.direccion}`);
    } catch (e) { fail('G1', `visita.confirmacion names activity ${conf[2]} but PocketBase says: ${e.message}`); }
  }

  const a = dryRun('agenda');
  const m = a.out.match(/agenda: (\d+) visit/);
  check('G1', a.ok && m, `agenda dry-run from origin/main reports ${m ? m[1] : '?'} visit(s) today`, `agenda dry-run: ${a.ok ? `no "agenda: <n> visit(s) today" line (${jobLines(a.out, 'agenda').join(' | ') || 'no log lines'})` : a.out.split('\n').slice(-2).join(' | ')}`);
}

// -- G2: the matcher ----------------------------------------------------------------------
if (selected(argv, 'G2')) {
  const r = dryRun('matcher');
  const counts = [...r.out.matchAll(/matcher: (\d+) candidate\(?s?\)? for (\S+)/g)].map((x) => [Number(x[1]), x[2]]);
  const best = counts.sort((x, y) => y[0] - x[0])[0];
  check('G2', r.ok && best && best[0] >= 1, `matcher dry-run from origin/main: ${best ? `${best[0]} candidate(s) for property ${best[1]}` : ''} (${counts.length} propert${counts.length === 1 ? 'y' : 'ies'} scored)`, `matcher dry-run: ${r.ok ? (counts.length ? 'no property reached 1 candidate' : `no "matcher: <n> candidate(s) for <id>" line (${jobLines(r.out, 'matcher').join(' | ') || 'no log lines'})`) : r.out.split('\n').slice(-2).join(' | ')}`);
}

// -- G3: an unknown sender became a lead ---------------------------------------------------
if (pb && selected(argv, 'G3')) {
  const ev = latest('lead.created', ['lead_id', 'origen']);
  if (!ev) fail('G3', 'no lead.created event via whatsapp (an inbound from an unknown number)');
  else {
    try {
      const lead = await pb.getOne('leads', ev[0]);
      const consent = one(`select count(*) from events where actor='whatsapp' and event_type='lead.consent_requested' and payload->>'lead_id'='${ev[0]}'`);
      check('G3', lead.origen === 'whatsapp' && Number(consent) >= 1, `lead ${ev[0]} created from WhatsApp with origen = whatsapp and ${consent} consent request(s) (${ev[2]})`, `lead ${ev[0]}: origen ${lead.origen || 'empty'}, consent requests ${consent}`);
    } catch (e) { fail('G3', `event names lead ${ev[0]} but PocketBase says: ${e.message}`); }
  }
}

// -- G4: an audio inbound became a text turn ------------------------------------------------
// Transcription runs through Groq behind GROQ_API_KEY in the service env
// (coordinator decision, 2026-09-23). Without the key the service answers
// that voice notes are not available yet, and this gate says so by name — a
// NOTE, not a PASS: the plan allows "not runnable" only when it is named.
if (selected(argv, 'G4')) {
  const key = withWhatsappEnv("console.log(process.env.GROQ_API_KEY ? 'present' : 'missing')");
  if (!key.ok) fail('G4', `not verifiable: the service env is not readable (${key.out})`);
  else if (key.out !== 'present') console.log('NOTE  [G4] an audio inbound produced a text turn: not runnable — GROQ_API_KEY missing in the service env (recorded by name; a person adds the key and restarts brotea-whatsapp)');
  else {
  const ev = sql(`select coalesce(payload->>'contact_id',''), coalesce(payload->>'chars','0'), created_at, id
    from events where actor='whatsapp' and event_type='whatsapp.transcribed' order by id desc limit 1`)[0];
  if (!ev) fail('G4', 'no whatsapp.transcribed event (an audio inbound)');
  else {
    const replied = one(`select count(*) from events where actor='whatsapp' and event_type='whatsapp.replied' and payload->>'contact_id'='${ev[0]}' and id > ${ev[3]}`);
    check('G4', Number(ev[1]) > 0 && Number(replied) >= 1, `audio transcribed to ${ev[1]} chars and answered (${ev[2]})`, `transcribed ${ev[1]} chars, ${replied} reply after it for the same contact`);
  }
  }
}

// -- G5: an agent per contact, an owner per lead ----------------------------------------------
if (pb && selected(argv, 'G5')) {
  const agents = one("select count(*) from whatsapp_contacts where project_id=14 and role='agent' and is_active");
  check('G5', Number(agents) >= 1, `${agents} active agent contact(s) on WhatsApp`, `no active whatsapp_contacts row with role = agent for project 14`);

  const since = one("select created_at from events where event_type='estate.phase_opened' and payload->>'phase'='E4' order by id limit 1");
  const filter = since ? `origen = "web" && created >= "${new Date(since).toISOString().replace('T', ' ').slice(0, 19)}"` : 'origen = "web"';
  try {
    const leads = await pb.list('leads', filter, 200);
    const lead = leads.sort((x, y) => String(y.created).localeCompare(String(x.created)))[0];
    if (!lead) fail('G5', `no lead with origen = web ${since ? `since the phase opened (${since})` : 'at all'}`);
    else if (!lead.asignado) fail('G5', `latest web lead ${lead.id} (${lead.created}) has no asignado`);
    else {
      try {
        await pb.getOne('users', lead.asignado);
        pass('G5', `latest web lead ${lead.id} (${lead.created}) is assigned to user ${lead.asignado}`);
      } catch (e) { fail('G5', `lead ${lead.id} names user ${lead.asignado} but PocketBase says: ${e.message}`); }
    }
  } catch (e) { fail('G5', `leads not readable: ${e.message}`); }
}

pass('G0', mask(`gates ran against origin/main of inmobiliaria (jobs in dry-run), the live PocketBase and the platform events table`));
summary('E4');
