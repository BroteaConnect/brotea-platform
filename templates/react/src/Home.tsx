import { useI18n } from './lib/LocaleContext';

export default function Home() {
  const { t } = useI18n();
  return (
    <>
      <h1>__PROJECT_NAME__</h1>
      <p>{t('home.tagline')}</p>
      <p>{t('home.generated', { stack: 'react' })}</p>
    </>
  );
}
