import { inlineKeyboard } from '../lib/reply.js';

// Announcement for a newly proposed feature. Keeps the literal "feature #N"
// marker: reply- and button-based flows recover the id from it.
export function featureAnnouncement(featureId, project, title) {
  return {
    text:
      `🌱 Feature #${featureId} registrada para ${project.name}: «${title}»\n` +
      'El agente la analizará e implementará automáticamente; iré contando aquí ' +
      'cada hito (análisis, PR, CI y deploy).',
    keyboard: inlineKeyboard([
      [['✏️ Corregir', `feat:edit:${featureId}`], ['🗑 Descartar', `feat:reject:${featureId}`]],
    ]),
  };
}

export function editOutcome(result, featureId) {
  if (result.error === 'not_found') return `No existe la feature #${featureId}.`;
  if (result.error === 'bad_status') {
    return (
      `La feature #${featureId} está en estado '${result.status}' y ya no se puede corregir. ` +
      'Si el resultado no convence, propón una feature nueva con el cambio.'
    );
  }
  return (
    `✏️ Feature #${featureId} (${result.feature.title}) actualizada. ` +
    'Vuelve a la cola y el agente la re-analizará con la nueva información.'
  );
}

export function rejectOutcome(result, featureId) {
  if (result.error === 'not_found') return `No existe la feature #${featureId}.`;
  if (result.error === 'bad_status') {
    return (
      `La feature #${featureId} está en estado '${result.status}' y ya no se puede descartar desde aquí.`
    );
  }
  return `🗑 Feature #${featureId} (${result.feature.title}) descartada.`;
}
