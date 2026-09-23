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

// A PocketBase with rows by collection and id, that remembers every write. A
// seeded row answers a list only through its own `__match(filter)`.
function fakeStore(seed = {}, { failUpdate } = {}) {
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
    update: async (collection, id, body) => {
      if (failUpdate?.(collection, id)) throw new Error(`PocketBase PATCH ${collection}/${id} → 500`);
      Object.assign(table(collection).get(id), body); writes.push({ op: 'update', collection, id, body }); return table(collection).get(id);
    },
  };
}
const eventsDb = () => { const events = []; return { events, logEvent: async (t, p) => { events.push({ t, p }); } }; };
const fakeTransport = (fail) => {
  const sent = [];
  return { name: 'twilio', sent, send: async (to, text) => { if (fail) throw fail; sent.push({ to, text }); return ['SM1']; } };
};
// Fixture rows carry PocketBase field names and Spanish app data, as production does.
const lead = { id: 'lead1', nombre: 'Laura', telefono: 'whatsapp:+34 611 111 111', idioma: 'es', etapa: 'nuevo', asignado: 'owner000000001' }; // lang-sweep: allow
const property = { id: 'prop1', titulo: 'Ático en Chamberí' }; // lang-sweep: allow
const seed = () => ({ leads: [lead], propiedades: [property] });
const pendingVisit = { id: 'v1', lead: 'lead1', propiedad: 'prop1', cuando: '2026-10-25 10:00:00.000Z', resultado: 'pendiente' };
const ES_TEXT = 'Hola Laura, te confirmamos la visita a Ático en Chamberí el domingo, 25 de octubre a las 11:00. Si necesitas cambiarla, responde a este mensaje.'; // lang-sweep: allow
const confirmTool = (deps) => toolNamed(buildTools({ contact: agentContact, now: () => NOW, ...deps }), 'confirm_visit');

test('create_visit turns Madrid wall time into UTC across the DST change, writes the visit and audits it', async () => {
  const pb = fakeStore(seed()); const db = eventsDb();
  const tool = toolNamed(buildTools({ pb, db, contact: agentContact, now: () => NOW }), 'create_visit');
  // 2026-10-25 is the day the clocks go back: 11:00 in Madrid is 10:00Z, not 09:00Z.
  const out = JSON.parse(await tool.run({ lead_id: 'lead1', propiedad_id: 'prop1', when: '2026-10-25T11:00', notes: 'llaves en la oficina' })); // lang-sweep: allow

  assert.equal(out.ok, true);
  assert.equal(out.when_madrid, '2026-10-25 11:00');
  assert.equal(out.existing, undefined);
  // It looked for a twin first, in PocketBase's own date spelling.
  assert.equal(pb.lists[0].collection, 'visitas');
  assert.equal(pb.lists[0].filter, "lead = 'lead1' && cuando = '2026-10-25 10:00:00.000Z' && resultado = 'pendiente'");
  const created = pb.writes.find((w) => w.collection === 'visitas');
  assert.deepEqual(created.body, { lead: 'lead1', propiedad: 'prop1', agente: 'user0000000001', cuando: '2026-10-25T10:00:00.000Z', resultado: 'pendiente', notas: 'llaves en la oficina' }); // lang-sweep: allow
  assert.equal(db.events.length, 1);
  assert.equal(db.events[0].t, 'visita.created');
  assert.deepEqual(db.events[0].p, { project_id: 14, contact_id: 8, via: 'whatsapp', visit_id: out.visit_id, lead_id: 'lead1', propiedad_id: 'prop1', cuando: '2026-10-25T10:00:00.000Z' });
});

test('create_visit in summer time is two hours behind UTC, and a manager books with the lead owner as the agent', async () => {
  const pb = fakeStore(seed()); const db = eventsDb();
  const tool = toolNamed(buildTools({ pb, db, contact, now: () => new Date('2026-06-01T00:00:00Z') }), 'create_visit');
  const out = JSON.parse(await tool.run({ lead_id: 'lead1', when: '2026-07-01T11:00' }));
  assert.equal(out.ok, true);
  const created = pb.writes.find((w) => w.collection === 'visitas');
  assert.equal(created.body.cuando, '2026-07-01T09:00:00.000Z');
  assert.equal(created.body.agente, 'owner000000001');
  assert.equal(created.body.propiedad, undefined);
  const unowned = fakeStore({ leads: [{ ...lead, asignado: '' }] });
  await toolNamed(buildTools({ pb: unowned, db, contact, now: () => new Date('2026-06-01T00:00:00Z') }), 'create_visit').run({ lead_id: 'lead1', when: '2026-07-01T11:00' });
  assert.equal(unowned.writes[0].body.agente, undefined);
});

test('create_visit returns the pending twin instead of booking the same lead twice at the same time', async () => {
  const twin = { ...pendingVisit, __match: (f) => f.includes("cuando = '2026-10-25 10:00:00.000Z'") };
  const pb = fakeStore({ ...seed(), visitas: [twin] }); const db = eventsDb();
  const out = JSON.parse(await toolNamed(buildTools({ pb, db, contact: agentContact, now: () => NOW }), 'create_visit').run({ lead_id: 'lead1', when: '2026-10-25T11:00' }));
  assert.equal(out.ok, true);
  assert.equal(out.visit_id, 'v1');
  assert.equal(out.existing, true);
  assert.equal(pb.writes.length, 0);
  assert.equal(db.events.length, 0);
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

test('a visit booked in this turn cannot be confirmed in the same turn; the next turn sends, records, confirms and audits in order', async () => {
  const pb = fakeStore(seed()); const db = eventsDb(); const transport = fakeTransport();
  const turn1 = buildTools({ pb, db, contact: agentContact, transport, now: () => NOW });
  const created = JSON.parse(await toolNamed(turn1, 'create_visit').run({ lead_id: 'lead1', propiedad_id: 'prop1', when: '2026-10-25T11:00' }));
  const tooSoon = JSON.parse(await toolNamed(turn1, 'confirm_visit').run({ visit_id: created.visit_id }));
  assert.equal(tooSoon.reason, 'same_turn');
  assert.match(tooSoon.message, /next message/);
  assert.equal(transport.sent.length, 0);

  const turn2 = buildTools({ pb, db, contact: agentContact, transport, now: () => NOW });
  const out = JSON.parse(await toolNamed(turn2, 'confirm_visit').run({ visit_id: created.visit_id }));

  assert.equal(out.ok, true);
  assert.equal(transport.sent.length, 1);
  assert.equal(transport.sent[0].to, '+34611111111');
  assert.equal(transport.sent[0].text, ES_TEXT);
  // The activity is registered before the send and patched to sent afterwards.
  const activityWrites = pb.writes.filter((w) => w.collection === 'actividades');
  assert.deepEqual(activityWrites[0], { op: 'create', collection: 'actividades', body: { lead: 'lead1', tipo: 'whatsapp', direccion: 'saliente', asunto: 'Confirmación de visita', nota: ES_TEXT, estado_envio: 'registrado' } }); // lang-sweep: allow
  assert.deepEqual(activityWrites[1].body, { estado_envio: 'enviado', mensaje_id: 'SM1' });
  assert.equal(pb.rows.actividades.get(out.activity_id).estado_envio, 'enviado');
  assert.equal(pb.rows.visitas.get(created.visit_id).resultado, 'confirmada');
  assert.equal(pb.rows.leads.get('lead1').ultimo_contacto, '2026-09-23 12:00:00.000Z');
  assert.deepEqual(db.events.map((e) => e.t), ['visita.created', 'visita.confirmacion']);
  assert.deepEqual(db.events[1].p, { project_id: 14, contact_id: 8, via: 'whatsapp', visit_id: created.visit_id, lead_id: 'lead1', activity_id: out.activity_id });
  // The double-send guard asked for this exact body on this lead in the last hour.
  const guard = pb.lists.find((l) => l.collection === 'actividades');
  assert.equal(guard.filter, `lead = 'lead1' && tipo = 'whatsapp' && direccion = 'saliente' && nota = '${ES_TEXT}' && estado_envio != 'error' && created >= '2026-09-23 11:00:00.000Z'`);

  // A retry inside the same turn is refused without a second message.
  const again = JSON.parse(await toolNamed(turn2, 'confirm_visit').run({ visit_id: created.visit_id }));
  assert.equal(again.reason, 'already_sent_this_turn');
  assert.equal(transport.sent.length, 1);
});

test('confirm_visit speaks the lead language, not the caller one', async () => {
  const pb = fakeStore({ leads: [{ ...lead, idioma: 'en' }], propiedades: [property], visitas: [pendingVisit] }); // lang-sweep: allow
  const transport = fakeTransport();
  const out = JSON.parse(await confirmTool({ pb, db: eventsDb(), transport }).run({ visit_id: 'v1' }));
  assert.equal(out.ok, true);
  assert.equal(transport.sent[0].text, 'Hi Laura, your visit to Ático en Chamberí is confirmed for Sunday 25 October at 11:00. If you need to change it, reply to this message.'); // lang-sweep: allow
  assert.equal(pb.writes.find((w) => w.collection === 'actividades').body.asunto, 'Visit confirmation');
});

test('a Twilio failure leaves the visit pending, turns the registered activity into an error, masks the number and keeps the code', async () => {
  const pb = fakeStore({ ...seed(), visitas: [pendingVisit] });
  const db = eventsDb();
  const transport = fakeTransport(new Error('Twilio 400: Failed to send freeform message to whatsapp:+34611111111 because you are outside the allowed window. If you are using WhatsApp, please use a Message Template. (63016)'));
  const out = JSON.parse(await confirmTool({ pb, db, transport }).run({ visit_id: 'v1' }));

  assert.equal(out.ok, false);
  assert.equal(out.reason, 'send_failed');
  assert.match(out.message, /24 hours/);
  assert.match(out.message, /template/);
  assert.equal(pb.rows.visitas.get('v1').resultado, 'pendiente');
  assert.equal(pb.rows.leads.get('lead1').ultimo_contacto, undefined);
  const activities = [...pb.rows.actividades.values()];
  assert.equal(activities.length, 1);
  assert.equal(activities[0].estado_envio, 'error');
  assert.match(activities[0].nota, /63016/);
  assert.doesNotMatch(activities[0].nota, /611111111/);
  assert.ok(!db.events.some((e) => e.t === 'visita.confirmacion'));
  assert.equal(db.events[0].t, 'visita.confirmation_failed');
  assert.equal(db.events[0].p.code, '63016');
  assert.doesNotMatch(db.events[0].p.error, /611111111/);
  assert.match(db.events[0].p.error, /\+…/);
  // The retry in the same turn is refused too: the row and the set both say it went out.
  assert.equal(JSON.parse(await confirmTool({ pb, db, transport }).run({ visit_id: 'v1' })).reason, 'send_failed', 'a new turn may retry after an error');
});

test('a PocketBase failure after the send never sends again: the registered row stays as the guard', async () => {
  const pb = fakeStore({ ...seed(), visitas: [pendingVisit] }, { failUpdate: (c) => c === 'visitas' });
  const db = eventsDb(); const transport = fakeTransport();
  const tools = buildTools({ pb, db, contact: agentContact, transport, now: () => NOW });
  const out = JSON.parse(await toolNamed(tools, 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(out.reason, 'sent_not_recorded');
  assert.match(out.message, /SM1/);
  assert.match(out.message, /Do not send it again/);
  assert.equal(transport.sent.length, 1);
  assert.equal(pb.rows.actividades.get(out.activity_id ?? 'actividades1').estado_envio, 'enviado');
  assert.equal(pb.rows.visitas.get('v1').resultado, 'pendiente');
  assert.ok(!db.events.some((e) => e.t === 'visita.confirmacion'));
  assert.equal(db.events[0].t, 'visita.confirmation_unrecorded');
  assert.equal(db.events[0].p.mensaje_id, 'SM1');
  const retry = JSON.parse(await toolNamed(tools, 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(retry.reason, 'already_sent_this_turn');
  assert.equal(transport.sent.length, 1);
});

test('confirm_visit refuses an already confirmed visit, a missing transport and an ambiguous phone', async () => {
  const transport = fakeTransport();
  const done = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [{ ...pendingVisit, resultado: 'confirmada' }] }), db: eventsDb(), transport }).run({ visit_id: 'v1' }));
  assert.equal(done.reason, 'already_confirmed');

  const noTransport = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [pendingVisit] }), db: eventsDb() }).run({ visit_id: 'v1' }));
  assert.equal(noTransport.reason, 'no_transport');
  assert.match(noTransport.preview, /Laura/);
  const consoleOnly = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [pendingVisit] }), db: eventsDb(), transport: { name: 'console', send: async () => ['console'] } }).run({ visit_id: 'v1' }));
  assert.equal(consoleOnly.reason, 'no_transport');

  for (const telefono of ['', '12345678', '4155550100', '611111']) {
    const store = fakeStore({ leads: [{ ...lead, telefono }], visitas: [pendingVisit] });
    const noPhone = JSON.parse(await confirmTool({ pb: store, db: eventsDb(), transport }).run({ visit_id: 'v1' }));
    assert.equal(noPhone.reason, 'no_phone', telefono);
    assert.match(noPhone.message, /country code/);
    assert.equal(store.writes.length, 0);
  }
  const spelled = fakeStore({ leads: [{ ...lead, telefono: '034-61-1111111' }], propiedades: [property], visitas: [pendingVisit] });
  assert.equal(JSON.parse(await confirmTool({ pb: spelled, db: eventsDb(), transport }).run({ visit_id: 'v1' })).ok, true);
  assert.equal(transport.sent.at(-1).to, '+34611111111');
});

test('confirm_visit refuses a second send of the same body inside the hour, and not another visit of the lead', async () => {
  const recent = { id: 'act0', lead: 'lead1', tipo: 'whatsapp', direccion: 'saliente', __match: (f) => f.includes(`nota = '${ES_TEXT}'`) };
  const pb = fakeStore({ ...seed(), visitas: [pendingVisit, { ...pendingVisit, id: 'v2', cuando: '2026-10-26 10:00:00.000Z' }], actividades: [recent] });
  const db = eventsDb(); const transport = fakeTransport();
  const out = JSON.parse(await confirmTool({ pb, db, transport }).run({ visit_id: 'v1' }));
  assert.equal(out.reason, 'recently_sent');
  assert.equal(transport.sent.length, 0);
  assert.equal(pb.writes.length, 0);
  assert.equal(db.events.length, 0);
  const other = JSON.parse(await confirmTool({ pb, db, transport }).run({ visit_id: 'v2' }));
  assert.equal(other.ok, true);
  assert.match(transport.sent[0].text, /lunes, 26 de octubre/); // lang-sweep: allow
});

// -- E5: the chassis sends ---------------------------------------------------------------

// A chassis that remembers what it was asked and answers, or throws, a fixed way.
const fakeChassis = (answer) => {
  const posted = [];
  return { name: 'chassis', posted, sendWhatsapp: async (p) => { posted.push(p); if (answer instanceof Error) throw answer; return answer; } };
};
const chassisRefusal = (code, text, status = 422) => Object.assign(new Error(`chassis ${status}: ${code}`), { name: 'ChassisError', code, text, status, body: { ok: false, error: { code, text } } });
const SENT = { ok: true, envio_id: 'env1', actividad_id: 'actividades1', mensaje_id: 'SM9', estado: 'enviado', via: 'content' };

test('with a chassis, confirm_visit posts exactly the template payload with its own activity, marks the visit confirmed and audits the envio', async () => {
  const pb = fakeStore({ ...seed(), visitas: [pendingVisit] }); const db = eventsDb();
  const transport = fakeTransport(); const chassis = fakeChassis(SENT);
  const out = JSON.parse(await confirmTool({ pb, db, transport, chassis }).run({ visit_id: 'v1' }));

  assert.equal(out.ok, true);
  assert.equal(out.envio_id, 'env1');
  assert.equal(out.route, 'content');
  assert.equal(out.resultado, 'confirmada');
  // The transport is not used when the chassis is there.
  assert.equal(transport.sent.length, 0);
  assert.equal(chassis.posted.length, 1);
  assert.deepEqual(chassis.posted[0], {
    lead_id: 'lead1',
    plantilla: 'visita.confirmacion', // lang-sweep: allow
    variables: { nombre: 'Laura', propiedad: 'Ático en Chamberí', fecha: 'domingo, 25 de octubre', hora: '11:00' }, // lang-sweep: allow
    actividad_id: out.activity_id,
  });
  // The registered activity still goes first (the hour guard and the crash guard) and is the one the chassis is told about.
  const activityWrites = pb.writes.filter((w) => w.collection === 'actividades');
  assert.deepEqual(activityWrites, [{ op: 'create', collection: 'actividades', body: { lead: 'lead1', tipo: 'whatsapp', direccion: 'saliente', asunto: 'Confirmación de visita', nota: ES_TEXT, estado_envio: 'registrado' } }]); // lang-sweep: allow
  assert.equal(pb.rows.visitas.get('v1').resultado, 'confirmada');
  // The chassis owns the activity's enviado and the lead's ultimo_contacto; the bot does not write them twice.
  assert.equal(pb.rows.leads.get('lead1').ultimo_contacto, undefined);
  assert.deepEqual(db.events.map((e) => e.t), ['visita.confirmacion']);
  // `via` stays the bot's channel marker (the gates filter on it); the chassis's route is `route`.
  assert.deepEqual(db.events[0].p, { project_id: 14, contact_id: 8, via: 'whatsapp', visit_id: 'v1', lead_id: 'lead1', activity_id: out.activity_id, envio_id: 'env1', route: 'content' });
  const guard = pb.lists.find((l) => l.collection === 'actividades');
  assert.match(guard.filter, /nota = '/);
});

test('the chassis speaks the lead language too: the English lead gets English variables', async () => {
  const pb = fakeStore({ leads: [{ ...lead, idioma: 'en' }], propiedades: [property], visitas: [pendingVisit] }); // lang-sweep: allow
  const chassis = fakeChassis({ ...SENT, via: 'free_text' });
  const out = JSON.parse(await confirmTool({ pb, db: eventsDb(), transport: fakeTransport(), chassis }).run({ visit_id: 'v1' }));
  assert.equal(out.ok, true);
  assert.deepEqual(chassis.posted[0].variables, { nombre: 'Laura', propiedad: 'Ático en Chamberí', fecha: 'Sunday 25 October', hora: '11:00' }); // lang-sweep: allow
  assert.equal(out.route, 'free_text');
});

test('a chassis that does not answer is an unknown outcome: the registered row stays, nothing is marked, and the next turn is guarded', async () => {
  const pb = fakeStore({ ...seed(), visitas: [pendingVisit] }); const db = eventsDb(); const transport = fakeTransport();
  const timeout = Object.assign(new Error('chassis unreachable: chassis_timeout'), { name: 'ChassisError', code: 'chassis_timeout', text: 'no answer from the chassis in 20 s', status: 0, body: null });
  const out = JSON.parse(await confirmTool({ pb, db, transport, chassis: fakeChassis(timeout) }).run({ visit_id: 'v1' }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'send_unknown');
  assert.match(out.message, /may have gone out/);
  assert.match(out.message, /before sending again/);
  assert.doesNotMatch(out.message, /Nothing was sent/);
  // Only the registrado create: no PATCH to error (the chassis may still move it to enviado), the visit still pending.
  assert.deepEqual(pb.writes.map((w) => [w.op, w.collection]), [['create', 'actividades']]);
  assert.equal(pb.rows.actividades.get('actividades1').estado_envio, 'registrado');
  assert.equal(pb.rows.actividades.get('actividades1').nota, ES_TEXT);
  assert.equal(pb.rows.visitas.get('v1').resultado, 'pendiente');
  assert.deepEqual(db.events, [{ t: 'visita.confirmation_unknown', p: { project_id: 14, contact_id: 8, via: 'whatsapp', visit_id: 'v1', lead_id: 'lead1', activity_id: 'actividades1', code: 'chassis_timeout' } }]);
  // A 2xx with no usable body reads the same.
  const empty = Object.assign(new Error('chassis 200: chassis_200'), { name: 'ChassisError', code: 'chassis_200', text: 'HTTP 200 with no body', status: 200, body: null });
  assert.equal(JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [pendingVisit] }), db: eventsDb(), transport, chassis: fakeChassis(empty) }).run({ visit_id: 'v1' })).reason, 'send_unknown');
  // The next turn ("send it again") finds the registered row inside the hour and refuses.
  for (const r of pb.rows.actividades.values()) r.__match = (f) => f.includes(`nota = '${r.nota}'`);
  const chassis = fakeChassis(SENT);
  const again = JSON.parse(await confirmTool({ pb, db, transport, chassis }).run({ visit_id: 'v1' }));
  assert.equal(again.reason, 'recently_sent');
  assert.equal(chassis.posted.length, 0);
  assert.equal(transport.sent.length, 0);
});

test('a chassis 422 template_not_approved leaves the visit pending, turns the activity into an error and says the template is not approved', async () => {
  const pb = fakeStore({ ...seed(), visitas: [pendingVisit] }); const db = eventsDb();
  const transport = fakeTransport();
  const chassis = fakeChassis(chassisRefusal('template_not_approved', 'visita.confirmacion: content_estado=pending for es')); // lang-sweep: allow
  const out = JSON.parse(await confirmTool({ pb, db, transport, chassis }).run({ visit_id: 'v1' }));

  assert.equal(out.ok, false);
  assert.equal(out.reason, 'send_failed');
  assert.match(out.message, /not yet approved by Twilio/);
  assert.match(out.message, /24 hours/);
  assert.equal(transport.sent.length, 0);
  assert.equal(pb.rows.visitas.get('v1').resultado, 'pendiente');
  const activities = [...pb.rows.actividades.values()];
  assert.equal(activities.length, 1);
  assert.equal(activities[0].estado_envio, 'error');
  assert.equal(activities[0].nota, 'visita.confirmacion: content_estado=pending for es'); // lang-sweep: allow
  assert.deepEqual(db.events.map((e) => e.t), ['visita.confirmation_failed']);
  assert.deepEqual(db.events[0].p, { project_id: 14, contact_id: 8, via: 'whatsapp', visit_id: 'v1', lead_id: 'lead1', activity_id: activities[0].id, code: 'template_not_approved', error: 'visita.confirmacion: content_estado=pending for es' }); // lang-sweep: allow
  // outside_window reads the same to the model; a Twilio code or no_phone names its reason and masks numbers.
  const window = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [pendingVisit] }), db: eventsDb(), transport, chassis: fakeChassis(chassisRefusal('outside_window', 'no inbound in 24 h')) }).run({ visit_id: 'v1' }));
  assert.match(window.message, /not yet approved by Twilio/);
  const twilio = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [pendingVisit] }), db: eventsDb(), transport, chassis: fakeChassis(chassisRefusal('63024', 'Invalid To number +34611111111', 502)) }).run({ visit_id: 'v1' }));
  assert.match(twilio.message, /63024/);
  assert.doesNotMatch(twilio.message, /611111111/);
  assert.match(twilio.message, /still pending/);
});

test('with a chassis the console still refuses before anything is posted, and the guards keep their order', async () => {
  const chassis = fakeChassis(SENT);
  const consoleOnly = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [pendingVisit] }), db: eventsDb(), transport: { name: 'console', send: async () => ['console'] }, chassis }).run({ visit_id: 'v1' }));
  assert.equal(consoleOnly.reason, 'no_transport');
  const done = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [{ ...pendingVisit, resultado: 'confirmada' }] }), db: eventsDb(), transport: fakeTransport(), chassis }).run({ visit_id: 'v1' }));
  assert.equal(done.reason, 'already_confirmed');
  const noPhone = JSON.parse(await confirmTool({ pb: fakeStore({ leads: [{ ...lead, telefono: '12345678' }], visitas: [pendingVisit] }), db: eventsDb(), transport: fakeTransport(), chassis }).run({ visit_id: 'v1' }));
  assert.equal(noPhone.reason, 'no_phone');
  const recent = { id: 'act0', lead: 'lead1', __match: (f) => f.includes(`nota = '${ES_TEXT}'`) };
  const repeat = JSON.parse(await confirmTool({ pb: fakeStore({ ...seed(), visitas: [pendingVisit], actividades: [recent] }), db: eventsDb(), transport: fakeTransport(), chassis }).run({ visit_id: 'v1' }));
  assert.equal(repeat.reason, 'recently_sent');
  assert.equal(chassis.posted.length, 0);
});

test('a PocketBase failure after the chassis sent never sends again and names the envio', async () => {
  const pb = fakeStore({ ...seed(), visitas: [pendingVisit] }, { failUpdate: (c) => c === 'visitas' });
  const db = eventsDb(); const chassis = fakeChassis(SENT);
  const tools = buildTools({ pb, db, contact: agentContact, transport: fakeTransport(), chassis, now: () => NOW });
  const out = JSON.parse(await toolNamed(tools, 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(out.reason, 'sent_not_recorded');
  assert.match(out.message, /SM9/);
  assert.equal(chassis.posted.length, 1);
  assert.equal(db.events[0].t, 'visita.confirmation_unrecorded');
  assert.equal(db.events[0].p.envio_id, 'env1');
  const retry = JSON.parse(await toolNamed(tools, 'confirm_visit').run({ visit_id: 'v1' }));
  assert.equal(retry.reason, 'already_sent_this_turn');
  assert.equal(chassis.posted.length, 1);
});

test('send_template posts the key and the variables without an activity, audits the envio and returns the chassis body', async () => {
  const pb = fakeStore(seed()); const db = eventsDb(); const chassis = fakeChassis(SENT);
  const tool = toolNamed(buildTools({ pb, db, contact: agentContact, transport: fakeTransport(), chassis, now: () => NOW }), 'send_template');
  const out = JSON.parse(await tool.run({ lead_id: 'lead1', clave: 'visita.recordatorio', variables: { hora: '11:00' } })); // lang-sweep: allow
  assert.deepEqual(out, SENT);
  assert.deepEqual(chassis.posted, [{ lead_id: 'lead1', plantilla: 'visita.recordatorio', variables: { hora: '11:00' } }]); // lang-sweep: allow
  // The repeat guard reads the chassis's envios rows for this lead and key inside the hour.
  assert.equal(pb.lists.length, 1);
  assert.equal(pb.lists[0].collection, 'envios');
  assert.equal(pb.lists[0].filter, "lead = 'lead1' && plantilla.clave = 'visita.recordatorio' && estado != 'error' && created >= '2026-09-23 11:00:00.000Z'"); // lang-sweep: allow
  // The bot writes nothing: the chassis owns the activity and the envio.
  assert.equal(pb.writes.length, 0);
  assert.deepEqual(db.events, [{ t: 'plantilla.sent', p: { project_id: 14, contact_id: 8, via: 'whatsapp', lead_id: 'lead1', clave: 'visita.recordatorio', envio_id: 'env1', route: 'content' } }]); // lang-sweep: allow
  const bare = JSON.parse(await tool.run({ lead_id: 'lead1', clave: 'lead.nuevo' }));
  assert.equal(bare.ok, true);
  assert.deepEqual(chassis.posted[1].variables, {});
});

test('send_template refuses without a chassis, from the console and a repeat inside the hour, posting nothing', async () => {
  const chassis = fakeChassis(SENT);
  const run = (deps) => toolNamed(buildTools({ contact: agentContact, now: () => NOW, db: eventsDb(), ...deps }), 'send_template').run({ lead_id: 'lead1', clave: 'lead.nuevo' });
  const none = JSON.parse(await run({ pb: fakeStore(seed()), transport: fakeTransport() }));
  assert.equal(none.reason, 'no_chassis');
  const consoleOnly = JSON.parse(await run({ pb: fakeStore(seed()), transport: { name: 'console', send: async () => ['console'] }, chassis }));
  assert.equal(consoleOnly.reason, 'no_transport');
  const noTransport = JSON.parse(await run({ pb: fakeStore(seed()), chassis }));
  assert.equal(noTransport.reason, 'no_transport');
  const sentBefore = { id: 'env0', lead: 'lead1', __match: (f) => f.includes("plantilla.clave = 'lead.nuevo'") }; // lang-sweep: allow
  const repeat = JSON.parse(await run({ pb: fakeStore({ ...seed(), envios: [sentBefore] }), transport: fakeTransport(), chassis }));
  assert.equal(repeat.reason, 'recently_sent');
  assert.equal(chassis.posted.length, 0);
});

test('a chassis refusal of a template is audited with its code and told to the model', async () => {
  const db = eventsDb();
  const run = (chassis) => toolNamed(buildTools({ pb: fakeStore(seed()), db, contact: agentContact, transport: fakeTransport(), chassis, now: () => NOW }), 'send_template').run({ lead_id: 'lead1', clave: 'lead.nuevo' });
  const consent = JSON.parse(await run(fakeChassis(chassisRefusal('no_consent', 'marketing needs consent'))));
  assert.equal(consent.reason, 'send_failed');
  assert.equal(consent.code, 'no_consent');
  assert.match(consent.message, /no_consent: marketing needs consent/);
  const approval = JSON.parse(await run(fakeChassis(chassisRefusal('template_not_approved', 'content_estado=pending for es'))));
  assert.match(approval.message, /not yet approved by Twilio/);
  assert.deepEqual(db.events.map((e) => [e.t, e.p.code]), [['plantilla.send_failed', 'no_consent'], ['plantilla.send_failed', 'template_not_approved']]); // lang-sweep: allow
  assert.deepEqual(db.events[0].p, { project_id: 14, contact_id: 8, via: 'whatsapp', lead_id: 'lead1', clave: 'lead.nuevo', code: 'no_consent' });
  // No answer is an unknown outcome, not a failure: its own event, and the model is told not to retry blindly.
  const timeout = Object.assign(new Error('chassis unreachable'), { name: 'ChassisError', code: 'chassis_unreachable', text: 'fetch failed', status: 0, body: null });
  const unknown = JSON.parse(await run(fakeChassis(timeout)));
  assert.equal(unknown.reason, 'send_unknown');
  assert.equal(unknown.code, 'chassis_unreachable');
  assert.match(unknown.message, /may have gone out/);
  assert.deepEqual(db.events.at(-1), { t: 'plantilla.send_unknown', p: { project_id: 14, contact_id: 8, via: 'whatsapp', lead_id: 'lead1', clave: 'lead.nuevo', code: 'chassis_unreachable' } }); // lang-sweep: allow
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

test('request_feature records feature and contact ids as numbers, whatever pg handed back', async () => {
  const events = [];
  const db = {
    logEvent: async (t, p) => { events.push({ t, p }); },
    createFeature: async () => '102', // bigint comes back from pg as a string
    topicFor: async () => null,
  };
  const tool = toolNamed(buildTools({ pb: fakePb([]), db, contact: { ...contact, id: '7' } }), 'request_feature');
  await tool.run({ title: 'Export leads', description: 'A button that exports the leads to Excel' });
  assert.deepEqual(events, [{ t: 'feature.proposed', p: { feature_id: 102, project_id: 14, contact_id: 7, via: 'whatsapp' } }]);
});
