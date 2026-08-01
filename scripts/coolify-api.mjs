#!/usr/bin/env node
// coolify-api.mjs — call the local Coolify API using COOLIFY_API_TOKEN.
// Usage: node coolify-api.mjs <METHOD> <path> [jq-like field filter...]
// Mirrors db.sh: the token comes from the environment and is never echoed.
const token = process.env.COOLIFY_API_TOKEN;
if (!token) {
  console.error('COOLIFY_API_TOKEN is not set');
  process.exit(1);
}
const [method, path, ...rest] = process.argv.slice(2);
if (!method || !path) {
  console.error('usage: coolify-api.mjs <METHOD> <path> [@body.json] [fields...]');
  process.exit(64);
}
// A single @file arg supplies a JSON request body (curl-style); other args are field filters.
const bodyArg = rest.find((a) => a.startsWith('@'));
const fields = rest.filter((a) => !a.startsWith('@'));
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
let requestBody;
if (bodyArg) {
  const { readFileSync } = await import('node:fs');
  requestBody = readFileSync(bodyArg.slice(1), 'utf8');
  headers['Content-Type'] = 'application/json';
}
const res = await fetch(`http://localhost:8000/api/v1${path}`, {
  method,
  headers,
  ...(requestBody ? { body: requestBody } : {}),
});
const text = await res.text();
let body;
try { body = JSON.parse(text); } catch { body = text; }
if (fields.length && body && typeof body === 'object') {
  const pick = (obj) => Object.fromEntries(fields.map((f) => [f, obj[f]]));
  body = Array.isArray(body) ? body.map(pick) : pick(body);
}
console.log(`HTTP ${res.status}`);
console.log(typeof body === 'string' ? body : JSON.stringify(body, null, 2));
if (!res.ok) process.exit(22);
