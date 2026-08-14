import type { MiddlewareHandler } from 'astro';
import { CSRF_COOKIE, CSRF_FIELD, csrfMatches, newCsrf } from './lib/csrf';

// What must happen on EVERY request, which is why it lives here instead of
// being repeated — or forgotten — in each page. Bricks that need per-request
// work (a session, a rate limit, a redirect) wire it below the anchor rather
// than shipping a second middleware, because Astro runs exactly one.

export const onRequest: MiddlewareHandler = async (context, next) => {
  const method = context.request.method;
  const path = context.url.pathname;

  // -- CSRF -------------------------------------------------------------------
  // Every form post is checked. API routes are not: they authenticate with a
  // token or a signature, they are not submitted by a browser holding cookies.
  //
  // The body is read ONCE here and travels in `locals`. `request.clone()
  // .formData()` looked like the natural way to leave the body untouched, but
  // over a streaming body under the node adapter it returns null in silence —
  // and a `.catch()` turns that into a 403 for every post, with cookie and
  // field identical. Pages read `Astro.locals.form`, never
  // `Astro.request.formData()`.
  context.locals.form = null;
  if (method === 'POST' && !path.startsWith('/api/')) {
    context.locals.form = await context.request.formData().catch(() => null);
    if (!csrfMatches(context.cookies.get(CSRF_COOKIE)?.value, context.locals.form?.get(CSRF_FIELD))) {
      return new Response('CSRF', { status: 403 });
    }
  }

  // One token per visitor, readable by the form that has to echo it back.
  if (!context.cookies.get(CSRF_COOKIE)) {
    context.cookies.set(CSRF_COOKIE, newCsrf(), {
      path: '/', httpOnly: false, sameSite: 'lax', secure: import.meta.env.PROD, maxAge: 86400,
    });
  }

  // brotea:middleware

  return next();
};
