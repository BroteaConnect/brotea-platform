// The job that carries a planted request to the factory. Run here against a
// fake of what the scheduler hands a job (scripts/run-jobs.mjs: ctx). The
// statement behind `ctx.proposeFeature` has its own tests
// (scripts/metrics/job-features.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PER_RUN, featureOf, messageFor, run, when } from '../shared/jobs/chat-intake.mjs';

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

test('it runs every hour', () => {
  assert.deepEqual(when, { hourly: true });
});

test('a project with no PocketBase has nothing to read', async () => {
  const { ctx, calls } = fakeCtx([]);
  assert.equal(await run({ ...ctx, pb: null }), 'this project has no PocketBase');
  assert.deepEqual(calls, []);
});

test('it asks only for requests in their first state, oldest first', async () => {
  const { ctx, asked } = fakeCtx([]);
  assert.equal(await run(ctx), '0 planted, 0 test(s)');
  assert.deepEqual(asked, [['feature_requests', { filter: 'status = "requested"', sort: 'created', expand: 'user' }]]);
});

test('a request becomes a feature, the team is told which, and the row is marked: in that order', async () => {
  const { ctx, calls } = fakeCtx([row()]);
  assert.equal(await run(ctx), '1 planted, 0 test(s)');
  assert.deepEqual(kinds(calls), ['propose', 'notify', 'update']);
  assert.deepEqual(calls[0][1], {
    request: 'req1',
    title: 'A booking calendar',
    description: 'A booking calendar\n\nPlanted from the project chat by ana@example.com.',
  });
  assert.ok(calls[1][1].includes('Feature #41'), calls[1][1]);
  assert.ok(calls[1][1].includes('/reject 41'));
  assert.deepEqual(calls[2], ['update', 'feature_requests', 'req1', { status: 'planted', answer: 'feature #41' }]);
});

test('if the team cannot be told, the row is not marked, and the next run does not build it twice', async () => {
  const state = fakeCtx([row()], { failNotify: true });
  await assert.rejects(run(state.ctx), /telegram is down/);
  assert.deepEqual(kinds(state.calls), ['propose']);
  // Next hour: the same row is still waiting. The scheduler answers the
  // feature that already exists, and this time the team is told.
  state.ctx.notify = async (text) => state.calls.push(['notify', text]);
  await run(state.ctx);
  const proposals = state.calls.filter((c) => c[0] === 'propose');
  assert.equal(proposals.length, 2);
  assert.equal(proposals[0][1].request, proposals[1][1].request);
  assert.ok(state.calls.find((c) => c[0] === 'notify')[1].includes('Feature #41'));
  assert.deepEqual(state.calls.at(-1), ['update', 'feature_requests', 'req1', { status: 'planted', answer: 'feature #41' }]);
});

test('a test request creates nothing: it is rehearsed, told as a test and recorded as one', async () => {
  const { ctx, calls } = fakeCtx([row({ simulated: true })]);
  assert.equal(await run(ctx), '0 planted, 1 test(s)');
  assert.deepEqual(kinds(calls), ['rehearse', 'notify', 'event', 'update']);
  assert.ok(calls[1][1].includes('🧪'));
  assert.ok(!calls[1][1].includes('Feature #'));
  // Ids only: what a person typed does not go into the events table.
  assert.deepEqual(calls[2], ['event', 'chat.request_simulated', { request: 'req1', by: 'u1' }]);
  // It is still marked, or it would be told every hour. Never as planted.
  assert.deepEqual(calls[3], ['update', 'feature_requests', 'req1', { status: 'received' }]);
});

test('a test finds out that the factory has no project for this repository, before a real request depends on it', async () => {
  const { ctx, calls } = fakeCtx([row({ simulated: true })], { noProject: true });
  await assert.rejects(run(ctx), /no project 'pilot'/);
  assert.deepEqual(calls, []);
});

test('a dry run writes nothing: no feature, and the row is left alone', async () => {
  const { ctx, calls } = fakeCtx([row(), row({ id: 'req2', simulated: true })], { dryRun: true });
  // And it does not claim to have planted what it only rehearsed.
  assert.equal(await run(ctx), '0 planted, 1 test(s), 1 rehearsed');
  assert.ok(!calls.some((c) => c[0] === 'propose'));
  assert.ok(!calls.some((c) => c[0] === 'update'));
  // The message of a rehearsal has no number to name, and says what it is.
  assert.ok(calls.find((c) => c[0] === 'notify')[1].includes('Ensayo'));
});

test('one run takes a bounded number, in order, and says how many wait', async () => {
  const many = Array.from({ length: MAX_PER_RUN + 3 }, (_, i) => row({ id: `req${i}` }));
  const { ctx, calls } = fakeCtx(many);
  assert.equal(await run(ctx), `${MAX_PER_RUN} planted, 0 test(s)`);
  const updates = calls.filter((c) => c[0] === 'update');
  assert.equal(updates.length, MAX_PER_RUN);
  assert.deepEqual(updates.map((c) => c[2]).slice(0, 2), ['req0', 'req1']);
  assert.ok(calls.some((c) => c[0] === 'log' && c[1].startsWith('3 more')));
});

test('the feature is what was typed, and says where it came from', () => {
  assert.deepEqual(featureOf(row({ text: '  A panel\nwith the sales  ' })), {
    request: 'req1',
    title: 'A panel\nwith the sales',
    description: 'A panel\nwith the sales\n\nPlanted from the project chat by ana@example.com.',
  });
  // When the relation did not expand, the id is better than nothing.
  assert.ok(featureOf(row({ expand: undefined })).description.endsWith('by u1.'));
});

test('what a person typed is escaped: the scheduler sends HTML', () => {
  const typed = { text: '<b>bold</b> & <a href="x">link</a>', expand: { user: { email: 'a<b>@example.com' } } };
  for (const text of [messageFor(row(typed), 41), messageFor(row({ ...typed, simulated: true })), messageFor(row(typed))]) {
    assert.ok(text.includes('&lt;b&gt;bold&lt;/b&gt; &amp; &lt;a href="x"&gt;link&lt;/a&gt;'), text);
    assert.ok(text.includes('a&lt;b&gt;@example.com'));
    assert.ok(!text.includes('<a href'));
  }
});

test('the message names the feature the way the bot looks for it, and who asked', () => {
  // bot/src/lib/reply.js: a reply to a message naming "feature #N" edits it.
  assert.match(messageFor(row(), 41), /feature #41/i);
  assert.ok(messageFor(row(), 41).includes('ana@example.com'));
  assert.ok(messageFor(row({ expand: undefined }), 41).includes('u1'));
  assert.ok(messageFor(row({ text: 'x'.repeat(5000) }), 41).length < 2000);
});
