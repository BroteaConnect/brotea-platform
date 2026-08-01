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
