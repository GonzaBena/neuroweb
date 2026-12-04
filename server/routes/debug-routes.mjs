/**
 * Telemetría temporal de gestos: la página (solo con `?debug=1`) manda lotes de
 * líneas de texto y se agregan a un archivo para leerlas en vivo desde el PC.
 * Pensado para depurar Safari en el iPad; se puede borrar sin afectar nada más.
 */

import { appendFile, stat, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readJsonBody, sendJson } from './http-helpers.mjs';

export const DEBUG_LOG_PATH = join(tmpdir(), 'neuroweb-gesture-debug.log');
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const MAX_BATCH_BYTES = 64 * 1024;

export async function handleDebugRoutes(req, res, pathname) {
  if (pathname !== '/api/debug-log' || req.method !== 'POST') return false;

  const body = await readJsonBody(req, MAX_BATCH_BYTES);
  const lines = Array.isArray(body.lines) ? body.lines.filter((l) => typeof l === 'string') : [];
  if (lines.length > 0) {
    // Sin crecer sin límite: al pasar el tope se vacía y se sigue escribiendo
    const size = await stat(DEBUG_LOG_PATH).then((s) => s.size, () => 0);
    if (size > MAX_LOG_BYTES) await truncate(DEBUG_LOG_PATH, 0);
    await appendFile(DEBUG_LOG_PATH, `${lines.join('\n')}\n`);
  }
  sendJson(res, 200, { ok: true, received: lines.length });
  return true;
}
