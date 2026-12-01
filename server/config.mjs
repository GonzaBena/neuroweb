/**
 * Configuración central del servidor Neuroweb.
 * Centraliza rutas de disco, puerto de escucha, detección de IP LAN y límites de carga.
 */

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Raíz del proyecto en disco */
export const ROOT_DIR = path.resolve(__dirname, '..');

/** Directorios de archivos estáticos y persistencia */
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
export const THREE_BUILD_DIR = path.join(ROOT_DIR, 'node_modules', 'three', 'build');

/** Parámetros de red del servicio */
export const SERVER_PORT = Number(process.env.PORT) || 3434;
export const SERVER_HOST = process.env.HOST || '0.0.0.0';

/** Límite máximo de imagen subida (5 MB en bytes) */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Presets válidos para la grilla uniforme de botones */
export const GRID_PRESETS = Object.freeze({
  '1x1': { cols: 1, rows: 1 },
  '2x1': { cols: 2, rows: 1 },
  '2x2': { cols: 2, rows: 2 },
  '3x2': { cols: 3, rows: 2 },
  '3x3': { cols: 3, rows: 3 },
  '4x3': { cols: 4, rows: 3 }
});

/**
 * Obtiene la mejor dirección IPv4 de red local (LAN) para generar el código QR.
 * Prioriza interfaces privadas activas (192.168.x.x, 10.x.x.x, 172.16-31.x.x).
 */
export function getLocalLanIp() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      // Priorizamos interfaces físicas comunes sobre puentes virtuales
      const priority = /^(wlan|wlp|eth|enp|eno)/.test(name) ? 0 : 1;
      candidates.push({ address: entry.address, priority });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0]?.address || '127.0.0.1';
}
