// The project's PocketBase, as a superuser, from the same credentials file the
// scheduled jobs use (~/.config/brotea/pb-<slug>.env). One login per process,
// shared by concurrent calls; a failed login is never cached.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { superuserToken, authFailure } from '../../scripts/lib/pb-auth.mjs';

export function readPbCredentials(slug, home = homedir()) {
  const f = join(home, '.config', 'brotea', `pb-${slug}.env`);
  if (!existsSync(f)) return null;
  const creds = readFileSync(f, 'utf8');
  const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  return { url: pick('PB_URL'), email: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') };
}

export function createPocketBase(slug) {
  const creds = readPbCredentials(slug);
  if (!creds) return null;
  const url = creds.url.replace(/\/+$/, '');
  let pending = null;
  const auth = () => (pending ??= superuserToken(creds)
    .then(({ token, status }) => {
      if (!token) throw new Error(`PocketBase ${slug}: ${authFailure(status)}`);
      return token;
    })
    .catch((e) => { pending = null; throw e; }));

  const call = async (method, path, body) => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: await auth() },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (res.status >= 300) throw new Error(`PocketBase ${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };

  const list = async (collection, { filter = '', sort = '', expand = '', perPage = 200, max = 2000 } = {}) => {
    const out = [];
    for (let page = 1; out.length < max; page++) {
      const qs = new URLSearchParams({ page: String(page), perPage: String(perPage) });
      if (sort) qs.set('sort', sort);
      if (filter) qs.set('filter', filter);
      if (expand) qs.set('expand', expand);
      const data = await call('GET', `/api/collections/${collection}/records?${qs}`);
      out.push(...data.items);
      if (page >= data.totalPages || data.items.length === 0) break;
    }
    return out;
  };

  return {
    url,
    list,
    getOne: (collection, id, expand = '') =>
      call('GET', `/api/collections/${collection}/records/${id}${expand ? `?expand=${expand}` : ''}`),
    create: (collection, body) => call('POST', `/api/collections/${collection}/records`, body),
    update: (collection, id, body) => call('PATCH', `/api/collections/${collection}/records/${id}`, body),
  };
}

/** Quote a value for a PocketBase filter expression. */
export const pbQuote = (s) => `'${String(s).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
