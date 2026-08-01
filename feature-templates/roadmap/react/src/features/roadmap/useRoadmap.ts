import { useEffect, useState } from 'react';

export type RoadmapItem = {
  id: number;
  title: string;
  description: string | null;
  status: 'planned' | 'in_progress' | 'shipped';
  shipped_at: string | null;
};

type State =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; items: RoadmapItem[] };

// Shared logic for the react stack. The endpoint is injectable; the default
// carries a placeholder the installer replaces with the project slug.
export function useRoadmap(
  endpoint = 'https://api.brotea.dev/roadmap?project=__PROJECT_SLUG__',
) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (!cancelled) setState({ status: 'ready', items: data.items ?? [] });
      } catch {
        if (!cancelled) setState({ status: 'error' });
      }
    })();
    return () => { cancelled = true; };
  }, [endpoint]);

  return state;
}
