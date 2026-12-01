/**
 * Arrastrar y soltar pads de la botonera con Pointer Events (mouse y táctil).
 * - Táctil: se activa con una pulsación larga sobre un pad asignado sin desplazar el dedo.
 * - Mouse: se activa al mover el puntero con el botón pulsado (o con la misma pulsación larga).
 * - Un "fantasma" sigue al puntero; el pad de origen queda atenuado.
 * - Los destinos válidos (pads, huecos vacíos y migas de pan) se resaltan al pasar por encima.
 * - Mientras se arrastra se bloquea el scroll nativo y se hace auto-scroll cerca de los bordes.
 */

const LONG_PRESS_MS = 350;
const MOVE_TOLERANCE_PX = 8;
const EDGE_SCROLL_PX = 56;
const EDGE_SCROLL_SPEED = 12;
const PAGER_DWELL_MS = 550;
const PAGER_SLOP_PX = 16;

export class DeckDrag {
  /**
   * @param {object} opts
   * @param {HTMLElement} opts.gridEl          Contenedor de los tiles (`.deck-tile`).
   * @param {HTMLElement} [opts.breadcrumbEl]  Migas de pan (`[data-crumb]`), también destinos.
   * @param {HTMLElement} [opts.scrollEl]      Contenedor con scroll para el auto-scroll.
   * @param {HTMLElement} [opts.trashEl]       Tacho de basura: soltar encima elimina el pad.
   * @param {HTMLElement} [opts.pagerEl]       Rueda de páginas: quedarse encima pasa de página.
   * @param {(direction: number) => void} [opts.onPagerDwell]
   * @param {(el: Element) => object|null} opts.resolveTarget  Traduce un elemento a un destino.
   * @param {(source: object, target: object) => boolean} opts.canDrop
   * @param {(source: object, target: object) => void} opts.onDrop
   */
  constructor({ gridEl, breadcrumbEl, scrollEl, trashEl, pagerEl, onPagerDwell, resolveTarget, canDrop, onDrop }) {
    this.pagerEl = pagerEl;
    this.onPagerDwell = onPagerDwell;
    this.gridEl = gridEl;
    this.trashEl = trashEl;
    this.breadcrumbEl = breadcrumbEl;
    this.scrollEl = scrollEl;
    this.resolveTarget = resolveTarget;
    this.canDrop = canDrop;
    this.onDrop = onDrop;

    this.press = null;
    this.drag = null;

    this.handleMove = this.handleMove.bind(this);
    this.handleUp = this.handleUp.bind(this);
    this.handleCancel = this.handleCancel.bind(this);
    this.handleKey = this.handleKey.bind(this);
    this.blockTouchScroll = this.blockTouchScroll.bind(this);
    this.autoScrollTick = this.autoScrollTick.bind(this);
  }

  init() {
    this.gridEl.addEventListener('pointerdown', (event) => this.handleDown(event));

    // Evita el menú contextual / callout nativo durante la pulsación larga
    this.gridEl.addEventListener('contextmenu', (event) => {
      if (this.press || this.drag) event.preventDefault();
    });

    // El drag nativo (p. ej. de las imágenes de fondo) dispara pointercancel y aborta el arrastre
    this.gridEl.addEventListener('dragstart', (event) => event.preventDefault());

    // El scroll táctil solo se puede cancelar desde touchmove no pasivo
    document.addEventListener('touchmove', this.blockTouchScroll, { passive: false });
  }

  get isDragging() {
    return Boolean(this.drag);
  }

  /** Id del pad que se está arrastrando (para re-atenuarlo si se re-renderiza la grilla) */
  get dragSourceId() {
    return this.drag?.source?.id ?? null;
  }

  handleDown(event) {
    if (event.button !== 0 || this.drag) return;
    if (event.target.closest('.deck-edit-btn')) return;

    const tile = event.target.closest('.deck-tile');
    if (!tile || !this.gridEl.contains(tile)) return;

    const source = this.resolveTarget(tile);
    if (!source || source.kind === 'empty') return;

    this.press = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      tile,
      source,
      timer: setTimeout(() => this.startDrag(), LONG_PRESS_MS)
    };

    window.addEventListener('pointermove', this.handleMove);
    window.addEventListener('pointerup', this.handleUp);
    window.addEventListener('pointercancel', this.handleCancel);
  }

  startDrag() {
    const press = this.press;
    if (!press) return;

    const rect = press.tile.getBoundingClientRect();
    const ghost = press.tile.cloneNode(true);
    ghost.classList.add('deck-drag-ghost');
    ghost.removeAttribute('id');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    // Que el fantasma se achique hacia el punto donde está el dedo, no hacia su centro
    ghost.style.transformOrigin = `${press.startX - rect.left}px ${press.startY - rect.top}px`;
    ghost.setAttribute('aria-hidden', 'true');
    document.body.appendChild(ghost);

    press.tile.classList.add('is-drag-source');
    document.documentElement.classList.add('is-deck-dragging');
    this.breadcrumbEl?.classList.add('is-drop-zone');

    this.drag = {
      ...press,
      ghost,
      offsetX: press.startX - rect.left,
      offsetY: press.startY - rect.top,
      lastX: press.startX,
      lastY: press.startY,
      target: null,
      targetEl: null,
      raf: requestAnimationFrame(this.autoScrollTick)
    };
    this.press = null;

    navigator.vibrate?.(15);
    window.addEventListener('keydown', this.handleKey);
  }

  handleMove(event) {
    if (this.press && event.pointerId === this.press.pointerId) {
      const dx = event.clientX - this.press.startX;
      const dy = event.clientY - this.press.startY;
      if (Math.hypot(dx, dy) <= MOVE_TOLERANCE_PX) return;

      if (event.pointerType !== 'mouse') {
        // Táctil: el usuario está haciendo scroll o un gesto, no es un arrastre
        this.cleanup();
        return;
      }

      // Mouse: no hay scroll que proteger, el arrastre empieza al moverse
      clearTimeout(this.press.timer);
      this.startDrag();
    }

    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    event.preventDefault();

    this.drag.lastX = event.clientX;
    this.drag.lastY = event.clientY;
    this.drag.ghost.style.translate = `${event.clientX - this.drag.startX}px ${event.clientY - this.drag.startY}px`;
    this.updateTarget(event.clientX, event.clientY);
  }

  updateTarget(x, y) {
    const hit = document.elementFromPoint(x, y);
    const candidateEl =
      this.trashEl && hit && this.trashEl.contains(hit) ? this.trashEl :
      hit?.closest?.('.deck-tile') && this.gridEl.contains(hit) ? hit.closest('.deck-tile') :
      hit?.closest?.('[data-crumb]') && this.breadcrumbEl?.contains(hit) ? hit.closest('[data-crumb]') :
      null;

    let target = candidateEl ? this.resolveTarget(candidateEl) : null;
    if (target && !this.canDrop(this.drag.source, target)) {
      target = null;
    }
    const targetEl = target ? candidateEl : null;

    if (targetEl !== this.drag.targetEl) {
      this.drag.targetEl?.classList.remove('is-drop-target');
      targetEl?.classList.add('is-drop-target');
    }
    // Sobre el tacho el fantasma se encoge para dejar ver el tacho en rojo
    this.drag.ghost.classList.toggle('is-over-trash', Boolean(targetEl) && targetEl === this.trashEl);
    this.drag.target = target;
    this.drag.targetEl = targetEl;
  }

  handleUp(event) {
    if (this.press && event.pointerId === this.press.pointerId) {
      this.cleanup();
      return;
    }
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;

    const { source, target } = this.drag;
    this.suppressNextClick();

    if (target?.kind === 'trash') {
      this.dropIntoTrash(source, target);
      return;
    }

    this.cleanup();
    if (target) {
      this.onDrop(source, target);
    }
  }

  handleCancel() {
    if (this.drag) this.suppressNextClick();
    this.cleanup();
  }

  handleKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.handleCancel();
    }
  }

  blockTouchScroll(event) {
    if (this.drag && event.cancelable) {
      event.preventDefault();
    }
  }

  /**
   * El pad "entra" al tacho: el fantasma viaja hasta su centro mientras se achica,
   * gira y se desvanece; el tacho hace un trago y recién después se retira.
   */
  dropIntoTrash(source, target) {
    const { ghost, tile, startX, startY } = this.drag;
    // El fantasma sobrevive a cleanup() para terminar su animación
    this.drag.ghost = null;
    tile.classList.add('is-trashing');
    this.trashEl.classList.add('is-swallowing');
    this.cleanup();

    const done = () => ghost.remove();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !ghost.animate) {
      done();
    } else {
      const trashRect = this.trashEl.getBoundingClientRect();
      const toX = trashRect.left + trashRect.width / 2 - startX;
      const toY = trashRect.top + trashRect.height / 2 - startY;
      const from = getComputedStyle(ghost);
      ghost.animate(
        [
          { translate: from.translate, scale: from.scale, rotate: from.rotate, opacity: from.opacity },
          { translate: `${toX}px ${toY}px`, scale: '0.12', rotate: '28deg', opacity: 0.85, offset: 0.7 },
          { translate: `${toX}px ${toY + 6}px`, scale: '0', rotate: '40deg', opacity: 0 }
        ],
        { duration: 380, easing: 'cubic-bezier(0.55, 0, 0.75, 0.4)', fill: 'forwards' }
      ).finished.then(done, done);
    }

    setTimeout(() => this.trashEl.classList.remove('is-swallowing'), reduced ? 0 : 760);

    // Si el borrado falla, el pad vuelve a verse en su lugar
    Promise.resolve(this.onDrop(source, target)).finally(() => {
      tile.classList.remove('is-trashing');
    });
  }

  /** Desplaza la grilla cuando el puntero se acerca al borde superior o inferior */
  autoScrollTick() {
    if (!this.drag) return;
    this.pagerDwellTick();
    const scroller = this.scrollEl;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      const y = this.drag.lastY;
      let delta = 0;
      // Sobre el tacho (abajo a la derecha) no desplazamos la grilla
      if (this.drag.targetEl === this.trashEl) delta = 0;
      else if (y < rect.top + EDGE_SCROLL_PX) delta = -EDGE_SCROLL_SPEED;
      else if (y > rect.bottom - EDGE_SCROLL_PX) delta = EDGE_SCROLL_SPEED;
      if (delta) {
        scroller.scrollTop += delta;
        this.updateTarget(this.drag.lastX, this.drag.lastY);
      }
    }
    this.drag.raf = requestAnimationFrame(this.autoScrollTick);
  }

  /**
   * Con el pad quieto sobre la rueda de páginas: tras PAGER_DWELL_MS pasa a la página
   * anterior (mitad de arriba) o siguiente (mitad de abajo), y repite si sigue ahí.
   */
  pagerDwellTick() {
    const pager = this.pagerEl;
    if (!pager || !this.onPagerDwell || !pager.classList.contains('is-visible')) return;
    const rect = pager.getBoundingClientRect();
    const { lastX: x, lastY: y } = this.drag;
    const inside = x >= rect.left - PAGER_SLOP_PX && x <= rect.right + PAGER_SLOP_PX &&
      y >= rect.top && y <= rect.bottom;
    const direction = y < rect.top + rect.height / 2 ? -1 : 1;

    pager.classList.toggle('is-drag-hover', inside);
    pager.dataset.dragDirection = inside ? (direction < 0 ? 'up' : 'down') : '';
    if (!inside) {
      this.drag.pagerDwell = null;
      return;
    }
    const now = performance.now();
    const dwell = this.drag.pagerDwell;
    if (!dwell || dwell.direction !== direction) {
      this.drag.pagerDwell = { direction, since: now };
    } else if (now - dwell.since >= PAGER_DWELL_MS) {
      this.onPagerDwell(direction);
      dwell.since = now; // sigue pasando páginas mientras se mantenga encima
      this.updateTarget(x, y);
    }
  }

  /** Tras soltar, el navegador dispara un click sobre el pad: lo descartamos */
  suppressNextClick() {
    const swallow = (event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400);
  }

  cleanup() {
    if (this.press) {
      clearTimeout(this.press.timer);
      this.press = null;
    }

    if (this.drag) {
      cancelAnimationFrame(this.drag.raf);
      this.drag.ghost?.remove();
      // El origen puede haberse re-creado al cambiar de página durante el arrastre
      this.drag.tile.classList.remove('is-drag-source');
      for (const el of this.gridEl.querySelectorAll('.is-drag-source')) el.classList.remove('is-drag-source');
      this.drag.targetEl?.classList.remove('is-drop-target');
      this.drag = null;
      this.pagerEl?.classList.remove('is-drag-hover');
      if (this.pagerEl) this.pagerEl.dataset.dragDirection = '';
      document.documentElement.classList.remove('is-deck-dragging');
      this.breadcrumbEl?.classList.remove('is-drop-zone');
      window.removeEventListener('keydown', this.handleKey);
    }

    window.removeEventListener('pointermove', this.handleMove);
    window.removeEventListener('pointerup', this.handleUp);
    window.removeEventListener('pointercancel', this.handleCancel);
  }
}
