import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import node from '@astrojs/node';

// The server stack. Same app as `astro`, rendered per request instead of at
// build time — which is what a brick needs when it ships an API route, reads a
// session cookie, or shows a draft that must never be baked into a CDN.
//
// If the app only renders content that is the same for everyone, use `astro`:
// a static bundle behind nginx has no runtime to keep alive.
export default defineConfig({
  integrations: [react()],
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  security: {
    // Measured, not assumed, on the first SSR app in the fleet: behind this
    // adapter `url.origin` is `http://localhost` — the container's own view —
    // while the browser sends the real domain, so Astro's built-in check
    // compares two values that can never match and answers 403 to EVERY form
    // post. Turning it off does not remove the protection; the app carries a
    // double-submit CSRF token instead (cookie + hidden field, compared in
    // constant time), which does not depend on a proxy preserving headers.
    checkOrigin: false,
  },
});
