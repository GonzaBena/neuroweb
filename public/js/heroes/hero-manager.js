/**
 * Coordinador de Heroes intercambiables (Núcleo y Mascota).
 * Gestiona el cambio suave entre capas, sincroniza la elección con el servidor,
 * ofrece una pausa común de la animación y detiene el render cuando el Hero
 * no está en pantalla (por ejemplo, con la botonera abierta).
 */

import { hideAnimatedElement, showAnimatedElement } from '../core/transitions.js';

export class HeroManager {
  constructor({ store, api, mood, screenEl, layers, switchButtons, pauseBtn, hero3d, heroMascot }) {
    this.store = store;
    this.api = api;
    this.mood = mood;
    this.screenEl = screenEl;
    this.layers = layers;
    this.switchButtons = switchButtons;
    this.pauseBtn = pauseBtn;
    this.pauseLabel = pauseBtn?.querySelector('[data-pause-label]');
    this.hero3d = hero3d;
    this.heroMascot = heroMascot;
    this.currentHero = null;
    this.onScreen = true;
    this.paused = false;
  }

  init() {
    this.hero3d.init();
    this.heroMascot.init();

    for (const btn of this.switchButtons) {
      btn.addEventListener('click', () => {
        const nextHero = btn.dataset.heroSwitch;
        if (nextHero && nextHero !== this.currentHero) {
          this.setHero(nextHero, true);
        }
      });
    }

    this.pauseBtn?.addEventListener('click', () => this.setPaused(!this.paused));
    this.#syncPauseButton();

    this.store.addEventListener('deck-change', (event) => {
      const targetHero = event.detail?.hero || '3d';
      if (targetHero !== this.currentHero) {
        this.setHero(targetHero, false);
      }
    });

    this.#watchVisibility();
    this.setHero(this.store.state.hero || '3d', false);
  }

  async setHero(heroName, persist = false) {
    const target = heroName === 'mascot' ? 'mascot' : '3d';
    this.currentHero = target;

    for (const btn of this.switchButtons) {
      const active = btn.dataset.heroSwitch === target;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    // Oculta la capa inactiva con transición y muestra la nueva sin cortes bruscos
    for (const [key, layerEl] of Object.entries(this.layers)) {
      if (key === target) {
        showAnimatedElement(layerEl);
      } else {
        hideAnimatedElement(layerEl, 420);
      }
    }

    this.#syncRunning();

    if (persist) {
      try {
        await this.api.updateLayout({ hero: target });
      } catch (error) {
        console.error('[HeroManager] Error guardando hero:', error);
      }
    }
  }

  setPaused(paused) {
    this.paused = paused;
    // La pausa global también congela los sprites del panel de Agentes
    document.body.toggleAttribute('data-motion-paused', paused);
    this.hero3d.setPaused(paused);
    this.heroMascot.setPaused(paused);
    this.#syncPauseButton();
  }

  /** Reacción visual cuando se ejecuta una acción desde la botonera */
  pulseReaction() {
    this.mood.notifyAction();
  }

  /** Solo corre el Hero activo y solo mientras el navegador lo esté pintando */
  #syncRunning() {
    const run3d = this.onScreen && this.currentHero === '3d';
    const runMascot = this.onScreen && this.currentHero === 'mascot';
    if (run3d) this.hero3d.start(); else this.hero3d.stop();
    if (runMascot) this.heroMascot.start(); else this.heroMascot.stop();
  }

  #watchVisibility() {
    const setOnScreen = (visible) => {
      if (visible === this.onScreen) return;
      this.onScreen = visible;
      this.#syncRunning();
    };

    if ('contentVisibility' in document.documentElement.style) {
      // `content-visibility: auto` en la pantalla Hero (ver heroes.css)
      this.screenEl.addEventListener('contentvisibilityautostatechange', (event) => {
        setOnScreen(!event.skipped);
      });
    } else {
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) setOnScreen(entry.isIntersecting);
      }, { rootMargin: '200px' });
      observer.observe(this.screenEl);
    }
  }

  #syncPauseButton() {
    if (!this.pauseBtn || !this.pauseLabel) return;
    const label = this.paused ? 'Reanudar animación' : 'Pausar animación';
    this.pauseLabel.textContent = this.paused ? 'Reanudar' : 'Pausar';
    this.pauseBtn.setAttribute('aria-label', label);
  }
}
