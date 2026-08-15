// These assertions run against the RENDERED html in emails/dist/, not against
// the React sources — with no dependencies installed, which is what lets them
// run in the platform's CI. What reaches somebody's inbox is the artifact, so
// the artifact is what gets tested.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, '..', 'dist');
const I18N = join(HERE, '..', 'i18n');

const files = readdirSync(DIST).filter((f) => f.endsWith('.html'));
const html = Object.fromEntries(files.map((f) => [f.replace('.html', ''), readFileSync(join(DIST, f), 'utf8')]));
const es = JSON.parse(readFileSync(join(I18N, 'es.json'), 'utf8'));
const en = JSON.parse(readFileSync(join(I18N, 'en.json'), 'utf8'));

/**
 * The rendered text, with the entities React writes turned back into
 * characters. Without this, "Confirm it's you" in the dictionary never matches
 * the "Confirm it&#x27;s you" in the artifact, and the bilingual check passes
 * or fails on whether a sentence happens to contain an apostrophe.
 */
const decode = (s) => s
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

// What Supabase fills in, per template. A variable outside its scope renders as
// literal braces in an inbox: `.NewEmail` only exists in the email-change
// template, `.Token` only in the code ones.
const VARIABLES = {
  confirmation: ['{{ .ConfirmationURL }}'],
  invite: ['{{ .ConfirmationURL }}'],
  magic_link: ['{{ .ConfirmationURL }}'],
  recovery: ['{{ .ConfirmationURL }}'],
  email_change: ['{{ .ConfirmationURL }}', '{{ .NewEmail }}'],
  reauthentication: ['{{ .Token }}'],
};

test('every template the identity plane can send exists', () => {
  assert.deepEqual(Object.keys(html).sort(), Object.keys(VARIABLES).sort());
});

test('the Go variables survive the render, byte for byte', () => {
  for (const [name, vars] of Object.entries(VARIABLES)) {
    for (const v of vars) {
      assert.ok(html[name].includes(v), `${name} lost ${v} — the link would read as literal braces`);
    }
  }
});

test('no template uses a variable Supabase does not give it', () => {
  // `.NewEmail` outside the email-change template is the classic one: it
  // renders as `{{ .NewEmail }}` to the reader, and nothing errors.
  for (const [name, body] of Object.entries(html)) {
    const used = [...body.matchAll(/\{\{\s*\.(\w+)\s*\}\}/g)].map((m) => `{{ .${m[1]} }}`);
    for (const v of used) {
      assert.ok(VARIABLES[name].includes(v), `${name} uses ${v}, which Supabase does not fill in there`);
    }
  }
});

test('each template fits the field it is stored in', () => {
  // The auth server refuses a body over 5000 characters. The margin is not
  // decoration: the copy is edited by humans, in two languages.
  for (const [name, body] of Object.entries(html)) {
    assert.ok(body.length < 4600, `${name} is ${body.length} characters, too close to the 5000 ceiling`);
  }
});

test('every email says it in both languages', () => {
  // One slot per type, no locale dimension: an email that is Spanish-only
  // leaves half the fleet's users guessing.
  for (const name of Object.keys(html)) {
    for (const key of [`${name}.title`, `${name}.note`]) {
      assert.ok(decode(html[name]).includes(es[key]), `${name} is missing its Spanish ${key}`);
      assert.ok(decode(html[name]).includes(en[key]), `${name} is missing its English ${key}`);
    }
  }
});

test('no copy placeholder reached the artifact', () => {
  for (const [name, body] of Object.entries(html)) {
    // `{newEmail}` and friends are holes in the dictionary, filled at render
    // time. One left unfilled is a sentence with a curly brace in it.
    const text = body.replace(/\{\{[^}]*\}\}/g, '');
    assert.doesNotMatch(text, /\{\w+\}/, `${name} still carries an unfilled copy placeholder`);
    assert.doesNotMatch(body, /undefined|\[object Object\]/, `${name} rendered a broken value`);
    assert.doesNotMatch(body, /__PROJECT_|TU-CDN/, `${name} carries a placeholder from the design package`);
  }
});

test('images are absolute https, because an inbox has no base URL', () => {
  for (const [name, body] of Object.entries(html)) {
    for (const [, src] of body.matchAll(/<img[^>]+src="([^"]+)"/g)) {
      assert.match(src, /^https:\/\//, `${name} points an image at ${src}`);
    }
  }
});

test('the structure Outlook needs is there', () => {
  for (const [name, body] of Object.entries(html)) {
    assert.ok(body.startsWith('<!DOCTYPE'), `${name} has no doctype`);
    assert.match(body, /<table/, `${name} has no table layout`);
    assert.match(body, /color-scheme/, `${name} does not declare its colour schemes`);
  }
});

test('the two dictionaries carry the same keys, sorted', () => {
  const keys = (d) => Object.keys(d);
  assert.deepEqual(keys(es), [...keys(es)].sort(), 'es.json is not sorted');
  assert.deepEqual(keys(en), [...keys(en)].sort(), 'en.json is not sorted');
  assert.deepEqual(keys(es), keys(en), 'the two dictionaries have drifted apart');
  for (const [k, v] of Object.entries(es)) {
    assert.ok(String(v).trim(), `es.json has an empty value for ${k}`);
    assert.ok(String(en[k]).trim(), `en.json has an empty value for ${k}`);
  }
});

test('the html in dist came from the sources in this commit', () => {
  // CI cannot re-render — it installs no dependencies — so it checks a stamp
  // instead. Editing a component and forgetting `node emails/render.mjs` would
  // otherwise leave last week's email in the repo, green.
  const files = ['src/brotea.tsx', 'src/templates.tsx', 'src/copy.ts', 'i18n/es.json', 'i18n/en.json'];
  const h = createHash('sha256');
  for (const f of files) h.update(f).update(readFileSync(join(HERE, '..', f)));
  assert.equal(
    readFileSync(join(DIST, '.sources.sha256'), 'utf8').trim(),
    h.digest('hex').slice(0, 16),
    'the templates were edited without re-rendering — run `node emails/render.mjs`',
  );
});
