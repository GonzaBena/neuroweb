/**
 * Hero Mascota: la pantalla negra es la cara y solo flotan dos ojos lima que cambian
 * de forma según el estado del PC (atenta, concentrada, música, dormida, sin conexión)
 * y se ponen felices al ejecutar una acción.
 *
 * Mirada sin depender de un cursor:
 *  - con mouse, sigue al puntero;
 *  - con pantalla táctil, mira donde se toca;
 *  - el MoodEngine le pide mirar hacia la botonera, el panel de control, etc.;
 *  - si no pasa nada, echa vistazos por su cuenta.
 */

const HAPPY_MS = 1100;
const LOOK_RANGE = 0.6;
const WANDER_MOODS = new Set(['idle', 'busy', 'music']);

const clamp = (value) => Math.max(-LOOK_RANGE, Math.min(LOOK_RANGE, value));

export class HeroMascot {
  constructor({ faceEl, mood }) {
    this.face = faceEl;
    this.mood = mood;
    this.active = false;
    this.paused = false;
    this.happyUntil = 0;
    this.holdUntil = 0;
    this.blinkTimer = null;
    this.wanderTimer = null;
    this.happyTimer = null;
  }

  init() {
    this.mood.addEventListener('change', () => this.#applyMood());
    this.mood.addEventListener('action', () => this.triggerReaction());
    this.mood.addEventListener('look', (event) => {
      const { x, y, holdMs } = event.detail;
      this.#look(x, y, holdMs);
    });

    window.addEventListener('pointermove', (event) => {
      if (!this.active || event.pointerType !== 'mouse') return;
      this.#lookAtPoint(event.clientX, event.clientY, 2500);
    }, { passive: true });

    window.addEventListener('pointerdown', (event) => {
      if (!this.active || event.pointerType === 'mouse') return;
      this.#lookAtPoint(event.clientX, event.clientY, 1600);
    }, { passive: true });

    this.face.addEventListener('click', () => this.triggerReaction());
    this.#applyMood();
  }

  /** Expresión feliz breve (al tocarla o al ejecutar una acción) */
  triggerReaction() {
    if (this.mood.mood === 'offline') return;
    this.happyUntil = performance.now() + HAPPY_MS;
    this.#applyMood();
    clearTimeout(this.happyTimer);
    this.happyTimer = setTimeout(() => this.#applyMood(), HAPPY_MS + 20);
  }

  setPaused(paused) {
    this.paused = paused;
    this.face.classList.toggle('is-motion-paused', paused);
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.#scheduleBlink();
    this.#scheduleWander();
  }

  stop() {
    this.active = false;
    clearTimeout(this.blinkTimer);
    clearTimeout(this.wanderTimer);
  }

  #currentMood() {
    if (performance.now() < this.happyUntil && this.mood.mood !== 'offline') return 'happy';
    return this.mood.mood;
  }

  #applyMood() {
    const mood = this.#currentMood();
    if (this.face.dataset.mood !== mood) {
      this.face.dataset.mood = mood;
    }
    if (mood === 'sleep' || mood === 'offline') {
      this.#look(0, 0);
    }
  }

  #look(x, y, holdMs = 0) {
    this.face.style.setProperty('--look-x', clamp(x).toFixed(3));
    this.face.style.setProperty('--look-y', clamp(y).toFixed(3));
    if (holdMs) this.holdUntil = performance.now() + holdMs;
  }

  #lookAtPoint(clientX, clientY, holdMs) {
    const rect = this.face.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    this.#look((clientX - cx) / window.innerWidth, (clientY - cy) / window.innerHeight, holdMs);
  }

  #scheduleBlink() {
    clearTimeout(this.blinkTimer);
    this.blinkTimer = setTimeout(() => {
      if (!this.active) return;
      if (WANDER_MOODS.has(this.#currentMood())) {
        this.face.classList.add('is-blinking');
        setTimeout(() => this.face.classList.remove('is-blinking'), 120);
      }
      this.#scheduleBlink();
    }, 2200 + Math.random() * 3000);
  }

  /** Vistazos propios cuando nadie le pide mirar a ningún lado */
  #scheduleWander() {
    clearTimeout(this.wanderTimer);
    this.wanderTimer = setTimeout(() => {
      if (!this.active) return;
      const now = performance.now();
      if (now > this.holdUntil && !this.paused) {
        if (WANDER_MOODS.has(this.#currentMood())) {
          const roll = Math.random();
          if (roll < 0.45) this.#look(0, 0);
          else if (roll < 0.8) this.#look((Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.5);
          else this.#look(Math.random() < 0.5 ? -0.45 : 0.45, 0.05);
        } else {
          this.#look(0, 0);
        }
      }
      this.#scheduleWander();
    }, 1400 + Math.random() * 2600);
  }
}
