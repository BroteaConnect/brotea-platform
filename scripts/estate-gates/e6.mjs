#!/usr/bin/env node
// e6.mjs — the runnable E6 gate of the estate agency build-out.
//
// Plan: docs/estate-buildout.md — E6 ("waves 2 and 3"). The plan's own test is
// "each has produced at least one real row or message", so every assertion
// reads what an automation LEFT (an events row, the PocketBase row it names, a
// page the deployed site serves), never the code that claims to produce it.
// Jobs are also rehearsed from origin/main of the landing repo in --dry-run, as
// E4 does, so a job that exists but cannot run fails before its first real run.
//
// E6 was opened on 2026-09-23 with E5 still open (20/22). Parts of it depend
// on what E5 is waiting for: Meta's approval of the Content templates (every
// proactive WhatsApp outside the 24-hour window), the jobs' chassis secret
// (incident 2371) and decision 3 (no campaign to real leads before CU-15 and
// the owner's yes). Those assertions FAIL with the blocker named, so the phase
// cannot close in silence while they wait.
//
// Gate catalog:
//   G1  "nobody answered in two hours": the `unanswered` job dry-runs from
//       origin/main and says how many leads are waiting; the latest
//       lead.unanswered_alert event names an inbound actividades row on its
//       lead, the alert came ≥ 120 minutes after that inbound, and no outbound
//       row on that lead sits between the inbound and the alert (a refused
//       send, estado_envio = error, reached nobody and is not a reply)
//   G2  the poster: /propiedad/<id>/cartel of a published property answers 200
//       on the deployed site with an inline SVG QR and, in text, the URL the QR
//       encodes (the property page with origen=cartel); /en/… renders English
//       chrome; and a live leads row with origen = cartel exists, naming a
//       property that exists
//   G3  the Friday business summary: the `weekly-summary` job dry-runs from
//       origin/main, is scheduled on Fridays (dow [5]) on origin/main, and a
//       real project.weekly_summary event exists for the project
//   G4  feature progress returns to the chat that asked (T15 F3): the latest
//       feature.progress_notified event names a feature that a WhatsApp
//       contact requested (a feature.proposed event via whatsapp with the same
//       feature_id and contact_id), reached them on whatsapp or telegram (the
//       console's `printed` is a rehearsal and does not count), and the
//       feature row exists
//   G5  weekly reactivation: (a) the `reactivation` job dry-runs from
//       origin/main and a real reactivation.proposed event exists (the list
//       of dormant leads that fit published stock, proposed to the agent);
//       (b) a reactivation.sent event names an envios row — BLOCKED by
//       decision 3 until CU-15 has run and the owner said yes
//   G6  monthly owner report: (a) a real owner_report.drafted event (drafts
//       proposed for the agent's approval); (b) an owner_report.sent event
//       names an envios row with plantilla propietario.informe — BLOCKED on
//       the jobs' chassis secret and Meta's template approval
//   G7  draft writer: a draft.proposed event with both languages and a
//       draft.published event for the same draft — BLOCKED: proposing outside
//       the manager's 24-hour window needs an approved Content template
//
// Contracts the gate reads (an implementation that prints something else fails):
//   unanswered dry-run log line   `unanswered: <n> lead(s) waiting over 2h`
//   weekly-summary dry-run line   `weekly-summary: <n> new lead(s) this week`
//   reactivation dry-run line     `reactivation: <n> dormant lead(s) fit published stock`
//   jobs' events (actor agent, payload.slug = inmobiliaria):
//     lead.unanswered_alert {lead_id, activity_id, waited_min}
//     project.weekly_summary {semana, ...counts}
//     reactivation.proposed {leads, properties}; reactivation.sent {lead_id, envio_id}
//     owner_report.drafted {count}; owner_report.sent {propietario_id, envio_id}
//     draft.proposed {draft_id, langs: ['es','en']}; draft.published {draft_id}
//   feature.progress_notified {feature_id, contact_id, status, channel}
//     channel one of whatsapp | telegram | printed
//   poster page                   GET /propiedad/<id>/cartel and /en/propiedad/<id>/cartel;
//                                 the QR is `<svg data-qr="<absolute URL it encodes>">` whose
//                                 URL contains `/propiedad/<id>?origen=cartel`, drawn with ≥ 20
//                                 modules; the same URL also appears in text under it
//   job names (payload.job)       unanswered, weekly-summary, reactivation, owner-report
//   leads.origen                  'cartel' for a lead that came from a poster
//
// Usage: node scripts/estate-gates/e6.mjs [--only 1,2,4]
// Output: one PASS/FAIL line per assertion, then a summary; exit 0 only if
// every selected assertion passed. Nothing from any credentials file is
// printed; phone numbers and lead names never reach the report.
import { spawnSync } from 'node:child_process';
import { strLit } from '../lib/sql-literal.mjs';
import { APPS, check, dryRunJob, fail, fetchStatus, jobLines, mask, one, originMain, pass, pbQuote, pocketbase, PROJECT_ID, selected, SLUG, sql, summary } from './lib.mjs';

const argv = process.argv.slice(2);
const SITE = APPS.landing;
const UNANSWERED_MIN = 120;

/** The latest job event of a type for the project, with the payload keys asked for. */
const latestJobEvent = (job, type, keys) => sql(`select ${keys.map((k) => `coalesce(payload->>'${k}', '')`).join(', ')}, created_at, id
  from events where actor='agent' and event_type='${type}' and payload->>'slug'='inmobiliaria' and payload->>'job'=${strLit(job)} order by id desc limit 1`)[0];
/** Dry-run a job and judge it by the log line its contract names. */
function rehearse(id, job, re, what) {
  const r = dryRunJob(job, 'estate-e6-');
  const m = r.out.match(new RegExp(`${SLUG}/${job}: ${re.source}`));
  check(id, r.ok && m, `${job} dry-run from origin/main: ${m ? m[0] : ''}`,
    `${job} dry-run: ${mask(r.ok ? `no "${what}" line (${jobLines(r.out, job).join(' | ') || 'no log lines'})` : r.out.split('\n').slice(-2).join(' | '))}`);
}
/** A file's text on origin/main of the landing repo, or null. */
const onMain = (path) => {
  originMain(SITE.repo);
  const r = spawnSync('git', ['-C', SITE.repo, 'show', `origin/main:${path}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
};
const pbTime = (iso) => new Date(iso).toISOString().replace('T', ' ');

const PB_GATES = ['G1', 'G2'].filter((g) => selected(argv, g));
let pb = null;
if (PB_GATES.length) {
  try { pb = await pocketbase(); } catch (e) { for (const g of PB_GATES) fail(g, `not verifiable: ${e.message}`); }
}

// -- G1: nobody answered in two hours ------------------------------------------------------
if (selected(argv, 'G1')) {
  rehearse('G1', 'unanswered', /unanswered: \d+ lead\(s\) waiting over 2h/, 'unanswered: <n> lead(s) waiting over 2h');
  const ev = latestJobEvent('unanswered', 'lead.unanswered_alert', ['lead_id', 'activity_id', 'waited_min']);
  if (!ev) fail('G1', 'no lead.unanswered_alert event (no alert has gone out yet)');
  else if (pb) {
    try {
      const act = await pb.getOne('actividades', ev[1]);
      const inbound = act.lead === ev[0] && act.direccion === 'entrante';
      const waited = (new Date(ev[3]) - new Date(act.created.replace(' ', 'T'))) / 60_000;
      const replies = await pb.list('actividades', `lead = ${pbQuote(ev[0])} && direccion = "saliente" && estado_envio != "error" && created > ${pbQuote(act.created)} && created < ${pbQuote(pbTime(ev[3]))}`, 5);
      check('G1', inbound && waited >= UNANSWERED_MIN && replies.length === 0,
        `alert for lead ${ev[0]} ${Math.round(waited)} min after its inbound ${ev[1]}, no reply in between (${ev[3]})`,
        `alert ${ev[4]}: inbound ${inbound ? 'ok' : `wrong (lead ${act.lead}, direccion ${act.direccion})`}, waited ${Math.round(waited)} min, ${replies.length} outbound row(s) before the alert`);
    } catch (e) { fail('G1', `alert names activity ${ev[1]} but PocketBase says: ${e.message}`); }
  }
}

// -- G2: the poster --------------------------------------------------------------------------
/**
 * The poster's QR: the <svg data-qr="…"> element whose data-qr names the URL it
 * encodes. Any other inline SVG on the page (icons) is not a QR, so the element
 * must carry the attribute and QR-shaped content: at least 20 drawn modules
 * (<rect> elements or move commands inside <path d>).
 */
function posterQr(html) {
  const m = html.match(/<svg\b[^>]*\bdata-qr="([^"]+)"[^>]*>([\s\S]*?)<\/svg>/);
  if (!m) return null;
  const body = m[2];
  const modules = (body.match(/<rect\b/g) || []).length
    + [...body.matchAll(/\bd="([^"]*)"/g)].reduce((n, d) => n + (d[1].match(/[Mm]/g) || []).length, 0);
  return { url: m[1].replaceAll('&amp;', '&').replaceAll('&#63;', '?'), modules };
}
function judgePoster(id, path, target, html, status, extra = true) {
  const qr = status === 200 ? posterQr(html) : null;
  const ok = status === 200 && qr && qr.url.includes(target) && qr.modules >= 20 && html.includes(target) && extra;
  check(id, ok, `${path} answers 200 with a QR (${qr?.modules} modules) encoding ${target}`,
    `${path} → ${status}${status === 200 ? (qr ? `, QR data-qr ${qr.url.includes(target) ? 'names' : 'does not name'} ${target}, ${qr.modules} module(s), URL in text ${html.includes(target) ? 'yes' : 'no'}${extra ? '' : ', <html lang> is not "en"'}` : ', no <svg data-qr> element') : ''}`);
}
if (pb && selected(argv, 'G2')) {
  try {
    const p = (await pb.list('propiedades', 'estado = "publicada"', 1))[0];
    if (!p) fail('G2', 'no published property to print a poster for');
    else {
      const target = `/propiedad/${p.id}?origen=cartel`;
      const es = await fetchStatus(`${SITE.url}/propiedad/${p.id}/cartel`);
      judgePoster('G2', `/propiedad/${p.id}/cartel`, target, es.text, es.status);
      const en = await fetchStatus(`${SITE.url}/en/propiedad/${p.id}/cartel`);
      judgePoster('G2', `/en/propiedad/${p.id}/cartel`, target, en.text, en.status, /<html[^>]*lang="en"/.test(en.text));
    }
  } catch (e) { fail('G2', `published properties not readable: ${e.message}`); }
  try {
    const { item: lead, total } = await pb.newest('leads', 'origen = "cartel"');
    if (!lead) fail('G2', 'no lead with origen = cartel (nobody has come in through a poster yet)');
    else if (!lead.propiedad) fail('G2', `poster lead ${lead.id} names no property`);
    else {
      try {
        await pb.getOne('propiedades', lead.propiedad);
        pass('G2', `lead ${lead.id} came in through a poster for property ${lead.propiedad} (${lead.created}; ${total} poster lead(s))`);
      } catch (e) { fail('G2', `poster lead ${lead.id} names property ${lead.propiedad} but PocketBase says: ${e.message}`); }
    }
  } catch (e) { fail('G2', `leads not readable: ${e.message}`); }
}

// -- G3: the Friday business summary ------------------------------------------------------------
if (selected(argv, 'G3')) {
  rehearse('G3', 'weekly-summary', /weekly-summary: \d+ new lead\(s\) this week/, 'weekly-summary: <n> new lead(s) this week');
  const src = onMain('jobs/weekly-summary.mjs');
  check('G3', src && /dow:\s*\[\s*5\s*\]/.test(src), 'weekly-summary is scheduled on Fridays on origin/main', src ? 'weekly-summary on origin/main is not scheduled with dow: [5]' : 'origin/main has no jobs/weekly-summary.mjs');
  const ev = latestJobEvent('weekly-summary', 'project.weekly_summary', ['semana']);
  check('G3', Boolean(ev), ev ? `project.weekly_summary for week ${ev[0] || '?'} sent (${ev[1]})` : '', 'no project.weekly_summary event (the summary has never gone out)');
}

// -- G4: feature progress returns to the chat that asked -------------------------------------------
if (selected(argv, 'G4')) {
  const ev = sql(`select coalesce(payload->>'feature_id',''), coalesce(payload->>'contact_id',''), coalesce(payload->>'status',''), coalesce(payload->>'channel',''), created_at
    from events where event_type='feature.progress_notified' and payload->>'project_id'='${PROJECT_ID}' and coalesce(payload->>'channel','') <> 'printed' order by id desc limit 1`)[0];
  const rehearsals = one(`select count(*) from events where event_type='feature.progress_notified' and payload->>'project_id'='${PROJECT_ID}' and payload->>'channel'='printed'`);
  if (!ev) fail('G4', `no feature.progress_notified event on whatsapp or telegram (${rehearsals} console rehearsal(s), which do not count)`);
  else {
    const fid = Number(ev[0]);
    const asked = Number.isInteger(fid) && ev[1] !== '' ? one(`select count(*) from events where event_type='feature.proposed' and payload->>'via'='whatsapp' and payload->>'project_id'='${PROJECT_ID}' and payload->>'feature_id'='${fid}' and payload->>'contact_id'='${Number(ev[1])}'`) : '0';
    const row = Number.isInteger(fid) ? sql(`select status from features where id=${fid} and project_id=${PROJECT_ID}`)[0] : null;
    check('G4', Number(asked) >= 1 && row && ['whatsapp', 'telegram'].includes(ev[3]),
      `feature ${fid} (now ${row?.[0]}) told contact ${ev[1]} it is ${ev[2]} on ${ev[3]} (${ev[4]})`,
      `feature.progress_notified for feature ${ev[0]}: requested on WhatsApp by that contact ${asked} time(s), features row ${row ? 'present' : 'missing'}, channel ${ev[3] || 'empty'}`);
  }
}

// -- G5: weekly reactivation --------------------------------------------------------------------------
if (selected(argv, 'G5')) {
  rehearse('G5', 'reactivation', /reactivation: \d+ dormant lead\(s\) fit published stock/, 'reactivation: <n> dormant lead(s) fit published stock');
  const ev = latestJobEvent('reactivation', 'reactivation.proposed', ['leads', 'properties']);
  check('G5', Boolean(ev), ev ? `reactivation proposed to the agent: ${ev[0]} lead(s), ${ev[1]} propert(ies) (${ev[2]})` : '', 'no reactivation.proposed event (the weekly proposal has never gone out)');
  const sent = latestJobEvent('reactivation', 'reactivation.sent', ['lead_id', 'envio_id']);
  check('G5', Boolean(sent), sent ? `reactivation reached lead ${sent[0]} (envio ${sent[1]}, ${sent[2]})` : '',
    'blocked: no reactivation.sent — a message to dormant leads is a campaign, and decision 3 holds it until CU-15 has run and the owner said yes in topic 331');
}

// -- G6: monthly owner report ----------------------------------------------------------------------------
if (selected(argv, 'G6')) {
  const ev = latestJobEvent('owner-report', 'owner_report.drafted', ['count']);
  check('G6', Boolean(ev), ev ? `${ev[0]} owner report draft(s) proposed for the agent's approval (${ev[1]})` : '', 'no owner_report.drafted event (no monthly draft has been proposed)');
  const sent = latestJobEvent('owner-report', 'owner_report.sent', ['propietario_id', 'envio_id']);
  check('G6', Boolean(sent), sent ? `owner report sent to owner ${sent[0]} (envio ${sent[1]}, ${sent[2]})` : '',
    'blocked: no owner_report.sent — the jobs\' chassis secret is refused (incident 2371) and propietario.informe is not approved at Meta');
}

// -- G7: draft writer ------------------------------------------------------------------------------------
if (selected(argv, 'G7')) {
  const ev = sql("select coalesce(payload->>'draft_id',''), coalesce(payload->'langs','[]'::jsonb)::text, created_at from events where event_type='draft.proposed' and payload->>'slug'='inmobiliaria' order by id desc limit 1")[0];
  const published = ev ? one(`select count(*) from events where event_type='draft.published' and payload->>'slug'='inmobiliaria' and payload->>'draft_id'=${strLit(ev[0])}`) : '0';
  check('G7', ev && ev[1].includes('"es"') && ev[1].includes('"en"') && Number(published) >= 1,
    ev ? `draft ${ev[0]} proposed in es+en and published on "sí" (${ev[2]})` : '',
    ev ? `draft ${ev[0]}: langs ${ev[1]}, ${published} publication(s)` : 'blocked: no draft.proposed — proposing drafts to the manager outside the 24-hour window needs an approved Content template, and the jobs hold no model credential');
}

pass('G0', 'gates ran against origin/main of inmobiliaria (jobs in dry-run), the deployed site, the live PocketBase and the platform events table');
summary('E6');
