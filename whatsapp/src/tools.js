// What the agent can do, and nothing else. Every tool is scoped to the one
// project the contact belongs to; reads return the fields the manager needs
// to act (a lead's phone is needed to call it back) and no more.
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pbQuote } from './pocketbase.js';
import { staleLeads, ALERT_DAYS, STALE_HOURS } from './rules.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const STAGES = ['nuevo', 'contactado', 'visita', 'oferta', 'reservado', 'vendido', 'nutriendo'];
const CONTACT_KINDS = ['llamada', 'email', 'whatsapp', 'visita'];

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

/**
 * @param {object} ctx
 * @param {object} ctx.pb       the project's PocketBase client
 * @param {object} ctx.db       platform database (features, events, topics)
 * @param {object} ctx.contact  the row from whatsapp_contacts (+ project fields)
 * @param {(topic: string, text: string) => Promise<void>} [ctx.notify] Telegram
 * @param {() => Date} [ctx.now]
 */
export function buildTools(ctx) {
  const { pb, db, contact } = ctx;
  const now = ctx.now ?? (() => new Date());
  const audit = (eventType, payload) => db.logEvent(eventType, {
    project_id: contact.project_id, contact_id: contact.id, via: 'whatsapp', ...payload,
  });

  const listStaleLeads = betaZodTool({
    name: 'list_stale_leads',
    description: `Leads waiting for a contact for more than ${STALE_HOURS} hours, most abandoned first. Excludes parked (nutriendo) and won (vendido) leads. Days over ${ALERT_DAYS} are flagged.`,
    inputSchema: z.object({
      limit: z.number().int().min(1).max(50).default(10).describe('Max leads to return'),
    }),
    run: async ({ limit }) => {
      const leads = await pb.list('leads', { expand: 'propiedad' });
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
    }),
    run: async ({ limit, origin, stage }) => {
      const parts = [];
      if (origin) parts.push(`origen = ${pbQuote(origin)}`);
      if (stage) parts.push(`etapa = ${pbQuote(stage)}`);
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
    }),
    run: async ({ query, stage }) => {
      const q = pbQuote(query);
      const parts = [`(nombre ~ ${q} || telefono ~ ${q} || email ~ ${q})`];
      if (stage) parts.push(`etapa = ${pbQuote(stage)}`);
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
    description: 'Write a note on a lead. Only after the manager confirmed the exact text.',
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
    description: 'Record that the manager contacted a lead (call, email, WhatsApp or visit). Updates the lead\'s last-contact clock. Only after the manager confirmed.',
    inputSchema: z.object({
      lead_id: z.string().min(1),
      kind: z.enum(CONTACT_KINDS),
      note: z.string().max(2000).optional(),
    }),
    run: async ({ lead_id, kind, note }) => {
      const stamp = now().toISOString().replace('T', ' ');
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
    description: 'Move a lead to another stage of the pipeline. Only after the manager confirmed.',
    inputSchema: z.object({ lead_id: z.string().min(1), stage: z.enum(STAGES) }),
    run: async ({ lead_id, stage }) => {
      const before = await pb.getOne('leads', lead_id);
      await pb.update('leads', lead_id, { etapa: stage });
      await audit('lead.stage_changed', { lead_id, from: before.etapa, to: stage });
      return json({ ok: true, from: before.etapa, to: stage });
    },
  });

  const requestFeature = betaZodTool({
    name: 'request_feature',
    description: 'Ask the Brotea factory for a change or a new capability in the CRM or the public site. Registers the request; the team sees it and the factory builds it. Only after the manager confirmed the wording.',
    inputSchema: z.object({
      title: z.string().min(5).max(120).describe('One line, in the manager\'s words'),
      description: z.string().min(10).max(4000).describe('What, for whom and why, in the manager\'s language'),
    }),
    run: async ({ title, description }) => {
      const id = await db.createFeature(contact.project_id, title, description);
      await db.logEvent('feature.proposed', {
        feature_id: id, project_id: contact.project_id, contact_id: contact.id, via: 'whatsapp',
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

  return [listStaleLeads, listRecentLeads, searchLeads, getLead, listProperties, addLeadNote, logContact, setLeadStage, requestFeature];
}

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Send to a Telegram topic through the factory's script (Spanish payloads, HTML). */
export const telegramNotify = (topic, text) => new Promise((resolve, reject) => {
  execFile(join(ROOT, 'scripts', 'notify-telegram.sh'), [topic, text, '-H'], { timeout: 20_000 },
    (err, out, errOut) => (err ? reject(new Error(errOut || err.message)) : resolve(out)));
});
