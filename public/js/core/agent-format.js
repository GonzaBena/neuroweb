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

const MAX_TOOL_TEXT = 400;
const PATH_TOOLS = new Set(['Edit', 'Write', 'Read', 'MultiEdit', 'NotebookEdit']);

/** Resumen legible de lo que un agente quiere hacer con una herramienta. */
export function describeToolInput(tool, input) {
  if (!input) return '';
  let text;
  if (tool === 'Bash' && input.command) text = input.command;
  else if (PATH_TOOLS.has(tool) && (input.file_path || input.notebook_path)) text = input.file_path || input.notebook_path;
  else if (tool === 'WebFetch' && input.url) text = input.url;
  else text = JSON.stringify(input);
  return text.length > MAX_TOOL_TEXT ? `${text.slice(0, MAX_TOOL_TEXT)}…` : text;
}

/** Nombre corto para la tarjeta: de `mcp__servidor__herramienta` queda `herramienta`. */
export function shortToolName(tool) {
  if (!tool) return '';
  return tool.startsWith('mcp__') ? tool.split('__').pop() : tool;
}
