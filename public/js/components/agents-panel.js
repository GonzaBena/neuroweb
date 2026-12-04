/**
 * Panel de Agentes: grilla de tarjetas, una por sesión de Claude Code.
 * - Con un permiso pendiente, tocar la tarjeta abre la hoja de permiso (onPermission).
 * - Si no, pone al frente en la PC la terminal del agente.
 */

import { formatAgo, projectHue, shortToolName, statusLabel, summarize } from '../core/agent-format.js';
import { renderAgentSprite } from './agent-sprite.js';

const AGO_REFRESH_MS = 30_000;

export class AgentsPanel {
  constructor({ store, api, container, summaryEl, drawerEl, onPermission, toast }) {
    this.store = store;
    this.api = api;
    this.container = container;
    this.summaryEl = summaryEl;
    this.drawerEl = drawerEl;
    this.onPermission = onPermission;
    this.toast = toast;
    /** id → { card, hue } para actualizar sin reiniciar animaciones */
    this.cards = new Map();
    this.agoTimer = 0;
  }

  init() {
    this.grid = document.createElement('div');
    this.grid.className = 'agents-grid';
    this.empty = document.createElement('p');
    this.empty.className = 'agents-empty';
    this.empty.textContent = 'Ningún agente activo. Abrí Claude Code en una terminal.';
    this.container.append(this.grid, this.empty);

    this.store.addEventListener('agents-change', () => this.render());
    this.grid.addEventListener('click', (event) => this.#onCardClick(event));

    // "Hace cuánto" solo se refresca mientras el panel está a la vista
    new MutationObserver(() => this.#syncAgoTimer())
      .observe(this.drawerEl, { attributes: true, attributeFilter: ['open'] });

    this.render();
  }

  render() {
    const agents = this.store.agents;
    const { active, total } = summarize(agents);
    this.summaryEl.textContent = total ? `${active} trabajando · ${total} en total` : '';
    this.empty.hidden = total > 0;

    // Aviso suave fuera del panel: los botones de salida respiran en lima (agents.css)
    document.body.toggleAttribute('data-agents-attention', agents.some((a) => a.status === 'needs'));

    const seen = new Set();
    for (const [index, agent] of agents.entries()) {
      seen.add(agent.id);
      let entry = this.cards.get(agent.id);
      const hue = projectHue(agent.project);
      if (!entry || entry.hue !== hue) {
        entry?.card.remove();
        entry = { card: this.#createCard(agent.id, hue), hue };
        this.cards.set(agent.id, entry);
      }
      this.#updateCard(entry.card, agent);
      // Solo se mueve si cambió el orden: reinsertar la tarjeta que está bajo el dedo
      // le corta el gesto al navegador y reinicia sus animaciones
      const current = this.grid.children[index] ?? null;
      if (current !== entry.card) this.grid.insertBefore(entry.card, current);
    }
    for (const [id, entry] of this.cards) {
      if (!seen.has(id)) {
        entry.card.remove();
        this.cards.delete(id);
      }
    }
  }

  #createCard(id, hue) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'agent-card';
    card.dataset.agentId = id;
    card.style.setProperty('--agent-hue', String(hue));
    card.innerHTML = `
      <span class="agent-led" aria-hidden="true"></span>
      <span class="agent-sprite-wrap"></span>
      <span class="agent-name"></span>
      <span class="agent-meta">
        <span class="agent-status"></span>
        <span class="agent-ago"></span>
      </span>
      <span class="agent-tool"></span>`;
    card.querySelector('.agent-sprite-wrap').append(renderAgentSprite(hue));
    return card;
  }

  #updateCard(card, agent) {
    card.dataset.status = agent.status;
    card.dataset.updatedAt = String(agent.updatedAt);
    card.querySelector('.agent-name').textContent = agent.project;

    // Estado y "hace cuánto" arriba; la herramienta en su propia línea, cortada con "…"
    const tool = agent.status === 'working' ? shortToolName(agent.lastTool) : '';
    card.querySelector('.agent-status').textContent = statusLabel(agent.status);
    card.querySelector('.agent-tool').textContent = tool;
    const label = tool ? `${statusLabel(agent.status)} · ${tool}` : statusLabel(agent.status);
    card.querySelector('.agent-ago').textContent = formatAgo(Date.now() - agent.updatedAt);

    const action = agent.pending?.requestId
      ? (agent.pending.kind === 'question' ? 'responder la pregunta' : 'responder el permiso')
      : 'abrir su terminal en la PC';
    card.setAttribute('aria-label', `${agent.project}, ${label}. Tocá para ${action}.`);
  }

  #refreshAgo() {
    for (const { card } of this.cards.values()) {
      const updatedAt = Number(card.dataset.updatedAt);
      card.querySelector('.agent-ago').textContent = formatAgo(Date.now() - updatedAt);
    }
  }

  #syncAgoTimer() {
    clearInterval(this.agoTimer);
    if (!this.drawerEl.open) return;
    this.#refreshAgo();
    this.agoTimer = setInterval(() => this.#refreshAgo(), AGO_REFRESH_MS);
  }

  async #onCardClick(event) {
    const card = event.target.closest('.agent-card');
    if (!card) return;
    const agent = this.store.agents.find((a) => a.id === card.dataset.agentId);
    if (!agent) return;

    // Permiso o pregunta respondible (tiene requestId): se contesta desde el iPad
    if (agent.pending?.requestId) {
      this.onPermission?.(agent);
      return;
    }
    try {
      await this.api.focusAgent(agent.id);
      this.toast?.show(`${agent.project} al frente en la PC`);
    } catch {
      this.toast?.show('No encontré la ventana de ese agente');
    }
  }
}
