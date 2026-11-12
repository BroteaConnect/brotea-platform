// The `chat` block of a brick's manifest (docs/chat-contract.md). These are
// the gates the owner's proposal names for the factory:
//
//   G-chat-1  the block validates against schema 2, and an action with no dry
//             run fails
//   G-chat-2  no loose colour, curve or duration in what the chat paints
//   G-chat-4  ten sentences in Spanish before a leaf bears fruit
//
// G-chat-3 (an island weighs no more than its budget) has nothing to weigh
// yet: no brick in the catalog ships an island.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  KINDS, MIN_EXAMPLES_AT_FRUIT, RENDERS, STAGES, defaultFeatures, lockEntry, parseRequirement,
  stageAtLeast, validateChat,
} from '../lib/chat-block.mjs';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const FEATURES = join(ROOT, 'feature-templates');

const sound = (over = {}) => ({
  schema: 2,
  label: { es: 'Mensajería', en: 'Messaging' },
  kind: 'action',
  render: 'a2ui',
  sizes: ['compact', 'sheet'],
  requires: ['consent', 'stage>=fruit'],
  dryRun: true,
  thresholds: { act: 0.9, ask: 0.6 },
  receipt: 'chassis',
  budgetKb: 150,
  examples: { es: ['avísale a Marta de la visita', 'escríbele al lead'] }, // lang-sweep: allow — what somebody types
  ...over,
});
const problems = (chat, stage = 'flower') => validateChat({ stage, chat });
const refused = (chat, needle, stage = 'flower') => {
  const found = problems(chat, stage);
  assert.ok(found.some((p) => p.includes(needle)), `expected a problem mentioning "${needle}", got ${JSON.stringify(found)}`);
};

test('G-chat-1: the block of the proposal validates', () => {
  assert.deepEqual(problems(sound()), []);
  // A brick the chat does not know declares neither, and that is sound too.
  assert.deepEqual(validateChat({}), []);
  assert.deepEqual(validateChat({ stage: undefined, chat: undefined }), []);
});

test('G-chat-1: stage and chat come together or not at all', () => {
  assert.ok(validateChat({ stage: 'fruit' }).length, 'a stage with no leaf says nothing');
  assert.ok(validateChat({ chat: sound() }).some((p) => p.includes("'stage' must be one of")), 'a leaf with no stage has no state to show');
  // The proposal names the stages in Spanish; the identifier is the English one.
  refused(sound(), "'stage' must be one of", 'fruto');
  assert.deepEqual(validateChat({ stage: 'flower', chat: 'yes' }), ["'chat' must be an object"]);
});

test('G-chat-1: an action with no dry run fails', () => {
  refused(sound({ dryRun: undefined }), 'chat.dryRun must be true when kind is action');
  refused(sound({ dryRun: false }), 'chat.dryRun must be true when kind is action');
  refused(sound({ kind: 'query', dryRun: 'yes' }), 'chat.dryRun must be true or false');
  assert.deepEqual(problems(sound({ kind: 'query', dryRun: undefined })), []);
});

test('G-chat-1: the block is a closed set, at schema 2', () => {
  refused(sound({ icon: 'leaf' }), 'unknown key(s) icon');
  refused(sound({ schema: 1 }), 'chat.schema must be 2');
  refused(sound({ schema: undefined }), 'chat.schema must be 2');
});

test('G-chat-1: a leaf has a name in both languages every app ships', () => {
  refused(sound({ label: { es: 'Mensajería' } }), 'chat.label.en is missing');
  refused(sound({ label: { en: 'Messaging' } }), 'chat.label.es is missing');
  refused(sound({ label: 'Messaging' }), 'chat.label must be');
});

test('G-chat-1: kind and render are one of the listed', () => {
  assert.deepEqual(KINDS, ['query', 'action', 'screen']);
  assert.deepEqual(RENDERS, ['a2ui', 'element', 'mcp-app', 'external']);
  refused(sound({ kind: 'form' }), 'chat.kind must be one of');
  refused(sound({ render: 'react' }), 'chat.render must be one of');
});

test('G-chat-1: each render declares what it needs and nothing of another', () => {
  assert.deepEqual(problems(sound({ render: 'element', tag: 'brotea-messaging' })), []);
  refused(sound({ render: 'element' }), 'chat.tag must name a custom element');
  refused(sound({ render: 'element', tag: 'messaging' }), 'chat.tag must name a custom element');
  refused(sound({ tag: 'brotea-messaging' }), 'chat.tag only belongs to render: element');

  assert.deepEqual(problems(sound({ render: 'mcp-app', src: 'https://recluta.example/embed/cvs' })), []);
  refused(sound({ render: 'mcp-app' }), 'chat.src is required when render is mcp-app');
  refused(sound({ render: 'mcp-app', src: 'http://recluta.example/embed' }), 'chat.src must be an https URL');
  refused(sound({ src: 'https://recluta.example/embed' }), 'chat.src only belongs to render');
  assert.deepEqual(problems(sound({ render: 'external', src: 'https://acme.example/jobs/1' })), []);

  // An island has a weight; a card painted by the chat does not.
  refused(sound({ render: 'element', tag: 'brotea-messaging', budgetKb: undefined }), 'chat.budgetKb is required');
  refused(sound({ render: 'mcp-app', src: 'https://recluta.example/embed', budgetKb: undefined }), 'chat.budgetKb is required');
  assert.deepEqual(problems(sound({ budgetKb: undefined })), []);
  refused(sound({ budgetKb: -1 }), 'chat.budgetKb must be a positive number');
});

test('G-chat-1: sizes and requirements are from their lists', () => {
  refused(sound({ sizes: [] }), 'chat.sizes must be');
  refused(sound({ sizes: ['fullscreen'] }), 'chat.sizes must be');
  refused(sound({ requires: 'consent' }), 'chat.requires must be a list');
  refused(sound({ requires: ['admin'] }), "is not 'consent'");
  refused(sound({ requires: ['stage>=fruto'] }), "is not 'consent'");
  assert.deepEqual(parseRequirement('consent'), { kind: 'consent' });
  assert.deepEqual(parseRequirement('stage>=fruit'), { kind: 'stage', min: 'fruit' });
  assert.equal(parseRequirement('stage>fruit'), null);
});

test('G-chat-1: the chat asks before it acts, and the chassis writes the ledger', () => {
  refused(sound({ thresholds: undefined }), 'chat.thresholds must be');
  refused(sound({ thresholds: { act: 1.2, ask: 0.6 } }), 'chat.thresholds must be');
  refused(sound({ thresholds: { act: 0.5, ask: 0.6 } }), 'ask cannot be above act');
  refused(sound({ receipt: 'feature' }), "chat.receipt must be 'chassis'");
  refused(sound({ receipt: undefined }), "chat.receipt must be 'chassis'");
});

test('G-chat-4: a leaf needs a sentence to exist, and ten in Spanish to bear fruit', () => {
  refused(sound({ examples: undefined }), 'chat.examples must be');
  refused(sound({ examples: { en: ['tell Marta about the visit'] } }), 'chat.examples.es needs at least one sentence');
  refused(sound({ examples: { es: ['one', ''] } }), 'chat.examples.es must be a list of sentences');
  assert.equal(MIN_EXAMPLES_AT_FRUIT, 10);
  const nine = Array.from({ length: 9 }, (_, i) => `sentence number ${i}`);
  for (const stage of ['fruit', 'ripe']) refused(sound({ examples: { es: nine } }), 'needs 10', stage);
  assert.deepEqual(problems(sound({ examples: { es: [...nine, 'the tenth'] } }), 'fruit'), []);
  // A bud and a flower are still learning their sentences.
  assert.deepEqual(problems(sound({ examples: { es: nine } }), 'bud'), []);
  assert.deepEqual(problems(sound({ examples: { es: nine } }), 'flower'), []);
});

test('the stages are ordered, and an unknown one is never late enough', () => {
  assert.deepEqual(STAGES, ['bud', 'flower', 'fruit', 'ripe']);
  assert.equal(stageAtLeast('fruit', 'fruit'), true);
  assert.equal(stageAtLeast('ripe', 'fruit'), true);
  assert.equal(stageAtLeast('flower', 'fruit'), false);
  assert.equal(stageAtLeast('fruto', 'fruit'), false);
  assert.equal(stageAtLeast(undefined, 'bud'), false);
});

test('the lockfile carries the leaf of a brick that has one, and nothing for one that has not', () => {
  const chat = sound();
  assert.deepEqual(lockEntry({ name: 'messaging', stage: 'fruit', chat }), { stage: 'fruit', chat });
  assert.deepEqual(lockEntry({ name: 'db' }), {});
});

test('a new project is born with the chat once its leaf bears fruit, and not before', () => {
  assert.deepEqual(defaultFeatures(undefined), ['landing']);
  assert.deepEqual(defaultFeatures('bud'), ['landing']);
  assert.deepEqual(defaultFeatures('flower'), ['landing']);
  assert.deepEqual(defaultFeatures('fruit'), ['auth', 'chat']);
  assert.deepEqual(defaultFeatures('ripe'), ['auth', 'chat']);
});

// ── The catalog ─────────────────────────────────────────────────────────────

const bricks = readdirSync(FEATURES).filter((name) => {
  try {
    return statSync(join(FEATURES, name, 'feature.json')).isFile();
  } catch {
    return false;
  }
});
const manifestOf = (name) => JSON.parse(readFileSync(join(FEATURES, name, 'feature.json'), 'utf8'));

test('G-chat-1: every brick of the catalog that has a leaf declares a sound one', () => {
  const withLeaf = bricks.filter((name) => manifestOf(name).chat !== undefined);
  assert.ok(withLeaf.includes('chat'), 'the chat brick ships the first leaf');
  for (const name of withLeaf) {
    const m = manifestOf(name);
    assert.deepEqual(validateChat({ stage: m.stage, chat: m.chat }), [], name);
  }
});

test('a leaf the chat paints or mounts ships the module the chat will load', () => {
  // The manifest cannot say this about itself: `a2ui` and `element` leaves are
  // answered by `src/chat/<feature>.ts`, and so is an `external` one with no
  // address of its own. Without the file the leaf is listed and every use of
  // it fails.
  for (const name of bricks) {
    const m = manifestOf(name);
    if (m.chat === undefined) continue;
    const needsModule = m.chat.render === 'a2ui' || m.chat.render === 'element'
      || (m.chat.render === 'external' && m.chat.src === undefined);
    if (!needsModule) continue;
    const shipped = ['shared', ...m.stacks].some((dir) => existsSync(join(FEATURES, name, dir, 'src', 'chat', `${name}.ts`)));
    assert.ok(shipped, `'${name}' declares a ${m.chat.render} leaf and ships no src/chat/${name}.ts`);
  }
});

/** A copy of what the composer reads, so a test can break a manifest without touching the catalog. */
function catalogCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'chat-block-'));
  for (const part of ['cli', 'scripts/lib', 'templates', 'themes', 'i18n', 'quality', 'feature-templates']) {
    cpSync(join(ROOT, part), join(dir, part), { recursive: true });
  }
  return dir;
}
const brotea = (root, ...args) => spawnSync(process.execPath, [join(root, 'cli', 'brotea.mjs'), ...args], { encoding: 'utf8' });

test('G-chat-1: the composer refuses a brick whose leaf is not sound, before any app carries it', () => {
  const root = catalogCopy();
  const path = join(root, 'feature-templates', 'chat', 'feature.json');
  const m = JSON.parse(readFileSync(path, 'utf8'));
  delete m.chat.dryRun;
  writeFileSync(path, JSON.stringify(m, null, 2));

  const listed = brotea(root, 'list', 'features');
  assert.notEqual(listed.status, 0);
  assert.match(listed.stderr, /invalid manifest 'chat': chat\.dryRun must be true when kind is action/);

  const app = join(root, 'app');
  const composed = brotea(root, 'new', 'refused', '--stack', 'astro', '--features', 'auth,chat', '--dir', app);
  assert.notEqual(composed.status, 0);
  assert.match(composed.stderr, /chat\.dryRun must be true/);
});

test('the composer writes the leaf into the lockfile exactly as the manifest declares it', () => {
  const root = catalogCopy();
  const app = join(root, 'app');
  const composed = brotea(root, 'new', 'carried', '--stack', 'astro', '--features', 'auth,chat', '--dir', app);
  assert.equal(composed.status, 0, composed.stderr);
  const lock = JSON.parse(readFileSync(join(app, 'brotea.json'), 'utf8'));
  const m = manifestOf('chat');
  assert.equal(lock.features.chat.stage, m.stage);
  assert.deepEqual(lock.features.chat.chat, m.chat);
  // A brick with no leaf leaves no trace of one.
  assert.equal(lock.features.db.chat, undefined);
  assert.equal(lock.features.db.stage, undefined);
  assert.equal(lock.features.auth.chat, undefined);
});

// G-chat-2. The chat is painted with the app's tokens and nothing else, so a
// theme can restyle it and a second brand does not need a second chat. The
// same three things the fleet's measure counts as debt anywhere.
const LOOSE = [
  [/#[0-9a-fA-F]{3,8}\b/, 'a hex colour'],
  [/\b(?:rgba?|hsla?|oklch|oklab)\(/, 'a colour function'],
  [/cubic-bezier\(/, 'a hand-written curve'],
  [/\b\d*\.?\d+m?s\b(?!\w)/, 'a literal duration'],
];

function styleOf(file) {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.css')) return text;
  return [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
}

function filesUnder(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else out.push(full);
  }
  return out;
}

test('G-chat-2: nothing the chat paints carries a loose colour, curve or duration', () => {
  const painted = filesUnder(join(FEATURES, 'chat'))
    .filter((f) => /\.(astro|css)$/.test(f))
    .map((file) => ({ file, css: styleOf(file).replace(/\/\*[\s\S]*?\*\//g, '') }))
    .filter(({ css }) => css.trim() !== '');
  assert.ok(painted.length >= 1, 'the chat ships at least the styles of its shell');
  for (const { file, css } of painted) {
    assert.ok(css.includes('var(--'), `${file} uses the theme's tokens`);
    for (const line of css.split('\n')) {
      for (const [pattern, what] of LOOSE) {
        assert.ok(!pattern.test(line), `${file.slice(ROOT.length + 1)} has ${what}: ${line.trim()}`);
      }
    }
  }
});

test('G-chat-2: the gate itself sees what it is looking for', () => {
  const caught = (line) => LOOSE.some(([pattern]) => pattern.test(line));
  for (const loose of ['color: #8081FF;', 'background: rgba(9, 9, 45, .25);', 'animation: rise .3s both;', 'transition: opacity 200ms;', 'transition-timing-function: cubic-bezier(.2, 1, .3, 1);']) {
    assert.ok(caught(loose), loose);
  }
  for (const fine of ['color: var(--primary);', 'animation: chat-rise var(--duration-enter) var(--ease-out) both;', 'padding: var(--space-3) var(--space-4);', 'font-size: .875rem;', 'border-radius: calc(var(--radius) / 4);', 'width: 2.75rem;']) {
    assert.ok(!caught(fine), fine);
  }
});
