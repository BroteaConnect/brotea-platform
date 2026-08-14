// budgets.mjs — budgets per metric. Also PURE and tested.
//
// The idea that makes this get used instead of decorate: a metric without a
// budget is decoration. And the budget starts at TODAY's value (baseline), not
// at an ideal: if everything comes out red on day one, on day two somebody
// turns the gate off.
//
// The budget can only tighten (`ratchet`): when the baseline is regenerated, a
// metric that has improved lowers its cap; one that has got worse does NOT
// raise it. That way the bar rises on its own and nobody has to remember to
// raise it.

export const SEVERITIES = ['low', 'medium', 'high'];

/** Does `value` breach budget `b`? */
const violates = (value, b) => {
  if (value === null || value === undefined) return false; // hole: the hole reports itself
  if (b.max !== undefined && value > b.max) return true;
  if (b.min !== undefined && value < b.min) return true;
  return false;
};

const budgetFor = (budgets, repo, metric) =>
  budgets?.repos?.[repo]?.[metric] ?? budgets?.default?.[metric] ?? null;

/**
 * Evaluates a repo's metrics. Returns findings sorted by severity.
 * Every finding carries the value and the limit: an auditor does not say
 * "bad", it says "38 against a cap of 30, declared in quality/budgets.json".
 */
export function evaluate(repo, metrics, budgets) {
  const out = [];
  for (const [metric, value] of Object.entries(metrics)) {
    const b = budgetFor(budgets, repo, metric);
    if (!b) continue;
    if (!violates(value, b)) continue;
    const limit = b.max !== undefined ? `max ${b.max}` : `min ${b.min}`;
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

/** Is there any finding with severity >= `min`? (for --fail-on) */
export const failsOn = (findings, min) => {
  const floor = SEVERITIES.indexOf(min);
  if (floor < 0) return false;
  return findings.some((f) => SEVERITIES.indexOf(f.severity) >= floor);
};

/**
 * Generates (or tightens) the baseline from what was measured.
 *
 * - "Downward" metric (counts, duplication): cap = value + slack, and never
 *   above the previous cap.
 * - `_pct` metric (upward): minimum = value - slack, and never below the
 *   previous minimum.
 *
 * `spec` defines, per metric, the direction, the slack and the severity; that
 * way the metric vocabulary lives in one place and this function knows nothing
 * about the business.
 *
 * Deliberate exception: a metric marked `absolute` is NEVER calibrated. Those
 * are contract breaches (a lockfile with no theme, an import cycle, an
 * undeclared import), not gradual quality. Calibrating them against the current
 * state would be blessing the violation: their budget is always 0.
 */
export function baseline(spec, measuredByRepo, previous = {}) {
  const worst = {}; // the worst value observed across the fleet, per metric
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
      if (prev) next.default[metric] = prev; // no data: keep what was there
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
