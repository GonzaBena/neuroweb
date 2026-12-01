/**
 * Hoja para responder desde el iPad un pedido de permiso de un agente.
 * Se cierra sola si el pedido se resolvió por otro lado (terminal, otro iPad, timeout).
 */

import { describeToolInput } from '../core/agent-format.js';

export class PermissionSheet {
  constructor({ dialog, api, store, toast }) {
    this.dialog = dialog;
    this.api = api;
    this.store = store;
    this.toast = toast;
    this.agentId = null;
    this.requestId = null;
    this.busy = false;
  }

  init() {
    this.projectEl = this.dialog.querySelector('[data-permission-project]');
    this.toolEl = this.dialog.querySelector('[data-permission-tool]');
    this.detailEl = this.dialog.querySelector('[data-permission-detail]');

    this.dialog.querySelector('[data-permission-allow]').addEventListener('click', () => this.#decide('allow'));
    this.dialog.querySelector('[data-permission-deny]').addEventListener('click', () => this.#decide('deny'));
    this.dialog.querySelectorAll('[data-permission-close]').forEach((btn) =>
      btn.addEventListener('click', () => this.dialog.close())
    );
    this.dialog.addEventListener('close', () => {
      this.agentId = null;
      this.requestId = null;
    });

    this.store.addEventListener('agents-change', () => {
      if (!this.dialog.open || !this.agentId || this.busy) return;
      const agent = this.store.agents.find((a) => a.id === this.agentId);
      const pending = agent?.pending;
      if (pending?.kind !== 'permission') this.dialog.close();
      // Llegó otro pedido de la misma sesión: mostrar el nuevo, nunca aprobarlo a ciegas
      else if (pending.requestId !== this.requestId) this.show(agent);
    });
    return this;
  }

  show(agent) {
    this.agentId = agent.id;
    this.requestId = agent.pending?.requestId ?? null;
    this.projectEl.textContent = agent.project;
    this.toolEl.textContent = agent.pending?.tool || 'Herramienta';
    const detail = describeToolInput(agent.pending?.tool, agent.pending?.input);
    this.detailEl.textContent = detail;
    this.detailEl.hidden = !detail;
    if (!this.dialog.open) this.dialog.showModal();
  }

  async #decide(behavior) {
    if (!this.agentId || this.busy) return;
    this.busy = true;
    try {
      await this.api.decideAgent(this.agentId, behavior, this.requestId);
      this.toast?.show(behavior === 'allow' ? 'Permitido' : 'Denegado');
    } catch {
      this.toast?.show('Ya se respondió');
    } finally {
      this.busy = false;
      this.dialog.close();
    }
  }
}
