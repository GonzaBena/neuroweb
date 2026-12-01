/**
 * Registro en memoria de las sesiones de Claude Code que reportan los hooks.
 * Traduce eventos de hook a un estado por sesión y guarda los pedidos de permiso
 * pendientes (long-poll) hasta que el iPad decide, vence el plazo o se cancelan.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

/** Notificaciones que significan "el agente está esperando que hagas algo". */
const NEEDS_NOTIFICATIONS = new Set(['permission_prompt', 'agent_needs_input', 'elicitation_dialog']);

function defaultIsAlive(pid) {
  if (!pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export class AgentRegistry extends EventTarget {
  #sessions = new Map();
  /** session_id → { requestId, pending, resolve } del permiso que espera decisión */
  #waiting = new Map();

  constructor({ permissionTimeoutMs = 120_000, isAlive = defaultIsAlive, now = Date.now } = {}) {
    super();
    this.permissionTimeoutMs = permissionTimeoutMs;
    this.isAlive = isAlive;
    this.now = now;
  }

  /** Aplica un evento de hook y notifica el cambio. */
  ingest(event) {
    const id = event?.session_id;
    if (!id) return;

    // Solo cierran el permiso pendiente los eventos que prueban que ese pedido
    // terminó. La actividad de subagentes en paralelo o una Notification no.
    const waiting = this.#waiting.get(id);
    if (waiting && this.#finishes(waiting.pending, event)) this.#settle(id, null, { emit: false });

    if (event.hook_event_name === 'SessionEnd') {
      this.#sessions.delete(id);
      this.#emit();
      return;
    }

    const agent = this.#touch(event);
    switch (event.hook_event_name) {
      case 'SessionStart':
        agent.status = 'idle';
        break;
      case 'UserPromptSubmit':
        agent.status = 'thinking';
        agent.pending = null;
        break;
      case 'PreToolUse':
        agent.lastTool = event.tool_name || agent.lastTool;
        if (event.tool_name === 'AskUserQuestion') {
          agent.status = 'needs';
          agent.pending = { kind: 'question', tool: event.tool_name, input: event.tool_input ?? null };
        } else {
          agent.status = 'working';
          agent.pending = null;
        }
        break;
      case 'PostToolUse':
        agent.status = 'working';
        agent.pending = null;
        break;
      case 'Notification':
        if (NEEDS_NOTIFICATIONS.has(event.notification_type)) agent.status = 'needs';
        break;
      case 'Stop':
        agent.status = 'done';
        agent.pending = null;
        break;
      default:
        break;
    }

    // Un permiso sigue esperando: la tarjeta queda roja con ese pedido
    const still = this.#waiting.get(id);
    if (still) {
      agent.status = 'needs';
      agent.pending = still.pending;
    }
    this.#emit();
  }

  /** ¿Este evento demuestra que el pedido de permiso `pending` ya terminó? */
  #finishes(pending, event) {
    switch (event.hook_event_name) {
      case 'UserPromptSubmit':
      case 'Stop':
      case 'SessionEnd':
        return true;
      case 'PostToolUse':
        return event.tool_name === pending.tool && isDeepStrictEqual(event.tool_input ?? null, pending.input);
      default:
        return false;
    }
  }

  /**
   * Registra un pedido de permiso y espera la decisión.
   * Resuelve 'allow' | 'deny', o null si nadie mira, vence el plazo o se aborta.
   */
  requestPermission(event, { signal, hasViewers = true } = {}) {
    const id = event?.session_id;
    if (!id) return Promise.resolve(null);

    if (this.#waiting.has(id)) this.#settle(id, null, { emit: false });
    const agent = this.#touch(event);
    agent.lastTool = event.tool_name || agent.lastTool;

    if (!hasViewers || signal?.aborted) {
      // Nadie mira: el pedido pasa al diálogo de la terminal, que igual te espera
      agent.status = 'needs';
      agent.pending = null;
      this.#emit();
      return Promise.resolve(null);
    }

    const requestId = randomUUID();
    const pending = { kind: 'permission', tool: event.tool_name ?? null, input: event.tool_input ?? null, requestId };
    agent.status = 'needs';
    agent.pending = pending;

    const promise = new Promise((resolve) => {
      const timer = setTimeout(() => this.#settle(id, null), this.permissionTimeoutMs);
      const onAbort = () => this.#settle(id, null);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#waiting.set(id, {
        requestId,
        pending,
        resolve: (value) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve(value);
        }
      });
    });
    this.#emit();
    return promise;
  }

  /**
   * Responde el permiso pendiente de `id`. false si no hay ninguno o si `requestId`
   * no es el del pedido actual (la hoja mostraba otro pedido).
   */
  decide(id, behavior, requestId) {
    if (this.#waiting.get(id)?.requestId !== requestId) return false;
    this.#settle(id, behavior);
    return true;
  }

  /** Libera todos los permisos pendientes hacia la terminal (ya no queda nadie mirando). */
  releaseAll() {
    if (this.#waiting.size === 0) return;
    for (const id of [...this.#waiting.keys()]) this.#settle(id, null, { emit: false });
    this.#emit();
  }

  /** Borra las sesiones cuyo proceso ya no existe. */
  prune() {
    let changed = false;
    for (const [id, agent] of this.#sessions) {
      if (!this.isAlive(agent.pid)) {
        if (this.#waiting.has(id)) this.#settle(id, null, { emit: false });
        this.#sessions.delete(id);
        changed = true;
      }
    }
    if (changed) this.#emit();
  }

  /** Vista pública, la sesión con actividad más reciente primero. */
  list() {
    return [...this.#sessions.values()]
      .map((agent) => ({ ...agent }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  #touch(event) {
    let agent = this.#sessions.get(event.session_id);
    if (!agent) {
      agent = {
        id: event.session_id,
        project: event.cwd ? path.basename(event.cwd) : 'sin proyecto',
        cwd: event.cwd ?? null,
        pid: event.pid ?? null,
        status: 'idle',
        lastTool: null,
        pending: null,
        updatedAt: 0
      };
      this.#sessions.set(event.session_id, agent);
    }
    if (event.cwd) {
      agent.cwd = event.cwd;
      agent.project = path.basename(event.cwd);
    }
    if (event.pid) agent.pid = event.pid;
    agent.updatedAt = this.now();
    return agent;
  }

  #settle(id, value, { emit = true } = {}) {
    const waiting = this.#waiting.get(id);
    if (!waiting) return;
    this.#waiting.delete(id);
    const agent = this.#sessions.get(id);
    if (agent) {
      agent.pending = null;
      // Con decisión, el agente sigue trabajando; sin ella, el pedido pasó a la
      // terminal y el agente te sigue esperando ahí
      agent.status = value ? 'working' : 'needs';
      agent.updatedAt = this.now();
    }
    waiting.resolve(value);
    if (emit) this.#emit();
  }

  #emit() {
    this.dispatchEvent(new Event('change'));
  }
}
