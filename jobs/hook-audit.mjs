// hook-audit.mjs — every night, ask whether the code answering requests is the
// code the catalog describes.
//
// A brick's client half is materialised in the app's repo, so CI sees it and
// `features_behind` counts it. Its SERVER half is copied into a running
// container, where nothing sees it at all: `inmobiliaria` spent twelve days
// running an auth hook missing a whole round of role validation while every
// report in the fleet was green. The check that would have caught it existed
// the entire time and answered "nothing to check" — it was addressed by project
// slug and that instance is shared, so it read the wrong lockfile.
//
// Separate from rule-audit on purpose. Both ask "is this instance what we
// declared", but they fail independently, are muted independently, and are
// fixed by different commands. One job answering two questions loses the second
// answer the day the first one throws.
import { execFileSync } from 'node:child_process';

// The hourly cron runs from $HOME, not from the checkout: `scripts/…` resolved
// against process.cwd() answered MODULE_NOT_FOUND every night from 2026-09-16,
// and the eight lines of that stack trace were reported as eight open rules.
const ROOT = new URL('../', import.meta.url).pathname.replace(/\/$/, '');

export const when = { daily: '05:45' }; // after rule-audit; two docker sweeps, not one

const esc = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export async function run({ alert, event, log }) {
  let report;
  try {
    const out = execFileSync('node', ['scripts/pb-hooks.mjs', '--all', '--check', '--json'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    report = JSON.parse(out);
  } catch (err) {
    // `--check` exits 1 on drift, which is the answer, not a crash. Only an
    // unparseable stdout means the tool itself failed.
    try {
      report = JSON.parse(`${err.stdout ?? ''}`);
    } catch {
      throw new Error(`pb-hooks --all --check: ${String(err.stderr ?? err.message).slice(0, 300)}`);
    }
  }

  const drifting = (report.checked ?? []).filter((c) => !c.ok);
  await event('fleet.hooks_audited', {
    clean: drifting.length === 0,
    checked: (report.checked ?? []).length,
    drifting: drifting.map((c) => c.instance),
    holes: (report.holes ?? []).map((h) => h.instance),
    unreachable: (report.unreachable ?? []).map((u) => u.instance),
  });

  const summary = `${(report.checked ?? []).length} instance(s), ${drifting.length} drifting`;
  log(summary);
  if (!drifting.length) return summary;

  // lang-sweep: allow — Telegram payload, Spanish by rule
  const lines = [
    '🔐 <b>Una instancia no ejecuta el código que decimos que ejecuta</b>', // lang-sweep: allow
    '', 'El medio servidor de un brick se copia dentro del contenedor: ni CI ni las métricas lo ven.', // lang-sweep: allow
  ];
  for (const c of drifting) {
    lines.push('', `<b>${esc(c.instance)}</b> — lo declara ${esc(c.declaring.join(', '))}`); // lang-sweep: allow
    lines.push(`<code>${esc(c.findings.join('\n')).slice(0, 700)}</code>`);
  }
  lines.push('', 'Se arregla reinstalando los hooks (reinicia el PocketBase):'); // lang-sweep: allow
  lines.push(`<code>node scripts/pb-hooks.mjs ${esc(drifting[0].instance)}</code>`);
  await alert(lines.join('\n'));

  return summary;
}
