/**
 * Drawer a pantalla completa que entra deslizando desde un borde (patrón
 * `navigation-drawer`): un <dialog> modal con un scroller horizontal de dos
 * columnas con scroll-snap, una "cerrada" y la hoja.
 *
 * - side 'right' (Centro de Control): [cerrado | hoja], abierto = scrollLeft máximo.
 * - side 'left'  (Agentes):           [hoja | cerrado], abierto = scrollLeft 0.
 */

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

export class SlideDrawer {
  constructor({ drawer, scroller, sheet, openBtn, closeBtn, side = 'right' }) {
    this.drawer = drawer;
    this.scroller = scroller;
    this.sheet = sheet;
    this.openBtn = openBtn;
    this.closeBtn = closeBtn;
    this.side = side;
    this.isDrawerOpen = false;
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

    this.scroller.scrollTo({ left: this.#leftFor(true), behavior: 'auto' });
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
    this.scroller.scrollTo({ left: this.#leftFor(false), behavior: 'auto' });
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
      if (!this.drawer.open || touching) return;
      const max = this.#max;
      if (!hasSlidIn || max <= 0) return;

      switch (settleAction(this.#openness(), max)) {
        case 'close':
          this.drawer.close();
          break;
        case 'open':
          this.isDrawerOpen = true;
          this.openBtn?.setAttribute('aria-expanded', 'true');
          break;
        default:
          this.scroller.scrollTo({ left: this.#leftFor(true), behavior: 'auto' });
      }
    };

    const scheduleSync = (delay = 150) => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(syncDrawerState, delay);
    };

    // No decidimos mientras el dedo sigue apoyado (arrastre lento sin eventos de scroll)
    this.scroller.addEventListener('touchstart', () => {
      touching = true;
      clearTimeout(settleTimer);
    }, { passive: true });
    const endTouch = () => {
      touching = false;
      scheduleSync(); // si la inercia continúa, cada `scroll` lo vuelve a posponer
    };
    this.scroller.addEventListener('touchend', endTouch, { passive: true });
    this.scroller.addEventListener('touchcancel', endTouch, { passive: true });

    let lastOpenness = 0;
    this.scroller.addEventListener('scroll', () => {
      const openness = this.#openness();
      const max = this.#max;
      const closing = openness < lastOpenness;
      lastOpenness = openness;
      if (openness > 8) hasSlidIn = true;

      // Cierre inmediato cuando la hoja ya casi salió y va hacia afuera: evita el
      // "amague" de quedarse asomando mientras esperamos a que el scroll se asiente
      if (closing && !touching && hasSlidIn && this.drawer.open && openness < max * 0.1) {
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

    // Permite cerrar con un swipe hacia el borde de origen incluso con ratón/trackpad
    let dragStart = null;
    this.sheet.addEventListener('pointerdown', (event) => {
      if (event.target.closest('input, button')) return;
      dragStart = { x: event.clientX, y: event.clientY };
    });

    this.sheet.addEventListener('pointerup', (event) => {
      if (!dragStart) return;
      const dx = event.clientX - dragStart.x;
      const dy = event.clientY - dragStart.y;
      dragStart = null;
      const towardEdge = this.side === 'left' ? -dx : dx;
      if (towardEdge > 64 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        this.close();
      }
    });
  }
}
