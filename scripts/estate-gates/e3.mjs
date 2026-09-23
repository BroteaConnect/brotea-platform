#!/usr/bin/env node
// e3.mjs — the runnable E3 gate of the estate agency build-out.
//
// Plan: docs/estate-buildout.md — E3 ("the public site earns its visitors"),
// judged against docs/design-read.md in the landing repo. Everything is read
// from origin/main, the live PocketBase and the deployed site, never a checkout.
//
// Gate catalog:
//   G1  docs/design-read.md exists on origin/main with a pre-flight table and
//       no box left `open`
//   G2  every published property (PocketBase `propiedades`, estado=publicada)
//       has its own route: a fetch without JavaScript of /propiedad/<id> is
//       200 and carries og:title (= titulo), og:description, og:image, og:url,
//       og:locale and a JSON-LD RealEstateListing; a draft id answers 404;
//       /en/propiedad/<id> renders English chrome (<html lang="en")
//   G3  the catalogue filters in the URL: opening /?municipio=<town>&hab=<n>
//       renders only matching cards on first paint, and changing a control of
//       form[data-filters] (municipio / min / max / hab) rewrites the URL and
//       fires no network request (vendored headless Chrome)
//   G4  origin/main is green: locales.test, `astro check`, `astro build`
//       (the build runs the F3 form gate) in an ephemeral worktree
//   G5  polish: the four fleet metrics are 0 on origin/main, and no hex,
//       cubic-bezier( or bare duration outside a token declaration in
//       src/**/*.{astro,css} (generated theme.css exempt)
//   G6  Lighthouse mobile on / and one property page: performance ≥ 90 and
//       accessibility ≥ 90 — or "not runnable" reported by name
//   G7  the deployed site answers 200 and /version.json equals origin/main
//
// Usage: node scripts/estate-gates/e3.mjs [--only 1,2,7]
// Output: one PASS/FAIL line per assertion, then a summary; exit 0 only if
// every selected assertion passed. Nothing from any credentials file is
// printed.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { polish } from '../metrics/normalize.mjs';
import { APPS, FACTORY, check, deployedEquals, fail, fetchStatus, originMain, pass, pocketbase, selected, summary } from './lib.mjs';

const argv = process.argv.slice(2);
const SITE = APPS.landing;
const POLISH = ['transition_all', 'motion_hardcoded', 'motion_unreduced', 'copy_dashes'];
const OG = ['og:title', 'og:description', 'og:image', 'og:url', 'og:locale'];
const GENERATED_CSS = new Set(['src/styles/theme.css']);
const TOKEN_CSS = new Set(['src/styles/identity.css']);
const SKIP_DIR = /^(node_modules|dist|\.astro|\.git|wt-.*|analysis|backups|tmp)$/;
const PUPPETEER = '/usr/local/lib/node_modules/@mermaid-js/mermaid-cli/node_modules/puppeteer';
const MAX_ROUTES = 30;

const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 600_000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};
const lastLines = (s, n = 3) => s.split('\n').filter(Boolean).slice(-n).join(' | ');
const unescape = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const meta = (html, prop) => {
  const m = html.match(new RegExp(`<meta[^>]+property=["']${prop.replace(':', '\\:')}["'][^>]*>`, 'i'));
  if (!m) return null;
  const c = m[0].match(/content=["']([^"']*)["']/i);
  return c ? unescape(c[1]) : '';
};
function fileOnMain(repo, path) {
  originMain(repo);
  const r = spawnSync('git', ['-C', repo, 'show', `origin/main:${path}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}
/** Dependencies origin/main declares that `dir/node_modules` does not carry. */
function missingDeps(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => !existsSync(join(dir, 'node_modules', n, 'package.json')));
}
/**
 * Runs `fn(dir)` inside a detached worktree of origin/main (see e1.mjs for why
 * the symlink is safe only here). The host checkout's node_modules is borrowed
 * for speed — but only while it carries every dependency origin/main declares.
 * The day #38 added @astrojs/node, CI (`npm ci`) was green and this gate was
 * red on a host that had not reinstalled: a gate must never disagree with CI
 * over the host's state, so a stale node_modules is replaced by `npm ci` from
 * origin/main's own lockfile, and the gate says so.
 */
function onMain(repo, fn) {
  originMain(repo);
  mkdirSync(join(FACTORY, 'tmp'), { recursive: true });
  const tmp = mkdtempSync(join(FACTORY, 'tmp', 'estate-e3-'));
  rmSync(tmp, { recursive: true, force: true });
  sh('git', ['-C', repo, 'worktree', 'add', '--detach', '-q', tmp, 'origin/main']);
  try {
    if (existsSync(join(repo, 'node_modules')) && !existsSync(join(tmp, 'node_modules'))) symlinkSync(join(repo, 'node_modules'), join(tmp, 'node_modules'));
    const missing = missingDeps(tmp);
    if (missing.length) {
      rmSync(join(tmp, 'node_modules'), { force: true });
      console.log(`NOTE  [G4] host node_modules lacks ${missing.join(', ')}; installing origin/main's lockfile in the ephemeral worktree (npm ci), as CI does`);
      const i = sh('npm', ['ci', '--no-audit', '--no-fund'], { cwd: tmp });
      if (!i.ok) fail('G4', `npm ci on origin/main: ${lastLines(i.out)}`);
    }
    return fn(tmp);
  } finally {
    sh('git', ['-C', repo, 'worktree', 'remove', '--force', tmp]);
    rmSync(tmp, { recursive: true, force: true });
    sh('git', ['-C', repo, 'worktree', 'prune']);
  }
}
function polishFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      if (SKIP_DIR.test(name)) continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(css|astro|tsx|jsx|vue|svelte)$/.test(name) || /(^|\/)src\/locales\/[^/]+\.json$/.test(p)) {
        files.push({ path: p.slice(dir.length + 1), text: readFileSync(p, 'utf8') });
      }
    }
  };
  walk(dir);
  return files;
}
/** Literal colour/motion outside a token declaration; comments and url() stripped. */
function literals(path, text) {
  const out = [];
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  stripped.split('\n').forEach((line, i) => {
    const decl = line.trim();
    if (!decl || decl.startsWith('@import') || decl.startsWith('@font-face') || decl.startsWith('import ')) return;
    if (TOKEN_CSS.has(path) && /^--[\w-]+\s*:/.test(decl)) return;
    const body = decl.replace(/url\([^)]*\)/g, 'url()').replace(/https?:\/\/\S+/g, 'url');
    if (/(^|[\s:;"'(,])#[0-9a-fA-F]{3,8}\b/.test(body)) out.push(`${path}:${i + 1} hex`);
    if (/cubic-bezier\(/.test(body)) out.push(`${path}:${i + 1} cubic-bezier`);
    if (/(^|[\s,:(])(?!0*\.?0*m?s\b)(?!0\.01ms\b)\d*\.?\d+m?s\b/.test(body)) out.push(`${path}:${i + 1} duration`);
  });
  return out;
}
/** The vendored headless Chrome, or null with the reason. */
function browserFactory() {
  try {
    const require = createRequire(import.meta.url);
    const puppeteer = require(PUPPETEER);
    const root = join(homedir(), '.cache', 'puppeteer', 'chrome-headless-shell');
    const version = existsSync(root) ? readdirSync(root).sort().pop() : null;
    const bin = version ? join(root, version, 'chrome-headless-shell-linux64', 'chrome-headless-shell') : null;
    if (!bin || !existsSync(bin)) return { why: `no chrome-headless-shell under ${root}` };
    return { launch: () => puppeteer.launch({ headless: true, executablePath: bin, args: ['--no-sandbox'] }) };
  } catch (e) {
    return { why: `puppeteer not loadable at ${PUPPETEER}: ${e.message.split('\n')[0]}` };
  }
}

// -- G1: the Design Read on origin/main ------------------------------------------------
if (selected(argv, 'G1')) {
  const text = fileOnMain(SITE.repo, 'docs/design-read.md');
  if (!text) fail('G1', 'origin/main of the landing repo has no docs/design-read.md');
  else {
    const preflight = /^##\s+.*pre-flight/im.test(text);
    const open = text.split('\n').filter((l) => /^\|/.test(l) && /\|\s*open\b/i.test(l));
    check('G1', preflight && open.length === 0,
      `docs/design-read.md on origin/main has its pre-flight table and no open box (${text.split('\n').length} lines)`,
      !preflight ? 'docs/design-read.md on origin/main has no pre-flight section' : `pre-flight boxes still open: ${open.length}`);
  }
}

// -- G2: one route per published property ------------------------------------------------
let published = [];
let draft = null;
if (selected(argv, 'G2') || selected(argv, 'G3')) {
  try {
    const pb = await pocketbase();
    published = await pb.list('propiedades', 'estado = "publicada"', 200);
    draft = (await pb.list('propiedades', 'estado = "borrador"', 1))[0] || null;
  } catch (e) {
    fail('G2', `PocketBase: ${e.message}`);
  }
}
if (selected(argv, 'G2') && published.length) {
  const sample = published.slice(0, MAX_ROUTES);
  const problems = [];
  for (const p of sample) {
    const { status, text } = await fetchStatus(`${SITE.url}/propiedad/${p.id}`);
    if (status !== 200) { problems.push(`${p.id} → ${status}`); continue; }
    const missing = OG.filter((k) => !meta(text, k));
    if (missing.length) problems.push(`${p.id} lacks ${missing.join(', ')}`);
    const title = meta(text, 'og:title') || '';
    if (title && !title.includes(String(p.titulo).trim())) problems.push(`${p.id} og:title "${title.slice(0, 40)}" ≠ titulo`);
    const ld = [...text.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    const listing = ld.some((s) => { try { const j = JSON.parse(s); return JSON.stringify(j).includes('"RealEstateListing"'); } catch { return false; } });
    if (!listing) problems.push(`${p.id} has no JSON-LD RealEstateListing`);
  }
  check('G2', problems.length === 0,
    `${sample.length}/${published.length} published properties answer 200 on /propiedad/<id> with og:title = titulo, og:description/image/url/locale and JSON-LD RealEstateListing`,
    `property routes: ${problems.slice(0, 6).join('; ')}${problems.length > 6 ? ` … +${problems.length - 6}` : ''}`);
  const en = await fetchStatus(`${SITE.url}/en/propiedad/${sample[0].id}`);
  check('G2', en.status === 200 && /<html[^>]+lang=["']en["']/i.test(en.text),
    `/en/propiedad/${sample[0].id} answers 200 with English chrome`,
    `/en/propiedad/${sample[0].id} → ${en.status}${en.status === 200 ? ', <html lang> is not "en"' : ''}`);
  if (draft) {
    const d = await fetchStatus(`${SITE.url}/propiedad/${draft.id}`);
    check('G2', d.status === 404, `a draft property answers 404 on its route`, `draft ${draft.id} → ${d.status} (wanted 404)`);
  } else {
    pass('G2', 'no draft property exists to prove the 404 (nothing to assert)');
  }
  const bogus = await fetchStatus(`${SITE.url}/propiedad/no-such-property-id`);
  check('G2', bogus.status === 404, 'an unknown id answers 404 on the property route', `unknown id → ${bogus.status} (wanted 404)`);
} else if (selected(argv, 'G2') && !published.length) {
  fail('G2', 'no published property in PocketBase to test a route against');
}

// -- G3: filters live in the URL, no reload, no refetch ------------------------------------
if (selected(argv, 'G3')) {
  const b = browserFactory();
  const target = published.find((p) => p.municipio && Number(p.habitaciones) > 0);
  if (!b.launch) fail('G3', `filters not measurable: ${b.why}`);
  else if (!target) fail('G3', 'no published property with a town and rooms to filter by');
  else {
    const browser = await b.launch();
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      const town = target.municipio; const hab = Number(target.habitaciones);
      const expected = published.filter((p) => p.municipio === town && Number(p.habitaciones) >= hab).length;
      await page.goto(`${SITE.url}/?municipio=${encodeURIComponent(town)}&hab=${hab}`, { waitUntil: 'networkidle0', timeout: 60_000 });
      const cards = await page.$$eval('[data-card]', (els) => els.filter((e) => e.offsetParent !== null).map((e) => e.getAttribute('data-town') || ''));
      const first = cards.length > 0 && cards.length <= expected && cards.every((t) => t === town);
      check('G3', first,
        `/?municipio=${town}&hab=${hab} renders ${cards.length} matching card(s) on first paint (${expected} qualify)`,
        `/?municipio=${town}&hab=${hab} rendered ${cards.length} visible card(s) (${expected} qualify); towns: ${[...new Set(cards)].join(', ') || 'none — is [data-card][data-town] present?'}`);
      const form = await page.$('form[data-filters]');
      if (!form) fail('G3', 'no form[data-filters] on the catalogue');
      else {
        let requests = 0;
        page.on('request', (r) => { if (!['image', 'font'].includes(r.resourceType())) requests += 1; });
        const changed = await page.evaluate(() => {
          const f = document.querySelector('form[data-filters]');
          const hab = f.querySelector('[name="hab"]');
          if (!hab) return null;
          if (hab.tagName === 'SELECT' || hab.type === 'number' || hab.type === 'text' || hab.type === 'range') { hab.value = '1'; }
          else if (hab.type === 'radio' || hab.type === 'checkbox') { hab.checked = true; }
          hab.dispatchEvent(new Event('input', { bubbles: true }));
          hab.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        });
        await new Promise((r) => setTimeout(r, 800));
        const url = page.url();
        check('G3', changed && /[?&]hab=1\b/.test(url) && requests === 0,
          `changing a filter rewrites the URL (${url.replace(SITE.url, '')}) and fires no request`,
          changed === null ? 'form[data-filters] has no control named hab' : `after a change: url ${url.replace(SITE.url, '')}, ${requests} request(s) fired`);
      }
    } finally { await browser.close(); }
  }
}

// -- G4 / G5: origin/main in an ephemeral worktree -------------------------------------------
if (selected(argv, 'G4') || selected(argv, 'G5')) {
  onMain(SITE.repo, (dir) => {
    if (selected(argv, 'G5')) {
      const files = polishFiles(dir);
      const m = polish(files);
      const nonZero = POLISH.filter((k) => m[k] !== 0).map((k) => `${k}=${m[k]}`);
      check('G5', nonZero.length === 0,
        `polish on origin/main: ${POLISH.map((k) => `${k}=${m[k]}`).join(', ')} (${files.length} files)`,
        `polish on origin/main is not clean: ${nonZero.join(', ')}`);
      const src = files.filter((f) => f.path.startsWith('src/') && /\.(astro|css)$/.test(f.path) && !GENERATED_CSS.has(f.path));
      const found = src.flatMap((f) => literals(f.path, f.text));
      check('G5', found.length === 0,
        `no hex, cubic-bezier( or bare duration outside a token declaration in ${src.length} .astro/.css files (theme.css generated, exempt)`,
        `literal colour/motion: ${found.slice(0, 8).join('; ')}${found.length > 8 ? ` … +${found.length - 8}` : ''}`);
    }
    if (selected(argv, 'G4')) {
      const t = sh('node', ['--test', 'src/locales/locales.test.mjs'], { cwd: dir });
      const m = t.out.match(/# pass (\d+)[\s\S]*# fail (\d+)/);
      check('G4', t.ok && m && m[2] === '0', `landing locales.test on origin/main: ${m ? `${m[1]} pass, ${m[2]} fail` : 'green'}`, `locales.test: ${m ? `${m[1]} pass, ${m[2]} fail` : lastLines(t.out)}`);
      const c = sh('npx', ['astro', 'check'], { cwd: dir });
      check('G4', c.ok, 'astro check on origin/main: clean', `astro check: ${lastLines(c.out)}`);
      const b = sh('npm', ['run', '--silent', 'build'], { cwd: dir, env: { ...process.env, PUBLIC_BUILD_COMMIT: 'gate' } });
      check('G4', b.ok, 'astro build on origin/main (F3 form gate included): green', `astro build: ${lastLines(b.out)}`);
    }
  });
}

// -- G6: Lighthouse, or its absence by name ------------------------------------------------
if (selected(argv, 'G6')) {
  let lighthouse = null;
  try { lighthouse = createRequire(import.meta.url).resolve('lighthouse'); } catch { /* absent */ }
  if (!lighthouse) {
    console.log('NOTE  [G6] Lighthouse mobile ≥ 90/90 on / and a property page: not runnable — no `lighthouse` module on this host (recorded by name, as the plan allows)');
  } else {
    const b = browserFactory();
    if (!b.launch) fail('G6', `Lighthouse: ${b.why}`);
    else {
      const browser = await b.launch();
      try {
        const { default: run } = await import('lighthouse');
        const port = Number(new URL(browser.wsEndpoint()).port);
        const pages = [`${SITE.url}/`, published[0] ? `${SITE.url}/propiedad/${published[0].id}` : null].filter(Boolean);
        for (const url of pages) {
          const r = await run(url, { port, output: 'json', onlyCategories: ['performance', 'accessibility'], formFactor: 'mobile', screenEmulation: { mobile: true, width: 390, height: 844, deviceScaleFactor: 2 } });
          const perf = Math.round((r.lhr.categories.performance.score || 0) * 100);
          const a11y = Math.round((r.lhr.categories.accessibility.score || 0) * 100);
          check('G6', perf >= 90 && a11y >= 90, `Lighthouse ${url.replace(SITE.url, '') || '/'}: performance ${perf}, accessibility ${a11y}`, `Lighthouse ${url.replace(SITE.url, '') || '/'}: performance ${perf}, accessibility ${a11y} (wanted ≥ 90/90)`);
        }
      } finally { await browser.close(); }
    }
  }
}

// -- G7: deployed = merged -------------------------------------------------------------------
if (selected(argv, 'G7')) {
  const { status } = await fetchStatus(SITE.url + '/');
  const v = await deployedEquals(SITE);
  check('G7', status === 200 && v.ok, `landing 200, ${v.why}`, `landing → ${status}; ${v.why}`);
}

pass('G0', `gates ran against origin/main of ${SITE.repo.split('/').pop()}, ${SITE.url} and the live PocketBase`);
summary('E3');
