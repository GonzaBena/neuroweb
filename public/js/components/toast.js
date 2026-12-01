/**
 * Notificaciones toast breves con entrada y salida animada sin popeo.
 */

import { removeAnimatedElement } from '../core/transitions.js';

export class ToastManager {
  constructor(regionEl) {
    this.region = regionEl;
  }

  /**
   * @param {string} message
   * @param {number} [durationMs]
   * @param {{ action?: { label: string, onClick: () => void } }} [options]
   *   `action` agrega un botón (p. ej. "Deshacer") que cierra el aviso al tocarlo.
   */
  show(message, durationMs = 2200, { action } = {}) {
    if (!this.region || !message) return;
    const item = document.createElement('div');
    item.className = 'toast-item';

    const text = document.createElement('span');
    text.textContent = message;
    item.appendChild(text);

    let closed = false;
    const dismiss = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      removeAnimatedElement(item);
    };

    if (action) {
      item.classList.add('toast-item--action');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        dismiss();
        action.onClick();
      }, { once: true });
      item.appendChild(btn);
    }

    this.region.appendChild(item);
    this.#raiseAboveDialogs();

    const timer = setTimeout(dismiss, durationMs);
  }

  /**
   * Los <dialog> modales viven en el top layer y tapan cualquier z-index.
   * La región es un popover: al (re)abrirla queda encima del último modal abierto.
   */
  #raiseAboveDialogs() {
    const region = this.region;
    if (typeof region.showPopover !== 'function') return;
    try {
      if (region.matches(':popover-open')) {
        if (!document.querySelector('dialog:modal')) return;
        region.hidePopover();
      }
      region.showPopover();
    } catch {
      // Navegador sin soporte de popover: se queda con el z-index normal
    }
  }
}
