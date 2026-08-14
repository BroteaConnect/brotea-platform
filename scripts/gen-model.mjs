#!/usr/bin/env node
// gen-model.mjs — write the app's TypeScript model from the schema it deploys.
//
//   node scripts/gen-model.mjs <repo-path>            write src/lib/model.ts
//   node scripts/gen-model.mjs <repo-path> --check    fail if it is stale
//
// The logic lives in lib/model.mjs so the composer can call it without
// spawning a process. See there for why this generates types and nothing else.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { renderModel } from './lib/model.mjs';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const repo = args.find((a) => !a.startsWith('-'));
if (!repo) { console.error('usage: gen-model.mjs <repo-path> [--check]'); process.exit(64); }

const body = renderModel(repo);
if (body === null) { console.log('no pb/schema.json — nothing to generate'); process.exit(0); }

const out = join(repo, 'src', 'lib', 'model.ts');
if (checkOnly) {
  const current = existsSync(out) ? readFileSync(out, 'utf8') : '';
  if (current !== body) {
    console.error('\u2716 src/lib/model.ts is stale — pb/schema.json has moved on. Run gen-model.mjs.');
    process.exit(1);
  }
  console.log('model.ts matches pb/schema.json');
  process.exit(0);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, body);
console.log(`wrote ${out}`);
