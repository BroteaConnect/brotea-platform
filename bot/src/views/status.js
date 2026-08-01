import { listProjects, listOpenFeatures, projectStatus, productionUrl } from '../db.js';
import { inlineKeyboard } from '../lib/reply.js';

const STATUS_ICONS = {
  proposed: '📝',
  analyzing: '🔍',
  awaiting_approval: '⏳',
  approved: '👍',
  implementing: '🛠',
  in_review: '🔎',
  deployed: '🚀',
  rejected: '❌',
};

export async function projectListView() {
  const projects = await listProjects();
  if (!projects.length) {
    return {
      text: 'No hay proyectos todavía. Usa /idea <descripción> o mencióname contando la idea.',
      keyboard: null,
    };
  }
  const lines = projects.map(
    (p) => `• ${p.slug} — ${p.status} (${p.open_features} features abiertas)`,
  );
  return {
    text: `📋 Proyectos:\n${lines.join('\n')}\n\nToca uno para ver el detalle:`,
    keyboard: inlineKeyboard(projects.map((p) => [[`📋 ${p.slug}`, `proj:${p.slug}`]])),
  };
}

export async function projectDetailView(project, { backButton = false } = {}) {
  const [features, counts, url] = await Promise.all([
    listOpenFeatures(project.id),
    projectStatus(project.id),
    productionUrl(project.id),
  ]);
  const lines = [`📋 ${project.name} (${project.slug}) — estado: ${project.status}`];
  if (url) lines.push(`🌐 ${url}`);
  if (features.length) {
    lines.push('', 'Features abiertas:');
    for (const f of features) {
      lines.push(`• #${f.id} ${STATUS_ICONS[f.status] ?? ''} ${f.status} — ${f.title}`);
      if (f.pr_url) lines.push(`  ${f.pr_url}`);
    }
  } else {
    lines.push('', 'Sin features abiertas. Propón una con /feature o mencióname contando qué quieres.');
  }
  const closed = counts.filter((c) => ['deployed', 'rejected'].includes(c.status));
  if (closed.length) {
    lines.push('', closed.map((c) => `${STATUS_ICONS[c.status]} ${c.status}: ${c.n}`).join(' · '));
  }
  return {
    text: lines.join('\n'),
    keyboard: backButton ? inlineKeyboard([[['⬅️ Todos los proyectos', 'proj:_list']]]) : null,
  };
}
