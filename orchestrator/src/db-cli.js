#!/usr/bin/env node
// db-cli.js — run a SQL file against Brotea's DB (DATABASE_URL) and print
// each statement's result as one JSON line: {command, rowCount, rows}.
// Usage: npm run db -- <file.sql>
import { readFileSync } from 'node:fs';
import pg from 'pg';

const file = process.argv[2];
if (!file) {
  console.error('usage: db-cli.js <file.sql>');
  process.exit(1);
}
const sql = readFileSync(file, 'utf8');

async function run(ssl) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl });
  await client.connect();
  try {
    const res = await client.query(sql);
    for (const r of Array.isArray(res) ? res : [res]) {
      console.log(JSON.stringify({ command: r.command, rowCount: r.rowCount, rows: r.rows }));
    }
  } finally {
    await client.end();
  }
}

try {
  await run(undefined);
} catch (err) {
  if (/ssl|certificate/i.test(String(err))) {
    await run({ rejectUnauthorized: false });
  } else {
    console.error(err.message);
    process.exit(1);
  }
}
