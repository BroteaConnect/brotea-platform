import { useI18n } from '../../lib/LocaleContext';
import { RoadmapBoard } from './RoadmapBoard';
import type { Feature } from '../registry';

function RoadmapRoute() {
  const { locale } = useI18n();
  return <RoadmapBoard locale={locale} />;
}

export const roadmap: Feature = {
  path: '/roadmap',
  labelKey: 'roadmap.nav',
  element: <RoadmapRoute />,
};
