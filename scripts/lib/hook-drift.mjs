// hook-drift.mjs — deciding what server-side code an instance should be running,
// and whether it is. Pure: the callers inject the readers, so the decision is
// testable without Docker, Coolify or a fleet.
//
// This module exists because of an addressing bug that hid a real drift for
// twelve days. Two different identifiers were being treated as one:
//
//   - the PROJECT slug — a repo under projects/, which declares bricks
//   - the INSTANCE slug — a PocketBase, which runs hooks
//
// They are the same string for most apps and different whenever an app uses
// `service_slugs` to sit on another app's PocketBase. `inmobiliaria-crm`
// declares `auth`; its hooks belong on `pb-inmobiliaria`. Conflating the two
// broke the tooling in both directions at once:
//
//   - provisioning called the installer with the PROJECT slug, so it went
//     looking for a `pb-inmobiliaria-crm` that has never existed, and the CRM's
//     hooks were never installed;
//   - checking called it with the INSTANCE slug, so it read the storefront's
//     lockfile, found no brick shipping hooks, and answered "nothing to check"
//     with exit 0 — a green all-clear on the one drifting instance in the fleet.
//
// So resolution happens here, once, and the unit of truth is the INSTANCE
// measured against the UNION of every lockfile that targets it. That union is
// what makes "nothing accounts for this file" mean anything on a shared
// PocketBase, where one app's lockfile is never the whole story.

/** Which PocketBase an app's server-side code belongs on. */
export function instanceOf(lock, slug) {
  const declared = lock?.service_slugs?.pocketbase;
  return typeof declared === 'string' && declared.trim() ? declared.trim() : slug;
}

/**
 * Group apps by the instance they share and collect what that instance should
 * be running.
 *
 * @param {Array<{slug: string, repo: string, lock: object}>} apps
 * @param {(brick: string) => {version: string, hooks: Array<{file: string, sha: string}>}|null} catalog
 * @returns {Map<string, {instance: string, apps: string[], declaring: string[],
 *   wanted: Array<{brick, version, file, sha, wantedBy: string[]}>, conflicts: string[]}>}
 */
export function planFor(apps, catalog) {
  const byInstance = new Map();
  const take = (instance) => {
    if (!byInstance.has(instance)) {
      byInstance.set(instance, { instance, apps: [], declaring: [], wanted: [], conflicts: [] });
    }
    return byInstance.get(instance);
  };

  for (const app of apps ?? []) {
    const entry = take(instanceOf(app.lock, app.slug));
    if (!entry.apps.includes(app.slug)) entry.apps.push(app.slug);
    let declares = false;

    for (const brick of Object.keys(app.lock?.features ?? {}).sort()) {
      const shipped = catalog(brick);
      if (!shipped?.hooks?.length) continue;
      declares = true;
      for (const hook of shipped.hooks) {
        const seen = entry.wanted.find((w) => w.file === hook.file);
        if (seen) {
          // Two bricks owning one file is a refusal everywhere else in the
          // composer; it has to be one here too rather than a silent last-wins.
          if (seen.sha !== hook.sha) {
            entry.conflicts.push(`${hook.file}: ${seen.brick}@${seen.version} and ${brick}@${shipped.version} ship different content`);
          }
          if (!seen.wantedBy.includes(app.slug)) seen.wantedBy.push(app.slug);
          continue;
        }
        entry.wanted.push({
          brick, version: shipped.version, file: hook.file, sha: hook.sha, wantedBy: [app.slug],
        });
      }
    }
    if (declares && !entry.declaring.includes(app.slug)) entry.declaring.push(app.slug);
  }

  for (const entry of byInstance.values()) entry.wanted.sort((a, b) => a.file.localeCompare(b.file));
  return byInstance;
}

/**
 * What is running versus what should be.
 *
 * `running` is hashed from the container and never read from the manifest: the
 * manifest is written by our own installer and would happily agree with itself,
 * so a hook edited in place would pass while answering requests with different
 * code. The manifest is only used to say where an unexpected file came from.
 *
 * @param {object} io
 * @param {Array<{brick, version, file, sha}>} io.wanted
 * @param {Map<string,string>} io.running  file -> sha of what the instance runs
 * @param {object} io.manifest             the instance's self-report
 */
export function classifyHooks({ wanted, running, manifest }) {
  const claims = new Map((manifest?.hooks ?? []).map((h) => [h.file, h]));
  const missing = [];
  const stale = [];
  const unaccounted = [];

  for (const want of wanted ?? []) {
    const actual = running?.get(want.file);
    if (!actual) { missing.push({ ...want }); continue; }
    if (actual !== want.sha) stale.push({ ...want, actual, claimed: claims.get(want.file) ?? null });
  }
  for (const [file, actual] of running ?? []) {
    if ((wanted ?? []).some((w) => w.file === file)) continue;
    unaccounted.push({ file, actual, claimed: claims.get(file) ?? null });
  }

  return { missing, stale, unaccounted, ok: !missing.length && !stale.length && !unaccounted.length };
}

/** Lines a human can act on: what is wrong and which brick owns it. */
export function describeHooks({ instance, verdict, conflicts = [] }) {
  const lines = [];
  for (const h of verdict.missing) {
    lines.push(`${h.file} is declared by ${h.brick}@${h.version} (${h.wantedBy?.join(', ') ?? '?'}) and is NOT on ${instance}`);
  }
  for (const h of verdict.stale) {
    lines.push(`${h.file} is running ${h.actual}, ${h.brick}@${h.version} has ${h.sha}`
      + (h.claimed ? ` and the instance claims ${h.claimed.sha} (${h.claimed.brick}@${h.claimed.version})` : ''));
  }
  for (const h of verdict.unaccounted) {
    lines.push(`${h.file} is on ${instance} and no app that shares it declares the brick`
      + (h.claimed ? ` — the manifest attributes it to ${h.claimed.brick}@${h.claimed.version}` : ''));
  }
  return [...conflicts.map((c) => `conflict: ${c}`), ...lines];
}

/**
 * Instances nobody accounts for. A hole is never a zero: an instance with
 * credentials and no lockfile targeting it has not been checked, and reporting
 * it as clean is the failure this whole module exists to stop.
 */
export function unclaimedInstances(plan, instances) {
  return (instances ?? []).filter((slug) => !plan.has(slug)).sort();
}
