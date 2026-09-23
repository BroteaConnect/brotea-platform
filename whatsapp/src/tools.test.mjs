import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTools } from './tools.js';

const contact = { id: 7, phone: '+34600000000', display_name: 'Ana', role: 'manager', locale: 'es', project_id: 14 };

// A PocketBase that remembers what it was asked, and answers with fixed rows.
function fakePb(rows) {
  const calls = [];
  return {
    calls,
    list: async (collection, opts) => { calls.push({ collection, ...opts }); return rows; },
    getOne: async () => { throw new Error('not used'); },
    create: async () => { throw new Error('not used'); },
    update: async () => { throw new Error('not used'); },
  };
}
const fakeDb = () => ({ logEvent: async () => {} });
const toolNamed = (tools, name) => tools.find((t) => t.name === name);

test('the toolset exposes the latest-leads tool next to the stale-leads one', () => {
  const names = buildTools({ pb: fakePb([]), db: fakeDb(), contact }).map((t) => t.name);
  assert.ok(names.includes('list_stale_leads'));
  assert.ok(names.includes('list_recent_leads'));
});

test('list_recent_leads asks PocketBase for the newest leads first and returns the lead view', async () => {
  // Fixture rows carry the PocketBase field names and Spanish app data, as production does.
  const pb = fakePb([
    { id: 'a1', nombre: 'Laura', telefono: '+34611111111', etapa: 'nuevo', origen: 'web', created: '2026-09-11 09:00:00.000Z', mensaje: 'Quiero visitar el ático', expand: { propiedad: { titulo: 'Ático en Chamberí' } } }, // lang-sweep: allow
    { id: 'b2', nombre: 'Marta', telefono: '+34622222222', etapa: 'contactado', origen: 'cartel', created: '2026-09-10 09:00:00.000Z' }, // lang-sweep: allow
  ]);
  const tool = toolNamed(buildTools({ pb, db: fakeDb(), contact }), 'list_recent_leads');
  const out = JSON.parse(await tool.run({ limit: 5 }));

  assert.equal(pb.calls.length, 1);
  assert.equal(pb.calls[0].collection, 'leads');
  assert.equal(pb.calls[0].sort, '-created');
  assert.equal(pb.calls[0].filter, '');
  assert.equal(pb.calls[0].max, 5);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, 'a1');
  assert.equal(out[0].propiedad, 'Ático en Chamberí'); // lang-sweep: allow
  assert.equal(out[0].created, '2026-09-11 09:00:00.000Z');
  assert.equal(out[1].propiedad, null);
});

test('list_recent_leads filters by origin and stage with quoted values, and caps at the limit', async () => {
  const pb = fakePb([{ id: 'a1', nombre: 'A', etapa: 'nuevo', origen: 'web' }, { id: 'b2', nombre: 'B', etapa: 'nuevo', origen: 'web' }]); // lang-sweep: allow
  const tool = toolNamed(buildTools({ pb, db: fakeDb(), contact }), 'list_recent_leads');
  const out = JSON.parse(await tool.run({ limit: 1, origin: "hist'órico", stage: 'nuevo' }));

  assert.equal(pb.calls[0].filter, "origen = 'hist\\'órico' && etapa = 'nuevo'");
  assert.equal(out.length, 1);
});

// -- E4: visits and "my leads" -----------------------------------------------------------

const agentContact = { ...contact, id: 8, phone: '+34600000001', display_name: 'Luis', role: 'agent', user_id: 'user0000000001' };
// A fixed clock: a Wednesday in September, before the DST day the fixtures use.
const NOW = new Date('2026-09-23T12:00:00Z');

// A PocketBase with rows by collection and id, that remembers every write.
function fakeStore(seed = {}) {
  const rows = Object.fromEntries(Object.entries(seed).map(([c, list]) => [c, new Map(list.map((r) => [r.id, { ...r }]))]));
  const table = (c) => (rows[c] ??= new Map());
  const writes = [];
  const lists = [];
  let seq = 0;
  return {
    rows, writes, lists,
    list: async (collection, opts) => { lists.push({ collection, ...opts }); return [...table(collection).values()].filter((r) => r.__match?.(opts.filter) ?? false); },
    getOne: async (collection, id, expand = '') => {
      const r = table(collection).get(id);
      if (!r) throw new Error(`PocketBase GET ${collection}/${id} → 404`);
      const out = { ...r, expand: {} };
      for (const rel of expand.split(',').filter(Boolean)) if (r[rel]) out.expand[rel] = table(rel === 'lead' ? 'leads' : 'propiedades').get(r[rel]);
      return out;
    },
    create: async (collection, body) => { const row = { id: `${collection}${++seq}`, ...body }; table(collection).set(row.id, row); writes.push({ op: 'create', collection, body }); return row; },
    update: async (collection, id, body) => { Object.assign(table(collection).get(id), body); writes.push({ op: 'update', collection, id, body }); return table(collection).get(id); },
  };
}
const eventsDb = () => { const events = []; return { events, logEvent: async (t, p) => { events.push({ t, p }); } }; };
const fakeTransport = (fail) => {
  const sent = [];
  return { name: 'twilio', sent, send: async (to, text) => { if (fail) throw fail; sent.push({ to, text }); return ['SM1']; } };
};
// Fixture rows carry PocketBase field names and Spanish app data, as production does.
const lead = { id: 'lead1', nombre: 'Laura', telefono: 'whatsapp:+34 611 111 111', idioma: 'es', etapa: 'nuevo' }; // lang-sweep: allow
const property = { id: 'prop1', titulo: 'Ático en Chamberí' }; // lang-sweep: allow
const seed = () => ({ leads: [lead], propiedades: [property] });

test('create_visit turns Madrid wall time into UTC across the DST change, writes the visit and audits it', async () => {
  const pb = fakeStore(seed()); const db = eventsDb();
  const tool = toolNamed(buildTools({ pb, db, contact: agentContact, now: () => NOW }), 'create_visit');
  // 2026-10-25 is the day the clocks go back: 11:00 in Madrid is 10:00Z, not 09:00Z.
  const out = JSON.parse(await tool.run({ lead_id: 'lead1', propiedad_id: 'prop1', when: '2026-10-25T11:00', notes: 'llaves en la oficina' })); // lang-sweep: allow

  assert.equal(out.ok, true);
  assert.equal(out.when_madrid, '2026-10-25 11:00');
  const created = pb.writes.find((w) => w.collection === 'visitas');
  assert.deepEqual(created.body, { lead: 'lead1', propiedad: 'prop1', agente: 'user0000000001', cuando: '2026-10-25T10:00:00.000Z', resultado: 'pendiente', notas: 'llaves en la oficina' }); // lang-sweep: allow
  assert.equal(db.events.length, 1);
  assert.equal(db.events[0].t, 'visita.created');
  assert.deepEqual(db.events[0].p, { project_id: 14, contact_id: 8, via: 'whatsapp', visit_id: out.visit_id, lead_id: 'lead1', propiedad_id: 'prop1', cuando: '2026-10-25T10:00:00.000Z' });
});

test('create_visit in summer time is two hours behind UTC, and a manager books without an agent', async () => {
  const pb = fakeStore(seed()); const db = eventsDb();
  const tool = toolNamed(buildTools({ pb, db, contact, now: () => new Date('2026-06-01T00:00:00Z') }), 'create_visit');
  const out = JSON.parse(await tool.run({ lead_id: 'lead1', when: '2026-07-01T11:00' }));
  assert.equal(out.ok, true);
  const created = pb.writes.find((w) => w.collection === 'visitas');
  assert.equal(created.body.cuando, '2026-07-01T09:00:00.000Z');
  assert.equal(created.body.agente, undefined);
  assert.equal(created.body.propiedad, undefined);
});

test('create_visit refuses a past date, a time that does not exist and an unknown lead, writing nothing', async () => {
  const pb = fakeStore(seed()); const db = eventsDb();
  const tool = toolNamed(buildTools({ pb, db, contact: agentContact, now: () => NOW }), 'create_visit');
  const past = JSON.parse(await tool.run({ lead_id: 'lead1', when: '2026-09-23T13:00' })); // 13:00 Madrid is 11:00Z, an hour before NOW
  assert.equal(past.ok, false); assert.equal(past.reason, 'past'); assert.match(past.message, /2026-09-23 14:00/);
  const gap = JSON.parse(await tool.run({ lead_id: 'lead1', when: '2027-03-28T02:30' })); // skipped when the clocks go forward
  assert.equal(gap.reason, 'bad_date');
  const nobody = JSON.parse(await tool.run({ lead_id: 'ghost', when: '2026-10-25T11:00' }));
  assert.equal(nobody.reason, 'no_lead');
  assert.equal(pb.writes.length, 0);
  assert.equal(db.events.length, 0);
});

test('confirm_visit sends the lead its copy, logs the outbound activity, confirms the visit and audits, after the creation event', async () => {
  const pb = fakeStore(seed()); const db = eventsDb(); const transport = fakeTransport();
  const tools = buildTools({ pb, db, contact: agentContact, transport, now: () => NOW });
  const created = JSON.parse(await toolNamed(tools, 'create_visit').run({ lead_id: 'lead1', propiedad_id: 'prop1', when: '2026-10-25T11:00' }));
  const out = JSON.parse(await toolNamed(tools, 'confirm_visit').run({ visit_id: created.visit_id }));

  assert.equal(out.ok, true);
  assert.equal(transport.sent.length, 1);
  assert.equal(transport.sent[0].to, '+34611111111');
  assert.equal(transport.sent[0].text, 'Hola Laura, te confirmamos la visita a Ático en Chamberí el domingo, 25 de octubre a las 11:00. Si necesitas cambiarla, responde a este mensaje.'); // lang-sweep: allow
  const activity = pb.writes.find((w) => w.op === 'create' && w.collection === 'actividades');
  assert.deepEqual(activity.body, { lead: 'lead1', tipo: 'whatsapp', direccion: 'saliente', asunto: 'Confirmación de visita', nota: transport.sent[0].text, estado_envio: 'enviado', mensaje_id: 'SM1' }); // lang-sweep: allow
  assert.equal(pb.rows.visitas.get(created.visit_id).resultado, 'confirmada');
  assert.equal(pb.rows.leads.get('lead1').ultimo_contacto, '2026-09-23 12:00:00.000Z');
  assert.deepEqual(db.events.map((e) => e.t), ['visita.created', 'visita.confirmacion']);
  assert.deepEqual(db.events[1].p, { project_id: 14, contact_id: 8, via: 'whatsapp', visit_id: created.visit_id, lead_id: 'lead1', activity_id: out.activity_id });
  // The double-send guard asked for the last hour of outbound confirmations on this lead.
  const guard = pb.lists.find((l) => l.collection === 'actividades');
  assert.equal(guard.filter, "lead = 'lead1' && tipo = 'whatsapp' && direccion = 'saliente' && asunto = 'Confirmación de visita' && estado_envio != 'error' && created >= '2026-09-23 11:00:00.000Z'"); // lang-sweep: allow
});

test('confirm_visit speaks the lead language, not the caller one', async () => {
  const pb = fakeStore({ leads: [{ ...lead, idioma: 'en' }], propiedades: [property], visitas: [{ id: 'v1', lead: 'lead1', propiedad: 'prop1', cuando: '2026-10-25 10:00:00.000Z', resultado: 'pendiente' }] }); // lang-sweep: allow
  const transport = fakeTransport();
  const out = JSON.parse(await toolNamed(buildTools({ pb, db: eventsDb(), contact: agentContact, transport, now: () => NOW }), 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(out.ok, true);
  assert.equal(transport.sent[0].text, 'Hi Laura, your visit to Ático en Chamberí is confirmed for Sunday 25 October at 11:00. If you need to change it, reply to this message.'); // lang-sweep: allow
  assert.equal(pb.writes.find((w) => w.collection === 'actividades').body.asunto, 'Visit confirmation');
});

test('a Twilio failure leaves the visit pending, logs an error activity and no confirmation event', async () => {
  const pb = fakeStore({ ...seed(), visitas: [{ id: 'v1', lead: 'lead1', cuando: '2026-10-25 10:00:00.000Z', resultado: 'pendiente' }] });
  const db = eventsDb();
  const transport = fakeTransport(new Error('Twilio 400: Failed to send freeform message because you are outside the allowed window. If you are using WhatsApp, please use a Message Template. (63016)'));
  const out = JSON.parse(await toolNamed(buildTools({ pb, db, contact: agentContact, transport, now: () => NOW }), 'confirm_visit').run({ visit_id: 'v1' }));

  assert.equal(out.ok, false);
  assert.equal(out.reason, 'send_failed');
  assert.match(out.message, /24 hours/);
  assert.match(out.message, /template/);
  assert.equal(pb.rows.visitas.get('v1').resultado, 'pendiente');
  assert.equal(pb.rows.leads.get('lead1').ultimo_contacto, undefined);
  const activities = pb.writes.filter((w) => w.collection === 'actividades');
  assert.equal(activities.length, 1);
  assert.equal(activities[0].body.estado_envio, 'error');
  assert.match(activities[0].body.nota, /63016/);
  assert.ok(!db.events.some((e) => e.t === 'visita.confirmacion'));
  assert.equal(db.events[0].t, 'visita.confirmation_failed');
});

test('confirm_visit refuses an already confirmed visit, a missing transport and a lead without a phone', async () => {
  const visit = { id: 'v1', lead: 'lead1', cuando: '2026-10-25 10:00:00.000Z', resultado: 'confirmada' };
  const transport = fakeTransport();
  const done = JSON.parse(await toolNamed(buildTools({ pb: fakeStore({ ...seed(), visitas: [visit] }), db: eventsDb(), contact: agentContact, transport, now: () => NOW }), 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(done.reason, 'already_confirmed');

  const pending = { ...visit, resultado: 'pendiente' };
  const noTransport = JSON.parse(await toolNamed(buildTools({ pb: fakeStore({ ...seed(), visitas: [pending] }), db: eventsDb(), contact: agentContact, now: () => NOW }), 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(noTransport.reason, 'no_transport');
  assert.match(noTransport.preview, /Laura/);
  const consoleOnly = JSON.parse(await toolNamed(buildTools({ pb: fakeStore({ ...seed(), visitas: [pending] }), db: eventsDb(), contact: agentContact, transport: { name: 'console', send: async () => ['console'] }, now: () => NOW }), 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(consoleOnly.reason, 'no_transport');

  const store = fakeStore({ leads: [{ ...lead, telefono: '' }], visitas: [pending] });
  const noPhone = JSON.parse(await toolNamed(buildTools({ pb: store, db: eventsDb(), contact: agentContact, transport, now: () => NOW }), 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(noPhone.reason, 'no_phone');
  assert.equal(transport.sent.length, 0);
  assert.equal(store.writes.length, 0);
});

test('confirm_visit refuses a second send inside the hour', async () => {
  const recent = { id: 'act0', lead: 'lead1', tipo: 'whatsapp', direccion: 'saliente', asunto: 'Confirmación de visita', __match: (f) => f.includes('asunto') }; // lang-sweep: allow
  const pb = fakeStore({ ...seed(), visitas: [{ id: 'v1', lead: 'lead1', cuando: '2026-10-25 10:00:00.000Z', resultado: 'pendiente' }], actividades: [recent] });
  const db = eventsDb(); const transport = fakeTransport();
  const out = JSON.parse(await toolNamed(buildTools({ pb, db, contact: agentContact, transport, now: () => NOW }), 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(out.reason, 'recently_sent');
  assert.equal(transport.sent.length, 0);
  assert.equal(pb.writes.length, 0);
  assert.equal(db.events.length, 0);
});

test('mine narrows the three list tools to the leads assigned to the caller', async () => {
  const pb = fakePb([]);
  const tools = buildTools({ pb, db: fakeDb(), contact: agentContact, now: () => NOW });
  await toolNamed(tools, 'list_stale_leads').run({ limit: 5, mine: true });
  await toolNamed(tools, 'list_recent_leads').run({ limit: 5, mine: true, stage: 'nuevo' });
  await toolNamed(tools, 'search_leads').run({ query: "O'Neil", mine: true });
  assert.equal(pb.calls[0].filter, "asignado = 'user0000000001'");
  assert.equal(pb.calls[1].filter, "etapa = 'nuevo' && asignado = 'user0000000001'");
  assert.equal(pb.calls[2].filter, "(nombre ~ 'O\\'Neil' || telefono ~ 'O\\'Neil' || email ~ 'O\\'Neil') && asignado = 'user0000000001'");
  await toolNamed(tools, 'list_stale_leads').run({ limit: 5 });
  assert.equal(pb.calls[3].filter, '');
});

test('mine without a linked CRM user is answered with the reason, not an empty list', async () => {
  const pb = fakePb([{ id: 'a1', nombre: 'A' }]);
  const tools = buildTools({ pb, db: fakeDb(), contact, now: () => NOW });
  for (const [name, input] of [['list_stale_leads', { limit: 5, mine: true }], ['list_recent_leads', { limit: 5, mine: true }], ['search_leads', { query: 'a', mine: true }]]) {
    const out = JSON.parse(await toolNamed(tools, name).run(input));
    assert.equal(out.ok, false, name);
    assert.equal(out.reason, 'not_linked', name);
    assert.match(out.message, /not linked to a CRM user/);
  }
  assert.equal(pb.calls.length, 0);
});
