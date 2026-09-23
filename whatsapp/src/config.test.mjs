import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from './config.js';

const base = { DATABASE_URL: 'x', WHATSAPP_PROVIDER: 'console' };

test('the chassis is optional: both CHASSIS_URL and OUTBOUND_SECRET, else null, and nothing new is required', () => {
  assert.equal(loadConfig(base).chassis, null);
  assert.equal(loadConfig({ ...base, CHASSIS_URL: 'https://api.example.test' }).chassis, null);
  assert.equal(loadConfig({ ...base, OUTBOUND_SECRET: 's3cret' }).chassis, null);
  assert.deepEqual(loadConfig({ ...base, CHASSIS_URL: 'https://api.example.test/', OUTBOUND_SECRET: 's3cret' }).chassis, { url: 'https://api.example.test', secret: 's3cret' });
});

test('feature progress defaults to the day it was built and a one-minute poll', () => {
  assert.deepEqual(loadConfig(base).featureProgress, { since: '2026-09-23T00:00:00.000Z', pollMs: 60_000 });
  assert.deepEqual(loadConfig({ ...base, FEATURE_PROGRESS_SINCE: '2026-10-01', FEATURE_PROGRESS_POLL_MS: '30000' }).featureProgress, { since: '2026-10-01T00:00:00.000Z', pollMs: 30_000 });
});

test('a bad FEATURE_PROGRESS_SINCE or FEATURE_PROGRESS_POLL_MS fails fast', () => {
  assert.throws(() => loadConfig({ ...base, FEATURE_PROGRESS_SINCE: 'yesterday' }), /FEATURE_PROGRESS_SINCE/);
  assert.throws(() => loadConfig({ ...base, FEATURE_PROGRESS_POLL_MS: '10' }), /FEATURE_PROGRESS_POLL_MS/);
  assert.throws(() => loadConfig({ ...base, FEATURE_PROGRESS_POLL_MS: 'soon' }), /FEATURE_PROGRESS_POLL_MS/);
});
