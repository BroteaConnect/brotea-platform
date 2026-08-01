#!/usr/bin/env node
// poll-deployment.mjs <deployment_uuid> [interval_s] [max_minutes]
// Polls a Coolify deployment via coolify-api.mjs's API until it reaches a
// terminal status (finished | failed | cancelled). Prints progress lines and
// exits 0 on finished, 1 on failed/cancelled, 2 on timeout.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const uuid = process.argv[2];
if (!uuid) {
  console.error('usage: poll-deployment.mjs <deployment_uuid> [interval_s] [max_minutes]');
  process.exit(2);
}
const intervalS = Number(process.argv[3] ?? 10);
const maxMin = Number(process.argv[4] ?? 15);
const api = join(dirname(fileURLToPath(import.meta.url)), 'coolify-api.mjs');
const deadline = Date.now() + maxMin * 60_000;
let last = '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

while (Date.now() < deadline) {
  let status = 'unknown';
  try {
    const out = execFileSync('node', [api, 'GET', `/deployments/${uuid}`], {
      encoding: 'utf8',
    });
    // The response embeds the application object, which has its own
    // "status" ("running:unknown", ...). The deployment's status is the
    // top-level field — parse the JSON and read it, never regex-first-match.
    const body = out.slice(out.indexOf('{'));
    status = JSON.parse(body).status ?? 'unknown';
  } catch {
    status = 'poll-error';
  }
  if (status !== last) {
    console.log(`status=${status}`);
    last = status;
  }
  if (status === 'finished') process.exit(0);
  if (status === 'failed' || status === 'cancelled') process.exit(1);
  await sleep(intervalS * 1000);
}
console.log('status=timeout');
process.exit(2);
