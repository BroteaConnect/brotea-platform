import { useState } from 'react';
import type { FormEvent } from 'react';

type Status = 'idle' | 'loading' | 'success' | 'error';

// Shared logic — identical in the react and astro stacks. The endpoint is
// injectable per call; the default is PUBLIC_NEWSLETTER_ENDPOINT, inlined at
// build time (both stacks expose the PUBLIC_ prefix via import.meta.env).
const DEFAULT_ENDPOINT: string =
  import.meta.env.PUBLIC_NEWSLETTER_ENDPOINT || '/api/newsletter';

export function useNewsletter(endpoint = DEFAULT_ENDPOINT) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<Status>('idle');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setStatus('loading');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      setStatus(res.ok ? 'success' : 'error');
      if (res.ok) setEmail('');
    } catch {
      setStatus('error');
    }
  }

  return { email, setEmail, status, submit };
}
