// El guardián de Bash es lo que impide que un descuido llegue a producción, y
// hasta hoy nada comprobaba que siguiera funcionando: un `grep` mal editado lo
// deja abierto sin que nada falle. Aquí se le pasan comandos reales y se mira
// si bloquea (código 2) o deja pasar (código 0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD = resolve(dirname(fileURLToPath(import.meta.url)), '../guard-bash.sh');

/** Devuelve el motivo del bloqueo, o null si el comando pasa. */
function guard(command, cwd = '/tmp') {
  const r = spawnSync('bash', [GUARD], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
    encoding: 'utf8',
  });
  return r.status === 2 ? (r.stderr || '').trim() : null;
}

test('deja pasar lo normal', () => {
  assert.equal(guard('ls -la'), null);
  assert.equal(guard('npm test'), null);
  assert.equal(guard('gh pr merge 12 --squash'), null, 'la fusión por PR es el camino bueno');
});

test('bloquea DROP y TRUNCATE, como ya hacía', () => {
  assert.match(guard('psql "$DATABASE_URL" -c "DROP TABLE stories"') ?? '', /DROP\/TRUNCATE/);
  assert.match(guard('psql -c "TRUNCATE audit_log"') ?? '', /DROP\/TRUNCATE/);
});

test('bloquea un DELETE sin WHERE: es vaciar una tabla con otro nombre', () => {
  const motivo = guard('psql -c "DELETE FROM audit_log;"');
  assert.match(motivo ?? '', /DELETE without WHERE/);
});

test('EL CASO REAL: varias sentencias, y solo la última sin filtro', () => {
  // Así fue como se perdió la auditoría del primer responsable: comprobar «el
  // comando menciona WHERE» lo habría dejado pasar.
  const cmd = 'docker exec db psql -U u -d d -A -c "DELETE FROM story_i18n WHERE story_id=\'x\'; '
    + 'DELETE FROM stories WHERE id=\'x\'; DELETE FROM audit_log;"';
  assert.match(guard(cmd) ?? '', /DELETE without WHERE/, 'tiene que caer por la tercera');
});

test('deja pasar los DELETE que sí filtran', () => {
  assert.equal(guard('psql -c "DELETE FROM stories WHERE id = \'st-1\'"'), null);
  assert.equal(
    guard('psql -c "DELETE FROM a WHERE x=1; DELETE FROM b WHERE y=2"'),
    null,
    'todas filtradas: no hay motivo para bloquear',
  );
  // Un WHERE al final de una subconsulta también vale.
  assert.equal(guard("psql -c \"DELETE FROM s WHERE id IN (SELECT id FROM t WHERE k='v')\""), null);
});

test('solo mira comandos que hablan con la base', () => {
  // Sin psql/DATABASE_URL/db.sh de por medio no es asunto suyo: bloquear aquí
  // convertiría el guardián en un estorbo y acabaría desactivado.
  assert.equal(guard('echo "DELETE FROM algo"'), null);
});

test('también vigila el ayudante de la fábrica', () => {
  assert.match(guard('./scripts/db.sh -c "DELETE FROM events"') ?? '', /DELETE without WHERE/);
});

test('sigue bloqueando el push a main y la lectura de secretos', () => {
  assert.match(guard('git push origin HEAD:main') ?? '', /pushing to main/);
  assert.match(guard('cat .env') ?? '', /secrets/);
});
