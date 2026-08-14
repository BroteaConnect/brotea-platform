import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom';
import { features } from './features/registry';
import { LocaleProvider, useI18n } from './lib/LocaleContext';
import LanguageSwitcher from './components/LanguageSwitcher';
import Home from './Home';

const navStyle = {
  display: 'flex',
  gap: 'var(--space-4)',
  alignItems: 'center',
  padding: 'var(--space-4)',
  borderBottom: '1px solid var(--border)',
  background: 'var(--surface)',
};
const mainStyle = {
  maxWidth: 'var(--container)',
  margin: '0 auto',
  padding: 'var(--space-5) var(--space-4)',
};

// The SPA keeps one locale for everything; components read it with useI18n().
function Shell() {
  const { locale, setLocale, locales, t } = useI18n();
  return (
    <BrowserRouter>
      <nav style={navStyle}>
        <NavLink to="/">{t('nav.home')}</NavLink>
        {features.filter((f) => !f.hidden).map((f) => (
          <NavLink key={f.path} to={f.path}>{t(f.labelKey)}</NavLink>
        ))}
        <span style={{ marginInlineStart: 'auto' }}>
          <LanguageSwitcher
            locale={locale}
            locales={locales}
            onChange={setLocale}
            label={t('nav.language')}
          />
        </span>
      </nav>
      <main style={mainStyle}>
        <Routes>
          <Route path="/" element={<Home />} />
          {features.map((f) => (
            <Route key={f.path} path={f.path} element={f.element} />
          ))}
        </Routes>
      </main>
    </BrowserRouter>
  );
}

export default function App() {
  return (
    <LocaleProvider>
      <Shell />
    </LocaleProvider>
  );
}
