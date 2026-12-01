/**
 * Funciones puras de formato para las tarjetas del panel de Agentes.
 */

const STATUS_LABELS = {
  idle: 'inactivo',
  thinking: 'pensando',
  working: 'trabajando',
  needs: 'te necesita',
  done: 'listo'
};

const ACTIVE = new Set(['thinking', 'working', 'needs']);

/** "Hace cuánto" compacto a partir de una duración en ms. */
export function formatAgo(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

export function statusLabel(status) {
  return STATUS_LABELS[status] ?? status;
}

/** Tono estable (0–359) por proyecto: FNV-1a de 32 bits módulo 360. */
export function projectHue(name) {
  let hash = 0x811c9dc5;
  for (const char of String(name)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 360;
}

export function summarize(agents) {
  return {
    active: agents.filter((a) => ACTIVE.has(a.status)).length,
    total: agents.length
  };
}
