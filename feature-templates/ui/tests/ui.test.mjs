// What the ui brick promises, checked with nothing installed: its stylesheet
// carries no literal colour or motion (the fleet's E2 gate reads it), its
// components import only React, Radix and their own neighbours, and every
// copy key they read exists in both required languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BRICK = join(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(BRICK, 'react', 'src', 'components', 'ui');
const read = (p) => readFileSync(p, 'utf8');
const tsx = readdirSync(UI).filter((f) => /\.tsx?$/.test(f));

// The same three rules scripts/estate-gates/e2.mjs applies to an app's CSS.
function literals(css) {
  const out = [];
  // Comments are blanked, not removed, so the line numbers still point home.
  const code = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  code.split('\n').forEach((line, i) => {
    const decl = line.trim();
    if (!decl) return;
    const body = decl.replace(/url\([^)]*\)/g, 'url()');
    if (/#[0-9a-fA-F]{3,8}\b/.test(body)) out.push(`${i + 1} hex`);
    if (/cubic-bezier\(/.test(body)) out.push(`${i + 1} cubic-bezier`);
    if (/(^|[\s,:(])(?!0*\.?0*m?s\b)(?!0\.01ms\b)\d*\.?\d+m?s\b/.test(body)) out.push(`${i + 1} duration`);
  });
  return out;
}

test('ui.css has no hex, no cubic-bezier( and no bare duration', () => {
  assert.deepEqual(literals(read(join(UI, 'ui.css'))), []);
});

test('every colour, curve and duration in ui.css is a theme token', () => {
  const css = read(join(UI, 'ui.css'));
  const tokens = [...css.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]).filter((t) => !t.startsWith('radix-') && !t.startsWith('ui-'));
  const vocabulary = new Set([
    'bg', 'surface', 'text', 'muted', 'primary', 'primary-contrast', 'accent', 'border', 'ok', 'warn', 'danger',
    'ok-strong', 'danger-strong', 'bg-invert', 'text-invert', 'highlight', 'highlight-contrast', 'ground-alt',
    'font-sans', 'font-display', 'font-brand', 'radius', 'radius-lg', 'shadow', 'container', 'measure',
    'space-1', 'space-2', 'space-3', 'space-4', 'space-5', 'space-6',
    'ease-out', 'ease-in-out', 'duration-press', 'duration-fast', 'duration-enter', 'duration-exit', 'stagger', 'press-scale',
  ]);
  const unknown = [...new Set(tokens)].filter((t) => !vocabulary.has(t));
  assert.deepEqual(unknown, [], 'a token outside docs/theme-contract.md would be undefined in some theme');
});

test('components import only react, radix-ui, the locale context and each other', () => {
  const allowed = /^(react|radix-ui|\.\/[\w.-]+|\.\.\/\.\.\/lib\/LocaleContext)$/;
  for (const f of tsx) {
    const imports = [...read(join(UI, f)).matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    const bad = imports.filter((i) => !allowed.test(i));
    assert.deepEqual(bad, [], `${f} imports ${bad.join(', ')}`);
  }
});

test('the copy the components read exists in both required languages, and nothing more', () => {
  const es = JSON.parse(read(join(BRICK, 'i18n', 'es.json')));
  const en = JSON.parse(read(join(BRICK, 'i18n', 'en.json')));
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  const used = new Set(tsx.flatMap((f) => [...read(join(UI, f)).matchAll(/\bt\('([^']+)'/g)].map((m) => m[1])));
  for (const k of used) assert.ok(es[k] && en[k], `${k} is read by a component and missing from the copy`);
  for (const k of Object.keys(es)) assert.ok(used.has(k), `${k} is shipped and read by nobody`);
  for (const v of [...Object.values(es), ...Object.values(en)]) assert.ok(!/—/.test(v), 'em-dashes are banned in copy');
});

test('the manifest pins the engine and nothing else', () => {
  const m = JSON.parse(read(join(BRICK, 'feature.json')));
  assert.deepEqual(Object.keys(m.dependencies), ['radix-ui']);
  assert.match(m.dependencies['radix-ui'], /^\^\d+\.\d+\.\d+$/);
  assert.deepEqual(m.stacks, ['react']);
});
