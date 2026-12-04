/**
 * Drawer a pantalla completa que entra deslizando desde un borde (patrón
 * `navigation-drawer`): un <dialog> modal con un scroller horizontal de dos
 * columnas con scroll-snap, una "cerrada" y la hoja.
 *
 * - side 'right' (Centro de Control): [cerrado | hoja], abierto = scrollLeft máximo.
 * - side 'left'  (Agentes):           [hoja | cerrado], abierto = scrollLeft 0.
 */

import { AXIS_LOCK_PX, readSwipe, swallowNextClick } from './gestures.js';

/** Píxeles visibles de la hoja según la posición del scroller. */
export function drawerOpenness(scrollLeft, max, side) {
  return side === 'left' ? max - scrollLeft : scrollLeft;
}

/**
 * Qué hacer cuando el scroll se asienta. En Safari (iPad) puede quedar a mitad de
 * camino, así que se decide por mitades: menos de la mitad visible → cerrar; más →
 * completar la apertura.
 */
export function settleAction(openness, max) {
  if (openness <= 2) return 'close';
  if (openness >= max - 2) return 'open';
  if (openness < max / 2) return 'close';
  return 'complete';
}

/**
 * Al soltar un arrastre: ¿cerrar? Manda la intención del dedo (un swipe hacia el borde
 * cierra aunque la hoja no haya llegado a la mitad); si no hubo swipe, decide la mitad.
 */
export function shouldCloseOnRelease({ swipe, side, openness, max }) {
  const towardEdge = side === 'left' ? -swipe.dx : swipe.dx;
  return (swipe.passes && towardEdge > 0) || openness < max / 2;
}

export class SlideDrawer {
  constructor({ drawer, scroller, sheet, openBtn, closeBtn, side = 'right' }) {
    this.drawer = drawer;
    this.scroller = scroller;
    this.sheet = sheet;
    this.openBtn = openBtn;
    this.closeBtn = closeBtn;
    this.side = side;
    this.isDrawerOpen = false;
    /** Hacia dónde va la animación en curso: true abrir, false cerrar, null sin destino */
    this.goingOpen = null;
    /** Arrastre en curso sobre la hoja */
    this.drag = null;
    /** Marca del último scrollTo propio, para no confundir su interrupción con un cierre */
    this.lastSlideAt = 0;
  }

  get isOpen() {
    return this.drawer.open;
  }

  get #max() {
    return this.scroller.scrollWidth - this.scroller.clientWidth;
  }

  #openness() {
    return drawerOpenness(this.scroller.scrollLeft, this.#max, this.side);
  }

  /** scrollLeft que corresponde a "abierto" (true) o "cerrado" (false). */
  #leftFor(open) {
    const max = this.#max;
    return this.side === 'left' ? (open ? 0 : max) : (open ? max : 0);
  }

  init() {
    this.openBtn?.addEventListener('click', () => this.open());
    this.closeBtn?.addEventListener('click', () => this.close());
    this.#setupScrollSync();
    this.#setupDrag();
    return this;
  }

  /** Abre el drawer deslizando la hoja hacia adentro. */
  async open() {
    if (this.drawer.open) return;

    this.drawer.showModal();
    // `autofocus` en el <dialog> deja el foco en el propio panel; si el navegador igual
    // enfocó el botón "atrás", lo devolvemos al diálogo para que no aparezca el anillo lima
    if (document.activeElement !== this.drawer) {
      this.drawer.focus({ preventScroll: true });
    }

    if (!CSS.supports('scroll-initial-target', 'nearest')) {
      this.scroller.scrollTo({ left: this.#leftFor(false), behavior: 'instant' });
      // Esperamos dos frames para confirmar el salto inicial antes de deslizar al panel
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
    }

    this.#slideTo(true);
  }

  #slideTo(open) {
    this.lastSlideAt = performance.now();
    window.__nwLog?.('drawer:slideTo', `${this.side} open=${open} left=${Math.round(this.scroller.scrollLeft)}`);
    this.goingOpen = open;
    this.scroller.scrollTo({ left: this.#leftFor(open), behavior: 'auto' });
  }

  /**
   * Desliza la hoja hacia afuera; el seguimiento del scroll cerrará el `<dialog>`
   * solo cuando haya salido por completo de pantalla.
   */
  close() {
    if (!this.drawer.open) return;
    // Si la hoja nunca llegó a moverse no habrá evento de scroll: cerramos directo
    if (this.#openness() <= 2) {
      this.drawer.close();
      return;
    }
    this.#slideTo(false);
  }

  #setupScrollSync() {
    // Fallback de opacidad de backdrop cuando el navegador no soporta scroll-timeline
    if (!CSS.supports('animation-timeline: scroll()')) {
      this.scroller.addEventListener('scroll', () => {
        const width = this.sheet.offsetWidth || window.innerWidth || 1;
        const ratio = Math.max(0, Math.min(1, this.#openness() / width));
        this.drawer.style.setProperty('--drawer-backdrop', String(ratio));
      });
    }

    // La posición real del scroll es la fuente de verdad: si la hoja terminó de
    // asentarse fuera de pantalla tras haberse movido, cerramos el <dialog>. Antes
    // dependía de que la hoja llegara al 99 % visible; si no llegaba (subpíxeles,
    // swipe antes de terminar de abrir) el modal quedaba abierto e invisible,
    // bloqueando toda la página.
    let hasSlidIn = false;
    let settleTimer = 0;
    let touching = false;

    const syncDrawerState = () => {
      if (!this.drawer.open || touching || this.drag?.active) return;
      const max = this.#max;
      if (!hasSlidIn || max <= 0) return;

      const action = settleAction(this.#openness(), max);
      window.__nwLog?.('drawer:sync', `${this.side} action=${action} goingOpen=${this.goingOpen} openness=${Math.round(this.#openness())}/${Math.round(max)}`);
      // Quedó a mitad de camino con un destino ya decidido (animación demorada o cortada):
      // se retoma hacia ahí, nunca se reabre algo que se estaba cerrando
      if (this.goingOpen !== null && this.#openness() > 2 && action !== 'open') {
        // Safari también manda `scrollend` cuando un scrollTo interrumpe al anterior: sin
        // este margen cada retoma reiniciaba la animación (ease-in desde cero) en bucle
        if (performance.now() - this.lastSlideAt < 300) {
          scheduleSync(300);
          return;
        }
        this.#slideTo(this.goingOpen);
        return;
      }

      switch (action) {
        case 'close':
          this.drawer.close();
          break;
        case 'open':
          this.goingOpen = null;
          this.scroller.style.removeProperty('scroll-snap-type');
          this.isDrawerOpen = true;
          this.openBtn?.setAttribute('aria-expanded', 'true');
          break;
        default:
          this.#slideTo(true);
      }
    };

    const scheduleSync = (delay = 150) => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(syncDrawerState, delay);
    };

    // No decidimos mientras el dedo sigue apoyado (arrastre lento sin eventos de scroll)
    this.scroller.addEventListener('touchstart', () => {
      touching = true;
      this.goingOpen = null;
      clearTimeout(settleTimer);
    }, { passive: true });
    const endTouch = () => {
      touching = false;
      scheduleSync(); // si la inercia continúa, cada `scroll` lo vuelve a posponer
    };
    this.scroller.addEventListener('touchend', endTouch, { passive: true });
    this.scroller.addEventListener('touchcancel', endTouch, { passive: true });

    this.scroller.addEventListener('wheel', () => { this.goingOpen = null; }, { passive: true });

    let lastOpenness = 0;
    this.scroller.addEventListener('scroll', () => {
      const openness = this.#openness();
      const max = this.#max;
      const closing = openness < lastOpenness;
      lastOpenness = openness;
      if (openness > 8) hasSlidIn = true;

      // Cierre inmediato cuando la hoja ya casi salió y va hacia afuera: evita el
      // "amague" de quedarse asomando mientras esperamos a que el scroll se asiente
      if (closing && !touching && !this.drag?.active && hasSlidIn && this.drawer.open && openness < max * 0.1) {
        clearTimeout(settleTimer);
        this.drawer.close();
        return;
      }
      // Respaldo para navegadores sin `scrollend` (Safari)
      scheduleSync();
    }, { passive: true });

    this.scroller.addEventListener('scrollend', () => {
      clearTimeout(settleTimer);
      syncDrawerState();
    });

    // Cualquier cierre (swipe, botón, Esc o programático) deja el estado limpio
    this.drawer.addEventListener('close', () => {
      clearTimeout(settleTimer);
      hasSlidIn = false;
      lastOpenness = 0;
      touching = false;
      this.drag = null;
      this.goingOpen = null;
      this.scroller.style.removeProperty('scroll-snap-type');
      this.scroller.style.removeProperty('scroll-behavior');
      this.isDrawerOpen = false;
      this.openBtn?.setAttribute('aria-expanded', 'false');
      document.activeElement?.blur();
    });

    // Intercepta Esc para cerrar deslizando en lugar de cortar en seco
    this.drawer.addEventListener('cancel', (event) => {
      if (event.cancelable) {
        event.preventDefault();
        this.close();
      }
    });
  }

  /**
   * Arrastre horizontal de la hoja decidido en JS (la hoja tiene `touch-action: pan-y`).
   * Con el scroll nativo, un swipe que no pasaba la mitad volvía a abrirse, y el snap de
   * Safari y `scrollTo` se peleaban por la posición.
   */
  #setupDrag() {
    const { sheet, scroller } = this;

    sheet.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
      if (event.target.closest('input')) return; // los sliders son dueños de su gesto
      this.drag = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        time: performance.now(),
        active: false
      };
    });

    sheet.addEventListener('pointermove', (event) => {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;

      if (!drag.active) {
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return;
        if (Math.abs(dx) <= Math.abs(dy)) { this.drag = null; return; }
        drag.active = true;
        window.__nwLog?.('drawer:drag-start', `${this.side} dx=${Math.round(dx)} dy=${Math.round(dy)}`);
        drag.lockX = event.clientX;
        drag.lockLeft = scroller.scrollLeft;
        this.goingOpen = null;
        try { sheet.setPointerCapture(event.pointerId); } catch { /* puntero ya liberado */ }
        scroller.style.setProperty('scroll-snap-type', 'none');
        scroller.style.setProperty('scroll-behavior', 'auto');
      }
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      scroller.scrollLeft = drag.lockLeft - (event.clientX - drag.lockX);
    });

    const finish = (event, cancelled) => {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      this.drag = null;
      window.__nwLog?.('drawer:release', `${this.side} active=${drag.active} cancelled=${cancelled}`);
      if (!drag.active) return; // tap: lo maneja el click normal

      swallowNextClick();
      // El snap vuelve recién al asentarse: reactivarlo antes hace saltar a Safari
      scroller.style.removeProperty('scroll-behavior');
      // Si el navegador cancela el puntero (pointercancel no trae coordenadas) se decide con
      // lo último que se vio, en vez de reabrir a ciegas un panel que ya iba cerrándose
      const end = cancelled ? { clientX: drag.lastX ?? drag.x, clientY: drag.lastY ?? drag.y } : event;
      const close = shouldCloseOnRelease({
        swipe: readSwipe(drag, end),
        side: this.side,
        openness: this.#openness(),
        max: this.#max
      });
      window.__nwLog?.('drawer:decision', `${this.side} close=${close} openness=${Math.round(this.#openness())}/${Math.round(this.#max)}`);
      if (close) this.close();
      else this.#slideTo(true);
    };
    sheet.addEventListener('pointerup', (event) => finish(event, false));
    sheet.addEventListener('pointercancel', (event) => finish(event, true));
  }
}
