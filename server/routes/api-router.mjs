/**
 * Enrutador principal de la API REST de Neuroweb.
 * Coordina los módulos de rutas y maneja errores de forma centralizada.
 */

import { sendJson } from './http-helpers.mjs';
import { handleButtonsRoutes } from './buttons-routes.mjs';
import { handleSystemRoutes } from './system-routes.mjs';
import { handleAgentsRoutes } from './agents-routes.mjs';
import { handleDebugRoutes } from './debug-routes.mjs';

/**
 * Despacha cualquier petición `/api/*` al submódulo correspondiente.
 */
export async function routeApiRequest(req, res, url, context) {
  const pathname = url.pathname;

  try {
    if (await handleButtonsRoutes(req, res, pathname, context)) return true;
    if (await handleSystemRoutes(req, res, pathname, context)) return true;
    if (await handleAgentsRoutes(req, res, pathname, context)) return true;
    if (await handleDebugRoutes(req, res, pathname)) return true;

    sendJson(res, 404, { error: 'Endpoint no encontrado.' });
    return true;
  } catch (error) {
    const status = error.statusCode || 500;
    console.error(`[API Error] ${req.method} ${pathname}:`, error.message);
    sendJson(res, status, { error: error.message || 'Error interno del servidor.' });
    return true;
  }
}
