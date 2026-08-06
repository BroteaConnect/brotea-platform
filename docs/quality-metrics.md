# Métricas de código (desde 2026-08-01)

Cómo la fábrica se mide a sí misma. La pregunta que responde no es «¿está bien
este código?» sino **«¿lo siguiente que genere el agente saldrá bien?»**, y esa
se contesta con tendencia, no con una foto.

## La decisión de fondo: comprar la commodity, construir lo específico

No existe un equivalente de [DCM](https://dcm.dev/) para JS/TS: DCM empaqueta
reglas, métricas, código muerto y arquitectura para un solo lenguaje. En JS/TS
cada pilar tiene su herramienta, todas con salida JSON, y eso nos viene mejor
porque lo que consume los datos es un agente, no una persona mirando un panel.

| Pilar | Herramienta | Nota |
|---|---|---|
| código y ficheros sin usar | **knip** | plugin de Astro; entiende que las páginas son entry points |
| duplicación | **jscpd** | tokeniza `.astro` por bloques |
| arquitectura y dependencias | **dependency-cruiser** | ciclos, huérfanos, deps sin declarar, prod→dev |
| cobertura de tipos | **type-coverage** | solo donde hay `tsconfig.json` |
| conformidad con los contratos | **nuestro** (`normalize.mjs`) | ninguna herramienta del mercado conoce el contrato de temas ni el de i18n |

Descartado **SonarQube**: recomienda 8 GB de RAM (más que toda la plataforma
junta) para analizar doce mil líneas, y no parsea `.astro`, que es el 45% del
código de la flota.

Las herramientas viven en el repo de plataforma y auditan los proyectos **desde
fuera**: doce `node_modules` con un linter dentro significan doce PRs para subir
una versión y doce sitios donde derivar.

## Cómo está construido

```
quality/          configuración compartida: knip.json, depcruise.cjs, jscpd*.json, budgets.json
scripts/metrics/
  normalize.mjs   PURO: salida de la herramienta → métricas. Testeado con muestras REALES.
  budgets.mjs     PURO: métricas + presupuestos → hallazgos. Testeado.
  fixtures/       salida real capturada de la flota (no inventada)
scripts/measure-fleet.mjs   fontanería: lanza procesos, persiste, evalúa
jobs/metricas-flota.mjs     job de plataforma, lunes 08:30 → digest a Herramientas
```

La separación es el punto: **lo que puede estar mal es la interpretación de la
salida**, no el `spawn`. Así que la interpretación es pura y va con tests
(19 casos, con fixtures capturados de las herramientas de verdad), y la
fontanería se queda fina y sin lógica que testear.

## Reglas que hacen que esto se use

**Un hueco no es un cero.** Lo que no se puede medir se guarda como `NULL` con
su motivo (`sin tsconfig.json`, `sin node_modules: los tipos no resuelven`). Un
0 falso aprueba presupuestos y miente en las tendencias.

**Una métrica sin presupuesto es decoración.** Cada una tiene su tope en
`quality/budgets.json`, y `--fail-on high` permite cerrar el paso.

**El listón solo aprieta.** `--baseline` calibra los presupuestos sobre el
estado actual —si el primer día todo sale rojo, al segundo alguien desactiva el
gate— y al regenerar, una métrica que ha empeorado **no** afloja su límite.

**Las métricas de contrato no se calibran.** Un lockfile sin tema, un ciclo de
imports o un import sin declarar son incumplimientos, no calidad gradual: su
presupuesto es siempre 0 (`absolute: true`). Calibrarlos sería bendecir la
violación.

**Se mide `origin/main`, no el árbol de trabajo.** Cada repo se mide en un
worktree efímero de `origin/main`. Auditar el disco es auditar la mesa de quien
programó: la primera ejecución de esto reportó tres hallazgos falsos porque el
checkout local iba tres merges por detrás.

## Uso

```
node scripts/measure-fleet.mjs                  # mide, guarda y evalúa
node scripts/measure-fleet.mjs --repo landing   # un repo
node scripts/measure-fleet.mjs --dry-run --json # sin escribir, salida completa
node scripts/measure-fleet.mjs --baseline       # (re)calibra los presupuestos
node scripts/measure-fleet.mjs --fail-on high   # sale != 0 si hay algo grave
```

Los datos van a `code_metrics` (una fila por repo/commit/métrica, idempotente
por esa clave), así que la deriva es una serie temporal y no una anécdota.

## Lo que mide hoy, y el indicador que más importa

La métrica con más valor predictivo no es la complejidad: es **`cross_repo_clones`**,
los clones cuyos dos lados están en repositorios distintos. La primera medición
dio **48**, casi todos el formulario de contacto copiado en ocho landings. Eso
no es una sensación de deuda, es la factura del próximo cambio: tocar ese
formulario son ocho PRs. El arreglo es un brick `contact-form`, y ahora hay un
número que dirá si funcionó.

## El sello de build: «¿la web sirve lo que está mergeado?»

Era el hueco que ninguna métrica tapaba. Coolify guarda `git_commit_sha: "HEAD"`
—no un SHA— y **no pasa el commit como build-arg** (solo `COOLIFY_URL`,
`COOLIFY_FQDN`, `COOLIFY_BRANCH`, `COOLIFY_RESOURCE_UUID`, comprobado en los logs
de build). Así que el sello lo pone la fábrica, que sí sabe qué commit despliega:

- `scripts/stamp-and-deploy.mjs <slug> <app-uuid>` es **el único camino de
  despliegue**: pone `PUBLIC_BUILD_COMMIT` como variable de build, lanza el
  despliegue y deja el evento `deploy.stamped`.
- La app genera `public/version.json` en cada build (`quality/build-stamp.mjs`,
  fichero generado) y lo publica en `/version.json`.
- La métrica `deployed_behind` compara ese sello con `origin/main`.

Por qué la app tiene que servirlo y no basta la BD: **un despliegue que falla
deja el contenedor anterior sirviendo**, con CI en verde y la fila de despliegue
diciendo que fue bien. Pasó el 2026-08-01 con maría-limpieza (`/` respondía 200
con la versión vieja, `/en/` daba 404) y parecía un fallo de i18n. La única señal
que distingue «desplegado» de «desplegado y surtiendo efecto» es un sello que
responda la propia web. Si falta, la métrica es un **hueco** («sin sello de
build»), nunca un 0.

## El gate como capacidad versionada

`quality/gate.json` declara qué materializa el gate en cada app y con qué
versión; `brotea quality sync` lo escribe dentro del repo (porque tiene que
correr en el CI del proyecto, donde la fábrica no existe) y anota
`quality: { version }` en el lockfile. Así la flota se migra con la misma
maquinaria que el tema y los idiomas.

Sobre lo que ya había, añade dos cosas que faltaban:

- **`astro check` / `tsc --noEmit` en `npm test`** — ningún repo comprobaba tipos
  en CI. La métrica `gate_missing_typecheck` lo decía en 16 medidas, y hoy mismo
  `tsc` cazó una variable local que tapaba la función de traducción (solo porque
  la ejecuté a mano).
- **Un job que construye el Dockerfile real** y comprueba que la imagen contiene
  el sitio. Producción no construye con `npm ci`: un symlink de `node_modules`
  versionado tumbó un despliegue con CI en verde.

`brotea quality check` compara los ficheros generados con el catálogo **por
hash**: editar a mano el CI de un repo se detecta en vez de descubrirse.

### El contrato de servicio (gate 1.2.0)

Ese job comprobaba `test -f /usr/share/nginx/html/index.html`. Dos problemas:
que un fichero exista **dentro** de la imagen no prueba que la imagen **sirva**,
y esa ruta da por supuesto un runtime concreto —nginx sirviendo estáticos—, así
que cualquier app con servidor propio (SSR, API) suspendía un gate *generado*
que el repo tiene prohibido editar.

Ahora el gate **arranca la imagen y le habla**: `docker run` + `curl` hasta un
200, con los logs del contenedor volcados siempre (un contenedor que muere al
arrancar sin logs deja el fallo sin diagnóstico). El runtime es un **dato** del
proyecto, no una rama del workflow, así que el fichero generado sigue siendo
uno solo e idéntico en toda la flota:

```json
// brotea.json — ausente = el estático de siempre (80 y raíz)
"runtime": { "port": 4321, "health": "/healthz" }
```

Dos reglas que se pagan caras si se ignoran:

- **La ruta de salud no puede depender de servicios externos** (base de datos,
  proveedores). Tiene que responder 200 con la imagen sola, o el gate acaba
  midiendo la red del runner en vez de la imagen.
- **Puerto efímero** (`-p 127.0.0.1::$port` + `docker port`), nunca uno fijo: un
  8080 ocupado en el runner haría fallar el gate por una colisión ajena a la app.
  Pasó al probarlo en la máquina de la fábrica.

## Trampas encontradas al construirlo (para quien lo toque)

- **knip** resuelve las rutas de su config **relativas al fichero de config**,
  así que la compartida se copia dentro del repo mientras se mide. Y **sale con
  código ≠ 0 cuando encuentra hallazgos**, como un linter: hay que leer su
  stdout igualmente.
- **knip** valida su esquema y **rechaza una clave `"//"`** de comentario.
- **jscpd** solo funciona de forma fiable con fichero de configuración, y para
  el barrido de flota necesita `gitignore: false` (el `.gitignore` de la fábrica
  ignora `projects/`, así que con `true` no encuentra un solo fichero).
- Sin `node_modules`, knip no puede juzgar dependencias y type-coverage no
  resuelve tipos: eso son huecos declarados, no ceros.
- **`coolify-api.mjs` solo envía cuerpo si el argumento empieza por `@`**
  (estilo curl): un JSON en línea se toma como filtro de campos y la petición
  sale SIN cuerpo → `HTTP 422 {}`, un error vacío que no dice nada.
