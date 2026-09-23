import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, TRANSCRIPT_CHARS_MAX, telegramFailure } from './handle.js';

const contact = { id: 7, phone: '+34600000000', display_name: 'Ana', role: 'manager', locale: 'es', project_id: 14, project_slug: 'inmobiliaria', project_name: 'Inmobiliaria' };

function fakeDb() {
  const events = []; const messages = [];
  return {
    events, messages,
    logEvent: async (t, p) => { events.push({ t, p }); },
    findContact: async (phone) => (phone === contact.phone ? contact : null),
    contactsPerProject: async () => [],
    loadHistory: async () => messages.map(({ role, content }) => ({ role, content })),
    saveMessage: async (id, role, content) => { messages.push({ id, role, content }); },
  };
}
const fakeTransport = () => { const sent = []; return { sent, send: async (to, text) => { sent.push({ to, text }); } }; };
const config = { historyTurns: 30 };
// The real handler resolves PocketBase credentials per project slug from
// ~/.config/brotea; tests must not depend on what this machine has.
const pocketBaseFor = (slug) => (slug === 'inmobiliaria' ? { slug } : null);

test('unknown senders get nothing back and leave an event', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'x' }, log: () => {} });
  const r = await h.handle({ from: 'whatsapp:+10000000000', text: 'hola' }, tr);
  assert.equal(r, null);
  assert.equal(tr.sent.length, 0);
  assert.equal(db.events[0].t, 'whatsapp.unknown_sender');
  assert.equal(db.events[0].p.phone, '+10000000000');
});

test('a known contact is answered, both turns remembered, and the reply logged', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const agents = { reply: async (c, text) => `eco: ${text}` };
  const h = createHandler({ config, db, pocketBaseFor, agents, log: () => {} });
  const r = await h.handle({ from: 'whatsapp:+34600000000', text: '  leads sin contactar ' }, tr);
  assert.equal(r, 'eco: leads sin contactar');
  assert.deepEqual(tr.sent, [{ to: '+34600000000', text: 'eco: leads sin contactar' }]);
  assert.deepEqual(db.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(db.events.at(-1).t, 'whatsapp.replied');
});

test('messages from one phone are answered in order, each seeing the previous', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const agents = { reply: async (c, text) => { await new Promise((r) => setTimeout(r, text === 'a' ? 30 : 1)); return `${(await db.loadHistory()).length}:${text}`; } };
  const h = createHandler({ config, db, pocketBaseFor, agents, log: () => {} });
  const [a, b] = await Promise.all([
    h.handle({ from: contact.phone, text: 'a' }, tr),
    h.handle({ from: contact.phone, text: 'b' }, tr),
  ]);
  assert.equal(a, '1:a');
  assert.equal(b, '3:b');
});

test('a Twilio redelivery of the same MessageSid is handled once', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  let called = 0;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { called++; return 'x'; } }, log: () => {} });
  const inbound = { from: contact.phone, text: 'hola', providerMessageId: 'SM1' };
  const [a, b] = await Promise.all([h.handle(inbound, tr), h.handle(inbound, tr)]);
  assert.deepEqual([a, b], ['x', null]);
  assert.equal(await h.handle(inbound, tr), null);
  assert.equal(called, 1);
  assert.equal(tr.sent.length, 1);
  assert.equal(db.messages.filter((m) => m.role === 'user').length, 1);
  // a message without a sid (the console) is never mistaken for a duplicate
  await h.handle({ from: contact.phone, text: 'otra' }, tr);
  await h.handle({ from: contact.phone, text: 'otra' }, tr);
  assert.equal(called, 3);
});

test('an agent failure becomes a fixed apology and an event, not silence', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { throw new Error('boom'); } }, log: () => {} });
  await h.handle({ from: contact.phone, text: 'hola' }, tr);
  assert.equal(tr.sent.length, 1);
  assert.equal(db.events.at(-1).t, 'whatsapp.reply_failed');
  assert.match(db.events.at(-1).p.error, /boom/);
});

test('an empty or media-only message gets the fixed answer without a model call', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  let called = 0;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { called++; return 'x'; } }, log: () => {} });
  await h.handle({ from: contact.phone, text: '', hasMedia: true }, tr);
  assert.equal(called, 0);
  assert.equal(tr.sent.length, 1);
});

test('the transport that answers the turn is the one the agent gets to send with', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  let seen;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async (c, text, deps) => { seen = deps; return 'x'; } }, log: () => {} });
  await h.handle({ from: contact.phone, text: 'hola' }, tr);
  assert.equal(seen.transport, tr);
  assert.deepEqual(seen.pb, { slug: 'inmobiliaria' });
});

// -- Voice notes are heard as text -----------------------------------------------------------------

const voice = { url: 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1', contentType: 'audio/ogg' };
const audioTransport = (bytes = Buffer.from('OggS')) => {
  const tr = fakeTransport();
  tr.fetched = [];
  tr.fetchMedia = async (url) => { tr.fetched.push(url); return { bytes, contentType: 'audio/ogg' }; };
  return tr;
};
const fakeTranscriber = (text = 'quiero ver los leads de hoy') => {
  const calls = [];
  return { calls, enabled: true, transcribe: async (input) => { calls.push(input); return { text, seconds: 4.2 }; } };
};

test('a voice note with no transcriber gets the "not yet" line and an event, and the model is never called', async () => {
  const db = fakeDb(); const tr = audioTransport();
  let called = 0;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { called++; return 'x'; } }, log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, tr);
  assert.equal(r, 'Todavía no puedo escuchar notas de voz; escríbeme el mensaje y lo atiendo.'); // lang-sweep: allow
  assert.deepEqual(tr.sent, [{ to: contact.phone, text: r }]);
  assert.equal(called, 0);
  assert.equal(tr.fetched.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.audio_unavailable']);
  assert.deepEqual(db.events[0].p, { contact_id: 7, project_id: 14, via: 'whatsapp' });
  assert.equal(db.messages.length, 0);
});

test('a voice note is transcribed, logged by size only, then answered as the text it says', async () => {
  const db = fakeDb(); const tr = audioTransport(); const transcriber = fakeTranscriber();
  const agents = { reply: async (c, text) => `eco: ${text}` };
  const h = createHandler({ config, db, pocketBaseFor, agents, transcriber, log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', providerMessageId: 'MM1', hasMedia: true, media: [voice] }, tr);
  assert.equal(r, 'eco: quiero ver los leads de hoy');
  assert.deepEqual(tr.fetched, [voice.url]);
  assert.equal(transcriber.calls.length, 1);
  assert.equal(transcriber.calls[0].language, 'es');
  assert.equal(transcriber.calls[0].contentType, 'audio/ogg');
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.transcribed', 'whatsapp.replied']);
  assert.deepEqual(db.events[0].p, { contact_id: 7, project_id: 14, via: 'whatsapp', chars: 27, seconds: 4.2, content_type: 'audio/ogg' });
  assert.equal(JSON.stringify(db.events).includes('quiero'), false);
  assert.equal(db.events[1].p.contact_id, 7);
  assert.equal(db.events[1].p.chars_in, 27);
  assert.deepEqual(db.messages.map((m) => [m.role, m.content]), [['user', '🎤 quiero ver los leads de hoy'], ['assistant', r]]);
  assert.deepEqual(tr.sent, [{ to: contact.phone, text: r }]);
});

test('a download or transcription failure is said in one line and logged without the words', async () => {
  const db = fakeDb();
  let called = 0;
  const agents = { reply: async () => { called++; return 'x'; } };
  const down = audioTransport();
  down.fetchMedia = async () => { throw new Error('Twilio media 404: download failed for +34600000000'); };
  const h = createHandler({ config, db, pocketBaseFor, agents, transcriber: fakeTranscriber(), log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, down);
  assert.equal(r, 'No he podido escuchar la nota de voz; ¿me lo escribes?');
  assert.deepEqual(down.sent, [{ to: contact.phone, text: r }]);
  assert.equal(db.events.at(-1).t, 'whatsapp.audio_failed');
  assert.match(db.events.at(-1).p.error, /Twilio media 404/);
  assert.doesNotMatch(db.events.at(-1).p.error, /600000000/);
  assert.equal(db.events.at(-1).p.status, null);

  const tr = audioTransport();
  const broken = { enabled: true, transcribe: async () => { throw Object.assign(new Error('Groq 429: rate limited'), { status: 429 }); } };
  const h2 = createHandler({ config, db, pocketBaseFor, agents, transcriber: broken, log: () => {} });
  await h2.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, tr);
  assert.equal(db.events.at(-1).t, 'whatsapp.audio_failed');
  assert.equal(db.events.at(-1).p.status, 429);
  const silent = { enabled: true, transcribe: async () => ({ text: '' }) };
  const h3 = createHandler({ config, db, pocketBaseFor, agents, transcriber: silent, log: () => {} });
  assert.match(await h3.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, tr), /No he podido escuchar/);
  assert.match(db.events.at(-1).p.error, /empty transcript/);
  assert.equal(called, 0);
  assert.equal(db.messages.length, 0);
});

test('a long transcript is cut before the model and the history, and the event says so', async () => {
  const db = fakeDb(); const tr = audioTransport();
  const transcriber = fakeTranscriber('x'.repeat(TRANSCRIPT_CHARS_MAX + 500));
  let got;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async (c, text) => { got = text; return 'ok'; } }, transcriber, log: () => {} });
  await h.handle({ from: contact.phone, text: '', media: [voice] }, tr);
  assert.equal(got.length, TRANSCRIPT_CHARS_MAX);
  assert.equal(db.messages[0].content, `🎤 ${'x'.repeat(TRANSCRIPT_CHARS_MAX)}`);
  assert.equal(db.events[0].t, 'whatsapp.transcribed');
  assert.equal(db.events[0].p.chars, TRANSCRIPT_CHARS_MAX);
  assert.equal(db.events[0].p.truncated, true);
  // A short one is not marked at all.
  const db2 = fakeDb();
  const h2 = createHandler({ config, db: db2, pocketBaseFor, agents: { reply: async () => 'ok' }, transcriber: fakeTranscriber('corto'), log: () => {} });
  await h2.handle({ from: contact.phone, text: '', media: [voice] }, tr);
  assert.equal('truncated' in db2.events[0].p, false);
});

test('the form\'s signed content type wins over the storage header, and a failed fixed reply is an event, not a throw', async () => {
  const db = fakeDb(); const transcriber = fakeTranscriber();
  const tr = audioTransport();
  tr.fetchMedia = async () => ({ bytes: Buffer.from('OggS'), contentType: 'application/octet-stream' });
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'ok' }, transcriber, log: () => {} });
  await h.handle({ from: contact.phone, text: '', media: [voice] }, tr);
  assert.equal(transcriber.calls[0].contentType, 'audio/ogg');
  assert.equal(db.events[0].p.content_type, 'audio/ogg');

  const mute = { send: async () => { throw new Error('Twilio 400: +34600000000 is unreachable'); } };
  const h2 = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'ok' }, log: () => {} });
  assert.equal(await h2.handle({ from: contact.phone, text: '', media: [voice] }, mute), null);
  assert.deepEqual(db.events.slice(-2).map((e) => e.t), ['whatsapp.audio_unavailable', 'whatsapp.reply_failed']);
  assert.doesNotMatch(db.events.at(-1).p.error, /600000000/);
  assert.equal(db.events.at(-1).p.contact_id, 7);
});

test('a transport with no media download (the console) fails the audio turn softly', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'x' }, transcriber: fakeTranscriber(), log: () => {} });
  assert.match(await h.handle({ from: contact.phone, text: '', media: [voice] }, tr), /No he podido escuchar/);
  assert.equal(db.events.at(-1).t, 'whatsapp.audio_failed');
  assert.match(db.events.at(-1).p.error, /cannot fetch media/);
});

test('a picture or a document from a contact still gets the text-only line; a stranger\'s voice note is dropped', async () => {
  const db = fakeDb(); const tr = audioTransport(); const transcriber = fakeTranscriber();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'x' }, transcriber, log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', hasMedia: true, media: [{ url: voice.url, contentType: 'image/jpeg' }] }, tr);
  assert.equal(r, 'Solo leo texto por ahora. Cuéntame en un mensaje qué necesitas.'); // lang-sweep: allow
  assert.equal(tr.fetched.length, 0);
  assert.equal(transcriber.calls.length, 0);
  assert.equal(db.events.length, 0);

  const s = await h.handle({ from: 'whatsapp:+10000000000', text: '', hasMedia: true, media: [voice] }, tr);
  assert.equal(s, null);
  assert.equal(tr.fetched.length, 0);
  assert.equal(transcriber.calls.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.unknown_sender']);
});

// -- Unknown senders become leads when the inbound project is known ---------------------------

const project = { id: 14, name: 'Inmobiliaria', slug: 'inmobiliaria' };
const stranger = '+34611222333';

/** A CRM in memory: leads found by the last nine digits, settings by key, writes recorded. */
function fakePb({ leads = [], settings = {}, users = {}, envios = [], campanas = {} } = {}) {
  const writes = [];
  let seq = 0;
  return {
    writes, leads,
    list: async (collection, { filter }) => {
      if (collection === 'settings') {
        const key = /key = '([^']+)'/.exec(filter)?.[1];
        return key in settings ? [{ key, value: settings[key] }] : [];
      }
      if (collection === 'leads') {
        const digits = /telefono ~ '([^']+)'/.exec(filter)?.[1];
        return leads.filter((l) => String(l.telefono).includes(digits));
      }
      if (collection === 'envios') {
        // Honour the clauses the handler writes, so a wrong filter is a failing test.
        const lead = /lead = '([^']+)'/.exec(filter)?.[1];
        const canal = /canal = '([^']+)'/.exec(filter)?.[1];
        const since = /created >= '([^']+)'/.exec(filter)?.[1];
        const states = [...filter.matchAll(/estado = '([^']+)'/g)].map((m) => m[1]);
        const withCampaign = filter.includes("campana != ''");
        return envios
          .filter((e) => (!lead || e.lead === lead) && (!canal || e.canal === canal) && (!since || e.created >= since)
            && (!states.length || states.includes(e.estado)) && (!withCampaign || e.campana))
          .sort((a, b) => b.created.localeCompare(a.created));
      }
      return [];
    },
    getOne: async (collection, id) => {
      if (collection === 'users' && users[id]) return users[id];
      if (collection === 'campanas' && campanas[id]) return campanas[id];
      throw new Error(`${collection} ${id}: 404`);
    },
    create: async (collection, body) => {
      const row = { id: `${collection}${++seq}`.padEnd(15, '0'), ...body };
      writes.push({ op: 'create', collection, body });
      if (collection === 'leads') leads.push(row);
      return row;
    },
    update: async (collection, id, body) => {
      writes.push({ op: 'update', collection, id, body });
      const row = leads.find((l) => l.id === id);
      if (row) Object.assign(row, body);
      return row ?? { id, ...body };
    },
  };
}

function strangerDb({ inbound = [project] } = {}) {
  const db = fakeDb();
  db.projectBySlug = async (slug) => (slug === project.slug ? project : null);
  db.contactsPerProject = async () => inbound.map((p) => ({ ...p, contacts: 2 }));
  db.siteUrl = async () => 'https://inmobiliaria.example';
  db.crmUrl = async () => 'https://crm-inmobiliaria.example';
  db.topicFor = async () => 4242;
  db.agentContact = async () => null;
  // The events this run logged are the record the handler reads back. An
  // event with `a` came from another actor; like db.js (pinned by
  // db.test.mjs) only the campaign job's agent events count.
  const counts = (x) => (x.a ?? 'whatsapp') === 'whatsapp' || (x.a === 'agent' && x.p.via === 'campaign' && x.p.job === 'campanas');
  db.latestEvent = async (type, leadId, hours, match = {}) => {
    const e = [...db.events].reverse().find((x) => counts(x) && x.t === type && x.p.lead_id === leadId && Object.entries(match).every(([k, v]) => x.p[k] === v));
    return e ? { payload: e.p, created_at: new Date() } : null;
  };
  return db;
}
const fakeNotify = () => { const sent = []; const fn = async (topic, text) => { sent.push({ topic, text }); }; fn.sent = sent; return fn; };
const strangerHandler = ({ db, pb, notify, cfg = { ...config, inboundProject: 'inmobiliaria' } }) =>
  createHandler({ config: cfg, db, pocketBaseFor: () => pb, agents: { reply: async () => { throw new Error('the model must never see a stranger'); } }, notify, log: () => {}, warn: () => {} });

test('an unknown sender with text becomes a lead, is asked for consent, and the team hears', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const notify = fakeNotify();
  const pb = fakePb({ settings: { 'agentes.guardia': { v: 1, text: 'abcdefghij12345' }, 'negocio.razonSocial': { v: 1, text: 'Casas del Sur' } }, users: { abcdefghij12345: { id: 'abcdefghij12345', name: 'Marta' } } });
  const h = strangerHandler({ db, pb, notify });
  const r = await h.handle({ from: `whatsapp:${stranger}`, text: 'Hola, busco un piso en el centro <3', profileName: ' Pepe ' }, tr);

  const created = pb.writes.find((w) => w.op === 'create' && w.collection === 'leads').body;
  assert.equal(created.origen, 'whatsapp');
  assert.equal(created.nombre, 'Pepe');
  assert.equal(created.telefono, stranger);
  assert.equal(created.etapa, 'nuevo');
  assert.equal(created.idioma, 'es');
  assert.equal(created.canal_preferido, 'whatsapp');
  assert.equal(created.consentimiento, false);
  assert.equal(created.asignado, 'abcdefghij12345');

  const types = db.events.map((e) => e.t);
  assert.deepEqual(types, ['lead.created', 'lead.consent_requested']);
  // The first message is an inbound activity too: the chassis infers the lead's open window from it.
  const act = pb.writes.find((w) => w.collection === 'actividades');
  assert.deepEqual(act.body, { lead: pb.leads[0].id, tipo: 'whatsapp', direccion: 'entrante', nota: 'Hola, busco un piso en el centro <3', estado_envio: 'registrado' });
  assert.ok(pb.writes.indexOf(act) > pb.writes.findIndex((w) => w.collection === 'leads'));
  for (const e of db.events) { assert.equal(e.p.via, 'whatsapp'); assert.equal(e.p.lead_id, pb.leads[0].id); assert.equal(e.p.project_id, 14); }
  assert.equal(db.events[0].p.origen, 'whatsapp');
  assert.equal(db.events[0].p.assigned, true);
  assert.equal(db.events[0].p.contact_id, null);
  assert.equal(db.events[1].p.text, r);

  assert.equal(tr.sent.length, 1);
  assert.equal(tr.sent[0].to, stranger);
  assert.equal(tr.sent[0].text, r);
  assert.match(r, /Casas del Sur/);
  assert.match(r, /responde SÍ/);
  assert.match(r, /BAJA/);
  assert.match(r, /https:\/\/inmobiliaria\.example\/privacidad/);
  assert.ok(r.length <= 300, `consent text of ${r.length} chars`);

  assert.equal(notify.sent.length, 1);
  assert.equal(notify.sent[0].topic, '4242');
  assert.match(notify.sent[0].text, /Nuevo lead por WhatsApp: <b>Pepe<\/b> · asignado a Marta/);
  assert.match(notify.sent[0].text, /&lt;3/);
  assert.match(notify.sent[0].text, /crm-inmobiliaria\.example/);
  assert.doesNotMatch(notify.sent[0].text, /611222333/);
});

test('an English first message gets the English copy and a placeholder name without a profile', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'Hi, looking for a flat with 2 bedrooms' }, tr);
  assert.equal(pb.leads[0].nombre, 'WhatsApp contact');
  assert.equal(pb.leads[0].idioma, 'en');
  assert.equal(pb.leads[0].asignado, undefined);
  assert.match(r, /reply YES/);
  assert.equal(db.events[0].p.assigned, false);
});

test('the second message finds the lead, and SÍ turns consent on with the text that was shown', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const notify = fakeNotify(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify });
  await h.handle({ from: stranger, text: 'hola, busco piso' }, tr);
  await h.handle({ from: stranger, text: ' sí. ' }, tr);
  assert.equal(pb.writes.filter((w) => w.op === 'create' && w.collection === 'leads').length, 1);
  const upd = pb.writes.find((w) => w.op === 'update').body;
  assert.equal(upd.consentimiento, true);
  assert.match(upd.consentimiento_en, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(upd.consentimiento_texto.length <= 300);
  assert.equal(upd.consentimiento_texto, tr.sent[0].text);
  assert.equal(db.events.at(-1).t, 'lead.consent_given');
  assert.equal(db.events.at(-1).p.lead_id, pb.leads[0].id);
  assert.equal(tr.sent.length, 2);
  assert.match(tr.sent[1].text, /Gracias/);
  assert.equal(notify.sent.length, 1);
});

test('BAJA from a known lead turns consent off and confirms in one line', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  const pb = fakePb({ leads: [{ id: 'lead000000000001', nombre: 'Ana', telefono: '611 222 333', idioma: 'es', consentimiento: true }] }); // lang-sweep: allow
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'BAJA' }, tr);
  const upd = pb.writes.find((w) => w.op === 'update');
  assert.equal(upd.id, 'lead000000000001');
  assert.equal(upd.body.consentimiento, false);
  assert.deepEqual(db.events.map((e) => e.t), ['lead.consent_revoked']);
  assert.equal(r, 'Hecho: no volveremos a escribirte.');
  assert.equal(r.split('\n').length, 1);
});

test('a plain message from a lead is logged as an inbound activity; consent is asked again only after a day', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  db.latestEvent = async () => ({ payload: { text: 'asked an hour ago' } });
  const pb = fakePb({ leads: [{ id: 'lead000000000001', nombre: 'Ana', telefono: '+34611222333', idioma: 'en', consentimiento: false }] }); // lang-sweep: allow
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  assert.equal(await h.handle({ from: stranger, text: 'any news?' }, tr), null);
  const act = pb.writes.find((w) => w.collection === 'actividades').body;
  assert.deepEqual(act, { lead: 'lead000000000001', tipo: 'whatsapp', direccion: 'entrante', nota: 'any news?', estado_envio: 'registrado' });
  assert.deepEqual(db.events.map((e) => e.t), ['lead.message_received']);
  assert.equal(tr.sent.length, 0);

  db.latestEvent = async () => null;
  const r = await h.handle({ from: stranger, text: 'hello?' }, tr);
  assert.match(r, /reply YES/);
  assert.equal(db.events.at(-1).t, 'lead.consent_requested');
  assert.equal(db.events.at(-1).p.text, r);
});

test('a yes from a lead who was never asked, or who already consented, is a plain message, not a consent record', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  const pb = fakePb({ leads: [
    { id: 'lead000000000001', nombre: 'Ana', telefono: '+34611222333', idioma: 'es', consentimiento: true, consentimiento_texto: 'web form evidence' }, // lang-sweep: allow
    { id: 'lead000000000002', nombre: 'Bea', telefono: '+34611222444', idioma: 'es', consentimiento: false }, // lang-sweep: allow
  ] });
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  await h.handle({ from: stranger, text: 'sí' }, tr);
  assert.equal(pb.writes.filter((w) => w.op === 'update').length, 0);
  assert.equal(pb.leads[0].consentimiento_texto, 'web form evidence');
  assert.deepEqual(db.events.map((e) => e.t), ['lead.message_received']);
  assert.equal(tr.sent.length, 0);

  const r = await h.handle({ from: '+34611222444', text: 'ok' }, tr);
  assert.equal(pb.writes.filter((w) => w.op === 'update').length, 0);
  assert.deepEqual(db.events.slice(1).map((e) => e.t), ['lead.message_received', 'lead.consent_requested']);
  assert.match(r, /responde SÍ/);
  assert.equal(await h.handle({ from: '+34611222444', text: 'sí' }, tr), 'Gracias. Tomamos nota y te escribimos en cuanto tengamos algo que encaje contigo.'); // lang-sweep: allow
  assert.equal(pb.leads[1].consentimiento, true);
  assert.equal(pb.leads[1].consentimiento_texto, r);
});

test('a send that fails leaves the lead and the team line but no consent request on record, and no phone in the error', async () => {
  const db = strangerDb(); const notify = fakeNotify(); const pb = fakePb();
  const tr = { send: async () => { throw new Error('Twilio 400: To number +34611222333 is not a valid WhatsApp user (63003)'); } };
  const h = strangerHandler({ db, pb, notify });
  assert.equal(await h.handle({ from: stranger, text: 'hola' }, tr), null);
  assert.equal(pb.leads.length, 1);
  assert.deepEqual(db.events.map((e) => e.t), ['lead.created', 'whatsapp.reply_failed']);
  assert.doesNotMatch(db.events[1].p.error, /611222333/);
  assert.match(db.events[1].p.error, /\+…/);
  assert.equal(notify.sent.length, 1);
});

test('the consent request without a public site drops the where-to-read sentence', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  db.siteUrl = async () => null;
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.doesNotMatch(r, /privacidad|\{url\}/);
  assert.match(r, /responde SÍ/);
});

test('two projects with contacts and no configured slug: strangers are dropped and the ambiguity is said once', async () => {
  const db = strangerDb({ inbound: [project, { id: 15, name: 'Other', slug: 'other' }] }); const tr = fakeTransport(); const pb = fakePb();
  const warnings = [];
  const h = createHandler({ config: { ...config, inboundProject: null }, db, pocketBaseFor: () => pb, agents: { reply: async () => 'x' }, log: () => {}, warn: (m) => warnings.push(m) });
  await h.handle({ from: stranger, text: 'hola' }, tr);
  await h.handle({ from: '+34611222444', text: 'hola' }, tr);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.inbound_project_ambiguous', 'whatsapp.unknown_sender', 'whatsapp.unknown_sender']);
  assert.deepEqual(db.events[0].p.project_ids, [14, 15]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /WHATSAPP_INBOUND_PROJECT/);

  const db2 = strangerDb();
  const h2 = createHandler({ config: { ...config, inboundProject: 'nope' }, db: db2, pocketBaseFor: () => pb, agents: { reply: async () => 'x' }, log: () => {}, warn: () => {} });
  await h2.handle({ from: stranger, text: 'hola' }, tr);
  assert.deepEqual(db2.events.map((e) => e.t), ['whatsapp.inbound_project_unknown', 'whatsapp.unknown_sender']);
  assert.equal(db2.events[0].p.slug, 'nope');
});

test('a lead whose phone only matches on its tail is not the same person', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  const pb = fakePb({ leads: [{ id: 'lead000000000001', nombre: 'Other', telefono: '+44611222333', consentimiento: true }] });
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.equal(pb.leads.length, 2);
  assert.equal(db.events[0].t, 'lead.created');
});

test('with no inbound project, a stranger is dropped as before', async () => {
  const db = strangerDb({ inbound: [project, { id: 15, name: 'Other', slug: 'other' }] }); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify(), cfg: { ...config, inboundProject: null } });
  assert.equal(await h.handle({ from: stranger, text: 'hola' }, tr), null);
  assert.equal(pb.writes.length, 0);
  assert.equal(tr.sent.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.inbound_project_ambiguous', 'whatsapp.unknown_sender']);
});

test('with exactly one project holding contacts, that project takes the stranger', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify(), cfg: { ...config, inboundProject: null } });
  await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.equal(db.events[0].t, 'lead.created');
  assert.equal(db.events[0].p.project_id, 14);
});

test('the fourth message in an hour from a stranger is silence and a rate-limit event without the phone', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  for (const text of ['hola', 'sigo aquí', '¿hay alguien?']) await h.handle({ from: stranger, text }, tr); // lang-sweep: allow
  const before = { sent: tr.sent.length, writes: pb.writes.length };
  assert.equal(await h.handle({ from: stranger, text: 'hola?' }, tr), null);
  assert.equal(tr.sent.length, before.sent);
  assert.equal(pb.writes.length, before.writes);
  const ev = db.events.at(-1);
  assert.equal(ev.t, 'whatsapp.unknown_rate_limited');
  assert.equal(ev.p.n, 4);
  assert.equal(JSON.stringify(ev.p).includes('611222333'), false);

  // An opt-out is never rate-limited away: the fourth message being BAJA still lands.
  const r = await h.handle({ from: stranger, text: 'BAJA' }, tr);
  assert.equal(r, 'Hecho: no volveremos a escribirte.');
  assert.equal(db.events.at(-1).t, 'lead.consent_revoked');
  assert.equal(pb.leads[0].consentimiento, false);
  // And a stranger the CRM never saw who writes only "STOP" gets no lead.
  const pb2 = fakePb(); const db2 = strangerDb();
  const h2 = strangerHandler({ db: db2, pb: pb2, notify: fakeNotify() });
  assert.equal(await h2.handle({ from: '+34611222555', text: 'STOP' }, tr), null);
  assert.equal(pb2.leads.length, 0);
  assert.deepEqual(db2.events.map((e) => e.t), ['whatsapp.unknown_sender']);
});

test('a media-only or empty message from a stranger stays silent, and the model is never called', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  assert.equal(await h.handle({ from: stranger, text: '', hasMedia: true }, tr), null);
  assert.equal(await h.handle({ from: stranger, text: '   ' }, tr), null);
  assert.equal(tr.sent.length, 0);
  assert.equal(pb.writes.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.unknown_sender', 'whatsapp.unknown_sender']);
});

test('without a company name in settings, the consent request names the project up to its tagline', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  db.projectBySlug = async () => ({ ...project, name: 'Inmobiliaria — gestión de leads y propiedades' }); // lang-sweep: allow
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.match(r, /^Hola, somos Inmobiliaria\. /);
});

test('a Telegram failure never costs the stranger their consent request', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: async () => { throw new Error('telegram down'); } });
  const r = await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.match(r, /responde SÍ/);
  assert.deepEqual(db.events.map((e) => e.t), ['lead.created', 'lead.consent_requested']);
});

// -- A reply to a campaign is linked to it and the agent is told ------------------------------

const NOW = Date.parse('2026-09-23T12:00:00.000Z');
const HOUR = 3_600_000;
const stamp = (hoursAgo) => new Date(NOW - hoursAgo * HOUR).toISOString().replace('T', ' ');
const LEAD_ID = 'lead000000000001';
const AGENT_ID = 'agentuser000001';
const envio = (id, hoursAgo, extra = {}) => ({ id, lead: LEAD_ID, campana: 'camp00000000001', canal: 'whatsapp', estado: 'entregado', created: stamp(hoursAgo), ...extra });
const agentRow = (inboundHoursAgo) => ({ id: 31, phone: '+34699000111', display_name: 'Luis', locale: 'es', user_id: AGENT_ID, last_inbound_at: inboundHoursAgo == null ? null : new Date(NOW - inboundHoursAgo * HOUR) });

function campaignSetup({ envios = [envio('envio0000000001', 3)], lead = {}, settings = {}, contact = agentRow(2), notify = fakeNotify(), transport = fakeTransport() } = {}) {
  const db = strangerDb();
  db.agentContact = async (projectId, userId) => (contact && userId === contact.user_id && projectId === 14 ? contact : null);
  const pb = fakePb({
    leads: [{ id: LEAD_ID, nombre: 'Ana', telefono: '+34611222333', idioma: 'es', consentimiento: true, asignado: AGENT_ID, ...lead }], // lang-sweep: allow
    envios, settings, campanas: { camp00000000001: { id: 'camp00000000001', nombre: 'Pisos de otoño' } }, // lang-sweep: allow
    users: { [AGENT_ID]: { id: AGENT_ID, name: 'Luis' }, guardia00000001: { id: 'guardia00000001', name: 'Marta' } },
  });
  const h = createHandler({ config: { ...config, inboundProject: 'inmobiliaria' }, db, pocketBaseFor: () => pb, agents: { reply: async () => { throw new Error('the model must never see a lead'); } }, notify, log: () => {}, warn: () => {}, now: () => NOW });
  return { db, pb, h, notify, transport, say: (text) => h.handle({ from: stranger, text }, transport) };
}
const ev = (db, type) => db.events.filter((e) => e.t === type);
const noPhone = (db) => { for (const e of db.events) assert.doesNotMatch(JSON.stringify(e.p), /611222333|699000111/); };

test('a reply after a delivered campaign send is linked with the right ids, and the agent in their window is told on WhatsApp', async () => {
  const { db, pb, say, transport, notify } = campaignSetup();
  assert.equal(await say('Me interesa el de la calle Mayor'), null);
  const act = pb.writes.find((w) => w.collection === 'actividades');
  assert.equal(act.body.campana, 'camp00000000001');
  assert.equal(act.body.direccion, 'entrante');
  assert.deepEqual(db.events.map((e) => e.t), ['lead.message_received', 'campana.reply_linked', 'campana.reply_notice']);
  assert.equal(ev(db, 'lead.message_received')[0].p.campana_id, 'camp00000000001');
  const linked = ev(db, 'campana.reply_linked')[0].p;
  assert.deepEqual(linked, {
    project_id: 14, via: 'whatsapp', lead_id: LEAD_ID, campana_id: 'camp00000000001', envio_id: 'envio0000000001', envio_estado: 'entregado',
    actividad_id: 'actividades1'.padEnd(15, '0'), hours_since_send: 3, agent_user_id: AGENT_ID, notice_due: true,
  });
  const notice = ev(db, 'campana.reply_notice')[0].p;
  assert.equal(notice.whatsapp, 'sent');
  assert.equal(notice.telegram, 'not_needed');
  assert.equal(notice.notified, true);
  assert.equal(notice.agent_contact_id, 31);
  assert.equal(notice.actividad_id, linked.actividad_id);
  assert.deepEqual(transport.sent.map((m) => m.to), ['+34699000111']);
  assert.match(transport.sent[0].text, /Ana ha respondido a la campaña «Pisos de otoño»: «Me interesa el de la calle Mayor»/); // lang-sweep: allow
  // The agent's history keeps that they were told, never the lead's words.
  assert.deepEqual(db.messages.map((m) => [m.id, m.role, m.content]), [[31, 'assistant', 'Te avisé de que Ana respondió a la campaña «Pisos de otoño».']]); // lang-sweep: allow
  assert.equal(notify.sent.length, 0);
  noPhone(db);
});

test('error, registrado, email and eight-day-old sends never link', async () => {
  for (const e of [envio('e1', 3, { estado: 'error' }), envio('e2', 3, { estado: 'registrado' }), envio('e3', 3, { canal: 'email' }), envio('e4', 8 * 24), envio('e5', 3, { campana: '' })]) {
    const { db, pb, say, transport, notify } = campaignSetup({ envios: [e] });
    await say('hola');
    assert.deepEqual(db.events.map((x) => x.t), ['lead.message_received'], `${e.id} linked`);
    assert.equal('campana_id' in db.events[0].p, false);
    assert.equal('campana' in pb.writes.find((w) => w.collection === 'actividades').body, false);
    assert.equal(transport.sent.length + notify.sent.length, 0);
  }
});

test('a newer live send beats a newer simulated one; a simulated one links only alone', async () => {
  const { db, say } = campaignSetup({ envios: [envio('live00000000001', 30, { estado: 'enviado' }), envio('simu00000000001', 2, { estado: 'simulado' })] });
  await say('hola');
  assert.equal(ev(db, 'campana.reply_linked')[0].p.envio_id, 'live00000000001');
  assert.equal(ev(db, 'campana.reply_linked')[0].p.hours_since_send, 30);
  const alone = campaignSetup({ envios: [envio('simu00000000001', 2, { estado: 'simulado' })] });
  await alone.say('hola');
  assert.equal(ev(alone.db, 'campana.reply_linked')[0].p.envio_estado, 'simulado');
});

test('outside the agent\'s window no WhatsApp is attempted and Telegram hears it, without the phone', async () => {
  for (const contact of [agentRow(30), agentRow(null)]) {
    const { db, say, transport, notify } = campaignSetup({ contact });
    await say('¿Sigue disponible?'); // lang-sweep: allow
    assert.equal(transport.sent.length, 0);
    const notice = ev(db, 'campana.reply_notice')[0].p;
    assert.equal(notice.whatsapp, 'outside_window');
    assert.equal(notice.telegram, 'sent');
    assert.equal(notice.notified, true);
    assert.equal(notify.sent.length, 1);
    assert.equal(notify.sent[0].topic, '4242');
    assert.match(notify.sent[0].text, /<b>Ana<\/b> · campaña <b>Pisos de otoño<\/b> · agente Luis · «¿Sigue disponible\?»/); // lang-sweep: allow
    assert.match(notify.sent[0].text, /crm-inmobiliaria\.example/);
    assert.doesNotMatch(notify.sent[0].text, /611222333|699000111/);
    noPhone(db);
  }
});

test('a Telegram that throws is recorded as a failure code, never its text, and the link and the activity stay', async () => {
  // execFile's message quotes the command line: the lead's name and words.
  const notify = async () => { throw Object.assign(new Error('Command failed: notify-telegram.sh 4242 Ana «hola secreto»\nTELEGRAM_BOT_TOKEN is not set'), { code: 1, notConfigured: true }); };
  const { db, pb, say } = campaignSetup({ contact: agentRow(48), notify });
  assert.equal(await say('hola secreto'), null);
  assert.equal(pb.writes.find((w) => w.collection === 'actividades').body.campana, 'camp00000000001');
  assert.equal(ev(db, 'campana.reply_linked').length, 1);
  const notice = ev(db, 'campana.reply_notice')[0].p;
  assert.equal(notice.telegram, 'failed');
  assert.equal(notice.telegram_error, 'not_configured');
  assert.equal(notice.notified, false);
  assert.doesNotMatch(JSON.stringify(notice), /secreto|Ana/);
  noPhone(db);
});

test('a Telegram failure is only ever one of four codes', () => {
  assert.equal(telegramFailure({ notConfigured: true, code: 1 }), 'not_configured');
  assert.equal(telegramFailure({ killed: true, signal: 'SIGTERM', code: null }), 'timeout');
  assert.equal(telegramFailure({ code: 1 }), 'exit_1');
  assert.equal(telegramFailure({ code: 'ENOENT' }), 'spawn_error');
  assert.equal(telegramFailure(new Error('anything at all')), 'spawn_error');
});

test('an envios read that fails never costs the lead their opt-out, their activity or their consent reminder', async () => {
  const broken = (setup) => {
    const list = setup.pb.list;
    setup.pb.list = async (collection, opts) => { if (collection === 'envios') throw new Error('PocketBase GET envios → 400 bad filter'); return list(collection, opts); };
    return setup;
  };
  const off = broken(campaignSetup());
  assert.equal(await off.say('BAJA'), 'Hecho: no volveremos a escribirte.');
  assert.equal(off.pb.leads[0].consentimiento, false);
  assert.deepEqual(off.db.events.map((e) => e.t), ['campana.link_failed', 'lead.consent_revoked']);
  assert.deepEqual(off.db.events[0].p, { project_id: 14, lead_id: LEAD_ID, error: 'PocketBase GET envios → 400 bad filter' });
  assert.equal('campana_id' in off.db.events[1].p, false);

  const plain = broken(campaignSetup({ lead: { consentimiento: false } }));
  const r = await plain.say('¿hay algo nuevo?');
  assert.match(r, /responde SÍ/);
  assert.equal(plain.pb.writes.filter((w) => w.collection === 'actividades').length, 1);
  assert.deepEqual(plain.db.events.map((e) => e.t), ['campana.link_failed', 'lead.message_received', 'lead.consent_requested']);
  assert.equal(plain.notify.sent.length, 0);
});

test('an agent or dedupe lookup that fails still links the reply, and a notice is still attempted', async () => {
  const s1 = campaignSetup();
  s1.pb.getOne = async () => { throw new Error('users 500'); };
  s1.pb.list = ((list) => async (collection, opts) => { if (collection === 'settings') throw new Error('settings 500'); return list(collection, opts); })(s1.pb.list);
  s1.db.latestEvent = async () => { throw new Error('db down'); };
  await s1.say('hola');
  const linked = ev(s1.db, 'campana.reply_linked')[0].p;
  assert.equal(linked.notice_due, true);
  assert.equal(linked.agent_user_id, AGENT_ID); // the assignee's id stands even when its name cannot be read
  assert.equal(ev(s1.db, 'campana.reply_notice')[0].p.whatsapp, 'sent');

  const s2 = campaignSetup({ lead: { asignado: '' } });
  s2.pb.list = ((list) => async (collection, opts) => { if (collection === 'settings') throw new Error('settings 500'); return list(collection, opts); })(s2.pb.list);
  await s2.say('hola');
  assert.equal(ev(s2.db, 'campana.reply_linked')[0].p.agent_user_id, null);
  assert.equal(ev(s2.db, 'campana.reply_notice')[0].p.whatsapp, 'no_agent');
});

test('a notice that reached nobody does not silence the next reply\'s', async () => {
  const { db, say } = campaignSetup({ contact: agentRow(48), notify: async () => { throw Object.assign(new Error('x'), { code: 1 }); } });
  await say('hola');
  await say('¿sigue ahí?'); // lang-sweep: allow
  assert.deepEqual(ev(db, 'campana.reply_linked').map((e) => e.p.notice_due), [true, true]);
  assert.deepEqual(ev(db, 'campana.reply_notice').map((e) => [e.p.telegram_error, e.p.notified]), [['exit_1', false], ['exit_1', false]]);
});

test('a history write that fails after the WhatsApp notice went out is still a sent notice, with no Telegram', async () => {
  const { db, say, notify, transport } = campaignSetup();
  db.saveMessage = async () => { throw new Error('insert failed'); };
  await say('hola');
  const notice = ev(db, 'campana.reply_notice')[0].p;
  assert.equal(notice.whatsapp, 'sent');
  assert.equal(notice.telegram, 'not_needed');
  assert.equal(notice.notified, true);
  assert.equal(transport.sent.length, 1);
  assert.equal(notify.sent.length, 0);
});

test('the console prints the notice, which is not a notification unless Telegram went out', async () => {
  const printed = []; const transport = { name: 'console', send: async (to, text) => { printed.push(text); } };
  const run = campaignSetup({ transport, notify: async () => { throw new Error('down'); } });
  await run.say('hola');
  let notice = ev(run.db, 'campana.reply_notice')[0].p;
  assert.equal(notice.whatsapp, 'printed');
  assert.equal(notice.telegram, 'failed');
  assert.equal(notice.notified, false);
  assert.equal(printed.length, 1);
  assert.deepEqual(run.db.messages.map((m) => m.role), ['assistant']);

  const ok = campaignSetup({ transport });
  await ok.say('hola');
  notice = ev(ok.db, 'campana.reply_notice')[0].p;
  assert.equal(notice.whatsapp, 'printed');
  assert.equal(notice.telegram, 'sent');
  assert.equal(notice.notified, true);
});

test('a second reply within a day is linked but the agent is not told twice', async () => {
  const { db, pb, say, transport } = campaignSetup();
  await say('hola');
  await say('¿me llamas?');
  assert.equal(pb.writes.filter((w) => w.collection === 'actividades' && w.body.campana === 'camp00000000001').length, 2);
  const linked = ev(db, 'campana.reply_linked');
  assert.deepEqual(linked.map((e) => e.p.notice_due), [true, false]);
  assert.equal(ev(db, 'campana.reply_notice').length, 1);
  assert.equal(transport.sent.length, 1);
});

test('SÍ and BAJA after a campaign carry its id and send no notice', async () => {
  const yes = campaignSetup({ lead: { consentimiento: false } });
  yes.db.events.push({ t: 'lead.consent_requested', p: { lead_id: LEAD_ID, text: 'asked' } });
  assert.match(await yes.say('sí'), /Gracias/);
  assert.deepEqual(yes.db.events.slice(1).map((e) => e.t), ['lead.consent_given']);
  assert.equal(yes.db.events.at(-1).p.campana_id, 'camp00000000001');
  assert.equal(yes.notify.sent.length, 0);
  assert.equal(yes.pb.writes.filter((w) => w.collection === 'actividades').length, 0);

  const off = campaignSetup();
  assert.equal(await off.say('BAJA'), 'Hecho: no volveremos a escribirte.');
  assert.deepEqual(off.db.events.map((e) => [e.t, e.p.campana_id]), [['lead.consent_revoked', 'camp00000000001']]);
  assert.deepEqual(off.transport.sent.map((m) => m.to), [stranger]);
  assert.equal(off.notify.sent.length, 0);
});

// What the campaign runner (run-jobs.mjs record()) leaves after the CU-15 request.
const campaignRequest = (extra = {}) => ({ a: 'agent', t: 'lead.consent_requested', p: {
  slug: 'inmobiliaria', job: 'campanas', project_id: 14, via: 'campaign', lead_id: LEAD_ID, campana_id: 'camp00000000001',
  text: 'Casas del Sur: ¿quieres recibir nuestras novedades por WhatsApp? Responde SÍ.', ...extra, // lang-sweep: allow
} });

test('a SÍ to the consent request a campaign sent turns consent on with the campaign\'s exact text', async () => {
  const s = campaignSetup({ lead: { consentimiento: false } });
  const asked = campaignRequest();
  s.db.events.push(asked);
  assert.match(await s.say('sí'), /Gracias/);
  const upd = s.pb.writes.find((w) => w.op === 'update' && w.collection === 'leads').body;
  assert.equal(upd.consentimiento, true);
  assert.equal(upd.consentimiento_texto, asked.p.text);
  assert.equal(s.pb.leads[0].consentimiento, true);
  assert.deepEqual(s.db.events.slice(1).map((e) => e.t), ['lead.consent_given']);
});

test('a campaign consent request within 24 h holds the reminder back', async () => {
  const s = campaignSetup({ lead: { consentimiento: false } });
  s.db.events.push(campaignRequest());
  await s.say('hola');
  assert.equal(ev(s.db, 'lead.consent_requested').length, 1);
  assert.equal(s.transport.sent.filter((m) => m.to === stranger).length, 0);
});

test('an agent event that is not the campaign job\'s is no consent request: SÍ is a plain message and the request goes out', async () => {
  for (const extra of [{ via: 'crm' }, { job: 'other' }]) {
    const s = campaignSetup({ lead: { consentimiento: false } });
    s.db.events.push(campaignRequest(extra));
    await s.say('sí');
    assert.equal(s.pb.writes.filter((w) => w.op === 'update' && w.collection === 'leads').length, 0);
    assert.equal(s.pb.leads[0].consentimiento, false);
    assert.deepEqual(s.db.events.slice(1).map((e) => e.t).filter((t) => t.startsWith('lead.')), ['lead.message_received', 'lead.consent_requested']);
  }
});

test('with no assignee and no one on duty the notice is no_agent and goes to Telegram; the on-duty agent stands in otherwise', async () => {
  const none = campaignSetup({ lead: { asignado: '' } });
  await none.say('hola');
  const notice = ev(none.db, 'campana.reply_notice')[0].p;
  assert.equal(notice.whatsapp, 'no_agent');
  assert.equal(notice.agent_user_id, null);
  assert.equal(notice.telegram, 'sent');
  assert.equal(ev(none.db, 'campana.reply_linked')[0].p.agent_user_id, null);
  assert.match(none.notify.sent[0].text, /agente nadie/);

  const duty = campaignSetup({ lead: { asignado: '' }, settings: { 'agentes.guardia': { v: 1, text: 'guardia00000001' } } });
  await duty.say('hola');
  const n2 = ev(duty.db, 'campana.reply_notice')[0].p;
  assert.equal(n2.agent_user_id, 'guardia00000001');
  assert.equal(n2.whatsapp, 'no_contact');
  assert.match(duty.notify.sent[0].text, /agente Marta/);
});

test('a WhatsApp notice that fails records the Twilio code and falls back to Telegram', async () => {
  const transport = { name: 'twilio', send: async () => { throw new Error('Twilio 400: +34699000111 outside window (63016)'); } };
  const { db, say, notify } = campaignSetup({ transport });
  await say('hola');
  const notice = ev(db, 'campana.reply_notice')[0].p;
  assert.equal(notice.whatsapp, 'failed');
  assert.equal(notice.whatsapp_code, '63016');
  assert.equal(notice.telegram, 'sent');
  assert.equal(notify.sent.length, 1);
  assert.equal(db.messages.length, 0);
  noPhone(db);
});

test('a new lead whose activity and its failure event both fail to write still gets the consent request', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const create = pb.create;
  pb.create = async (collection, body) => { if (collection === 'actividades') throw new Error('actividades 500'); return create(collection, body); };
  const logEvent = db.logEvent;
  db.logEvent = async (type, payload) => { if (type === 'whatsapp.activity_failed') throw new Error('db down'); return logEvent(type, payload); };
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  assert.match(await h.handle({ from: stranger, text: 'hola' }, tr), /responde SÍ/);
  assert.deepEqual(db.events.map((e) => e.t), ['lead.created', 'lead.consent_requested']);
});
