/**
 * Rutas REST para el Panel de Control estilo iOS, catálogo de apps y código QR de conexión.
 */

import QRCode from 'qrcode';
import { getLocalLanIp, SERVER_PORT } from '../config.mjs';
import { readJsonBody, sendJson } from './http-helpers.mjs';

/**
 * Procesa las rutas bajo `/api/system/*`, `/api/apps` y `/api/connect-qr`.
 */
export async function handleSystemRoutes(req, res, pathname, context) {
  const { systemControl, appDiscovery, broadcastSystemStatus } = context;

  // Catálogo de aplicaciones instaladas (.desktop)
  if (req.method === 'GET' && pathname === '/api/apps') {
    const apps = await appDiscovery.listApps();
    sendJson(res, 200, { apps });
    return true;
  }

  // Estado completo para el Control Center
  if (req.method === 'GET' && pathname === '/api/system/status') {
    const status = await systemControl.getStatus();
    sendJson(res, 200, status);
    return true;
  }

  // Proxy seguro para la carátula local de MPRIS
  if (req.method === 'GET' && pathname === '/api/system/media-art') {
    const buffer = await systemControl.readCurrentMediaArt();
    if (!buffer) {
      res.writeHead(404);
      res.end();
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'no-store'
    });
    res.end(buffer);
    return true;
  }

  // Ejecución de controles del panel iOS (volumen, brillo, wifi, bluetooth, media, etc.)
  if (req.method === 'POST' && pathname === '/api/system/action') {
    const body = await readJsonBody(req);
    const result = await systemControl.performAction(body?.action, body?.value);
    const status = await broadcastSystemStatus();
    sendJson(res, 200, { ok: true, ...result, status });
    return true;
  }

  // Datos y código QR SVG para abrir la botonera desde el celular en la misma red Wi-Fi
  if (req.method === 'GET' && pathname === '/api/connect-qr') {
    const ip = getLocalLanIp();
    const lanUrl = `http://${ip}:${SERVER_PORT}`;
    const localUrl = `http://localhost:${SERVER_PORT}`;
    const svg = await QRCode.toString(lanUrl, {
      type: 'svg',
      margin: 1,
      width: 240,
      color: {
        dark: '#ffffff',
        light: '#000000'
      }
    });
    sendJson(res, 200, { ip, port: SERVER_PORT, lanUrl, localUrl, svg });
    return true;
  }

  return false;
}
