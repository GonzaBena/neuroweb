/**
 * Punto de entrada del servicio Neuroweb.
 * Combina servidor HTTP (archivos estáticos, vendor Three.js, uploads y API REST)
 * con WebSocket en tiempo real para sincronizar estado entre la PC y dispositivos móviles.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer } from 'ws';

import {
  getLocalLanIp,
  PUBLIC_DIR,
  SERVER_HOST,
  SERVER_PORT,
  THREE_BUILD_DIR,
  UPLOADS_DIR
} from './config.mjs';
import { ConfigStore } from './services/config-store.mjs';
import { SystemControlService } from './services/system-control.mjs';
import { AppDiscoveryService } from './services/app-discovery.mjs';
import { ActionRunner } from './services/action-runner.mjs';
import { AgentRegistry } from './services/agent-registry.mjs';
import { focusAgentWindow } from './services/agent-window.mjs';
import { routeApiRequest } from './routes/api-router.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

/**
 * Sirve un archivo estático dentro de `baseDir` evitando saltos de directorio (`..`).
 */
async function serveStaticFile(res, baseDir, relativePath) {
  const cleanRel = decodeURIComponent(relativePath).replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, cleanRel);
  const resolvedBase = path.resolve(baseDir);

  if (resolved !== resolvedBase && !resolved.startsWith(`${resolvedBase}${path.sep}`)) {
    res.writeHead(403);
    res.end('Acceso denegado');
    return;
  }

  try {
    const stat = await fs.stat(resolved);
    const target = stat.isDirectory() ? path.join(resolved, 'index.html') : resolved;
    const data = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': baseDir === THREE_BUILD_DIR ? 'public, max-age=86400' : 'no-cache'
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('No encontrado');
  }
}

/**
 * Inicializa todos los servicios y arranca el servidor HTTP + WebSocket.
 */
export async function startServer(port = SERVER_PORT, host = SERVER_HOST) {
  const configStore = new ConfigStore();
  await configStore.init();

  const systemControl = new SystemControlService();
  const appDiscovery = new AppDiscoveryService();
  const actionRunner = new ActionRunner(systemControl, appDiscovery);

  const clients = new Set();
  /**
   * Quién está mirando de verdad: sockets vivos (responden el latido) cuya pestaña
   * está visible. Un iPad dormido o una pestaña de fondo no retienen permisos.
   */
  const viewerState = new WeakMap(); // ws → { alive, visible }
  const hasViewers = () => [...clients].some((ws) => viewerState.get(ws)?.visible !== false);
  const releaseIfUnwatched = () => {
    if (!hasViewers()) agentRegistry.releaseAll();
  };

  const agentRegistry = new AgentRegistry({
    permissionTimeoutMs: Number(process.env.NEUROWEB_PERMISSION_TIMEOUT_MS) || 120_000
  });

  /** Envía un mensaje JSON a todos los clientes WebSocket conectados */
  function broadcast(message) {
    const raw = JSON.stringify(message);
    for (const ws of clients) {
      if (ws.readyState === 1) {
        ws.send(raw);
      }
    }
  }

  /** Consulta y difunde el estado actual del sistema Linux */
  async function broadcastSystemStatus() {
    const status = await systemControl.getStatus();
    broadcast({ type: 'system-status', payload: status });
    return status;
  }

  const context = {
    configStore,
    systemControl,
    appDiscovery,
    actionRunner,
    broadcast,
    broadcastSystemStatus,
    agentRegistry,
    hasViewers,
    focusAgentWindow
  };

  // Panel de Agentes: cada cambio de sesión se difunde a todos los dispositivos
  agentRegistry.addEventListener('change', () => {
    broadcast({ type: 'agents', payload: agentRegistry.list() });
  });
  const agentPruneTimer = setInterval(() => agentRegistry.prune(), 30_000);
  agentPruneTimer.unref();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (url.pathname.startsWith('/api/')) {
      await routeApiRequest(req, res, url, context);
      return;
    }

    if (url.pathname.startsWith('/uploads/')) {
      await serveStaticFile(res, UPLOADS_DIR, url.pathname.slice('/uploads/'.length));
      return;
    }

    if (url.pathname.startsWith('/vendor/three/')) {
      await serveStaticFile(res, THREE_BUILD_DIR, url.pathname.slice('/vendor/three/'.length));
      return;
    }

    const staticRel = url.pathname === '/' ? 'index.html' : url.pathname;
    await serveStaticFile(res, PUBLIC_DIR, staticRel);
  });

  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws) => {
    clients.add(ws);
    viewerState.set(ws, { alive: true, visible: true });
    // Se registra antes de cualquier await: si el socket se cae mientras se arma el
    // estado inicial, el 'close' no se pierde y el cliente no queda zombi en `clients`
    ws.on('close', () => {
      clients.delete(ws);
      releaseIfUnwatched();
    });
    ws.on('pong', () => {
      viewerState.get(ws).alive = true;
    });
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        if (msg.type === 'visibility') {
          viewerState.get(ws).visible = Boolean(msg.visible);
          releaseIfUnwatched();
        }
      } catch {
        // Ignora tramas malformadas
      }
    });
    // Envía estado inicial apenas se conecta un dispositivo
    ws.send(JSON.stringify({ type: 'state-updated', payload: configStore.getState() }));
    ws.send(JSON.stringify({ type: 'agents', payload: agentRegistry.list() }));
    try {
      const status = await systemControl.getStatus();
      if (ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'system-status', payload: status }));
      }
    } catch {
      // Si algún subsistema falla en el arranque, el polling posterior reintentará
    }

  });

  // Sincronización periódica ligera solo mientras haya clientes conectados
  let lastStatusSnapshot = '';
  const pollTimer = setInterval(async () => {
    if (clients.size === 0) return;
    try {
      const status = await systemControl.getStatus();
      const serialized = JSON.stringify(status);
      if (serialized !== lastStatusSnapshot) {
        lastStatusSnapshot = serialized;
        broadcast({ type: 'system-status', payload: status });
      }
    } catch {
      // Silencioso para evitar ruido si un comando puntual vence por timeout
    }
  }, 2500);
  pollTimer.unref();

  await new Promise((resolve) => {
    server.listen(port, host, resolve);
  });

  const lanIp = getLocalLanIp();
  console.log(`\n🖤 Neuroweb PC Deck activo:`);
  console.log(`   Local: http://localhost:${port}`);
  console.log(`   Red Wi-Fi (LAN): http://${lanIp}:${port}\n`);

  // Latido: descarta sockets que no responden (Wi-Fi caído, iPad dormido sin FIN)
  const heartbeatTimer = setInterval(() => {
    for (const ws of clients) {
      const state = viewerState.get(ws);
      if (!state.alive) {
        ws.terminate();
        continue;
      }
      state.alive = false;
      ws.ping();
    }
  }, Number(process.env.NEUROWEB_WS_HEARTBEAT_MS) || 15_000);
  heartbeatTimer.unref();

  server.on('close', () => {
    clearInterval(agentPruneTimer);
    clearInterval(heartbeatTimer);
  });

  return { server, wss, pollTimer, configStore, agentRegistry };
}

// Solo arranca automáticamente si se ejecuta directamente con `node server/index.mjs`
if (import.meta.url === `file://${process.argv[1]}`) {
  startServer().catch((error) => {
    console.error('Error fatal al iniciar Neuroweb:', error);
    process.exit(1);
  });
}
