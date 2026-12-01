/**
 * Hoja para responder desde el iPad lo que un agente está esperando:
 * - Permiso de una herramienta: Denegar / Permitir.
 * - Pregunta (AskUserQuestion): un botón por opción; Enviar o "Responder en la PC".
 * Se cierra sola si el pedido se resolvió por otro lado, y si llega otro pedido de
 * la misma sesión muestra el nuevo (nunca se responde a ciegas).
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
    this.questions = [];
    /** pregunta → Set de labels elegidos */
    this.selection = new Map();
    this.busy = false;
  }

  init() {
    const $ = (sel) => this.dialog.querySelector(sel);
    this.projectEl = $('[data-permission-project]');
    this.verbEl = $('[data-permission-verb]');
    this.toolEl = $('[data-permission-tool]');
    this.detailEl = $('[data-permission-detail]');
    this.questionList = $('[data-question-list]');
    this.sendBtn = $('[data-question-send]');

    $('[data-permission-allow]').addEventListener('click', () => this.#run((id, req) => this.api.decideAgent(id, 'allow', req), 'Permitido'));
    $('[data-permission-deny]').addEventListener('click', () => this.#run((id, req) => this.api.decideAgent(id, 'deny', req), 'Denegado'));
    this.sendBtn.addEventListener('click', () => this.#run((id, req) => this.api.answerAgent(id, req, this.#answers()), 'Respuesta enviada'));
    $('[data-question-defer]').addEventListener('click', () => this.#run(async (id, req) => {
      await this.api.deferAgent(id, req);
      await this.api.focusAgent(id).catch(() => {});
    }, 'Respondé en la PC'));

    this.questionList.addEventListener('click', (event) => this.#onOptionClick(event));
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
      if (!pending?.requestId) this.dialog.close();
      else if (pending.requestId !== this.requestId) this.show(agent);
    });
    return this;
  }

  show(agent) {
    const pending = agent.pending;
    this.agentId = agent.id;
    this.requestId = pending?.requestId ?? null;
    const mode = pending?.kind === 'question' ? 'question' : 'permission';
    this.dialog.dataset.mode = mode;
    this.projectEl.textContent = agent.project;
    this.verbEl.textContent = mode === 'question' ? 'te pregunta' : 'pide permiso';

    if (mode === 'question') {
      this.#renderQuestions(pending.input?.questions || []);
    } else {
      this.toolEl.textContent = pending?.tool || 'Herramienta';
      const detail = describeToolInput(pending?.tool, pending?.input);
      this.detailEl.textContent = detail;
      this.detailEl.hidden = !detail;
    }
    if (!this.dialog.open) this.dialog.showModal();
  }

  #renderQuestions(questions) {
    this.questions = questions;
    this.selection = new Map(questions.map((q) => [q.question, new Set()]));
    this.questionList.replaceChildren(
      ...questions.map((q, qi) => {
        const block = document.createElement('fieldset');
        block.className = 'question-block';
        const legend = document.createElement('legend');
        legend.className = 'question-header';
        legend.textContent = q.header || `Pregunta ${qi + 1}`;
        const text = document.createElement('p');
        text.className = 'question-text';
        text.textContent = q.question;
        const options = document.createElement('div');
        options.className = 'question-options';
        if (q.multiSelect) options.dataset.multi = '';
        for (const opt of q.options || []) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'question-option';
          btn.dataset.question = String(qi);
          btn.dataset.label = opt.label;
          btn.setAttribute('aria-pressed', 'false');
          const label = document.createElement('span');
          label.className = 'question-option-label';
          label.textContent = opt.label;
          btn.append(label);
          if (opt.description) {
            const desc = document.createElement('span');
            desc.className = 'question-option-desc';
            desc.textContent = opt.description;
            btn.append(desc);
          }
          options.append(btn);
        }
        block.append(legend, text, options);
        if (q.multiSelect) {
          const hint = document.createElement('p');
          hint.className = 'question-hint';
          hint.textContent = 'Podés elegir varias';
          block.append(hint);
        }
        return block;
      })
    );
    this.#syncSend();
  }

  #onOptionClick(event) {
    const btn = event.target.closest('.question-option');
    if (!btn) return;
    const q = this.questions[Number(btn.dataset.question)];
    const picked = this.selection.get(q.question);
    const label = btn.dataset.label;

    if (q.multiSelect) {
      if (picked.has(label)) picked.delete(label);
      else picked.add(label);
    } else {
      picked.clear();
      picked.add(label);
    }
    for (const other of btn.parentElement.children) {
      other.setAttribute('aria-pressed', String(picked.has(other.dataset.label)));
    }
    this.#syncSend();
  }

  #syncSend() {
    const complete = this.questions.length > 0 &&
      this.questions.every((q) => this.selection.get(q.question)?.size > 0);
    this.sendBtn.disabled = !complete;
  }

  #answers() {
    const out = {};
    for (const q of this.questions) {
      const picked = [...this.selection.get(q.question)];
      out[q.question] = q.multiSelect ? picked : picked[0];
    }
    return out;
  }

  async #run(action, okMessage) {
    if (!this.agentId || this.busy) return;
    this.busy = true;
    try {
      await action(this.agentId, this.requestId);
      this.toast?.show(okMessage);
    } catch {
      this.toast?.show('Ya se respondió');
    } finally {
      this.busy = false;
      this.dialog.close();
    }
  }
}
