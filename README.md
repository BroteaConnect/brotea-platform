# brotea-platform

El motor de la fábrica Brotea. Repositorio **privado**: aquí vive el código que
convierte ideas de Telegram en proyectos desplegados.

| Directorio | Qué es |
|---|---|
| `cli/` | el compositor (`brotea new/add/theme/i18n/new-factory/list`) |
| `templates/` | esqueletos de stack (astro, landing-astro, react) |
| `feature-templates/` | bricks instalables (db, analytics, error-tracking, newsletter, roadmap) |
| `themes/` · `i18n/` | catálogos de diseño e idiomas — **datos, no código** |
| `factory-templates/` | manifiestos de fábrica y contrato del chasis (C3) |
| `scripts/` | utilidades de plataforma (provisión, despliegue, backups, jobs, Telegram) |
| `bot/` · `orchestrator/` | servicios systemd que atienden Telegram y encolan trabajo |
| `docs/` | los contratos y la documentación interna |
| `CLAUDE.md` · `.claude/` | instrucciones y skills del agente |

## Lo que NO está aquí, y por qué

- **`projects/`** — cada proyecto es su propio repositorio en GitHub, con su CI
  y su despliegue. Están ignorados a propósito.
- **`requirements-api/`** — repositorio propio (`brotea-requirements-api`)
  porque Coolify despliega desde él.
- **Las credenciales** — viven fuera del árbol, un fichero por servicio en
  `~/.config/brotea/` con modo 0600, y nunca se imprimen. Este repo es privado,
  pero *privado* no sustituye a la higiene: un token en la historia de git hay
  que rotarlo, no borrarlo. El CI comprueba en cada push que no ha entrado
  ninguno.

## La trampa: este árbol de trabajo **es** producción

`bot/` y `orchestrator/` corren por systemd con `WorkingDirectory` apuntando
aquí. No hay pipeline de despliegue para ellos: el código que se ejecuta es el
que hay en el disco. Consecuencias:

- Tras cambiar su código hace falta `sudo systemctl restart brotea-bot
  brotea-orchestrator` — el proceso vivo conserva el código ya cargado.
- **Nunca `git clean -fdx` en este árbol.** Borraría `projects/` (doce clones
  con sus worktrees), `node_modules/` y `requirements-api/`, todos ignorados.
- Para cambios grandes o arriesgados, trabaja en un worktree
  (`git worktree add wt-x`) y deja el checkout principal en `main`, para que lo
  que corre no sea una rama a medias. Para cambios pequeños, commit directo en
  `main` y push: el CI valida después, y el árbol ya es lo que se ejecuta.

Esto es distinto de los repos de proyecto, donde la regla es estricta: nada
llega a `main` si no es por un PR con CI verde.

## Qué comprueba el CI

Sin dependencias externas, ~1 minuto: que no haya credenciales, sintaxis de
todo el JS y el shell, que **cada** `feature.json`, `theme.json` y el catálogo
de idiomas pasen sus validadores reales, que los diccionarios de las plantillas
estén completos, y un canario del compositor de punta a punta — genera una app
con features y comprueba que el lockfile y los ficheros esperados salen bien.
Cada paso está ahí por un fallo que ya costó tiempo.

Los contratos que rigen todo esto están en `docs/`:
`factory-contract.md`, `feature-service-contract.md`, `theme-contract.md`,
`i18n-contract.md`, `template-factory.md` y `platform.md`.
