// The per-project env files are the only place a factory secret lives, so the
// reader that opens them has to be boring in exactly two ways: it must never
// hand back a value that is almost right (a password truncated at a `#` still
// looks like a password, and fails as a wrong one), and a hand-edited file
// must never crash the scheduler — an unparsable line is ignored, not fatal.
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

test('a plain file is read as its pairs', () => {
  assert.deepEqual(parseEnv('A=1\nB=two\n'), { A: '1', B: 'two' });
});

test('quotes are the wrapper, not the value', () => {
  assert.deepEqual(parseEnv(`A="one two"\nB='three'\nC="mixed'quote"\n`), { A: 'one two', B: 'three', C: "mixed'quote" });
});

test('an unmatched quote is part of the value, not a wrapper', () => {
  assert.deepEqual(parseEnv('A="open\n'), { A: '"open' });
});

test('blank lines and # comments are skipped', () => {
  assert.deepEqual(parseEnv('\n# a comment\n\nA=1\n   # indented\nB=2\n'), { A: '1', B: '2' });
});

test('a trailing comment goes, a # inside a value stays', () => {
  assert.deepEqual(parseEnv('A=secret # the key\nB=pa#ss\nC="with # inside"\n'), { A: 'secret', B: 'pa#ss', C: 'with # inside' });
});

test('surrounding whitespace goes, including a trailing tab', () => {
  assert.deepEqual(parseEnv('  A =  value\t\nB\t=  spaced value  \n'), { A: 'value', B: 'spaced value' });
});

test('an = inside a value survives whole', () => {
  assert.deepEqual(parseEnv('TOKEN=abc=def==\nURL=https://x.test/?a=1&b=2\n'), { TOKEN: 'abc=def==', URL: 'https://x.test/?a=1&b=2' });
});

test('a malformed line is ignored, not fatal, and the rest is read', () => {
  assert.deepEqual(parseEnv('this is not an assignment\n1BAD=x\nGOOD=y\n'), { GOOD: 'y' });
});

test('an empty value is an empty string, not a missing key', () => {
  const env = parseEnv('EMPTY=\n');
  assert.deepEqual(env, { EMPTY: '' });
  assert.equal('EMPTY' in env, true);
});

test('a leading export is tolerated, CRLF line endings too', () => {
  assert.deepEqual(parseEnv('export A=1\r\nB=2\r\n'), { A: '1', B: '2' });
});

test('the last declaration of a key wins, so appending a fix works', () => {
  assert.deepEqual(parseEnv('A=old\nA=new\n'), { A: 'new' });
});

test('readEnvFile reads a real file', () => {
  assert.deepEqual(readEnvFile(fileWith('jobs-demo.env', '# demo\nCHASSIS_SECRET=s3cr3t\n')), { CHASSIS_SECRET: 's3cr3t' });
});

test('a missing file is {} — a project with no secrets is not an error', () => {
  assert.deepEqual(readEnvFile(join(dir, 'jobs-nobody.env')), {});
  assert.deepEqual(readEnvFile(''), {});
});

test('configPath names the factory home, never the repo', () => {
  assert.match(configPath('jobs-demo.env'), /\/\.config\/brotea\/jobs-demo\.env$/);
});
