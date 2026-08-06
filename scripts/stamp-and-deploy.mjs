#!/usr/bin/env node
// stamp-and-deploy.mjs — sella el commit que se va a desplegar y lanza el
// despliegue. Es el único camino de despliegue que deja rastro verificable.
//
//   node scripts/stamp-and-deploy.mjs <slug> <app-uuid> [--no-wait]
//
// Por qué la fábrica pone el sello y no Coolify: Coolify no pasa el commit como
// build-arg (solo COOLIFY_URL/FQDN/BRANCH/RESOURCE_UUID) y guarda
// `git_commit_sha: "HEAD"`, así que el plano de control no sabe qué código
// sirve. Aquí sí lo sabemos: es origin/main del repo.
//
// Deja DOS rastros independientes, y esa redundancia es el punto:
//   1. `deployments` en la BD: qué commit mandamos desplegar.
//   2. `PUBLIC_BUILD_COMMIT` como variable de BUILD → la app publica
//      /version.json con el commit del que salió su bundle.
// Si (1) y (2) no coinciden, el despliegue no surtió efecto y el contenedor
// anterior sigue sirviendo — el fallo silencioso de maría-limpieza del
// 2026-08-01, que CI en verde y la fila de despliegue no detectaron.
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { routingPatch } from './lib/routing.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'tmp');
const [slug, appUuid, ...flags] = process.argv.slice(2);
if (!slug || !appUuid) {
  console.error('usage: stamp-and-deploy.mjs <slug> <app-uuid> [--no-wait]');
  process.exit(64);
}
const noWait = flags.includes('--no-wait');
const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
// Dos cosas del contrato de coolify-api.mjs que hay que respetar:
//  1. el cuerpo se pasa como '@fichero' (estilo curl); un JSON en línea se
//     interpreta como filtro de campos y la petición sale SIN cuerpo → 422 vacío;
//  2. sale != 0 cuando la respuesta no es 2xx, y el cuerpo del error es justo lo
//     que hace falta para diagnosticar: hay que leerlo, no perderlo.
const capi = (method, path, body) => {
  const args = [join(ROOT, 'scripts/coolify-api.mjs'), method, path];
  if (body) {
    const f = join(TMP, `body-${process.pid}.json`);
    mkdirSync(TMP, { recursive: true });
    writeFileSync(f, JSON.stringify(body));
    args.push(`@${f}`);
  }
  let out = '';
  try { out = sh('node', args); }
  catch (e) { out = String(e.stdout ?? '').trim() || String(e.message); }
  const nl = out.indexOf('\n');
  const status = Number(out.slice(5, 8));
  let data = null;
  try { data = JSON.parse(out.slice(nl + 1) || 'null'); } catch { data = { raw: out.slice(0, 300) }; }
  return { status: Number.isFinite(status) ? status : 0, data };
};

// 1. el commit que vamos a desplegar
const repo = join(ROOT, 'projects', slug);
sh('git', ['-C', repo, 'fetch', '-q', 'origin']);
const commit = sh('git', ['-C', repo, 'rev-parse', 'origin/main']);
console.log(`· ${slug} → ${commit.slice(0, 12)}`);

// 2. variable de BUILD con el commit (crear o actualizar) + flag is_buildtime,
//    que la API de Coolify 4.1.2 no acepta y hay que poner en la columna
const envs = capi('GET', `/applications/${appUuid}/envs`).data ?? [];
const existing = envs.find((e) => e.key === 'PUBLIC_BUILD_COMMIT');
if (existing) {
  capi('PATCH', `/applications/${appUuid}/envs`, { key: 'PUBLIC_BUILD_COMMIT', value: commit });
  console.log('= variable de build actualizada');
} else {
  const r = capi('POST', `/applications/${appUuid}/envs`, { key: 'PUBLIC_BUILD_COMMIT', value: commit, is_preview: false });
  if (r.status >= 300) { console.error(`✖ no se pudo crear la variable: HTTP ${r.status}`); process.exit(1); }
  console.log('+ variable de build creada');
}
const uuid = (capi('GET', `/applications/${appUuid}/envs`).data ?? [])
  .find((e) => e.key === 'PUBLIC_BUILD_COMMIT')?.uuid;
if (uuid) {
  sh('docker', ['exec', 'coolify-db', 'psql', '-U', 'coolify', '-d', 'coolify', '-A', '-c',
    `UPDATE environment_variables SET is_buildtime=true WHERE uuid='${uuid}'`]);
}

// 2.5 pre-vuelo de enrutado. El puerto que expone la app, las etiquetas de
//     Traefik y el host del healthcheck tienen que decir lo mismo, y Coolify NO
//     los sincroniza solo: cambiar `ports_exposes` deja las etiquetas apuntando
//     al puerto viejo. Así tumbamos rafael-news tres minutos el 2026-08-06, con
//     el contenedor sano y el despliegue en verde. La lógica vive en
//     scripts/lib/routing.mjs, con test.
const app = capi('GET', `/applications/${appUuid}`).data ?? {};
const patch = routingPatch(app, {
  decode: (s) => Buffer.from(s, 'base64').toString(),
  encode: (s) => Buffer.from(s).toString('base64'),
});
if (patch) {
  const r = capi('PATCH', `/applications/${appUuid}`, patch);
  if (r.status >= 300) { console.error(`✖ no se pudo corregir el enrutado: HTTP ${r.status}`); process.exit(1); }
  console.log(`= enrutado corregido: ${Object.keys(patch).join(', ')}`);
}

// 3. despliegue, SIEMPRE forzando la reconstrucción. Coolify cachea la imagen
//    por SHA de commit ("No build configuration changed & image found… Build
//    step skipped"), y una variable de build nueva no invalida esa caché: sin
//    `force` el sello se queda con el valor con el que se construyó la imagen
//    la primera vez, que es justo lo que este script existe para evitar.
const dep = capi('GET', `/deploy?uuid=${appUuid}&force=true`);
const depUuid = dep.data?.deployments?.[0]?.deployment_uuid ?? '';
console.log(`· despliegue ${depUuid || '(sin uuid)'}`);

// 4. rastro en la BD (idempotente por (project, commit): re-desplegar el mismo
//    commit actualiza la fila en vez de duplicarla)
const pid = sh(join(ROOT, 'scripts/db.sh'), ['-Aqt', '-c', `SELECT id FROM projects WHERE slug='${slug}'`]);
if (pid) {
  sh(join(ROOT, 'scripts/db.sh'), ['-q', '-c',
    `INSERT INTO events (actor, event_type, payload) VALUES ('agent','deploy.stamped',
     $j$ {"slug":"${slug}","commit":"${commit}","deployment":"${depUuid}"} $j$::jsonb)`]);
}

if (noWait || !depUuid) process.exit(0);
console.log(sh('node', [join(ROOT, 'scripts/poll-deployment.mjs'), depUuid], { timeout: 900000 }));
