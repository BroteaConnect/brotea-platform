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

export const when = { daily: '05:30' };

export async function run({ notify, event, log }) {
  let out = '';
  let clean = true;
  try {
    out = execFileSync('node', ['scripts/audit-rules.mjs', '--check'], {
      cwd: process.cwd(), encoding: 'utf8',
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
    await notify(19, `🚨 <b>Una base de datos de la flota está abierta</b>\n\n`
      + `La auditoría nocturna de reglas ha encontrado accesos que nadie declaró:\n\n`
      + `<code>${findings.join('\n').slice(0, 900)}</code>\n\n`
      + `Una regla que da acceso a cualquiera tiene que ser una decisión escrita en el esquema, no un valor por defecto. `
      + `Se arregla volviendo a aprovisionar la instancia, o declarándolo en su <code>pb/schema.json</code> si es intencionado.`);
  }
}
