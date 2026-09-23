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
