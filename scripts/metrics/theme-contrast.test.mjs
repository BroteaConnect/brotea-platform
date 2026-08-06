// El contrato de tema promete accesibilidad, pero nada la comprobaba: el
// violeta `primary` del tema `brotea` lleva desde el 2026-07-29 en 4,46:1 —falla
// AA para texto de cuerpo por dos centésimas— y nadie se enteró, porque a ojo
// un enlace violeta sobre hueso parece perfectamente legible.
//
// Esto recorre el catálogo entero y calcula los contrastes de verdad (WCAG 2.1
// relative luminance). Un tema nuevo ya no puede nacer roto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const THEMES = resolve(dirname(fileURLToPath(import.meta.url)), '../../themes');

// WCAG 2.1: canal sRGB → lineal, luminancia relativa, y el cociente con el 0,05
// de reflexión ambiental. Sin dependencias: es media docena de líneas.
const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function luminance(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  assert.match(full, /^[0-9a-fA-F]{6}$/, `color mal formado: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => channel(parseInt(full.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const AA_TEXT = 4.5; // texto normal

// Pares que un tema DEBE cumplir. Todos llevan texto encima: son los que WCAG
// 1.4.3 mide.
//
// `border` NO está y es deliberado. WCAG 1.4.11 pide 3:1 a los límites de un
// control, no a un filete decorativo, y los cuatro temas del catálogo usan
// filetes de 1,1–1,4:1 —lo normal en cualquier sistema de diseño—. Exigirlo
// generaba ocho fallos que se habrían despachado con ocho excepciones, y una
// lista de excepciones larga es como muere un gate. Si algún día un borde
// delimita un control (un input), el sitio de comprobarlo es el axe de la app,
// con el DOM delante.
const PAIRS = [
  ['text', 'bg', AA_TEXT], ['text', 'surface', AA_TEXT],
  ['muted', 'bg', AA_TEXT], ['muted', 'surface', AA_TEXT],
  ['primary', 'bg', AA_TEXT], ['primary', 'surface', AA_TEXT],
  ['primary-contrast', 'primary', AA_TEXT],
  ['ok-strong', 'bg', AA_TEXT], ['ok-strong', 'surface', AA_TEXT],
  ['danger-strong', 'bg', AA_TEXT], ['danger-strong', 'surface', AA_TEXT],
  ['text-invert', 'bg-invert', AA_TEXT],
];

// Deuda conocida, no permiso general: cada entrada es un fallo real que hay que
// arreglar subiendo la versión del tema y resincronizando la flota. Un tema
// NUEVO no puede añadirse aquí — para eso está el test.
const KNOWN_DEBT = {
  // Sobre blanco (`surface`) el mismo violeta da 5,05:1 y pasa: falla solo
  // sobre el hueso, que es justo el fondo de la página.
  'brotea/light/primary-on-bg': 'Electric Violet #5F60D9 da 4,46:1 sobre el hueso #F3F1EA. Arreglado en brotea-news (#4B4CC4, 5,94:1); portarlo a `brotea` obliga a resincronizar las 13 apps que lo usan.',
  // `brotea` no declara los `-strong`, así que se derivan de `ok`/`danger`, y
  // esos dos son colores de adorno: como TEXTO no llegan. La derivación
  // garantiza que la variable exista, no que cumpla — por eso el fallo sale
  // aquí en vez de en producción. Se arregla en la misma migración que el
  // violeta, declarando #1B7A4E y #C1272D (ya validados en brotea-news).
  'brotea/light/ok-strong-on-bg': 'derivado de ok #2BA26B (2,87:1)',
  'brotea/light/ok-strong-on-surface': 'derivado de ok #2BA26B (3,24:1)',
  'brotea/light/danger-strong-on-bg': 'derivado de danger #E0443E (3,67:1)',
  'brotea/light/danger-strong-on-surface': 'derivado de danger #E0443E (4,15:1)',
};

// Los derivados opcionales del vocabulario: si el tema no los define, el
// compositor los deriva, y el test tiene que juzgar lo que acabará en el CSS.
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

test('el catálogo de temas no está vacío', () => {
  assert.ok(themes.length > 0, 'no se ha encontrado ni un tema: ¿ruta mal?');
});

for (const name of themes) {
  const t = JSON.parse(readFileSync(join(THEMES, name, 'theme.json'), 'utf8'));
  for (const mode of ['light', 'dark']) {
    if (!t.color[mode] || !Object.keys(t.color[mode]).length) continue;
    // Un juego oscuro puede ser parcial: se completa sobre el claro, que es
    // exactamente lo que el navegador acaba viendo.
    const set = resolveSet(mode === 'dark' ? { ...t.color.light, ...t.color.dark } : t.color.light);
    test(`${name} · ${mode} · contraste AA`, () => {
      const failures = [];
      for (const [fg, bg, min] of PAIRS) {
        const key = `${name}/${mode}/${fg}-on-${bg}`;
        const r = ratio(set[fg], set[bg]);
        if (r >= min) {
          assert.ok(!KNOWN_DEBT[key], `${key} ya cumple (${r.toFixed(2)}:1): quita su excepción de KNOWN_DEBT`);
          continue;
        }
        if (KNOWN_DEBT[key]) continue;
        failures.push(`${fg} sobre ${bg}: ${r.toFixed(2)}:1 (mínimo ${min}) — ${set[fg]} / ${set[bg]}`);
      }
      assert.deepEqual(failures, [], `contrastes insuficientes en ${name}/${mode}:\n  ${failures.join('\n  ')}`);
    });
  }
}
