// budgets.mjs — presupuestos por métrica. También PURO y testeado.
//
// La idea que hace que esto se use en vez de decorar: una métrica sin
// presupuesto es decoración. Y el presupuesto arranca en el valor de HOY
// (baseline), no en un ideal: si el primer día todo sale rojo, al segundo día
// alguien desactiva el gate.
//
// El presupuesto solo puede apretarse (`ratchet`): al regenerar la línea base,
// una métrica que ha mejorado baja su tope; una que ha empeorado NO lo sube. Así
// el listón sube solo y nadie tiene que acordarse de subirlo.

export const SEVERITIES = ['low', 'medium', 'high'];

/** ¿Incumple `value` el presupuesto `b`? */
const violates = (value, b) => {
  if (value === null || value === undefined) return false; // hueco: lo reporta el propio hueco
  if (b.max !== undefined && value > b.max) return true;
  if (b.min !== undefined && value < b.min) return true;
  return false;
};

const budgetFor = (budgets, repo, metric) =>
  budgets?.repos?.[repo]?.[metric] ?? budgets?.default?.[metric] ?? null;

/**
 * Evalúa las métricas de un repo. Devuelve hallazgos ordenados por severidad.
 * Cada hallazgo lleva el valor y el límite: un auditor no dice "mal", dice
 * "38 frente a un tope de 30, declarado en quality/budgets.json".
 */
export function evaluate(repo, metrics, budgets) {
  const out = [];
  for (const [metric, value] of Object.entries(metrics)) {
    const b = budgetFor(budgets, repo, metric);
    if (!b) continue;
    if (!violates(value, b)) continue;
    const limit = b.max !== undefined ? `máx ${b.max}` : `mín ${b.min}`;
    out.push({
      repo,
      metric,
      value,
      limit,
      severity: SEVERITIES.includes(b.severity) ? b.severity : 'medium',
    });
  }
  return out.sort((a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity));
}

/** ¿Hay algún hallazgo de severidad >= `min`? (para --fail-on) */
export const failsOn = (findings, min) => {
  const floor = SEVERITIES.indexOf(min);
  if (floor < 0) return false;
  return findings.some((f) => SEVERITIES.indexOf(f.severity) >= floor);
};

/**
 * Genera (o aprieta) la línea base a partir de lo medido.
 *
 * - Métrica "hacia abajo" (conteos, duplicación): tope = valor + holgura, y
 *   nunca por encima del tope anterior.
 * - Métrica `_pct` (hacia arriba): mínimo = valor - holgura, y nunca por debajo
 *   del mínimo anterior.
 *
 * `spec` define, por métrica, la dirección, la holgura y la severidad; así el
 * vocabulario de métricas vive en un sitio y esta función no sabe de negocio.
 *
 * Excepción deliberada: una métrica marcada `absolute` NUNCA se calibra. Son
 * incumplimientos de contrato (un lockfile sin tema, un ciclo de imports, un
 * import sin declarar), no calidad gradual. Calibrarlas sobre el estado actual
 * sería bendecir la violación: su presupuesto es siempre 0.
 */
export function baseline(spec, measuredByRepo, previous = {}) {
  const worst = {}; // el peor valor observado en la flota, por métrica
  for (const metrics of Object.values(measuredByRepo)) {
    for (const [metric, value] of Object.entries(metrics)) {
      if (typeof value !== 'number') continue;
      const s = spec[metric];
      if (!s) continue;
      const cur = worst[metric];
      worst[metric] = cur === undefined
        ? value
        : (s.direction === 'up' ? Math.min(cur, value) : Math.max(cur, value));
    }
  }
  const next = { default: {}, repos: previous.repos ?? {} };
  for (const [metric, s] of Object.entries(spec)) {
    if (s.absolute) { next.default[metric] = { max: 0, severity: s.severity }; continue; }
    const observed = worst[metric];
    const prev = previous.default?.[metric];
    if (observed === undefined) {
      if (prev) next.default[metric] = prev; // sin datos: se conserva lo que había
      continue;
    }
    if (s.direction === 'up') {
      const candidate = Math.max(0, round(observed - s.slack));
      next.default[metric] = {
        min: prev?.min !== undefined ? Math.max(prev.min, candidate) : candidate,
        severity: s.severity,
      };
    } else {
      const candidate = round(observed + s.slack);
      next.default[metric] = {
        max: prev?.max !== undefined ? Math.min(prev.max, candidate) : candidate,
        severity: s.severity,
      };
    }
  }
  return next;
}

const round = (n) => Math.round(n * 100) / 100;
