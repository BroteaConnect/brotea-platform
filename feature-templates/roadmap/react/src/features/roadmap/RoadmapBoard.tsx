import { t } from '../../lib/i18n';
import { useRoadmap } from './useRoadmap';
import type { RoadmapItem } from './useRoadmap';

const COLUMNS: RoadmapItem['status'][] = ['planned', 'in_progress', 'shipped'];

const grid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
  gap: 16,
} as const;
const card = { border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 20 } as const;
const item = { border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 12, marginBottom: 12 } as const;

// `locale` is a prop for the same reason as the newsletter brick: an island
// prerendered by Astro must speak the language of the page it sits in.
export function RoadmapBoard({ endpoint, locale }: { endpoint?: string; locale: string }) {
  const state = useRoadmap(endpoint);

  if (state.status === 'loading') return <p role="status">{t(locale, 'roadmap.loading')}</p>;
  if (state.status === 'error') return <p role="alert">{t(locale, 'roadmap.error')}</p>;

  return (
    <div style={grid}>
      {COLUMNS.map((key) => {
        const items = state.items.filter((i) => i.status === key);
        return (
          <section key={key} style={card}>
            <h2>{t(locale, `roadmap.column.${key}`)}</h2>
            {items.length === 0 && <p>{t(locale, 'roadmap.empty')}</p>}
            {items.map((i) => (
              <article key={i.id} style={item}>
                <strong>{i.title}</strong>
                {i.description && <p>{i.description}</p>}
              </article>
            ))}
          </section>
        );
      })}
    </div>
  );
}
