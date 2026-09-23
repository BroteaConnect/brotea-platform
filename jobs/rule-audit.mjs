// rule-audit.mjs — every night, ask whether any database is standing open.
//
// The fleet had three PocketBase instances accepting public registration for
// weeks. Nobody noticed because nobody was looking: it was found by attacking
// the CRM by hand on 2026-08-14. Looking is cheap and can be scheduled; the
// attack was neither.
//
// It compares what each instance SERVES against what its app DECLARES, so a
// deliberately public contact form is reported as a decision and does not cry
// wolf. Only drift alerts.
import { execFileSync } from 'node:child_process';

// The hourly cron runs from $HOME, not from the checkout: `scripts/…` resolved
// against process.cwd() answered MODULE_NOT_FOUND every night from 2026-09-16,
// and the eight lines of that stack trace were reported as eight open rules.
const ROOT = new URL('../', import.meta.url).pathname.replace(/\/$/, '');

export const when = { daily: '05:30' };

export async function run({ alert, event, log }) {
  let out = '';
  let clean = true;
  try {
    out = execFileSync('node', ['scripts/audit-rules.mjs', '--check'], {
      cwd: ROOT, encoding: 'utf8',
    });
  } catch (err) {
    clean = false;
    out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
  }

  const findings = out
    .split('\n')
    .filter((l) => l.trim().startsWith('✖') || /^\s{4}\S/.test(l))
    .filter((l) => !l.includes('· '));

  await event('fleet.rules_audited', { clean, findings: findings.length });
  log(clean ? 'no drift' : `${findings.length} finding(s)`);

  if (!clean) {
    // lang-sweep: allow — Telegram payload
    const message = [ // lang-sweep: allow — Telegram payload, Spanish by rule
      '🚨 <b>Una base de datos de la flota está abierta</b>', // lang-sweep: allow
      '', 'La auditoría nocturna ha encontrado accesos que nadie declaró:', // lang-sweep: allow
      '', `<code>${findings.join('\n').slice(0, 900)}</code>`, '',
      'Una regla que da acceso a cualquiera tiene que ser una decisión escrita en el esquema, no un valor por defecto.', // lang-sweep: allow
      'Se arregla reaprovisionando la instancia, o declarándolo en su <code>pb/schema.json</code> si es intencionado.', // lang-sweep: allow
    ].join('\n');
    await alert(message);
  }
}
