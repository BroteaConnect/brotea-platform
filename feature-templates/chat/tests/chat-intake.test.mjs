// The job that carries a planted request to the factory. Run here against a
// fake of what the scheduler hands a job (scripts/run-jobs.mjs: ctx). The
// statement behind `ctx.proposeFeature` has its own tests
// (scripts/metrics/job-features.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MAX_PER_RUN, featureOf, messageFor, run, stageIn, when } from '../shared/jobs/chat-intake.mjs';

function fakeCtx(rows, { dryRun = false, failNotify = false, noProject = false } = {}) {
  const calls = [];
  const asked = [];
  let next = 40;
  const known = new Map();
  return {
    calls,
    asked,
    ctx: {
      dryRun,
      log: (m) => calls.push(['log', m]),
      notify: async (text) => {
        if (failNotify) throw new Error('telegram is down');
        calls.push(['notify', text]);
      },
      event: async (type, payload) => calls.push(['event', type, payload]),
      // Like the scheduler's: at most one feature per request, and a rehearsal
      // (or a dry run) that writes nothing.
      proposeFeature: (feature, { rehearse = false } = {}) => {
        if (noProject) throw new Error("proposeFeature: the platform has no project 'pilot'");
        const rehearsed = dryRun || rehearse;
        calls.push([rehearsed ? 'rehearse' : 'propose', feature]);
        if (rehearsed) return { project_id: 7, feature_id: known.get(feature.request) ?? null, created: false, rehearsed };
        const created = !known.has(feature.request);
        if (created) known.set(feature.request, ++next);
        return { project_id: 7, feature_id: known.get(feature.request), created, rehearsed };
      },
      pb: {
        collection: (name) => ({
          getFullList: async (opts) => {
            asked.push([name, opts]);
            return rows;
          },
          update: async (id, body) => calls.push(['update', name, id, body]),
        }),
      },
    },
  };
}

const row = (over = {}) => ({
  id: 'req1', text: 'A booking calendar', status: 'requested', simulated: false, user: 'u1',
  expand: { user: { email: 'ana@example.com' } },
  ...over,
});
const kinds = (calls) => calls.map((c) => c[0]);
// The leaf of the project these tests run "in": what its lockfile would say.
const FRUIT = { stage: 'fruit' };
const FLOWER = { stage: 'flower' };

test('it runs every hour', () => {
  assert.deepEqual(when, { hourly: true });
});

test('a project with no PocketBase has nothing to read', async () => {
  const { ctx, calls } = fakeCtx([]);
  assert.equal(await run({ ...ctx, pb: null }, FRUIT), 'this project has no PocketBase');
  assert.deepEqual(calls, []);
});

test('it asks only for requests in their first state, oldest first', async () => {
  const { ctx, asked } = fakeCtx([]);
  assert.equal(await run(ctx, FRUIT), '0 planted, 0 test(s)');
  assert.deepEqual(asked, [['feature_requests', { filter: 'status = "requested"', sort: 'created', expand: 'user' }]]);
});

test('a request becomes a feature, the team is told which, and the row is marked: in that order', async () => {
  const { ctx, calls } = fakeCtx([row()]);
  assert.equal(await run(ctx, FRUIT), '1 planted, 0 test(s)');
  assert.deepEqual(kinds(calls), ['propose', 'notify', 'update']);
  assert.deepEqual(calls[0][1], {
    request: 'req1',
    title: 'A booking calendar',
    description: 'A booking calendar\n\nPlanted from the project chat (request req1).',
  });
  assert.ok(calls[1][1].includes('Feature #41'), calls[1][1]);
  assert.ok(calls[1][1].includes('/reject 41'));
  assert.deepEqual(calls[2], ['update', 'feature_requests', 'req1', { status: 'planted', answer: 'feature #41' }]);
});

test('if the team cannot be told, the row is not marked, and the next run does not build it twice', async () => {
  const state = fakeCtx([row()], { failNotify: true });
  await assert.rejects(run(state.ctx, FRUIT), /telegram is down/);
  assert.deepEqual(kinds(state.calls), ['propose']);
  // Next hour: the same row is still waiting. The scheduler answers the
  // feature that already exists, and this time the team is told.
  state.ctx.notify = async (text) => state.calls.push(['notify', text]);
  await run(state.ctx, FRUIT);
  const proposals = state.calls.filter((c) => c[0] === 'propose');
  assert.equal(proposals.length, 2);
  assert.equal(proposals[0][1].request, proposals[1][1].request);
  assert.ok(state.calls.find((c) => c[0] === 'notify')[1].includes('Feature #41'));
  assert.deepEqual(state.calls.at(-1), ['update', 'feature_requests', 'req1', { status: 'planted', answer: 'feature #41' }]);
});

test('a test request creates nothing: it is rehearsed, told as a test and recorded as one', async () => {
  const { ctx, calls } = fakeCtx([row({ simulated: true })]);
  assert.equal(await run(ctx, FLOWER), '0 planted, 1 test(s)');
  assert.deepEqual(kinds(calls), ['rehearse', 'notify', 'event', 'update']);
  assert.ok(calls[1][1].includes('🧪'));
  assert.ok(!calls[1][1].includes('Feature #'));
  // Ids only: what a person typed does not go into the events table.
  assert.deepEqual(calls[2], ['event', 'chat.request_simulated', { request: 'req1', by: 'u1' }]);
  // It is still marked, or it would be told every hour. Never as planted.
  assert.deepEqual(calls[3], ['update', 'feature_requests', 'req1', { status: 'received' }]);
});

test('THE BYPASS: while the leaf is a flower, a row that says it is real is still a test', async () => {
  // The row is written by a browser. The create rule pins its state and its
  // answer but cannot know the stage, so `simulated: false` can be posted
  // straight to PocketBase by anybody with an admin session. What decides is
  // the project's lockfile.
  for (const stage of ['flower', 'bud', null, undefined, 'fruto']) {
    const { ctx, calls } = fakeCtx([row({ simulated: false })]);
    assert.equal(await run(ctx, { stage }), '0 planted, 1 test(s)', String(stage));
    assert.ok(!calls.some((c) => c[0] === 'propose'), `built at stage ${stage}`);
    assert.deepEqual(calls.at(-1), ['update', 'feature_requests', 'req1', { status: 'received' }]);
    // And it is on the record that this one did not come from the chat.
    assert.deepEqual(calls.find((c) => c[0] === 'event'), ['event', 'chat.request_simulated', { request: 'req1', by: 'u1', claimed_real: true }]);
  }
});

test('once the leaf bears fruit a request is built, and one that calls itself a test still is not', async () => {
  for (const stage of ['fruit', 'ripe']) {
    const { ctx, calls } = fakeCtx([row(), row({ id: 'req2', simulated: true })]);
    assert.equal(await run(ctx, { stage }), '1 planted, 1 test(s)');
    assert.deepEqual(calls.filter((c) => c[0] === 'propose').map((c) => c[1].request), ['req1']);
    // The message says why it was a test, and here it is not the leaf.
    const told = calls.filter((c) => c[0] === 'notify').at(-1)[1];
    assert.ok(told.includes('🧪') && told.includes('marcada como prueba') && !told.includes('en flor'), told); // lang-sweep: allow — Telegram payload
  }
});

test('the stage is read from the lockfile beside the jobs directory, and no lockfile is not fruit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-intake-'));
  const lockfile = pathToFileURL(join(dir, 'brotea.json'));
  assert.equal(stageIn(lockfile), null);
  writeFileSync(lockfile, '{ not json');
  assert.equal(stageIn(lockfile), null);
  writeFileSync(lockfile, JSON.stringify({ features: { db: { version: '1.3.0' } } }));
  assert.equal(stageIn(lockfile), null);
  writeFileSync(lockfile, JSON.stringify({ features: { chat: { version: '1.0.0', stage: 'flower' } } }));
  assert.equal(stageIn(lockfile), 'flower');
  writeFileSync(lockfile, JSON.stringify({ features: { chat: { version: '1.1.0', stage: 'fruit' } } }));
  assert.equal(stageIn(lockfile), 'fruit');
  // In the catalog the job has no project around it: it builds nothing.
  assert.equal(stageIn(), null);
});

test('a test finds out that the factory has no project for this repository, before a real request depends on it', async () => {
  const { ctx, calls } = fakeCtx([row({ simulated: true })], { noProject: true });
  await assert.rejects(run(ctx, FLOWER), /no project 'pilot'/);
  assert.deepEqual(calls, []);
});

test('a dry run writes nothing: no feature, and the row is left alone', async () => {
  const { ctx, calls } = fakeCtx([row(), row({ id: 'req2', simulated: true }), row({ id: 'req3', text: '  ' })], { dryRun: true });
  // And it does not claim to have planted what it only rehearsed.
  assert.equal(await run(ctx, FRUIT), '0 planted, 1 test(s), 1 rehearsed, 1 declined');
  assert.ok(!calls.some((c) => c[0] === 'propose'));
  assert.ok(!calls.some((c) => c[0] === 'update'));
  // The message of a rehearsal has no number to name, and says what it is.
  assert.ok(calls.find((c) => c[0] === 'notify')[1].includes('Ensayo'));
});

test('a request that says nothing is set aside, and the ones behind it are still read', async () => {
  // The collection asks for a text, and a space is one.
  const { ctx, calls } = fakeCtx([row({ id: 'blank', text: ' \n ' }), row()]);
  assert.equal(await run(ctx, FRUIT), '1 planted, 0 test(s), 1 declined');
  assert.deepEqual(calls[0], ['update', 'feature_requests', 'blank', { status: 'declined', answer: 'empty request' }]);
  assert.deepEqual(calls.filter((c) => c[0] === 'propose').map((c) => c[1].request), ['req1']);
});

test('one run takes a bounded number, in order, and says how many wait', async () => {
  const many = Array.from({ length: MAX_PER_RUN + 3 }, (_, i) => row({ id: `req${i}` }));
  const { ctx, calls } = fakeCtx(many);
  assert.equal(await run(ctx, FRUIT), `${MAX_PER_RUN} planted, 0 test(s)`);
  const updates = calls.filter((c) => c[0] === 'update');
  assert.equal(updates.length, MAX_PER_RUN);
  assert.deepEqual(updates.map((c) => c[2]).slice(0, 2), ['req0', 'req1']);
  assert.ok(calls.some((c) => c[0] === 'log' && c[1].startsWith('3 more')));
});

test('the feature is what was typed, and names the request, never the person', () => {
  assert.deepEqual(featureOf(row({ text: '  A panel\nwith the sales  ' })), {
    request: 'req1',
    title: 'A panel\nwith the sales',
    description: 'A panel\nwith the sales\n\nPlanted from the project chat (request req1).',
  });
  // A project's repository is public, and a feature's description ends up in it.
  assert.ok(!JSON.stringify(featureOf(row())).includes('ana@example.com'));
});

test('what a person typed is escaped: the scheduler sends HTML', () => {
  const typed = { text: '<b>bold</b> & <a href="x">link</a>', expand: { user: { email: 'a<b>@example.com' } } };
  for (const text of [messageFor(row(typed), { featureId: 41 }), messageFor(row(typed), { test: true }), messageFor(row(typed))]) {
    assert.ok(text.includes('&lt;b&gt;bold&lt;/b&gt; &amp; &lt;a href="x"&gt;link&lt;/a&gt;'), text);
    assert.ok(text.includes('a&lt;b&gt;@example.com'));
    assert.ok(!text.includes('<a href'));
  }
});

test('what a person typed can never be the marker the bot corrects a feature by', () => {
  // bot/src/lib/reply.js: a reply to a bot message is taken as a correction of
  // the FIRST "feature #N" the message names.
  const FEATURE_REF = /feature #(\d+)/i;
  const typed = row({ text: 'like feature #12 but blue, and Feature #7 too', expand: { user: { email: 'feature #99@example.com' } } });
  // A test message names no feature at all, so a reply to it corrects nothing.
  assert.equal(FEATURE_REF.exec(messageFor(typed, { test: true })), null);
  assert.equal(FEATURE_REF.exec(messageFor(typed)), null);
  // A planted one names exactly its own, first.
  assert.equal(FEATURE_REF.exec(messageFor(typed, { featureId: 41 }))[1], '41');
  assert.equal(messageFor(typed, { featureId: 41 }).match(/feature #\d+/gi).length, 1);
  // The text still reads as it was typed.
  assert.ok(messageFor(typed, { test: true }).replaceAll('\u2060', '').includes('like feature #12 but blue'));
});

test('the message names who asked, and falls back to the id when the relation did not expand', () => {
  assert.ok(messageFor(row(), { featureId: 41 }).includes('ana@example.com'));
  assert.ok(messageFor(row({ expand: undefined }), { featureId: 41 }).includes('u1'));
  assert.ok(messageFor(row({ text: 'x'.repeat(5000) }), { featureId: 41 }).length < 2000);
});
