#!/usr/bin/env node
// render.mjs — turn the react.email sources into the HTML Supabase stores.
//
//   node emails/render.mjs           write emails/dist/*.html
//   node emails/render.mjs --check   fail if dist is stale or over budget
//
// Why a script and not the react-email CLI: what we need is six standalone HTML
// bodies, deterministic byte for byte, small enough to fit a database column —
// not a dev server. The CLI is welcome for previewing (`npx email dev`), but
// the artifact this factory ships is produced here, by the same command CI runs.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, 'dist');
const checkOnly = process.argv.includes('--check');

// Supabase's auth server refuses a template body over 5000 characters. A
// community report puts the real failure nearer 3,700; we have not reproduced
// that, and `scripts/apply-mail-templates.mjs` is what finds out for certain —
// it writes and reads back. The budget sits below the documented ceiling with
// room for the copy to grow, because a template that only fits today is one
// that breaks on the next word somebody adds.
const BUDGET = 4600;

const bundle = join(HERE, '.build', 'templates.mjs');
mkdirSync(dirname(bundle), { recursive: true });
await build({
  entryPoints: [join(HERE, 'src', 'templates.tsx')],
  outfile: bundle,
  bundle: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  loader: { '.json': 'json' },
  // React and the email components stay external: they are dependencies of this
  // package, not part of the artifact.
  external: ['react', 'react/jsx-runtime', 'react-dom', '@react-email/*'],
  logLevel: 'silent',
});

const { TEMPLATES } = await import(`${bundle}?t=${Date.now()}`);
const { render } = await import('@react-email/render');

/**
 * Squeeze the render without changing what it means.
 *
 * Only whitespace BETWEEN tags: whitespace inside a text node is content, and
 * collapsing it turns "Ayuda · Help" into something else. Comments go too —
 * react-email emits none, but a stray one would cost characters we do not have.
 */
const squeeze = (html) => html
  .replace(/<!--[\s\S]*?-->/g, '')
  // A browser preload hint. No mail client acts on it, and it costs ~90
  // characters of a budget measured in thousands.
  .replace(/<link rel="preload"[^>]*\/>/g, '')
  .replace(/>\s+</g, '><')
  .replace(/\s{2,}/g, ' ')
  .trim();

mkdirSync(DIST, { recursive: true });
let stale = 0;
let worst = 0;
const rows = [];

for (const { name, component, variables } of TEMPLATES) {
  const html = squeeze(await render(component(), { pretty: false }));
  const out = join(DIST, `${name}.html`);

  // The variables are the whole point of the template: if one did not survive
  // the render, somebody receives a link that literally reads
  // "{{ .ConfirmationURL }}" — which is worse than no email at all.
  for (const v of variables) {
    if (!html.includes(v)) {
      console.error(`✖ ${name}: the Go variable ${v} did not survive the render`);
      process.exit(1);
    }
  }
  if (html.length > BUDGET) {
    console.error(`✖ ${name}: ${html.length} characters, over the ${BUDGET} budget`);
    process.exit(1);
  }
  worst = Math.max(worst, html.length);
  rows.push([name, html.length]);

  const current = existsSync(out) ? readFileSync(out, 'utf8') : null;
  if (current !== html) {
    if (checkOnly) { console.error(`✖ ${name}.html is stale — run \`node emails/render.mjs\``); stale += 1; }
    else writeFileSync(out, html);
  }
}

rmSync(dirname(bundle), { recursive: true, force: true });

// A stamp of the sources that produced this dist.
//
// The platform's CI installs no dependencies, so it cannot re-render to find
// out whether dist is current — it can only read what is committed. Without
// this, editing a component and forgetting to re-render leaves stale HTML in
// the repo and a green build, and the next person to apply the templates ships
// last week's email.
const stampOf = () => {
  const files = ['src/brotea.tsx', 'src/templates.tsx', 'src/copy.ts', 'i18n/es.json', 'i18n/en.json'];
  const h = createHash('sha256');
  for (const f of files) h.update(f).update(readFileSync(join(HERE, f)));
  return `${h.digest('hex').slice(0, 16)}\n`;
};
const stampPath = join(DIST, '.sources.sha256');
const stamp = stampOf();
if ((existsSync(stampPath) ? readFileSync(stampPath, 'utf8') : null) !== stamp) {
  if (checkOnly) { console.error('✖ dist/.sources.sha256 is stale — run `node emails/render.mjs`'); stale += 1; }
  else writeFileSync(stampPath, stamp);
}

for (const [name, size] of rows) {
  console.log(`  ${name.padEnd(18)} ${String(size).padStart(5)} chars  ${'█'.repeat(Math.round((size / BUDGET) * 30))}`);
}
console.log(`${checkOnly ? 'checked' : 'wrote'} ${rows.length} templates · worst ${worst}/${BUDGET} chars`);
if (stale) process.exit(1);
