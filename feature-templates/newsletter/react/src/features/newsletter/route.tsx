import { useI18n } from '../../lib/LocaleContext';
import { NewsletterForm } from './NewsletterForm';
import type { Feature } from '../registry';

// React stack: the SPA's shared locale reaches the brick here, so the brick
// itself stays a plain component with a `locale` prop.
function NewsletterRoute() {
  const { locale } = useI18n();
  return <NewsletterForm locale={locale} />;
}

export const newsletter: Feature = {
  path: '/newsletter',
  labelKey: 'newsletter.nav',
  element: <NewsletterRoute />,
};
