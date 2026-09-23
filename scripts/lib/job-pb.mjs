// job-pb.mjs — the PocketBase client scheduled jobs receive as ctx.pb.
//
// A superuser client, lazily authenticated, shaped like the official JS SDK.
// It lives here rather than inline in run-jobs.mjs so its login behaviour can
// be tested without running the scheduler: PocketBase rate-limits superuser
// auth (`*:auth`, about 2 logins per 3 seconds), and every way this client has
// logged in too often has cost a week of failed evening jobs.

/**
 * One client for one project. `creds` is the literal reading of pb-<slug>.env
 * ({ PB_URL, PB_ADMIN_EMAIL, PB_ADMIN_PASS }); nothing in it is ever printed.
 */
export const pbClient = (slug, creds) => {
  const url = creds.PB_URL;
  // Memoise the PROMISE, not the resolved token. Caching the token only helps
  // once the first login has finished, so a job doing `Promise.all([a, b, c])`
  // fired three concurrent logins and PocketBase rate-limited two of them:
  // `resumen` failed every evening for a week while `agenda`, which asks for
  // one collection, never did. One in-flight login is shared by everyone.
  // The token is never refreshed: a superuser token outlives an hourly run by
  // hours, so a mid-run expiry is not a case this process can reach.
  let pending = null;
  const auth = () => (pending ??= fetch(`${url}/api/collections/_superusers/auth-with-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: creds.PB_ADMIN_EMAIL, password: creds.PB_ADMIN_PASS }),
  })
    .then((x) => x.json())
    .then((r) => {
      if (!r.token) throw new Error(`PocketBase ${slug}: superuser auth failed`
        + `${r.message ? ` (${r.message})` : ''}`);
      return r.token;
    })
    // A failed login must not be cached, or every later call in the same run
    // replays the same rejection without ever retrying.
    .catch((e) => { pending = null; throw e; }));
  const call = async (method, path, body) => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: await auth() },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (res.status >= 300) throw new Error(`PocketBase ${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  // Pages through the collection so a job never silently sees only page 1.
  const list = async (collection, { filter = '', sort = '', expand = '', perPage = 200, max = 5000 } = {}) => {
    const out = [];
    for (let page = 1; out.length < max; page++) {
      const qs = new URLSearchParams({ page: String(page), perPage: String(perPage) });
      // sort is opt-in on purpose: PocketBase >= 0.23 rejects sort=-created
      // unless the collection actually declares the autodate field.
      if (sort) qs.set('sort', sort);
      if (filter) qs.set('filter', filter);
      if (expand) qs.set('expand', expand);
      const data = await call('GET', `/api/collections/${collection}/records?${qs}`);
      out.push(...data.items);
      if (page >= data.totalPages || data.items.length === 0) break;
    }
    return out;
  };
  // Shaped like the official PocketBase JS SDK — pb.collection(x).getFullList() —
  // so job code reads like the SDK docs, without the per-project dependency.
  return {
    url,
    list,
    collection: (name) => ({
      getFullList: (opts) => list(name, opts),
      getOne: (id, { expand = '' } = {}) =>
        call('GET', `/api/collections/${name}/records/${id}${expand ? `?expand=${expand}` : ''}`),
      create: (body) => call('POST', `/api/collections/${name}/records`, body),
      update: (id, body) => call('PATCH', `/api/collections/${name}/records/${id}`, body),
      delete: (id) => call('DELETE', `/api/collections/${name}/records/${id}`),
    }),
  };
};

/**
 * The run's clients, ONE PER PROJECT. The runner used to build a fresh client
 * for every job, and each client logs in on its own, so four due jobs of one
 * project meant four superuser logins in a few seconds: the third and fourth
 * were rate-limited ("Too Many Requests") the day `campanas` joined
 * `agenda`, `matcher` and `resumen`. Sharing the client shares its login.
 *
 * `credsFor(slug)` returns the project's credentials, or null when it has no
 * PocketBase — then ctx.pb is null, and that answer is memoised too.
 */
export const pbClients = (credsFor) => {
  const clients = new Map();
  return (slug) => {
    if (!clients.has(slug)) {
      const creds = credsFor(slug);
      clients.set(slug, creds ? pbClient(slug, creds) : null);
    }
    return clients.get(slug);
  };
};
