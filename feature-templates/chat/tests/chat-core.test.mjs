// What the project's chat decides, without a browser. The page that paints it
// is exercised by composing an app and building it (the platform CI's canary).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EVENTS, STAGES, decide, evaluate, islandEvent, leavesOf, originOf, receiptOf, route, safeHref,
  validateCard, validateReply, wordsOf,
} from '../shared/src/lib/chat-core.mjs';

const manifest = JSON.parse(readFileSync(new URL('../feature.json', import.meta.url), 'utf8'));

const block = (over = {}) => ({
  schema: 2,
  label: { es: 'Visitas de hoy', en: "Today's visits" },
  kind: 'query',
  render: 'a2ui',
  thresholds: { act: 0.9, ask: 0.6 },
  receipt: 'chassis',
  examples: { es: ['qué visitas tengo hoy'], en: ['what visits do I have today'] }, // lang-sweep: allow — what somebody types
  ...over,
});
const lockOf = (features) => ({ features });

test('a leaf comes from the lockfile, and a feature with no chat block has none', () => {
  const leaves = leavesOf(lockOf({
    db: { version: '1.3.0' },
    visits: { version: '1.0.0', stage: 'fruit', chat: block() },
  }), 'es');
  assert.deepEqual(leaves.map((l) => l.id), ['visits']);
  assert.equal(leaves[0].label, 'Visitas de hoy');
  assert.equal(leavesOf(lockOf({ visits: { stage: 'fruit', chat: block() } }), 'en')[0].label, "Today's visits");
  assert.equal(leavesOf(lockOf({ visits: { stage: 'fruit', chat: block() } }), 'fr', 'es')[0].label, 'Visitas de hoy');
  assert.deepEqual(leavesOf(null, 'es'), []);
  assert.deepEqual(leavesOf({}, 'es'), []);
});

test('maturity is a state: a bud has no button, a flower is a test', () => {
  const of = (stage) => leavesOf(lockOf({ visits: { stage, chat: block() } }), 'es');
  assert.deepEqual(of('bud'), []);
  assert.deepEqual(of('nonsense'), []);
  assert.deepEqual(of(undefined), []);
  assert.equal(of('flower')[0].simulated, true);
  assert.equal(of('fruit')[0].simulated, false);
  assert.equal(of('ripe')[0].simulated, false);
  assert.deepEqual(STAGES, ['bud', 'flower', 'fruit', 'ripe']);
});

test('a leaf that asks for a later stage, or for consent, is not offered', () => {
  const of = (stage, requires) => leavesOf(lockOf({ m: { stage, chat: block({ requires }) } }), 'es').length;
  assert.equal(of('flower', ['stage>=fruit']), 0);
  assert.equal(of('fruit', ['stage>=fruit']), 1);
  assert.equal(of('ripe', ['stage>=fruit']), 1);
  // Nobody checks consent yet, so the requirement is honoured the only way
  // it can be: by not offering the leaf.
  assert.equal(of('ripe', ['consent']), 0);
  assert.equal(of('ripe', ['consent', 'stage>=fruit']), 0);
});

test('the router knows the sentences a leaf declared, in every language, and nothing else', () => {
  const leaves = leavesOf(lockOf({
    visits: { stage: 'fruit', chat: block() },
    plant: { stage: 'fruit', chat: block({ kind: 'action', dryRun: true, examples: { es: ['quiero plantar una feature'] } }) }, // lang-sweep: allow — what somebody types
  }), 'es');
  assert.deepEqual(route('¿Qué visitas tengo hoy?', leaves), { leaf: 'visits', p: 1 }); // lang-sweep: allow — what somebody types
  assert.deepEqual(route('what visits do I have today', leaves), { leaf: 'visits', p: 1 });
  assert.equal(route('quiero plantar una feature', leaves).leaf, 'plant');
  assert.deepEqual(route('zzz', leaves), { leaf: null, p: 0 });
  assert.deepEqual(route('', leaves), { leaf: null, p: 0 });
  assert.deepEqual(route('anything', []), { leaf: null, p: 0 });
});

test('accents, case, filler and plurals do not change what a sentence means', () => {
  assert.deepEqual(wordsOf('¿Qué VISITAS tengo hoy?'), wordsOf('que visita tengo hoy')); // lang-sweep: allow — what somebody types
  assert.deepEqual(wordsOf('the features of the project'), wordsOf('feature project'));
  // Singular and plural are one word, in both languages, whichever ending the plural takes.
  for (const [one, many] of [['feature', 'features'], ['cliente', 'clientes'], ['funcion', 'funciones'], ['visit', 'visits'], ['mes', 'meses']]) {
    assert.deepEqual(wordsOf(one), wordsOf(many), `${one} / ${many}`);
  }
  assert.deepEqual(wordsOf(''), []);
  assert.deepEqual(wordsOf(null), []);
});

test('confidence decides what the chat does', () => {
  const leaves = leavesOf(lockOf({ visits: { stage: 'fruit', chat: block() } }), 'es');
  assert.equal(decide({ leaf: 'visits', p: 0.95 }, leaves), 'act');
  assert.equal(decide({ leaf: 'visits', p: 0.9 }, leaves), 'act');
  assert.equal(decide({ leaf: 'visits', p: 0.7 }, leaves), 'ask');
  assert.equal(decide({ leaf: 'visits', p: 0.6 }, leaves), 'ask');
  assert.equal(decide({ leaf: 'visits', p: 0.59 }, leaves), 'none');
  assert.equal(decide({ leaf: 'gone', p: 1 }, leaves), 'none');
  assert.equal(decide({ leaf: null, p: 0 }, leaves), 'none');
});

test("G-chat-4: the brick's own leaf has ten Spanish sentences and the router tells them apart", () => {
  assert.ok(manifest.chat.examples.es.length >= 10, 'ten sentences in Spanish before a leaf may bear fruit');
  const leaves = leavesOf(lockOf({ chat: { stage: manifest.stage, chat: manifest.chat } }), 'es');
  const result = evaluate(leaves);
  assert.equal(result.total, manifest.chat.examples.es.length + manifest.chat.examples.en.length);
  assert.ok(result.precision >= 0.85, `router precision ${result.precision} over ${result.total}: ${JSON.stringify(result.misses)}`);
});

test('the evaluation counts a sentence that lands on another leaf as a miss', () => {
  const leaves = leavesOf(lockOf({
    a: { stage: 'fruit', chat: block({ examples: { es: ['abrir agenda hoy', 'ver agenda hoy'] } }) },
    b: { stage: 'fruit', chat: block({ examples: { es: ['abrir agenda hoy mismo', 'enviar mensaje cliente'] } }) },
  }), 'es');
  const result = evaluate(leaves);
  assert.equal(result.total, 4);
  assert.ok(result.misses.some((m) => m.leaf === 'b' && m.got === 'a'), JSON.stringify(result.misses));
  assert.ok(result.precision < 1);
  assert.equal(evaluate([]).precision, 1);
});

test('the card catalog is closed', () => {
  const card = {
    type: 'card', title: 'Visits', source: 'CRM',
    rows: [{ lead: '10:30', text: 'Marta', pill: { text: 'confirmed', tone: 'ok' } }, { text: 'Iker' }],
    note: 'two to confirm',
    action: { id: 'confirm', label: 'Confirm both' },
    link: { href: '/visits', label: 'Open' },
  };
  assert.deepEqual(validateCard(card), []);
  assert.deepEqual(validateCard({ type: 'card', title: 'Only a title' }), []);
  const bad = (over) => validateCard({ ...card, ...over });
  assert.ok(bad({ html: '<b>hi</b>' }).some((e) => e.includes('unknown key')));
  assert.ok(bad({ color: 'red' }).some((e) => e.includes('unknown key')));
  assert.ok(bad({ type: 'table' }).length);
  assert.ok(bad({ title: '' }).length);
  assert.ok(bad({ rows: [{ lead: 'no text' }] }).length);
  assert.ok(bad({ rows: [{ text: 'x', pill: { text: 'y', tone: 'purple' } }] }).length);
  assert.ok(bad({ rows: Array.from({ length: 51 }, () => ({ text: 'x' })) }).length);
  assert.ok(bad({ action: { id: 'Not An Id', label: 'x' } }).length);
  assert.ok(bad({ action: { id: 'go' } }).length);
  assert.ok(bad({ link: { href: 'javascript:alert(1)', label: 'x' } }).length);
  assert.ok(validateCard(null).length);
  assert.ok(validateCard([]).length);
  assert.ok(validateCard('card').length);
});

test('a leaf may answer with one question instead of a card', () => {
  assert.deepEqual(validateReply({ type: 'ask', text: 'What do you want to plant?' }), []);
  assert.ok(validateReply({ type: 'ask' }).length);
  assert.ok(validateReply({ type: 'ask', text: 'x'.repeat(301) }).length);
  assert.ok(validateReply({ type: 'ask', text: 'x', html: '<b>' }).length);
  assert.deepEqual(validateReply({ type: 'card', title: 'ok' }), []);
  assert.ok(validateReply(undefined).length);
});

test('the chat opens https and paths of this app, and nothing else', () => {
  for (const ok of ['https://acme.example/jobs/1', '/visits', '/en/visits?day=today']) assert.equal(safeHref(ok), true, ok);
  for (const no of ['javascript:alert(1)', 'http://acme.example', '//evil.example/x', 'data:text/html,x', 'visits', '', null, 42]) {
    assert.equal(safeHref(no), false, String(no));
  }
  // What a browser would read as another site although it starts like a path.
  for (const no of ['/\\evil.example', '/\t/evil.example', '/\n/evil.example', '\\\\evil.example', '/a b', ' /visits', 'https://acme.example/a\\b', 'java\tscript:alert(1)']) {
    assert.equal(safeHref(no), false, JSON.stringify(no));
  }
});

test('an island says one of six things, and anything else is dropped', () => {
  assert.equal(EVENTS.length, 6);
  for (const type of EVENTS.filter((e) => e !== 'brotea:resize')) {
    assert.deepEqual(islandEvent({ type, detail: { a: 1 } }), { type, detail: { a: 1 } });
  }
  assert.equal(islandEvent({ type: 'brotea:steal', detail: {} }), null);
  assert.equal(islandEvent({ type: 'message' }), null);
  assert.equal(islandEvent('brotea:ready'), null);
  assert.equal(islandEvent(null), null);
  // A detail that is not an object is not trusted to be anything.
  assert.deepEqual(islandEvent({ type: 'brotea:result', detail: 'text' }), { type: 'brotea:result', detail: {} });
});

test('a frame may ask for a height, within reason', () => {
  const height = (h) => islandEvent({ type: 'brotea:resize', detail: { height: h } })?.detail.height;
  assert.equal(height(214), 214);
  assert.equal(height(213.6), 214);
  assert.equal(height(5), 80);
  assert.equal(height(99999), 640);
  assert.equal(height('tall'), undefined);
  assert.equal(islandEvent({ type: 'brotea:resize' }), null);
});

test('a framed island is believed only from where it was loaded, or from its sandbox', () => {
  const message = { type: 'brotea:ready', detail: {} };
  const expected = originOf('https://recluta.example/embed/cvs?ctx=1');
  assert.equal(expected, 'https://recluta.example');
  assert.ok(islandEvent(message, 'https://recluta.example', expected));
  // Sandboxed without allow-same-origin, a frame's origin reads "null".
  assert.ok(islandEvent(message, 'null', expected));
  assert.equal(islandEvent(message, 'https://evil.example', expected), null);
  assert.equal(originOf('http://recluta.example/embed'), null);
  assert.equal(originOf('not an address'), null);
});

test('the receipt carries the stage of the leaf, so a flower cannot leave one that reads as real', () => {
  const [flower] = leavesOf(lockOf({ cvs: { stage: 'flower', chat: block() } }), 'es');
  const [ripe] = leavesOf(lockOf({ visits: { stage: 'ripe', chat: block() } }), 'es');
  assert.deepEqual(receiptOf(flower, { action: 'shortlist', summary: 'Five' }), {
    leaf: 'cvs', kind: 'query', action: 'shortlist', summary: 'Five', stage: 'flower', simulated: true,
  });
  assert.equal(receiptOf(ripe, { action: 'confirm', summary: 'Two' }).simulated, false);
  // What a leaf says is cut to what the collection holds.
  const long = receiptOf(ripe, { action: 'a'.repeat(200), summary: 's'.repeat(2000) });
  assert.equal(long.action.length, 80);
  assert.equal(long.summary.length, 500);
  assert.deepEqual(receiptOf(ripe), { leaf: 'visits', kind: 'query', action: '', summary: '', stage: 'ripe', simulated: false });
});
