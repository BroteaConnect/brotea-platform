// What the agent can do, and nothing else. Every tool is scoped to the one
// project the contact belongs to; reads return the fields the manager needs
// to act (a lead's phone is needed to call it back) and no more.
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pbQuote } from './pocketbase.js';
import { staleLeads, leadPhoneE164, maskPhones, ALERT_DAYS, STALE_HOURS } from './rules.js';
import { madridWallToUtc, madridStamp, madridWords } from './clock.js';
import { t, escapeHtml } from './copy.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const STAGES = ['nuevo', 'contactado', 'visita', 'oferta', 'reservado', 'vendido', 'nutriendo'];
const CONTACT_KINDS = ['llamada', 'email', 'whatsapp', 'visita'];
const VISIT_WALL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
// A second confirmation of the same visit inside this window is a slip of the
// finger, not a decision.
const CONFIRMATION_GUARD_MS = 60 * 60 * 1000;
// Twilio 63016: free-form text outside the 24-hour customer window. Only an
// approved template goes through then; without the chassis there is none.
const OUTSIDE_WINDOW = /63016|outside the allowed window|24[- ]hour/i;
// The chassis says the same thing by code: no window and no approved template.
const NO_WINDOW_CODES = new Set(['outside_window', 'template_not_approved']);
// The template the chassis sends for a visit confirmation (plantillas.clave). // lang-sweep: allow
const VISIT_TEMPLATE = 'visita.confirmacion'; // lang-sweep: allow
const TEMPLATE_KEY = /^[a-z0-9_.]+$/;

const leadView = (l) => ({
  id: l.id,
  nombre: l.nombre, // PocketBase field names are production identifiers, lang-sweep: allow
  telefono: l.telefono,
  etapa: l.etapa,
  prioridad: l.prioridad,
  origen: l.origen,
  propiedad: l.expand?.propiedad?.titulo ?? (l.propiedad || null),
  ultimo_contacto: l.ultimo_contacto || null,
  created: l.created || null,
  mensaje: l.mensaje ? String(l.mensaje).slice(0, 300) : null,
  criterios: l.criterios || null,
});

const propertyView = (p) => ({
  id: p.id,
  titulo: p.titulo,
  municipio: p.municipio,
  precio: p.precio,
  habitaciones: p.habitaciones,
  estado: p.estado,
});

const json = (v) => JSON.stringify(v);
const refuse = (reason, message, extra = {}) => json({ ok: false, reason, message, ...extra });

// PocketBase serializes dates as "YYYY-MM-DD HH:MM:SS.sssZ" (space, not T).
const parsePbDate = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);
const pbStamp = (d) => d.toISOString().replace('T', ' ');

/** Digit runs long enough to be a phone become "+…": provider errors quote the number they refused. */
/** Twilio's five-digit error code when the message carries one, else null. */
const twilioCode = (e) => (/\b(\d{5})\b/.exec(String(e?.message ?? e)) || [])[1] ?? null;

/** The provider's refusal, in words the caller can act on. */
const sendFailure = (e) => {
  const text = String(e?.message ?? e);
  if (OUTSIDE_WINDOW.test(text)) {
    return 'WhatsApp refused a free-form message: the lead has not written to the agency\'s number in the last 24 hours, so only an approved template could reach them, and templates are not available yet. Nothing was sent; the visit is still pending.';
  }
  return `The message could not be sent (${maskPhones(text).slice(0, 200)}). Nothing was confirmed; the visit is still pending.`;
};

/** The chassis's refusal of a visit confirmation, in words the caller can act on. */
const chassisFailure = (e) => {
  if (NO_WINDOW_CODES.has(e?.code)) {
    return 'WhatsApp refused the message: the lead has not written to the agency\'s number in the last 24 hours, so only an approved template could reach them, and the visit confirmation template is not yet approved by Twilio. Nothing was sent; the visit is still pending.';
  }
  return `The message could not be sent (${chassisReason(e)}). Nothing was confirmed; the visit is still pending.`;
};

/** The chassis's refusal of a template, in words the caller can act on. */
const templateFailure = (e) => {
  if (NO_WINDOW_CODES.has(e?.code)) {
    return 'WhatsApp refused the message: the lead has not written to the agency\'s number in the last 24 hours, so only an approved template could reach them, and this template is not yet approved by Twilio. Nothing was sent.';
  }
  return `The template could not be sent (${chassisReason(e)}). Nothing was sent.`;
};

/** "code: text" of a ChassisError (or any error), phones masked, short. */
const chassisReason = (e) => {
  const code = e?.code ?? 'error';
  const text = maskPhones(e?.text ?? e?.message ?? e).slice(0, 200);
  return text ? `${code}: ${text}` : String(code);
};
const chassisCode = (e) => String(e?.code ?? twilioCode(e) ?? 'chassis_error');
/**
 * No answer (a timeout, an unreachable chassis) or a 2xx without a usable
 * body: the message may have gone out. Never "not sent", never a retry.
 */
const outcomeUnknown = (e) => e?.status === 0 || (e?.status >= 200 && e?.status < 300);
const UNKNOWN_OUTCOME = 'The chassis did not answer in time; the message may have gone out. Check the lead\'s last activity in the CRM before sending again.';

/**
 * @param {object} ctx
 * @param {object} ctx.pb       the project's PocketBase client
 * @param {object} ctx.db       platform database (features, events, topics)
 * @param {object} ctx.contact  the row from whatsapp_contacts (+ project fields)
 * @param {(topic: string, text: string) => Promise<void>} [ctx.notify] Telegram
 * @param {{ name?: string, send: (to: string, text: string) => Promise<string[]> }} [ctx.transport]
 *        the outbound WhatsApp channel; absent (tests) or the console, nothing is sent
 * @param {{ name: 'chassis', sendWhatsapp: (payload: object) => Promise<object> }} [ctx.chassis]
 *        the chassis's /send-whatsapp (src/chassis.js); absent, the visit
 *        confirmation goes through the transport and templates are refused
 * @param {() => Date} [ctx.now]
 */
export function buildTools(ctx) {
  const { pb, db, contact, transport, chassis } = ctx;
  const now = ctx.now ?? (() => new Date());
  const audit = (eventType, payload) => db.logEvent(eventType, {
    project_id: contact.project_id, contact_id: contact.id, via: 'whatsapp', ...payload,
  });
  // One buildTools call is one turn of the conversation. The prompt asks for
  // a yes between booking and confirming; these sets make the tools enforce
  // it, and stop a second send when the model retries inside the turn.
  const createdThisTurn = new Set();
  const sentThisTurn = new Set();

  // "My leads" only means something for a contact linked to a CRM user; a
  // manager or an unlinked agent gets told, not an empty list.
  const mineField = z.boolean().optional().describe('Only the caller\'s own leads ("mis leads", "my leads"): those assigned to the CRM user linked to the caller'); // lang-sweep: allow
  const NOT_LINKED = refuse('not_linked', 'This contact is not linked to a CRM user, so "my leads" cannot be resolved. Ask for all leads instead, or have the team link the contact.');
  const mineFilter = () => `asignado = ${pbQuote(contact.user_id)}`;

  const listStaleLeads = betaZodTool({
    name: 'list_stale_leads',
    description: `Leads waiting for a contact for more than ${STALE_HOURS} hours, most abandoned first. Excludes parked (nutriendo) and won (vendido) leads. Days over ${ALERT_DAYS} are flagged.`,
    inputSchema: z.object({
      limit: z.number().int().min(1).max(50).default(10).describe('Max leads to return'),
      mine: mineField,
    }),
    run: async ({ limit, mine }) => {
      if (mine && !contact.user_id) return NOT_LINKED;
      const leads = await pb.list('leads', { filter: mine ? mineFilter() : '', expand: 'propiedad' });
      const stale = staleLeads(leads, now()).slice(0, limit);
      return json(stale.map(({ lead, hours }) => ({
        ...leadView(lead),
        hours_waiting: Number.isFinite(hours) ? Math.round(hours) : null,
        alert: !Number.isFinite(hours) || hours > ALERT_DAYS * 24,
      })));
    },
  });

  const listRecentLeads = betaZodTool({
    name: 'list_recent_leads',
    // The quoted phrases are what the manager types, so the model matches them. lang-sweep: allow
    description: 'The latest leads that arrived, newest first, optionally only from one origin (web form, poster, WhatsApp, historical import) or one stage. Use it for "los últimos leads", "qué ha entrado hoy" or "leads nuevos".', // lang-sweep: allow
    inputSchema: z.object({
      limit: z.number().int().min(1).max(50).default(10).describe('Max leads to return'),
      // `leads.origen` is free text in the schema; the values in use are
      // web, cartel, whatsapp and histórico.
      origin: z.string().min(1).max(40).optional().describe("Only leads from this origin: 'web', 'cartel', 'whatsapp' or 'histórico'"),
      stage: z.enum(STAGES).optional(),
      mine: mineField,
    }),
    run: async ({ limit, origin, stage, mine }) => {
      if (mine && !contact.user_id) return NOT_LINKED;
      const parts = [];
      if (origin) parts.push(`origen = ${pbQuote(origin)}`);
      if (stage) parts.push(`etapa = ${pbQuote(stage)}`);
      if (mine) parts.push(mineFilter());
      const leads = await pb.list('leads', {
        filter: parts.join(' && '), sort: '-created', expand: 'propiedad', perPage: limit, max: limit,
      });
      return json(leads.slice(0, limit).map(leadView));
    },
  });

  const searchLeads = betaZodTool({
    name: 'search_leads',
    description: 'Find leads by name, phone or email fragment, optionally by stage. Returns up to 20.',
    inputSchema: z.object({
      query: z.string().min(1).max(80).describe('Fragment of the name, phone or email'),
      stage: z.enum(STAGES).optional(),
      mine: mineField,
    }),
    run: async ({ query, stage, mine }) => {
      if (mine && !contact.user_id) return NOT_LINKED;
      const q = pbQuote(query);
      const parts = [`(nombre ~ ${q} || telefono ~ ${q} || email ~ ${q})`];
      if (stage) parts.push(`etapa = ${pbQuote(stage)}`);
      if (mine) parts.push(mineFilter());
      const leads = await pb.list('leads', { filter: parts.join(' && '), expand: 'propiedad', max: 20 });
      return json(leads.map(leadView));
    },
  });

  const getLead = betaZodTool({
    name: 'get_lead',
    description: 'A lead in full, with its latest activities (notes, calls, visits).',
    inputSchema: z.object({ lead_id: z.string().min(1) }),
    run: async ({ lead_id }) => {
      const lead = await pb.getOne('leads', lead_id, 'propiedad');
      const acts = await pb.list('actividades', {
        filter: `lead = ${pbQuote(lead_id)}`, sort: '-created', max: 15,
      });
      return json({
        ...leadView(lead),
        email: lead.email || null,
        actividades: acts.map((a) => ({
          tipo: a.tipo, direccion: a.direccion || null, nota: a.nota || null, created: a.created || null,
        })),
      });
    },
  });

  const listProperties = betaZodTool({
    name: 'list_properties',
    description: 'Properties in the portfolio, optionally filtered by status.',
    inputSchema: z.object({
      status: z.enum(['borrador', 'publicada', 'reservada', 'vendida']).optional(),
      query: z.string().max(80).optional().describe('Fragment of the title, address or town'),
    }),
    run: async ({ status, query }) => {
      const parts = [];
      if (status) parts.push(`estado = ${pbQuote(status)}`);
      if (query) {
        const q = pbQuote(query);
        parts.push(`(titulo ~ ${q} || direccion ~ ${q} || municipio ~ ${q})`);
      }
      const props = await pb.list('propiedades', { filter: parts.join(' && '), max: 50 });
      return json(props.map(propertyView));
    },
  });

  const addLeadNote = betaZodTool({
    name: 'add_lead_note',
    description: 'Write a note on a lead. Only after the caller confirmed the exact text.',
    inputSchema: z.object({
      lead_id: z.string().min(1),
      note: z.string().min(1).max(2000),
    }),
    run: async ({ lead_id, note }) => {
      const row = await pb.create('actividades', { lead: lead_id, tipo: 'nota', nota: note });
      await audit('lead.note_added', { lead_id, activity_id: row.id });
      return json({ ok: true, activity_id: row.id });
    },
  });

  const logContact = betaZodTool({
    name: 'log_contact',
    description: 'Record that the caller contacted a lead (call, email, WhatsApp or visit). Updates the lead\'s last-contact clock. Only after the caller confirmed.',
    inputSchema: z.object({
      lead_id: z.string().min(1),
      kind: z.enum(CONTACT_KINDS),
      note: z.string().max(2000).optional(),
    }),
    run: async ({ lead_id, kind, note }) => {
      const stamp = pbStamp(now());
      const row = await pb.create('actividades', {
        lead: lead_id, tipo: kind, direccion: 'saliente', nota: note ?? '', estado_envio: 'registrado',
      });
      await pb.update('leads', lead_id, { ultimo_contacto: stamp });
      await audit('lead.contact_logged', { lead_id, kind, activity_id: row.id });
      return json({ ok: true, activity_id: row.id, ultimo_contacto: stamp });
    },
  });

  const setLeadStage = betaZodTool({
    name: 'set_lead_stage',
    description: 'Move a lead to another stage of the pipeline. Only after the caller confirmed.',
    inputSchema: z.object({ lead_id: z.string().min(1), stage: z.enum(STAGES) }),
    run: async ({ lead_id, stage }) => {
      const before = await pb.getOne('leads', lead_id);
      await pb.update('leads', lead_id, { etapa: stage });
      await audit('lead.stage_changed', { lead_id, from: before.etapa, to: stage });
      return json({ ok: true, from: before.etapa, to: stage });
    },
  });

  const createVisit = betaZodTool({
    name: 'create_visit',
    description: 'Book a visit for a lead at a Madrid date and time, optionally on one property, with the caller as the agent when they are linked to a CRM user. Writes the visit as pending; it sends nothing to the lead (confirm_visit does, in a later turn). Only after the caller confirmed the lead, the date and the time.',
    inputSchema: z.object({
      lead_id: z.string().min(1),
      propiedad_id: z.string().min(1).optional().describe('The property to visit, when known'),
      when: z.string().regex(VISIT_WALL_TIME, 'YYYY-MM-DDTHH:mm').describe('Madrid wall time as YYYY-MM-DDTHH:mm, e.g. 2026-10-25T11:00'),
      notes: z.string().max(2000).optional(),
    }),
    run: async ({ lead_id, propiedad_id, when, notes }) => {
      const at = madridWallToUtc(when);
      if (!at) return refuse('bad_date', `"${when}" is not a date and time that exists in Madrid. Ask the caller for the day and the hour again.`);
      if (at.getTime() <= now().getTime()) return refuse('past', `${madridStamp(at)} is already past (now it is ${madridStamp(now())} in Madrid). Ask the caller for a future date.`);
      let lead;
      try { lead = await pb.getOne('leads', lead_id); } catch { return refuse('no_lead', `No lead with id ${lead_id}. Search for the lead first.`); }
      if (propiedad_id) {
        try { await pb.getOne('propiedades', propiedad_id); } catch { return refuse('no_property', `No property with id ${propiedad_id}. List the properties first.`); }
      }
      // The same lead at the same time is the same visit: a repeated call
      // (a retry, a second yes) returns the row that exists instead of a twin.
      const twins = await pb.list('visitas', {
        filter: `lead = ${pbQuote(lead_id)} && cuando = ${pbQuote(pbStamp(at))} && resultado = 'pendiente'`, perPage: 1, max: 1,
      });
      if (twins.length) {
        return json({ ok: true, visit_id: twins[0].id, lead: lead.nombre, when_madrid: madridStamp(at), resultado: 'pendiente', existing: true }); // lang-sweep: allow
      }
      const row = await pb.create('visitas', {
        lead: lead_id,
        propiedad: propiedad_id || undefined,
        // The caller when they are a CRM user; else the lead's owner, so a
        // manager's booking still lands on the right agent's agenda.
        agente: contact.user_id || lead.asignado || undefined,
        cuando: at.toISOString(),
        resultado: 'pendiente',
        notas: notes ?? '',
      });
      createdThisTurn.add(row.id);
      await audit('visita.created', { visit_id: row.id, lead_id, propiedad_id: propiedad_id ?? null, cuando: at.toISOString() });
      return json({ ok: true, visit_id: row.id, lead: lead.nombre, when_madrid: madridStamp(at), resultado: 'pendiente' }); // lang-sweep: allow
    },
  });

  const confirmVisit = betaZodTool({
    name: 'confirm_visit',
    description: 'Send the lead a WhatsApp confirmation of a booked visit from the agency\'s number, in the lead\'s language, and mark the visit confirmed. Refuses a visit booked in this same turn (the caller must see the lead\'s name and the date and say yes in their next message), a visit already confirmed, and a repeat inside the hour.',
    inputSchema: z.object({ visit_id: z.string().min(1) }),
    run: async ({ visit_id }) => {
      let visit;
      try { visit = await pb.getOne('visitas', visit_id, 'lead,propiedad'); } catch { return refuse('no_visit', `No visit with id ${visit_id}.`); }
      if (createdThisTurn.has(visit_id)) return refuse('same_turn', 'This visit was booked in this same turn. Tell the caller it is booked, ask whether to send the confirmation, and call this tool only after their next message says yes.');
      if (sentThisTurn.has(visit_id)) return refuse('already_sent_this_turn', 'A confirmation for this visit already went out in this turn; nothing was sent again.');
      if (visit.resultado === 'confirmada') return refuse('already_confirmed', 'This visit is already confirmed; nothing was sent again.');
      const lead = visit.expand?.lead;
      if (!lead) return refuse('no_lead', 'This visit has no lead attached, so there is nobody to confirm it to.');
      // Only a number that is unmistakably one phone in one country goes out:
      // a lead's name and a property title must never reach a stranger.
      const to = leadPhoneE164(lead.telefono);
      if (!to) return refuse('no_phone', `The phone on ${lead.nombre}'s lead is not a usable number (it needs a country code, or a 9-digit Spanish number). Ask the caller to fix it on the lead first; nothing was sent.`); // lang-sweep: allow
      const at = parsePbDate(visit.cuando);
      if (!at || Number.isNaN(at.getTime())) return refuse('bad_date', 'This visit has no date; fix the visit before confirming it.');

      const locale = lead.idioma === 'en' ? 'en' : 'es';
      const subject = t(locale, 'visit_confirmation_subject');
      // The same four values feed the locale string here and the template's
      // placeholders at the chassis: the two bodies read the same.
      const variables = {
        nombre: lead.nombre, // PocketBase field names, lang-sweep: allow
        propiedad: visit.expand?.propiedad?.titulo || t(locale, 'visit_property_fallback'),
        ...madridWords(at, locale),
      };
      const text = t(locale, 'visit_confirmation', variables);
      // The console prints instead of sending: a "confirmed" visit nobody was
      // told about would be a lie in the CRM, so it is refused with a preview.
      if (!transport || transport.name === 'console') {
        return refuse('no_transport', 'Sending WhatsApp messages is not available from this channel; nothing was sent and the visit is still pending.', { preview: text });
      }
      // The same body (it names the date, the hour and the property) inside
      // the hour is a repeat; another visit of the same lead is not.
      const since = pbStamp(new Date(now().getTime() - CONFIRMATION_GUARD_MS));
      const recent = await pb.list('actividades', {
        filter: `lead = ${pbQuote(lead.id)} && tipo = 'whatsapp' && direccion = 'saliente' && nota = ${pbQuote(text)} && estado_envio != 'error' && created >= ${pbQuote(since)}`,
        perPage: 1, max: 1,
      });
      if (recent.length) return refuse('recently_sent', `${lead.nombre} already received this confirmation less than an hour ago; nothing was sent again.`); // lang-sweep: allow

      // The row exists before the send, so a crash between the send and the
      // bookkeeping still leaves the guard row and no second message.
      const activity = await pb.create('actividades', {
        lead: lead.id, tipo: 'whatsapp', direccion: 'saliente', asunto: subject, nota: text, estado_envio: 'registrado',
      });
      sentThisTurn.add(visit_id);
      if (chassis) {
        // The chassis picks free text or the approved template by the window,
        // writes the envios row and moves this activity to enviado (or error)
        // and the lead's ultimo_contacto; the bot only owns the visit's state.
        let sent;
        try {
          sent = await chassis.sendWhatsapp({ lead_id: lead.id, plantilla: VISIT_TEMPLATE, variables, actividad_id: activity.id });
        } catch (e) {
          if (outcomeUnknown(e)) {
            // The registered row stays as it is: the chassis may still move
            // it to enviado, and it keeps the hour guard closed either way.
            await audit('visita.confirmation_unknown', { visit_id, lead_id: lead.id, activity_id: activity.id, code: chassisCode(e) });
            return refuse('send_unknown', UNKNOWN_OUTCOME);
          }
          const error = maskPhones(e?.text ?? e?.message ?? e).slice(0, 500);
          await pb.update('actividades', activity.id, { estado_envio: 'error', nota: error });
          await audit('visita.confirmation_failed', { visit_id, lead_id: lead.id, activity_id: activity.id, code: chassisCode(e), error: error.slice(0, 200) });
          return refuse('send_failed', chassisFailure(e));
        }
        try {
          await pb.update('visitas', visit_id, { resultado: 'confirmada' });
        } catch (e) {
          // The message is out; the CRM did not take the note. Never send again to fix that.
          await audit('visita.confirmation_unrecorded', { visit_id, lead_id: lead.id, activity_id: activity.id, envio_id: sent.envio_id ?? null, mensaje_id: sent.mensaje_id ?? null, error: maskPhones(e?.message ?? e).slice(0, 200) });
          return refuse('sent_not_recorded', `The confirmation reached WhatsApp (message ${sent.mensaje_id ?? sent.envio_id}) but the CRM could not mark the visit confirmed (${maskPhones(e?.message ?? e).slice(0, 200)}). Do not send it again; tell the caller to check the visit in the CRM.`);
        }
        // `route` is how the chassis sent it (free_text | content); `via` stays the bot's channel marker.
        await audit('visita.confirmacion', { visit_id, lead_id: lead.id, activity_id: activity.id, envio_id: sent.envio_id ?? null, route: sent.via ?? null });
        return json({ ok: true, visit_id, activity_id: activity.id, envio_id: sent.envio_id ?? null, route: sent.via ?? null, resultado: 'confirmada', sent_to: lead.nombre, when_madrid: madridStamp(at) }); // lang-sweep: allow
      }
      let sids;
      try {
        sids = await transport.send(to, text);
      } catch (e) {
        const error = maskPhones(e?.message ?? e).slice(0, 500);
        await pb.update('actividades', activity.id, { estado_envio: 'error', nota: error });
        await audit('visita.confirmation_failed', { visit_id, lead_id: lead.id, activity_id: activity.id, error: error.slice(0, 200), code: twilioCode(e) });
        return refuse('send_failed', sendFailure(e));
      }
      const sid = sids?.[0] ?? '';
      try {
        await pb.update('actividades', activity.id, { estado_envio: 'enviado', mensaje_id: sid });
        await pb.update('visitas', visit_id, { resultado: 'confirmada' });
        await pb.update('leads', lead.id, { ultimo_contacto: pbStamp(now()) });
      } catch (e) {
        // The message is out; the CRM did not take the note. Never send again to fix that.
        await audit('visita.confirmation_unrecorded', { visit_id, lead_id: lead.id, activity_id: activity.id, mensaje_id: sid, error: maskPhones(e?.message ?? e).slice(0, 200) });
        return refuse('sent_not_recorded', `The confirmation reached WhatsApp (message ${sid}) but the CRM could not record it (${maskPhones(e?.message ?? e).slice(0, 200)}). Do not send it again; tell the caller to check the visit in the CRM.`);
      }
      await audit('visita.confirmacion', { visit_id, lead_id: lead.id, activity_id: activity.id });
      return json({ ok: true, visit_id, activity_id: activity.id, resultado: 'confirmada', sent_to: lead.nombre, when_madrid: madridStamp(at) }); // lang-sweep: allow
    },
  });

  const sendTemplate = betaZodTool({
    name: 'send_template',
    description: 'Send a lead one of the agency\'s WhatsApp templates (by its key, as the CRM\'s templates screen shows it) from the agency\'s number, through the chassis, in the lead\'s language. The chassis renders the text, fills the lead\'s name, and uses the approved Twilio template when the lead has not written in the last 24 hours. Only after the caller confirmed the lead, the template and the values. Refuses when the chassis is not configured, from the console, and the same template to the same lead twice within an hour.',
    inputSchema: z.object({
      lead_id: z.string().min(1),
      clave: z.string().min(1).max(80).regex(TEMPLATE_KEY, 'lowercase letters, digits, dots and underscores').describe('The template key (plantillas.clave), e.g. visita.recordatorio'), // lang-sweep: allow
      variables: z.record(z.string(), z.string()).optional().describe('Values for the template\'s placeholders by name; nombre comes from the lead when missing'), // lang-sweep: allow
    }),
    run: async ({ lead_id, clave, variables }) => {
      if (!chassis) return refuse('no_chassis', 'Templates go out through the chassis, which is not configured on this service; nothing was sent. Tell the caller the team has to enable it.');
      // The console prints instead of sending; the chassis would send for real.
      if (!transport || transport.name === 'console') return refuse('no_transport', 'Sending WhatsApp messages is not available from this channel; nothing was sent.');
      // The same template to the same lead inside the hour is a repeat: the
      // chassis's envios row is the record, whatever route it took.
      const since = pbStamp(new Date(now().getTime() - CONFIRMATION_GUARD_MS));
      const recent = await pb.list('envios', {
        filter: `lead = ${pbQuote(lead_id)} && plantilla.clave = ${pbQuote(clave)} && estado != 'error' && created >= ${pbQuote(since)}`, // lang-sweep: allow
        perPage: 1, max: 1,
      });
      if (recent.length) return refuse('recently_sent', `This lead already received the ${clave} template less than an hour ago; nothing was sent again.`);
      let sent;
      try {
        // No actividad_id: the chassis writes the outbound activity itself.
        sent = await chassis.sendWhatsapp({ lead_id, plantilla: clave, variables: variables ?? {} }); // lang-sweep: allow
      } catch (e) {
        if (outcomeUnknown(e)) {
          await audit('plantilla.send_unknown', { lead_id, clave, code: chassisCode(e) }); // lang-sweep: allow
          return refuse('send_unknown', UNKNOWN_OUTCOME, { code: chassisCode(e) });
        }
        await audit('plantilla.send_failed', { lead_id, clave, code: chassisCode(e) }); // lang-sweep: allow
        return refuse('send_failed', templateFailure(e), { code: chassisCode(e) });
      }
      await audit('plantilla.sent', { lead_id, clave, envio_id: sent.envio_id ?? null, route: sent.via ?? null }); // lang-sweep: allow
      return json(sent);
    },
  });

  const requestFeature = betaZodTool({
    name: 'request_feature',
    description: 'Ask the Brotea factory for a change or a new capability in the CRM or the public site. Registers the request; the team sees it and the factory builds it. Only after the caller confirmed the wording.',
    inputSchema: z.object({
      title: z.string().min(5).max(120).describe('One line, in the caller\'s words'),
      description: z.string().min(10).max(4000).describe('What, for whom and why, in the caller\'s language'),
    }),
    run: async ({ title, description }) => {
      const id = await db.createFeature(contact.project_id, title, description);
      await db.logEvent('feature.proposed', {
        feature_id: Number(id), project_id: contact.project_id, contact_id: Number(contact.id), via: 'whatsapp',
      });
      const topic = await db.topicFor(contact.project_id);
      if (topic && ctx.notify) {
        const who = contact.display_name || contact.phone;
        // Telegram is where the team reads, and they read Spanish.
        await ctx.notify(String(topic), `📲 <b>Feature #${id}</b> propuesta por WhatsApp (${who}):\n<b>${escapeHtml(title)}</b>\n${escapeHtml(description).slice(0, 1500)}`) // lang-sweep: allow
          .catch(() => {});
      }
      return json({ ok: true, feature_id: id });
    },
  });

  return [listStaleLeads, listRecentLeads, searchLeads, getLead, listProperties, addLeadNote, logContact, setLeadStage, createVisit, confirmVisit, sendTemplate, requestFeature];
}

// Longer than the script's own `curl --max-time 30`, so a slow Telegram is
// reported by curl (an exit code) rather than killed half-way by us.
const TELEGRAM_SCRIPT_TIMEOUT_MS = 35_000;

/**
 * Send to a Telegram topic through the factory's script (Spanish payloads,
 * HTML). A failure keeps execFile's `code` (exit status, or a spawn error
 * name), `killed` and `signal`, and says `notConfigured` when the script
 * refused for a missing TELEGRAM_* variable.
 */
export const telegramNotify = (topic, text) => new Promise((resolve, reject) => {
  execFile(join(ROOT, 'scripts', 'notify-telegram.sh'), [topic, text, '-H'], { timeout: TELEGRAM_SCRIPT_TIMEOUT_MS },
    (err, out, errOut) => (err
      ? reject(Object.assign(new Error(errOut || err.message), {
        code: err.code, killed: err.killed, signal: err.signal, notConfigured: /TELEGRAM_\w+ is not set/.test(String(errOut)),
      }))
      : resolve(out)));
});
