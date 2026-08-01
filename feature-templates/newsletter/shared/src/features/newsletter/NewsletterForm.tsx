import { t } from '../../lib/i18n';
import { useNewsletter } from './useNewsletter';

const wrap = { display: 'grid', gap: 8, maxWidth: 360 } as const;

// Framework-agnostic React component: rendered directly by the react stack and
// as a client:load island by the astro stack. `locale` arrives as a PROP (never
// from a context or localStorage) so a prerendered island shows the same
// language as the page around it.
export function NewsletterForm({ endpoint, locale }: { endpoint?: string; locale: string }) {
  const { email, setEmail, status, submit } = useNewsletter(endpoint);
  return (
    <form onSubmit={submit} style={wrap}>
      <label htmlFor="newsletter-email">{t(locale, 'newsletter.label')}</label>
      <input
        id="newsletter-email"
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder={t(locale, 'newsletter.placeholder')}
      />
      <button type="submit" disabled={status === 'loading'}>
        {status === 'loading' ? t(locale, 'newsletter.sending') : t(locale, 'newsletter.submit')}
      </button>
      {status === 'success' && <p role="status">{t(locale, 'newsletter.thanks')}</p>}
      {status === 'error' && <p role="alert">{t(locale, 'newsletter.error')}</p>}
    </form>
  );
}
