/**
 * Descubrimiento automático de aplicaciones instaladas leyendo archivos .desktop.
 * Permite al usuario asignar "Abrir aplicación" de forma visual y sin escribir comandos.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const APP_DIRS = [
  '/usr/share/applications',
  path.join(os.homedir(), '.local/share/applications')
];

/**
 * Parsea la sección [Desktop Entry] de un archivo .desktop.
 */
export function parseDesktopEntry(content, fileName) {
  const lines = content.split(/\r?\n/);
  let inMainSection = false;
  const fields = {};

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      inMainSection = line === '[Desktop Entry]';
      continue;
    }
    if (!inMainSection) continue;

    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (!Object.hasOwn(fields, key)) {
      fields[key] = val;
    }
  }

  if (fields.Type !== 'Application' || fields.NoDisplay === 'true' || fields.Hidden === 'true') {
    return null;
  }

  const name = fields['Name[es]'] || fields.Name;
  const execRaw = fields.Exec;
  if (!name || !execRaw) return null;

  // Limpia los marcadores freedesktop (%u, %U, %f, %F, etc.) para lanzar la app directamente
  const execClean = execRaw.replace(/\s+%[fFuUdDnNickvm]/g, '').trim();

  return {
    id: fileName.replace(/\.desktop$/, ''),
    name,
    exec: execClean,
    wmClass: fields.StartupWMClass || '',
    terminal: fields.Terminal === 'true'
  };
}

/**
 * Servicio con caché ligera para listar aplicaciones instaladas.
 */
export class AppDiscoveryService {
  constructor() {
    this.cache = null;
    this.cacheTime = 0;
  }

  async listApps(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.cache && now - this.cacheTime < 60_000) {
      return this.cache;
    }

    const seen = new Map();

    for (const dir of APP_DIRS) {
      try {
        const files = await fs.readdir(dir);
        for (const file of files) {
          if (!file.endsWith('.desktop')) continue;
          try {
            const content = await fs.readFile(path.join(dir, file), 'utf8');
            const parsed = parseDesktopEntry(content, file);
            if (parsed && !seen.has(parsed.id)) {
              seen.set(parsed.id, parsed);
            }
          } catch {
            // Ignora archivos .desktop inaccesibles o inválidos
          }
        }
      } catch {
        // Ignora directorios inexistentes
      }
    }

    this.cache = Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.cacheTime = now;
    return this.cache;
  }
}
