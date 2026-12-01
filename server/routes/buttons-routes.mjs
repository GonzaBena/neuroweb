/**
 * Rutas REST para gestionar la configuración del Hero, el tamaño uniforme de la grilla,
 * los botones (CRUD + ejecución) y la subida de imágenes locales.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { MAX_UPLOAD_BYTES, UPLOADS_DIR } from '../config.mjs';
import { readJsonBody, sendJson } from './http-helpers.mjs';

const ALLOWED_IMAGE_EXT = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['image/svg+xml', '.svg']
]);

/**
 * Procesa las rutas bajo `/api/state`, `/api/layout`, `/api/buttons` y `/api/upload`.
 * Devuelve `true` si la ruta fue manejada, o `false` para continuar al siguiente módulo.
 */
export async function handleButtonsRoutes(req, res, pathname, context) {
  const { configStore, actionRunner, broadcast } = context;

  // Estado completo de la botonera y hero activo
  if (req.method === 'GET' && pathname === '/api/state') {
    sendJson(res, 200, configStore.getState());
    return true;
  }

  // Cambio de Hero ('3d' | 'mascot') o tamaño global de la grilla ('1x1', '2x1', '2x2'...)
  if (req.method === 'PATCH' && pathname === '/api/layout') {
    const body = await readJsonBody(req);
    const updated = await configStore.updateLayout(body);
    broadcast({ type: 'state-updated', payload: updated });
    sendJson(res, 200, updated);
    return true;
  }

  // Crear un nuevo botón (habitualmente al tocar una celda vacía)
  if (req.method === 'POST' && pathname === '/api/buttons') {
    const body = await readJsonBody(req);
    const created = await configStore.upsertButton(body);
    const state = configStore.getState();
    broadcast({ type: 'state-updated', payload: state });
    sendJson(res, 201, { button: created, state });
    return true;
  }

  // Deshacer un borrado: restaura una instantánea de botones sin pisar huecos ocupados
  if (req.method === 'POST' && pathname === '/api/buttons/restore') {
    const body = await readJsonBody(req);
    const restored = await configStore.restoreButtons(body?.buttons);
    const state = configStore.getState();
    broadcast({ type: 'state-updated', payload: state });
    sendJson(res, 200, { restored: restored.length, state });
    return true;
  }

  // Subida de imagen en formato Data URL base64 para usar en botones
  if (req.method === 'POST' && pathname === '/api/upload') {
    const body = await readJsonBody(req, MAX_UPLOAD_BYTES * 1.5);
    const dataUrl = String(body?.dataUrl || '');
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);

    if (!match || !ALLOWED_IMAGE_EXT.has(match[1])) {
      sendJson(res, 400, { error: 'Formato de imagen no soportado (usa PNG, JPG, WEBP, GIF o SVG).' });
      return true;
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > MAX_UPLOAD_BYTES) {
      sendJson(res, 413, { error: 'La imagen supera el límite de 5 MB.' });
      return true;
    }

    const ext = ALLOWED_IMAGE_EXT.get(match[1]);
    const fileName = `${crypto.randomUUID()}${ext}`;
    await fs.mkdir(UPLOADS_DIR, { recursive: true });
    await fs.writeFile(path.join(UPLOADS_DIR, fileName), buffer);

    sendJson(res, 201, { url: `/uploads/${fileName}` });
    return true;
  }

  // Operaciones sobre un botón específico (/api/buttons/:id, /execute y /move)
  const buttonMatch = pathname.match(/^\/api\/buttons\/([^/]+)(\/execute|\/move)?$/);
  if (!buttonMatch) return false;

  const buttonId = decodeURIComponent(buttonMatch[1]);
  const subAction = buttonMatch[2] || '';
  const isExecute = subAction === '/execute';

  // Mover a otra carpeta y/o slot (arrastrar y soltar)
  if (subAction === '/move') {
    if (req.method !== 'POST') return false;
    const body = await readJsonBody(req);
    const moved = await configStore.moveButton(buttonId, {
      parentId: typeof body?.parentId === 'string' && body.parentId ? body.parentId : null,
      slot: body?.slot
    });
    if (!moved) {
      sendJson(res, 404, { error: 'Botón no encontrado.' });
      return true;
    }
    const state = configStore.getState();
    broadcast({ type: 'state-updated', payload: state });
    sendJson(res, 200, { button: moved, state });
    return true;
  }

  if (req.method === 'POST' && isExecute) {
    const button = configStore.getButtonById(buttonId);
    if (!button) {
      sendJson(res, 404, { error: 'Botón no encontrado.' });
      return true;
    }
    if (button.action?.type === 'folder') {
      sendJson(res, 400, { error: 'Es una carpeta, no tiene acción que ejecutar.' });
      return true;
    }
    const result = await actionRunner.execute(button.action);
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  if (req.method === 'PATCH' && !isExecute) {
    const body = await readJsonBody(req);
    const updatedBtn = await configStore.upsertButton(body, buttonId);
    if (!updatedBtn) {
      sendJson(res, 404, { error: 'Botón no encontrado.' });
      return true;
    }
    const state = configStore.getState();
    broadcast({ type: 'state-updated', payload: state });
    sendJson(res, 200, { button: updatedBtn, state });
    return true;
  }

  if (req.method === 'DELETE' && !isExecute) {
    const deleted = await configStore.deleteButton(buttonId);
    if (!deleted) {
      sendJson(res, 404, { error: 'Botón no encontrado.' });
      return true;
    }
    const state = configStore.getState();
    broadcast({ type: 'state-updated', payload: state });
    sendJson(res, 200, { ok: true, state });
    return true;
  }

  return false;
}
