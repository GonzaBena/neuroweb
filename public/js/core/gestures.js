/**
 * Gestor de navegación gestual a pantalla completa:
 * - Swipe arriba / abajo (y flecha ▼): alterna entre Hero y Botonera con scroll-snap.
 * - Swipe hacia la izquierda en el Hero: abre el Centro de Control (drawer derecho).
 * - Swipe hacia la derecha en el Hero: abre el panel de Agentes (drawer izquierdo).
 * La mecánica de cada drawer vive en `slide-drawer.js`.
 */

/** Distancia mínima de un swipe deliberado, o una más corta si es un flick rápido */
const SWIPE_MIN_PX = 54;
const FLICK_MIN_PX = 24;
const FLICK_MIN_SPEED = 0.45; // px/ms
export const AXIS_LOCK_PX = 10; // recorrido que decide si el gesto es horizontal o vertical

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
    agentsDrawer
  }) {
    this.stage = stageVertical;
    this.heroScreen = heroScreen;
    this.deckScreen = deckScreen;
    this.openDeckBtn = openDeckBtn;
    this.closeDeckBtn = closeDeckBtn;

    /** @type {import('./slide-drawer.js').SlideDrawer} */
    this.ccDrawer = ccDrawer;
    /** @type {import('./slide-drawer.js').SlideDrawer} */
    this.agentsDrawer = agentsDrawer;

    this.currentView = 'hero';
  }

  init() {
    this.ccDrawer.init();
    this.agentsDrawer.init();
    this.#setupVerticalNavigation();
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
      if (this.ccDrawer.isOpen || this.agentsDrawer.isOpen) return;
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
        this.ccDrawer.open();
      } else if (event.key === 'ArrowRight' && this.currentView === 'hero') {
        event.preventDefault();
        this.agentsDrawer.open();
      }
    });
  }

  /**
   * Gestos táctiles del Hero, decididos en JS con bloqueo de eje (el Hero tiene
   * `touch-action: none`). Antes el navegador se quedaba con cualquier deriva vertical
   * de un swipe horizontal y el snap `mandatory` saltaba a la Botonera sin querer.
   * - Los primeros AXIS_LOCK_PX deciden el eje y el otro se ignora hasta soltar.
   * - Eje Y: la página sigue al dedo; al soltar se completa o se revierte.
   * - Eje X hacia la izquierda: abre el Centro de Control; hacia la derecha, Agentes.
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
        if (!swipe.passes) return;
        if (swipe.dx < 0) this.ccDrawer.open();
        else this.agentsDrawer.open();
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
