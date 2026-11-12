// Decision D-0055: a new project is born with sign-in and the project chat,
// not with the public requirements form. This file is the gate that decision
// names.
//
// What a new project is made of is not a sentence in a skill any more: it is
// what `brotea defaults` answers, and the answer follows the catalog. The
// landing with its form until the chat's leaf bears fruit, sign-in and the
// chat from then on. So the decision takes effect by promoting the chat brick,
// which is a change with its own pull request and its own green CI, and these
// tests hold both sides of it: before, after, and the app that comes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultFeatures } from '../lib/chat-block.mjs';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const brotea = (root, ...args) => spawnSync(process.execPath, [join(root, 'cli', 'brotea.mjs'), ...args], { encoding: 'utf8' });

/** A copy of what the composer reads, so a test can move the chat's stage without touching the catalog. */
function catalogCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'project-default-'));
  for (const part of ['cli', 'scripts/lib', 'templates', 'themes', 'i18n', 'quality', 'feature-templates']) {
    cpSync(join(ROOT, part), join(dir, part), { recursive: true });
  }
  return dir;
}

function withStage(root, stage) {
  const path = join(root, 'feature-templates', 'chat', 'feature.json');
  const m = JSON.parse(readFileSync(path, 'utf8'));
  m.stage = stage;
  writeFileSync(path, JSON.stringify(m, null, 2));
}

const filesUnder = (dir) => readdirSync(dir).flatMap((entry) => {
  const full = join(dir, entry);
  return statSync(full).isDirectory() ? filesUnder(full) : [full];
});

test('the default follows the stage of the chat: the form until it bears fruit, sign-in and the chat after', () => {
  const root = catalogCopy();
  const answer = () => {
    const r = brotea(root, 'defaults');
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  for (const stage of ['bud', 'flower']) {
    withStage(root, stage);
    assert.equal(answer(), 'landing', stage);
  }
  for (const stage of ['fruit', 'ripe']) {
    withStage(root, stage);
    assert.equal(answer(), 'auth,chat', stage);
  }
});

test('a catalog with no chat brick still creates projects, as it always did', () => {
  const root = catalogCopy();
  rmSync(join(root, 'feature-templates', 'chat'), { recursive: true });
  const r = brotea(root, 'defaults');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'landing');
});

test('the catalog as it stands answers what its own chat stage says', () => {
  const stage = JSON.parse(readFileSync(join(ROOT, 'feature-templates', 'chat', 'feature.json'), 'utf8')).stage;
  const r = brotea(ROOT, 'defaults');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), defaultFeatures(stage).join(','));
  // Whatever it answers has to be something the composer can build.
  const known = readdirSync(join(ROOT, 'feature-templates'));
  for (const feature of r.stdout.trim().split(',')) assert.ok(known.includes(feature), feature);
});

test('once the chat bears fruit, what `defaults` answers composes into a project with sign-in and the chat', () => {
  const root = catalogCopy();
  withStage(root, 'fruit');
  const features = brotea(root, 'defaults').stdout.trim();
  const app = join(root, 'born');
  const composed = brotea(root, 'new', 'born', '--stack', 'astro', '--features', features, '--dir', app);
  assert.equal(composed.status, 0, composed.stderr);

  const lock = JSON.parse(readFileSync(join(app, 'brotea.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.features).sort(), ['auth', 'chat', 'db']);
  assert.equal(lock.features.chat.stage, 'fruit');

  // Sign-in, and the chat behind it.
  for (const file of [
    'src/components/AuthGate.astro', 'src/lib/auth.ts', 'src/lib/pb.ts',
    'src/pages/[...lang]/chat.astro', 'src/components/ChatShell.astro', 'src/lib/chat-core.mjs',
    'src/chat/chat.ts', 'jobs/chat-intake.mjs',
  ]) assert.ok(existsSync(join(app, file)), `missing ${file}`);
  const page = readFileSync(join(app, 'src/pages/[...lang]/chat.astro'), 'utf8');
  assert.ok(page.indexOf('<AuthGate') > 0 && page.indexOf('<AuthGate') < page.indexOf('<ChatShell'), 'the chat is behind the gate');
  assert.match(readFileSync(join(app, 'src/components/Nav.astro'), 'utf8'), /localePath\(locale, '\/chat'\)/);

  // What the chat keeps, and who may write it.
  const schema = JSON.parse(readFileSync(join(app, 'pb/schema.json'), 'utf8'));
  const byName = Object.fromEntries(schema.collections.map((c) => [c.name, c]));
  assert.deepEqual(Object.keys(byName).sort(), ['chat_receipts', 'feature_requests', 'users']);
  for (const name of ['chat_receipts', 'feature_requests']) {
    assert.equal(byName[name].access.update, undefined, `${name} is append-only from the browser`);
    assert.equal(byName[name].access.delete, undefined, `${name} is append-only from the browser`);
  }
  assert.match(byName.feature_requests.access.create.raw, /@request\.auth\.role = "admin"/, 'only an admin of the app plants');
  assert.match(byName.feature_requests.access.create.raw, /user = @request\.auth\.id/, 'and only as themselves');
  assert.match(byName.feature_requests.access.create.raw, /status = "requested"/, 'and only in the first state');

  // And no public form: nothing of the landing reached the app.
  assert.equal(lock.features.landing, undefined);
  for (const file of filesUnder(app)) {
    if (/\.(otf|woff2?)$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes('PUBLIC_REQUIREMENTS_ENDPOINT'), `${file} still names the requirements endpoint`);
    assert.ok(!text.includes('data-endpoint'), `${file} still carries a form endpoint`);
  }
});

test('until then the project is the one created today, form included', () => {
  const root = catalogCopy();
  withStage(root, 'flower');
  const features = brotea(root, 'defaults').stdout.trim();
  const app = join(root, 'today');
  const composed = brotea(root, 'new', 'today', '--stack', 'astro', '--features', features, '--dir', app);
  assert.equal(composed.status, 0, composed.stderr);
  const lock = JSON.parse(readFileSync(join(app, 'brotea.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.features), ['landing']);
  assert.ok(!existsSync(join(app, 'src/pages/[...lang]/chat.astro')));
});

test('the skill that creates projects asks the composer instead of naming the features itself', () => {
  const skill = readFileSync(join(ROOT, '.claude/skills/new-project/SKILL.md'), 'utf8');
  assert.match(skill, /node cli\/brotea\.mjs defaults/);
  assert.ok(!/--features landing\b/.test(skill), 'the skill hard-codes the landing as what a project is created with');
});
