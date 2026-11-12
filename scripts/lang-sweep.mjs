#!/usr/bin/env node
// lang-sweep.mjs — where is the tree still speaking Spanish?
//
//   node scripts/lang-sweep.mjs            report
//   node scripts/lang-sweep.mjs --check    exit 1 if anything unexpected is left
//
// The factory produces English: code, comments, identifiers, file names, docs,
// commits. Three places are Spanish ON PURPOSE and are never reported:
//
//   - `scripts/notify-telegram.sh` payloads and anything quoting them: Telegram
//     is where humans read, and they read Spanish.
//   - `i18n/` and any `locales/es.json`: app copy is DATA, and Spanish is one
//     of the two shipped languages.
//   - `feature-templates/*/i18n/es.json`: same, one level up.
//   - `bot/`: the bot is the Telegram UI. Every string in it is read by a human
//     in Spanish, and its comments are already English.
//   - `scripts/metrics/fixtures/`: captured output of real projects. Editing a
//     fixture to please a language sweep would be editing the evidence.
//   - `chat.label` and `chat.examples` in a brick's `feature.json`: the name of
//     a leaf and the sentences somebody would type to it, in the languages the
//     apps ship. They are copy, like `i18n/`, and live in the manifest because
//     the chat reads them from the lockfile. Only those two keys: the rest of
//     the manifest is read as usual, so a Spanish `description` is still caught.
//
// A single line may opt out with a trailing `lang-sweep: allow` comment — for
// the handful of Spanish strings that live in otherwise English files because
// they are on their way to Telegram. Explicit and greppable beats a growing
// skip list nobody reads.
//
// The heuristic is deliberately crude — accented words and a short list of
// Spanish function words — because the alternative (a language model per file)
// cannot run in CI. It over-reports rather than under-reports, and every hit is
// a line you can read for yourself.
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const checkOnly = process.argv.includes('--check');

const SKIP_FILES = [
  /^bot\//,                          // the bot IS the Telegram UI: Spanish by rule
  /scripts\/metrics\/fixtures\//,     // captured output of real projects, not prose
  /(^|\/)i18n\//,                    // the locale catalog is data
  /locales\/[a-z-]+\.json$/,         // app copy is data
  /\/i18n\/[a-z-]+\.json$/,          // a brick's copy is data
  /^emails\/dist\//,                 // rendered email bodies: the copy inside them
                                     // is data from emails/i18n, and the file is
                                     // generated — editing it is not how it changes
  /notify-telegram\.sh$/,            // Telegram speaks Spanish by rule
  /lang-sweep\.mjs$/,                // this file names the words it looks for
  /package-lock\.json$/,
  /\.(png|jpg|jpeg|woff2?|otf|ico|pdf|db|sqlite)$/,
];
const TEXT = /\.(md|mjs|cjs|js|ts|tsx|astro|json|sh|yml|yaml|css|html)$/;

// Function words that are unambiguous in a codebase: `de`, `la` and `no` are
// left out precisely because they collide with English and with identifiers.
const WORDS = /\b(que|para|con|los|las|del|una|por|como|pero|porque|cuando|donde|desde|hasta|sobre|entre|cada|todo|todos|toda|todas|esto|esta|este|estos|estas|eso|aqui|aquí|aquel|sin|más|menos|muy|nunca|siempre|tambien|también|sólo|puede|hace|hacer|tiene|tener|está|están|haya|debe|deben|falta|faltan|antes|después|mientras|además|según|así|aunque|cualquier|ninguno|ninguna|alguien|nadie|nombre|fichero|ficheros|carpeta|línea|líneas|prueba|pruebas|cambio|cambios|dato|datos|usuario|usuarios|clave|claves|correo|contraseña|idioma|idiomas|despliegue|despliegues|fábrica|plantilla|plantillas|regla|reglas|puerta|puertas)\b/gi;
const ACCENTS = /[áéíóúñÁÉÍÓÚÑ¿¡]/g;

// Everything git would accept, which is tracked files PLUS new ones that are
// not ignored. `git ls-files` alone hides a file until it is staged, so a brand
// new script passed the local check and failed in CI — the gate was blind to
// exactly the code being written. `--others --exclude-standard` closes that,
// while still ignoring build output and `.claude/settings.local.json`, which is
// gitignored precisely because it stores approved commands with credentials.
const files = execSync('git ls-files -z --cached --others --exclude-standard', { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  .split('\0')
  .filter(Boolean)
  .filter((rel) => TEXT.test(rel) && !SKIP_FILES.some((re) => re.test(rel)))
  // `--cached` still lists a file deleted in the working tree, and reading it
  // crashed the sweep mid-run: removing a directory is a normal thing to be
  // doing when you run the gate.
  .filter((rel) => existsSync(join(ROOT, rel)));

// A brick's manifest without the two keys that are copy. It is re-serialised,
// so a line number reported for a manifest that has a leaf is a line of this
// reading, not of the file. A manifest that does not parse is read as it is:
// it fails the catalog step by itself.
const MANIFEST = /^feature-templates\/[^/]+\/feature\.json$/;
function readable(rel, text) {
  if (!MANIFEST.test(rel)) return text;
  try {
    const manifest = JSON.parse(text);
    if (!manifest.chat || typeof manifest.chat !== 'object') return text;
    const { label, examples, ...rest } = manifest.chat;
    return JSON.stringify({ ...manifest, chat: rest }, null, 2);
  } catch {
    return text;
  }
}

const hits = [];
for (const rel of files.sort()) {
  const lines = readable(rel, readFileSync(join(ROOT, rel), 'utf8')).split('\n');
  let score = 0;
  const samples = [];
  lines.forEach((line, i) => {
    const words = (line.match(WORDS) || []).length;
    const accents = (line.match(ACCENTS) || []).length;
    // One Spanish word can be a coincidence (`es` is a locale code, `error` is
    // English too). Two signals on one line is prose.
    if (line.includes('lang-sweep: allow')) return;
    if (words + accents >= 2) {
      score++;
      if (samples.length < 2) samples.push(`${i + 1}: ${line.trim().slice(0, 90)}`);
    }
  });
  if (score) hits.push({ rel, score, samples });
}

hits.sort((a, b) => b.score - a.score);
for (const h of hits) {
  console.log(`${String(h.score).padStart(4)}  ${h.rel}`);
  if (!checkOnly) for (const s of h.samples) console.log(`      ${s}`);
}
console.log(`\n${hits.length} file(s), ${hits.reduce((n, h) => n + h.score, 0)} line(s) that read as Spanish prose`);
if (checkOnly && hits.length) {
  console.error('\n✖ the factory produces English (see docs/build-queue.md T3)');
  process.exit(1);
}
