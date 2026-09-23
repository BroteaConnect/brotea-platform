// The per-project env files are the only place a factory secret lives, so the
// reader that opens them has to be boring in two ways. It must never hand back
// a value that is almost right — a password truncated at a `#` still looks
// like a password and fails as a wrong one — and it must not disagree with the
// dozen other tools that read the same `pb-*.env` with a literal regex: a file
// read two ways is a bug that only breaks the cron, while every gate reports
// the credentials fine. Hence two modes, tested apart.
// Nothing here touches ~/.config/brotea: every case is a temp file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configPath, parseEnv, readEnvFile } from '../lib/project-env.mjs';

const dir = mkdtempSync(join(tmpdir(), 'brotea-project-env-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const fileWith = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };
/** The reading every other tool does: `^KEY=(.*)$`, one regex, first match. */
const literalRegex = (text, key) => (text.match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1];
const TOLERANT = { tolerant: true };

// -- literal mode (the default, and what pb-*.env gets) -----------------------

test('literal is the default', () => {
  assert.deepEqual(parseEnv('A=1\n'), parseEnv('A=1\n', { tolerant: false }));
});

test('literal keeps quotes, comments and whitespace — the value is the line', () => {
  assert.deepEqual(parseEnv('A="quoted"\nB=secret # not a comment here\nC=  spaced  \n'), {
    A: '"quoted"', B: 'secret # not a comment here', C: '  spaced  ',
  });
});

test('literal agrees with the regex the other readers use, character for character', () => {
  const text = 'PB_URL=https://pb.example\nPB_ADMIN_EMAIL=a@b.c\nPB_ADMIN_PASS=p a#ss "x" \n';
  const env = parseEnv(text);
  for (const k of ['PB_URL', 'PB_ADMIN_EMAIL', 'PB_ADMIN_PASS']) assert.equal(env[k], literalRegex(text, k));
});

test('literal takes the FIRST declaration, as a single regex match does', () => {
  const text = 'A=first\nA=second\n';
  assert.equal(parseEnv(text).A, 'first');
  assert.equal(parseEnv(text).A, literalRegex(text, 'A'));
});

test('literal drops only the CR of a CRLF file', () => {
  assert.deepEqual(parseEnv('A=1\r\nB=two words\r\n'), { A: '1', B: 'two words' });
});

test('literal ignores what cannot be a KEY=VALUE line', () => {
  assert.deepEqual(parseEnv('# a comment\n\n  INDENTED=x\nexport E=y\nnot an assignment\nA=1\n'), { A: '1' });
});

// -- forgiving mode (what jobs-*.env gets, because a human types it) ----------

test('a plain file is read as its pairs', () => {
  assert.deepEqual(parseEnv('A=1\nB=two\n', TOLERANT), { A: '1', B: 'two' });
});

test('quotes are the wrapper, not the value', () => {
  assert.deepEqual(parseEnv(`A="one two"\nB='three'\nC="mixed'quote"\n`, TOLERANT), { A: 'one two', B: 'three', C: "mixed'quote" });
});

test('an unmatched quote is part of the value, not a wrapper', () => {
  assert.deepEqual(parseEnv('A="open\n', TOLERANT), { A: '"open' });
});

test('blank lines and # comments are skipped', () => {
  assert.deepEqual(parseEnv('\n# a comment\n\nA=1\n   # indented\nB=2\n', TOLERANT), { A: '1', B: '2' });
});

test('a trailing comment goes, a # inside a value stays', () => {
  assert.deepEqual(parseEnv('A=secret # the key\nB=pa#ss\nC="with # inside"\nD="quoted" # the key\n', TOLERANT), { A: 'secret', B: 'pa#ss', C: 'with # inside', D: 'quoted' });
});

test('surrounding whitespace goes, including a trailing tab', () => {
  assert.deepEqual(parseEnv('  A =  value\t\nB\t=  spaced value  \n', TOLERANT), { A: 'value', B: 'spaced value' });
});

test('an = inside a value survives whole', () => {
  assert.deepEqual(parseEnv('TOKEN=abc=def==\nURL=https://x.test/?a=1&b=2\n', TOLERANT), { TOKEN: 'abc=def==', URL: 'https://x.test/?a=1&b=2' });
});

test('a malformed line is ignored, not fatal, and the rest is read', () => {
  assert.deepEqual(parseEnv('this is not an assignment\n1BAD=x\nGOOD=y\n', TOLERANT), { GOOD: 'y' });
});

test('an empty value is an empty string, not a missing key', () => {
  const env = parseEnv('EMPTY=\n', TOLERANT);
  assert.deepEqual(env, { EMPTY: '' });
  assert.equal('EMPTY' in env, true);
});

test('a leading export is tolerated, CRLF line endings too', () => {
  assert.deepEqual(parseEnv('export A=1\r\nB=2\r\n', TOLERANT), { A: '1', B: '2' });
});

test('the last declaration of a key wins, so appending a fix works', () => {
  assert.deepEqual(parseEnv('A=old\nA=new\n', TOLERANT), { A: 'new' });
});

// -- the file layer ------------------------------------------------------------

test('readEnvFile reads a real file and passes the mode through', () => {
  const p = fileWith('jobs-demo.env', '# demo\nCHASSIS_SECRET="s3 cr3t" # staging\n');
  assert.deepEqual(readEnvFile(p, TOLERANT), { CHASSIS_SECRET: 's3 cr3t' });
  assert.deepEqual(readEnvFile(p), { CHASSIS_SECRET: '"s3 cr3t" # staging' });
});

test('a missing file is {} — a project with no secrets is not an error', () => {
  assert.deepEqual(readEnvFile(join(dir, 'jobs-nobody.env')), {});
  assert.deepEqual(readEnvFile(''), {});
});

test('configPath names the factory home, never the repo', () => {
  assert.match(configPath('jobs-demo.env'), /\/\.config\/brotea\/jobs-demo\.env$/);
});
