import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProgress, PROGRESS_WINDOW_HOURS, MAX_ATTEMPTS } from './progress.js';
import { createHandler } from './handle.js';

const NOW = Date.parse('2026-10-01T12:00:00Z');
const HOUR = 3_600_000;
const SINCE = '2026-09-24T00:00:00.000Z';
const PR = 'https://github.com/BroteaConnect/private-repo/pull/42';

/**
 * A platform database in memory: one feature asked for by one contact, the
 * ledger computed from the events it was given, as db.pendingProgress does.
 */
function fakeDb({ status = 'analyzing', locale = 'es', lastInboundAt = NOW - HOUR, crm = 'https://crm.example.test', topic = 331 } = {}) {
  const events = []; const messages = []; const calls = [];
  const feature = { feature_id: 102, title: 'Exportar leads a Excel', status, pr_url: PR, project_id: 14 };
  const contact = { contact_id: 7, phone: '+34600000000', display_name: 'Ana', locale, last_inbound_at: lastInboundAt == null ? null : new Date(lastInboundAt) };
  const db = {
    feature, contact, events, messages, calls,
    logEvent: async (t, p) => { events.push({ t, p }); },
    saveMessage: async (id, role, content) => { messages.push({ id, role, content }); },
    topicFor: async () => topic,
    crmUrl: async () => crm,
    siteUrl: async () => null,
    pendingProgress: async (args) => {
      calls.push(args);
      if (['proposed', 'awaiting_approval'].includes(feature.status)) return [];
      if (args.contactId != null && args.contactId !== contact.contact_id) return [];
      const told = [...new Set(events.filter((e) => e.t === 'feature.progress_notified' && e.p.feature_id === feature.feature_id && e.p.contact_id === contact.contact_id)
        .map((e) => `${e.p.stage}:${e.p.channel}`))];
      return [{ ...feature, ...contact, told }];
    },
  };
  return db;
}

const twilio = (fail = null) => {
  const sent = [];
  return { name: 'twilio', sent, send: async (to, text) => { if (fail) throw new Error(fail); sent.push({ to, text }); return ['SM1']; } };
};
const consoleTransport = () => { const sent = []; return { name: 'console', sent, send: async (to, text) => { sent.push({ to, text }); return ['console']; } }; };
const notifier = (err = null) => {
  const posts = [];
  const notify = async (topic, text) => { if (err) throw err; posts.push({ topic, text }); };
  return { posts, notify };
};
const make = (db, notify, extra = {}) => createProgress({ db, notify, log: () => {}, now: () => NOW, since: SINCE, ...extra });
const notified = (db) => db.events.filter((e) => e.t === 'feature.progress_notified');
const failures = (db) => db.events.filter((e) => e.t === 'feature.progress_notice_failed');

test('(a) inside the window the contact gets one WhatsApp and the ledger one whatsapp row', async () => {
  const db = fakeDb(); const tr = twilio(); const tg = notifier();
  await make(db, tg.notify).tick(tr);
  assert.deepEqual(tr.sent, [{ to: '+34600000000', text: 'Tu petición #102 «Exportar leads a Excel» ya está en marcha: la estamos construyendo.' }]); // lang-sweep: allow
  assert.deepEqual(notified(db).map((e) => e.p), [{ feature_id: 102, contact_id: 7, project_id: 14, status: 'analyzing', stage: 'started', channel: 'whatsapp', via: 'whatsapp' }]);
  assert.deepEqual(db.messages, [{ id: 7, role: 'assistant', content: tr.sent[0].text }]);
  assert.equal(tg.posts.length, 0);
  assert.deepEqual(db.calls[0], { since: SINCE });
});

test('(b) a second tick sends nothing again', async () => {
  const db = fakeDb(); const tr = twilio(); const tg = notifier();
  const p = make(db, tg.notify);
  await p.tick(tr);
  assert.equal(await p.tick(tr), 0);
  assert.equal(tr.sent.length, 1);
  assert.equal(notified(db).length, 1);
});

test('(c) analyzing → approved → implementing between ticks is one "started"', async () => {
  const db = fakeDb(); const tr = twilio(); const tg = notifier();
  const p = make(db, tg.notify);
  for (const status of ['analyzing', 'approved', 'implementing', 'in_review']) {
    db.feature.status = status;
    await p.tick(tr);
  }
  assert.equal(tr.sent.length, 1);
  assert.deepEqual(notified(db).map((e) => e.p.stage), ['started']);
});

test('(d) outside the window Twilio is never called; the team gets one Telegram line and the ledger a telegram row', async () => {
  const db = fakeDb({ lastInboundAt: NOW - 30 * HOUR }); const tr = twilio(); const tg = notifier();
  const p = make(db, tg.notify);
  await p.tick(tr);
  await p.tick(tr);
  assert.equal(tr.sent.length, 0);
  assert.equal(tg.posts.length, 1);
  assert.equal(tg.posts[0].topic, '331');
  assert.match(tg.posts[0].text, /Feature #102<\/b> «Exportar leads a Excel» está en <b>analyzing<\/b>/);
  assert.match(tg.posts[0].text, /se le avisará por WhatsApp en su próximo mensaje/); // lang-sweep: allow
  assert.match(tg.posts[0].text, /pull\/42/);
  assert.doesNotMatch(tg.posts[0].text, /600000000/);
  assert.deepEqual(notified(db).map((e) => e.p.channel), ['telegram']);
  // Never having written at all is the same as a window long closed.
  const never = fakeDb({ lastInboundAt: null }); const tr2 = twilio();
  await make(never, tg.notify).tick(tr2);
  assert.equal(tr2.sent.length, 0);
  assert.deepEqual(notified(never).map((e) => e.p.channel), ['telegram']);
});

test('the window edge is 23.5 h', async () => {
  const inside = fakeDb({ lastInboundAt: NOW - (PROGRESS_WINDOW_HOURS * HOUR - 60_000) }); const a = twilio();
  await make(inside, null).tick(a);
  assert.equal(a.sent.length, 1);
  const outside = fakeDb({ lastInboundAt: NOW - (PROGRESS_WINDOW_HOURS * HOUR + 60_000) }); const b = twilio();
  await make(outside, notifier().notify).tick(b);
  assert.equal(b.sent.length, 0);
});

test('(e) Telegram not configured: one failure event over several ticks and no ledger row', async () => {
  const db = fakeDb({ lastInboundAt: NOW - 30 * HOUR }); const tr = twilio();
  const tg = notifier(Object.assign(new Error('TELEGRAM_BOT_TOKEN is not set'), { notConfigured: true, code: 1 }));
  const p = make(db, tg.notify);
  for (let i = 0; i < 4; i++) await p.tick(tr);
  assert.deepEqual(failures(db).map((e) => e.p), [{ feature_id: 102, contact_id: 7, project_id: 14, status: 'analyzing', stage: 'started', channel: 'telegram', code: 'not_configured' }]);
  assert.equal(notified(db).length, 0);
  assert.equal(tr.sent.length, 0);
  // No notifier at all reads the same way.
  const bare = fakeDb({ lastInboundAt: NOW - 30 * HOUR });
  await make(bare, undefined).tick(tr);
  assert.equal(failures(bare)[0].p.code, 'not_configured');
});

test('(f) when the window opens later, WhatsApp delivers only the current stage', async () => {
  const db = fakeDb({ lastInboundAt: NOW - 30 * HOUR }); const tr = twilio(); const tg = notifier();
  const p = make(db, tg.notify);
  await p.tick(tr); // started → Telegram
  db.feature.status = 'deployed';
  await p.tick(tr); // live → Telegram
  assert.equal(tg.posts.length, 2);
  assert.match(tg.posts[1].text, /crm\.example\.test/);
  // The contact writes: their turn delivers what is owed now, not the past.
  db.contact.last_inbound_at = new Date(NOW - 60_000);
  await p.deliverFor({ id: 7 }, tr);
  assert.deepEqual(tr.sent.map((s) => s.text), ['Tu petición #102 «Exportar leads a Excel» ya está disponible: https://crm.example.test']); // lang-sweep: allow
  assert.deepEqual(notified(db).map((e) => `${e.p.stage}:${e.p.channel}`), ['started:telegram', 'live:telegram', 'live:whatsapp']);
  await p.tick(tr);
  assert.equal(tr.sent.length, 1);
});

test('(g) on the console the notice is printed and the ledger says printed', async () => {
  const db = fakeDb({ lastInboundAt: null }); const tr = consoleTransport(); const tg = notifier();
  await make(db, tg.notify).deliverFor({ id: 7 }, tr);
  assert.equal(tr.sent.length, 1);
  assert.deepEqual(notified(db).map((e) => e.p.channel), ['printed']);
  assert.equal(tg.posts.length, 0);
});

test('(h) Twilio 63016 is the window shut: Telegram instead, and Twilio is not tried again until the contact writes', async () => {
  const db = fakeDb(); const tg = notifier();
  let tries = 0;
  const tr = { name: 'twilio', send: async () => { tries++; throw new Error('Twilio 400: Failed to send freeform message because you are outside the allowed window (63016)'); } };
  const p = make(db, tg.notify);
  await p.tick(tr);
  await p.tick(tr);
  assert.equal(tries, 1);
  assert.equal(tg.posts.length, 1);
  assert.deepEqual(notified(db).map((e) => e.p.channel), ['telegram']);
  assert.equal(failures(db).length, 0);
  // A new inbound opens it again.
  db.contact.last_inbound_at = new Date(NOW - 1000);
  const ok = twilio();
  await p.tick(ok);
  assert.equal(ok.sent.length, 1);
  assert.deepEqual(notified(db).map((e) => e.p.channel), ['telegram', 'whatsapp']);
});

test('another Twilio failure is one failure event, retried after 1, 5 and 30 minutes, then left alone; never Telegram', async () => {
  const db = fakeDb(); const tg = notifier();
  let clock = NOW;
  let tries = 0;
  const tr = { name: 'twilio', send: async () => { tries++; throw new Error('Twilio 500: boom +34600000000 (20500)'); } };
  const p = make(db, tg.notify, { now: () => clock });
  await p.tick(tr);
  assert.equal(tries, 1);
  await p.tick(tr); // same minute: backing off
  assert.equal(tries, 1);
  clock += 60_000;
  await p.tick(tr);
  assert.equal(tries, 2);
  clock += 4 * 60_000;
  await p.tick(tr); // 4 of the 5 minutes
  assert.equal(tries, 2);
  clock += 60_000;
  await p.tick(tr);
  assert.equal(tries, MAX_ATTEMPTS);
  clock += 2 * HOUR; // well past the 30-minute wait, still inside the window
  await p.tick(tr);
  assert.equal(tries, MAX_ATTEMPTS, 'three attempts, then no more');
  assert.deepEqual(failures(db).map((e) => [e.p.channel, e.p.code]), [['whatsapp', '20500']]);
  assert.equal(tg.posts.length, 0);
  assert.equal(notified(db).length, 0);
});

test('a Telegram failure is capped at three attempts too', async () => {
  const db = fakeDb({ lastInboundAt: NOW - 30 * HOUR }); const tr = twilio();
  let clock = NOW; let posts = 0;
  const notify = async () => { posts++; throw Object.assign(new Error('curl failed'), { code: 7 }); };
  const p = make(db, notify, { now: () => clock });
  for (let i = 0; i < 10; i++) { await p.tick(tr); clock += HOUR; }
  assert.equal(posts, MAX_ATTEMPTS);
  assert.deepEqual(failures(db).map((e) => e.p.code), ['exit_7']);
  assert.equal(notified(db).length, 0);
});

test('a Twilio send that timed out may have gone out: an uncertain ledger row, never a second send', async () => {
  const db = fakeDb(); let clock = NOW; let tries = 0;
  const tr = { name: 'twilio', send: async () => { tries++; throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); } };
  const p = make(db, notifier().notify, { now: () => clock });
  await p.tick(tr);
  clock += HOUR;
  await p.tick(tr);
  assert.equal(tries, 1);
  assert.deepEqual(notified(db).map((e) => e.p), [{ feature_id: 102, contact_id: 7, project_id: 14, status: 'analyzing', stage: 'started', channel: 'whatsapp', via: 'whatsapp', uncertain: true }]);
  assert.equal(failures(db).length, 0);
  // An abort reads the same way.
  const db2 = fakeDb();
  await make(db2, null).tick({ name: 'twilio', send: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); } });
  assert.equal(notified(db2)[0].p.uncertain, true);
});

test('a Telegram script killed on its timeout may have posted: an uncertain telegram row, never a second post', async () => {
  const db = fakeDb({ lastInboundAt: NOW - 30 * HOUR }); const tr = twilio();
  let clock = NOW; let posts = 0;
  const notify = async () => { posts++; throw Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM' }); };
  const p = make(db, notify, { now: () => clock });
  await p.tick(tr);
  clock += HOUR;
  await p.tick(tr);
  assert.equal(posts, 1);
  assert.deepEqual(notified(db).map((e) => [e.p.channel, e.p.uncertain]), [['telegram', true]]);
  assert.equal(failures(db).length, 0);
});

test('a link with a double quote cannot leave its href', async () => {
  const db = fakeDb({ lastInboundAt: NOW - 30 * HOUR }); const tg = notifier();
  db.feature.pr_url = 'https://example.test/pr"><b>x';
  await make(db, tg.notify).tick(twilio());
  assert.match(tg.posts[0].text, /href="https:\/\/example\.test\/pr&quot;&gt;&lt;b&gt;x"/);
});

test('the Telegram line goes out after the phone\'s queue is released', async () => {
  const db = fakeDb({ lastInboundAt: NOW - 30 * HOUR });
  const order = [];
  const runFor = async (phone, fn) => { order.push('queue in'); const r = await fn(); order.push('queue out'); return r; };
  const notify = async () => { order.push('telegram'); };
  await make(db, notify).tick(twilio(), runFor);
  assert.deepEqual(order, ['queue in', 'queue out', 'telegram']);
});

test('(i) proposed and awaiting_approval are not news', async () => {
  for (const status of ['proposed', 'awaiting_approval']) {
    const db = fakeDb({ status }); const tr = twilio(); const tg = notifier();
    await make(db, tg.notify).tick(tr);
    assert.equal(tr.sent.length + tg.posts.length + db.events.length, 0, status);
  }
});

test('(j) an English contact gets English copy, rejected included', async () => {
  const db = fakeDb({ locale: 'en', status: 'rejected' }); const tr = twilio();
  await make(db, null).tick(tr);
  assert.deepEqual(tr.sent.map((s) => s.text), ['Your request #102 “Exportar leads a Excel” won\'t be done for now; if you like, tell me another way to put it.']);
  assert.equal(notified(db)[0].p.stage, 'rejected');
});

test('(k) deployed without a known URL uses the _nourl copy, and the PR never reaches the contact', async () => {
  const db = fakeDb({ status: 'deployed', crm: null }); const tr = twilio();
  await make(db, null).tick(tr);
  assert.deepEqual(tr.sent.map((s) => s.text), ['Tu petición #102 «Exportar leads a Excel» ya está disponible.']); // lang-sweep: allow
  for (const s of [...tr.sent.map((x) => x.text), ...db.messages.map((m) => m.content)]) assert.doesNotMatch(s, /github|pull/);
});

test('one row throwing never stops the others', async () => {
  const db = fakeDb(); const tr = twilio();
  const first = { ...db.feature, ...db.contact, told: [] };
  const second = { ...first, feature_id: 103 };
  db.pendingProgress = async () => [first, second];
  const events = db.events;
  // The ledger write for the first row fails after its send: that row throws.
  db.logEvent = async (t, p) => { if (t === 'feature.progress_notified' && p.feature_id === 102) throw new Error('db hiccup'); events.push({ t, p }); };
  await make(db, null).deliverFor({ id: 7 }, tr);
  assert.equal(tr.sent.length, 2);
  assert.match(tr.sent[1].text, /#103/);
  assert.deepEqual(notified(db).map((e) => e.p.feature_id), [103]);
});

test('each notice fits in one Twilio chunk, even with a long title and URL', async () => {
  const db = fakeDb({ status: 'deployed', crm: `https://${'c'.repeat(200)}.example.test` }); const tr = twilio();
  db.feature.title = 'T'.repeat(5000);
  await make(db, null).tick(tr);
  assert.ok(tr.sent[0].text.length <= 1500, `${tr.sent[0].text.length} chars`);
});

test('the poller runs each contact inside its phone queue, and the notice lands after the turn\'s reply', async () => {
  const db = fakeDb(); const tr = twilio();
  const contact = { id: 7, phone: '+34600000000', display_name: 'Ana', role: 'manager', locale: 'es', project_id: 14, project_slug: 'inmobiliaria' };
  const progress = make(db, null);
  let release;
  const gate = new Promise((r) => { release = r; });
  const handler = createHandler({
    config: { historyTurns: 5 }, log: () => {},
    db: { ...db, findContact: async () => contact, loadHistory: async () => [] },
    pocketBaseFor: () => ({}),
    agents: { reply: async () => { await gate; return 'respuesta'; } },
    progress,
  });
  const turn = handler.handle({ from: 'whatsapp:+34600000000', text: 'hola', providerMessageId: 'SMx' }, tr);
  await new Promise((r) => setImmediate(r));
  const tick = progress.tick(tr, handler.runFor);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tr.sent.length, 0, 'nothing goes out while the turn is in flight');
  release();
  await Promise.all([turn, tick]);
  // The turn's own deliverFor sent the notice after the reply; the queued tick re-read the ledger and sent nothing.
  assert.deepEqual(tr.sent.map((s) => s.text), ['respuesta', 'Tu petición #102 «Exportar leads a Excel» ya está en marcha: la estamos construyendo.']); // lang-sweep: allow
  assert.deepEqual(db.messages.map((m) => m.content), ['hola', 'respuesta', tr.sent[1].text]);
  assert.equal(notified(db).length, 1);
});

test('a progress failure after the reply never costs the turn', async () => {
  const db = fakeDb(); const tr = twilio();
  const contact = { id: 7, phone: '+34600000000', locale: 'es', project_id: 14, project_slug: 'inmobiliaria' };
  const handler = createHandler({
    config: { historyTurns: 5 }, log: () => {},
    db: { ...db, findContact: async () => contact, loadHistory: async () => [] },
    pocketBaseFor: () => ({}),
    agents: { reply: async () => 'ok' },
    progress: { deliverFor: async () => { throw new Error('db down'); } },
  });
  assert.equal(await handler.handle({ from: 'whatsapp:+34600000000', text: 'hola' }, tr), 'ok');
});
