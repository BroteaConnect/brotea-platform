// The theme contract promises accessibility, but nothing checked it: the
// `primary` violet of the `brotea` theme has been at 4.46:1 since 2026-07-29
// —it fails AA for body text by two hundredths— and nobody noticed, because by
// eye a violet link on bone looks perfectly legible.
//
// This walks the whole catalog and computes the contrasts for real (WCAG 2.1
// relative luminance). A new theme can no longer be born broken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const THEMES = resolve(dirname(fileURLToPath(import.meta.url)), '../../themes');

// WCAG 2.1: sRGB channel → linear, relative luminance, and the ratio with the
// 0.05 of ambient reflection. No dependencies: it is half a dozen lines.
const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function luminance(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  assert.match(full, /^[0-9a-fA-F]{6}$/, `malformed color: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => channel(parseInt(full.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const AA_TEXT = 4.5; // normal text

// Pairs a theme MUST satisfy. All of them carry text on top: they are the ones
// WCAG 1.4.3 measures.
//
// `border` is NOT here and that is deliberate. WCAG 1.4.11 asks for 3:1 at the
// boundaries of a control, not at a decorative hairline, and the four themes in
// the catalog use hairlines of 1.1–1.4:1 —normal in any design system—.
// Requiring it produced eight failures that would have been dispatched with
// eight exceptions, and a long exception list is how a gate dies. If some day a
// border delimits a control (an input), the place to check it is the app's axe,
// with the DOM in front of it.
const PAIRS = [
  ['text', 'bg', AA_TEXT], ['text', 'surface', AA_TEXT],
  ['muted', 'bg', AA_TEXT], ['muted', 'surface', AA_TEXT],
  ['primary', 'bg', AA_TEXT], ['primary', 'surface', AA_TEXT],
  ['primary-contrast', 'primary', AA_TEXT],
  ['ok-strong', 'bg', AA_TEXT], ['ok-strong', 'surface', AA_TEXT],
  ['danger-strong', 'bg', AA_TEXT], ['danger-strong', 'surface', AA_TEXT],
  ['text-invert', 'bg-invert', AA_TEXT],
];

// Known debt, not a blanket permission: each entry is a real failure that must
// be fixed by bumping the theme version and resyncing the fleet. A NEW theme
// cannot be added here — that is what the test is for.
const KNOWN_DEBT = {
  // On white (`surface`) the same violet gives 5.05:1 and passes: it fails only
  // on the bone, which is exactly the page background.
  'brotea/light/primary-on-bg': 'Electric Violet #5F60D9 gives 4.46:1 on the bone #F3F1EA. Fixed in brotea-news (#4B4CC4, 5.94:1); porting it to `brotea` forces a resync of the 13 apps that use it.',
  // `brotea` does not declare the `-strong` ones, so they are derived from
  // `ok`/`danger`, and those two are decorative colors: as TEXT they do not
  // make it. Derivation guarantees the variable exists, not that it complies —
  // that is why the failure shows up here instead of in production. It is fixed
  // in the same migration as the violet, declaring #1B7A4E and #C1272D (already
  // validated in brotea-news).
  'brotea/light/ok-strong-on-bg': 'derived from ok #2BA26B (2.87:1)',
  'brotea/light/ok-strong-on-surface': 'derived from ok #2BA26B (3.24:1)',
  'brotea/light/danger-strong-on-bg': 'derived from danger #E0443E (3.67:1)',
  'brotea/light/danger-strong-on-surface': 'derived from danger #E0443E (4.15:1)',
};

// The optional derived tokens of the vocabulary: if the theme does not define
// them the composer derives them, and the test has to judge what will end up in
// the CSS.
const DERIVED = {
  'ok-strong': 'ok', 'danger-strong': 'danger', 'bg-invert': 'text', 'text-invert': 'bg',
};
const resolveSet = (set) => {
  const out = { ...set };
  for (const [k, from] of Object.entries(DERIVED)) out[k] = out[k] ?? out[from];
  return out;
};

const themes = readdirSync(THEMES, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(THEMES, d.name, 'theme.json')))
  .map((d) => d.name);

test('the theme catalog is not empty', () => {
  assert.ok(themes.length > 0, 'not a single theme was found: wrong path?');
});

for (const name of themes) {
  const t = JSON.parse(readFileSync(join(THEMES, name, 'theme.json'), 'utf8'));
  for (const mode of ['light', 'dark']) {
    if (!t.color[mode] || !Object.keys(t.color[mode]).length) continue;
    // A dark set may be partial: it is completed on top of the light one, which
    // is exactly what the browser ends up seeing.
    const set = resolveSet(mode === 'dark' ? { ...t.color.light, ...t.color.dark } : t.color.light);
    test(`${name} · ${mode} · AA contrast`, () => {
      const failures = [];
      for (const [fg, bg, min] of PAIRS) {
        const key = `${name}/${mode}/${fg}-on-${bg}`;
        const r = ratio(set[fg], set[bg]);
        if (r >= min) {
          assert.ok(!KNOWN_DEBT[key], `${key} already passes (${r.toFixed(2)}:1): drop its exception from KNOWN_DEBT`);
          continue;
        }
        if (KNOWN_DEBT[key]) continue;
        failures.push(`${fg} on ${bg}: ${r.toFixed(2)}:1 (minimum ${min}) — ${set[fg]} / ${set[bg]}`);
      }
      assert.deepEqual(failures, [], `insufficient contrast in ${name}/${mode}:\n  ${failures.join('\n  ')}`);
    });
  }
}
