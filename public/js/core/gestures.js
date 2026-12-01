/**
 * Gestor de navegación gestual a pantalla completa:
 * - Swipe arriba / abajo (y flecha ▼): alterna entre Hero y Botonera con scroll-snap.
 * - Swipe izquierda / derecha: abre y cierra el Panel de Control estilo iOS (navigation-drawer).
 */

/** Distancia mínima de un swipe deliberado, o una más corta si es un flick rápido */
const SWIPE_MIN_PX = 54;
const FLICK_MIN_PX = 24;
const FLICK_MIN_SPEED = 0.45; // px/ms
const AXIS_LOCK_PX = 10; // recorrido que decide si el gesto es horizontal o vertical

/**
 * Mide un gesto entre `start` ({x, y, time}) y un evento de puntero final.
 * `passes`: recorrió suficiente distancia, o poca pero a velocidad de flick.
 */
export function readSwipe(start, event) {
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  const dist = Math.abs(dx);
  const elapsed = Math.max(1, performance.now() - start.time);
  return {
    dx,
    dy,
    isHorizontal: dist > Math.abs(dy) * 1.25,
    passes: dist >= SWIPE_MIN_PX || (dist >= FLICK_MIN_PX && dist / elapsed >= FLICK_MIN_SPEED)
  };
}

/**
 * Tras un swipe reconocido, el navegador puede disparar `click` sobre el elemento
 * que quedó bajo el dedo (un pad, la mascota…): lo descartamos.
 */
export function swallowNextClick() {
  const swallow = (event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400);
}

export class GestureNavigator {
  constructor({
    stageVertical,
    heroScreen,
    deckScreen,
    openDeckBtn,
    closeDeckBtn,
    ccDrawer,
    ccScroller,
    ccSheet,
    openCcBtn,
    closeCcBtn
  }) {
    this.stage = stageVertical;
    this.heroScreen = heroScreen;
    this.deckScreen = deckScreen;
    this.openDeckBtn = openDeckBtn;
    this.closeDeckBtn = closeDeckBtn;

    this.drawer = ccDrawer;
    this.scroller = ccScroller;
    this.sheet = ccSheet;
    this.openCcBtn = openCcBtn;
    this.closeCcBtn = closeCcBtn;

    this.isDrawerOpen = false;
    this.currentView = 'hero';
  }

  init() {
    this.#setupVerticalNavigation();
    this.#setupControlCenterDrawer();
    this.#setupHeroGestures();
  }

  /** Desplaza suavemente hacia la Botonera */
  openDeck() {
    this.stage.scrollTo({ top: this.deckScreen.offsetTop, behavior: 'auto' });
  }

  /** Vuelve suavemente al Hero principal */
  closeDeck() {
    this.stage.scrollTo({ top: 0, behavior: 'auto' });
  }

  /**
   * Abre el Panel de Control estilo iOS desde el borde derecho siguiendo el patrón
   * `navigation-drawer` con fallback para navegadores sin `scroll-initial-target`.
   */
  async openControlCenter() {
    if (this.drawer.open) return;

    this.drawer.showModal();
    // `autofocus` en el <dialog> deja el foco en el propio panel; si el navegador igual
    // enfocó el botón "atrás", lo devolvemos al diálogo para que no aparezca el anillo lima
    if (document.activeElement !== this.drawer) {
      this.drawer.focus({ preventScroll: true });
    }

    if (!CSS.supports('scroll-initial-target', 'nearest')) {
      this.scroller.scrollTo({ left: 0, behavior: 'instant' });
      // Esperamos dos frames para confirmar el salto inicial antes de deslizar al panel
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
    }

    this.scroller.scrollTo({ left: this.scroller.offsetWidth, behavior: 'auto' });
  }

  /**
   * Desliza el Panel de Control hacia la derecha; el IntersectionObserver cerrará
   * el `<dialog>` solo cuando haya salido por completo de pantalla.
   */
  closeControlCenter() {
    if (!this.drawer.open) return;
    // Si la hoja nunca llegó a moverse no habrá evento de scroll: cerramos directo
    if (this.scroller.scrollLeft <= 2) {
      this.drawer.close();
      return;
    }
    this.scroller.scrollTo({ left: 0, behavior: 'auto' });
  }

  #setupVerticalNavigation() {
    this.openDeckBtn?.addEventListener('click', () => this.openDeck());
    this.closeDeckBtn?.addEventListener('click', () => this.closeDeck());

    // Observa qué pantalla ocupa el viewport para accesibilidad y teclado
    const pageObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio >= 0.65) {
            this.currentView = entry.target === this.deckScreen ? 'deck' : 'hero';
          }
        }
      },
      { root: this.stage, threshold: [0.65] }
    );
    pageObserver.observe(this.heroScreen);
    pageObserver.observe(this.deckScreen);

    // Soporte de teclado para abrir/cerrar sin mouse ni pantalla táctil
    document.addEventListener('keydown', (event) => {
      if (this.drawer.open) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.querySelector('dialog[open]')) {
        return;
      }

      if (event.key === 'ArrowDown' && this.currentView === 'hero') {
        event.preventDefault();
        this.openDeck();
      } else if ((event.key === 'ArrowUp' || event.key === 'Escape') && this.currentView === 'deck') {
        event.preventDefault();
        this.closeDeck();
      } else if (event.key === 'ArrowLeft' && this.currentView === 'hero') {
        event.preventDefault();
        this.openControlCenter();
      }
    });
  }

  #setupControlCenterDrawer() {
    this.openCcBtn?.addEventListener('click', () => this.openControlCenter());
    this.closeCcBtn?.addEventListener('click', () => this.closeControlCenter());

    // Fallback de opacidad de backdrop cuando el navegador no soporta scroll-timeline
    if (!CSS.supports('animation-timeline: scroll()')) {
      this.scroller.addEventListener('scroll', () => {
        const width = this.sheet.offsetWidth || window.innerWidth || 1;
        const ratio = Math.max(0, Math.min(1, this.scroller.scrollLeft / width));
        this.drawer.style.setProperty('--drawer-backdrop', String(ratio));
      });
    }

    // La posición real del scroll es la fuente de verdad: si la hoja terminó de
    // asentarse fuera de pantalla (scrollLeft ≈ 0) tras haberse movido, cerramos el
    // <dialog>. Antes dependía de que la hoja llegara al 99 % visible; si no llegaba
    // (subpíxeles, swipe antes de terminar de abrir) el modal quedaba abierto e
    // invisible, bloqueando toda la página.
    // En Safari (iPad) el scroll puede quedar a medio camino (p. ej. asomando unos
    // píxeles), así que al asentarse decidimos por mitades: menos de la mitad
    // visible → cerrar; más de la mitad → completar la apertura.
    let hasSlidIn = false;
    let settleTimer = 0;
    let touching = false;

    const syncDrawerState = () => {
      if (!this.drawer.open || touching) return;
      const left = this.scroller.scrollLeft;
      const max = this.scroller.scrollWidth - this.scroller.clientWidth;
      if (!hasSlidIn || max <= 0) return;

      if (left <= 2) {
        this.drawer.close();
      } else if (left >= max - 2) {
        this.isDrawerOpen = true;
        this.openCcBtn?.setAttribute('aria-expanded', 'true');
      } else if (left < max / 2) {
        this.drawer.close();
      } else {
        this.scroller.scrollTo({ left: max, behavior: 'auto' });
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

    let lastLeft = 0;
    this.scroller.addEventListener('scroll', () => {
      const left = this.scroller.scrollLeft;
      const max = this.scroller.scrollWidth - this.scroller.clientWidth;
      const closing = left < lastLeft;
      lastLeft = left;
      if (left > 8) hasSlidIn = true;

      // Cierre inmediato cuando la hoja ya casi salió y va hacia afuera: evita el
      // "amague" de quedarse asomando mientras esperamos a que el scroll se asiente
      if (closing && !touching && hasSlidIn && this.drawer.open && left < max * 0.1) {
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
      lastLeft = 0;
      this.isDrawerOpen = false;
      this.openCcBtn?.setAttribute('aria-expanded', 'false');
      document.activeElement?.blur();
    });

    // Intercepta Esc para cerrar deslizando hacia la derecha en lugar de cortar en seco
    this.drawer.addEventListener('cancel', (event) => {
      if (event.cancelable) {
        event.preventDefault();
        this.closeControlCenter();
      }
    });

    // Permite cerrar haciendo swipe horizontal inverso (hacia la derecha) incluso con ratón/trackpad
    let dragStart = null;
    this.sheet.addEventListener('pointerdown', (event) => {
      if (event.target.closest('input, button')) return;
      dragStart = { x: event.clientX, y: event.clientY, time: performance.now() };
    });

    this.sheet.addEventListener('pointerup', (event) => {
      if (!dragStart) return;
      const dx = event.clientX - dragStart.x;
      const dy = event.clientY - dragStart.y;
      dragStart = null;
      if (dx > 64 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        this.closeControlCenter();
      }
    });
  }

  /**
   * Gestos táctiles del Hero, decididos en JS con bloqueo de eje (el Hero tiene
   * `touch-action: none`). Antes el navegador se quedaba con cualquier deriva vertical
   * de un swipe horizontal y el snap `mandatory` saltaba a la Botonera sin querer.
   * - Los primeros AXIS_LOCK_PX deciden el eje y el otro se ignora hasta soltar.
   * - Eje Y: la página sigue al dedo; al soltar se completa o se revierte.
   * - Eje X hacia la izquierda: abre el Centro de Control.
   */
  #setupHeroGestures() {
    const hero = this.heroScreen;
    const stage = this.stage;
    let g = null;

    const isOrbiting = () => Boolean(hero.querySelector('.hero-layer.is-orbiting'));

    const releaseStage = () => {
      // Devolvemos el snap recién cuando la animación terminó: reactivarlo a mitad
      // de camino hace que Safari salte de golpe
      let done = false;
      const restore = () => {
        if (done) return;
        done = true;
        stage.style.removeProperty('scroll-snap-type');
      };
      stage.addEventListener('scrollend', restore, { once: true });
      setTimeout(restore, 700);
    };

    hero.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
      // Con mouse, arrastrar sobre la esfera la gira directamente
      if (event.pointerType === 'mouse' && event.target.closest('.hero-3d-orbit-zone')) return;
      g = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        time: performance.now(),
        axis: null,
        // Muestras recientes para medir la velocidad al soltar
        samples: [{ y: event.clientY, t: performance.now() }]
      };
    });

    hero.addEventListener('pointermove', (event) => {
      if (!g || event.pointerId !== g.pointerId) return;
      const dx = event.clientX - g.x;
      const dy = event.clientY - g.y;

      if (!g.axis) {
        // La esfera se enganchó con pulsación larga: el gesto es suyo
        if (isOrbiting()) { g = null; return; }
        if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return;
        g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        try { hero.setPointerCapture(event.pointerId); } catch { /* puntero ya liberado */ }
        if (g.axis === 'y') {
          stage.style.setProperty('scroll-snap-type', 'none');
          stage.style.setProperty('scroll-behavior', 'auto');
        }
      }

      if (g.axis === 'y') {
        const max = this.deckScreen.offsetTop;
        stage.scrollTop = Math.max(0, Math.min(max, -dy));
        g.samples.push({ y: event.clientY, t: performance.now() });
        if (g.samples.length > 5) g.samples.shift();
      }
    });

    const finish = (event, cancelled) => {
      if (!g || event.pointerId !== g.pointerId) return;
      const gesture = g;
      g = null;
      if (!gesture.axis) return; // tap: lo maneja el click normal

      swallowNextClick();

      if (gesture.axis === 'x') {
        if (cancelled) return;
        const swipe = readSwipe(gesture, event);
        if (swipe.dx < 0 && swipe.passes) this.openControlCenter();
        return;
      }

      // Eje Y: completar hacia la Botonera o volver al Hero
      stage.style.removeProperty('scroll-behavior');
      const first = gesture.samples[0];
      const last = gesture.samples[gesture.samples.length - 1];
      const speedUp = (first.y - last.y) / Math.max(1, last.t - first.t); // px/ms, >0 = hacia arriba
      const progress = stage.scrollTop / Math.max(1, this.deckScreen.offsetTop);
      const goDeck = !cancelled && (progress > 0.3 || (speedUp > FLICK_MIN_SPEED && progress > 0.03));
      releaseStage();
      if (goDeck) this.openDeck();
      else this.closeDeck();
    };

    hero.addEventListener('pointerup', (event) => finish(event, false));
    hero.addEventListener('pointercancel', (event) => finish(event, true));
  }
}
