// A file wrongly discovered as a job is not a quiet mistake: it is imported,
// has no run(), fails every hour, writes a scheduled_job.failed event and
// sends an Alertas message with buttons — forever. So the predicate that
// decides what runs is worth a test of its own, particularly now that a job
// may keep a pure sibling (`campanas.mjs` + `campanas.lib.mjs`) next to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isJobFile } from '../lib/job-files.mjs';

test('a plain <name>.mjs is a job', () => {
  assert.equal(isJobFile('agenda.mjs'), true);
  assert.equal(isJobFile('campanas.mjs'), true);
  assert.equal(isJobFile('metricas-flota.mjs'), true);
});

test("the directory's shared lib.mjs is not a job", () => {
  assert.equal(isJobFile('lib.mjs'), false);
});

test("a job's pure sibling <name>.lib.mjs is not a job", () => {
  assert.equal(isJobFile('campanas.lib.mjs'), false);
});

test('tests are not jobs, including a sibling’s test', () => {
  assert.equal(isJobFile('lib.test.mjs'), false);
  assert.equal(isJobFile('campanas.lib.test.mjs'), false);
  assert.equal(isJobFile('campanas.test.mjs'), false);
});

test('anything that is not .mjs is not a job', () => {
  assert.equal(isJobFile('README.md'), false);
  assert.equal(isJobFile('campanas.js'), false);
  assert.equal(isJobFile('notes.lib.mjs.bak'), false);
  assert.equal(isJobFile(''), false);
  assert.equal(isJobFile(undefined), false);
});

test('a file merely containing "lib" is still a job', () => {
  assert.equal(isJobFile('libros.mjs'), true);
  assert.equal(isJobFile('lib-audit.mjs'), true);
});
