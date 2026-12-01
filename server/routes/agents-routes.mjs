/**
 * Rutas REST del panel de Agentes.
 * - `/api/agents/events` y `/api/agents/permission` las usa el hook de Claude Code
 *   desde la propia PC: solo se aceptan por loopback.
 * - El resto las usa el iPad para listar, decidir permisos y enfocar terminales.
 */

import { readJsonBody, sendJson } from './http-helpers.mjs';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopback(address) {
  return LOOPBACK.has(address);
}

/**
 * Procesa las rutas bajo `/api/agents*`. Devuelve true si atendió la petición.
 */
export async function handleAgentsRoutes(req, res, pathname, context) {
  if (!pathname.startsWith('/api/agents')) return false;
  const { agentRegistry, hasViewers, focusAgentWindow } = context;

  if (req.method === 'GET' && pathname === '/api/agents') {
    sendJson(res, 200, { agents: agentRegistry.list() });
    return true;
  }

  if (req.method === 'POST' && (pathname === '/api/agents/events' || pathname === '/api/agents/permission')) {
    if (!isLoopback(req.socket.remoteAddress)) {
      sendJson(res, 403, { error: 'Solo local' });
      return true;
    }
    const event = await readJsonBody(req);

    if (pathname === '/api/agents/events') {
      agentRegistry.ingest(event);
      res.writeHead(204);
      res.end();
      return true;
    }

    // Long-poll: si el hook se corta (Ctrl+C, Claude terminó) cancelamos el pendiente
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });
    const decision = await agentRegistry.requestPermission(event, {
      signal: abort.signal,
      hasViewers: hasViewers()
    });
    if (!abort.signal.aborted) sendJson(res, 200, decision ?? { behavior: null });
    return true;
  }

  const match = pathname.match(/^\/api\/agents\/([^/]+)\/(decision|focus)$/);
  if (req.method === 'POST' && match) {
    const id = decodeURIComponent(match[1]);

    if (match[2] === 'decision') {
      const { behavior, requestId, answers } = await readJsonBody(req);
      const stale = () => sendJson(res, 409, { error: 'Ese pedido ya se respondió.' });

      if (behavior === 'answer') {
        const result = agentRegistry.answer(id, requestId, answers);
        if (result === 'invalid') sendJson(res, 400, { error: 'Falta responder alguna pregunta o la opción no existe.' });
        else if (result === 'stale') stale();
        else sendJson(res, 200, { ok: true });
        return true;
      }
      if (behavior === 'defer') {
        if (agentRegistry.defer(id, requestId)) sendJson(res, 200, { ok: true });
        else stale();
        return true;
      }
      if (behavior !== 'allow' && behavior !== 'deny') {
        sendJson(res, 400, { error: 'La decisión debe ser allow, deny, answer o defer.' });
        return true;
      }
      if (!agentRegistry.decide(id, behavior, requestId)) {
        stale();
        return true;
      }
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (!focusAgentWindow) {
      sendJson(res, 501, { error: 'Enfocar ventanas no está disponible.' });
      return true;
    }
    const agent = agentRegistry.list().find((a) => a.id === id);
    if (!agent || !(await focusAgentWindow(agent.pid))) {
      sendJson(res, 404, { error: 'No encontré la ventana de ese agente.' });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}
