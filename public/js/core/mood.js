/**
 * Motor de "estado de ánimo" compartido por los Heroes.
 * Traduce el estado real del PC (CPU, reproducción multimedia, conexión WebSocket
 * e inactividad del usuario) a un único estado que el Núcleo y la Mascota interpretan
 * a su manera. También reparte eventos puntuales: acciones ejecutadas y miradas.
 *
 * Eventos emitidos:
 *  - 'change' → { mood, cpu }   mood: 'idle' | 'busy' | 'music' | 'sleep' | 'offline'
 *  - 'action' → {}              se ejecutó una acción (onda en el Núcleo, mascota feliz)
 *  - 'look'   → { x, y, holdMs } dirección normalizada (-1..1) hacia donde mirar
 */

const BUSY_CPU = 70;
const DEFAULT_IDLE_MS = 5 * 60_000;

export class MoodEngine extends EventTarget {
  constructor({ store, idleMs = DEFAULT_IDLE_MS }) {
    super();
    this.store = store;
    this.idleMs = idleMs;
    this.cpu = 0;
    this.playing = false;
    this.connection = store.connection;
    this.asleep = false;
    this.mood = 'idle';
    this.idleTimer = null;
  }

  init() {
    this.store.addEventListener('system-change', (event) => {
      const status = event.detail || {};
      this.cpu = Math.round(Number(status.telemetry?.cpuPercent) || 0);
      this.playing = Boolean(status.media?.playing);
      this.#update(true);
    });

    this.store.addEventListener('connection-change', (event) => {
      this.connection = event.detail;
      this.#update();
    });

    // Cualquier interacción despierta a los Heroes y reinicia el contador de inactividad
    const wake = () => this.wake();
    for (const type of ['pointerdown', 'keydown', 'wheel']) {
      window.addEventListener(type, wake, { passive: true });
    }
    this.wake();
  }

  wake() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.asleep = true;
      this.#update();
    }, this.idleMs);
    if (this.asleep) {
      this.asleep = false;
      this.#update();
    }
  }

  /** Notifica que se ejecutó una acción desde la botonera u otro control */
  notifyAction() {
    this.wake();
    this.dispatchEvent(new CustomEvent('action'));
  }

  /** Pide a los Heroes que miren hacia una dirección normalizada durante `holdMs` */
  look(x, y, holdMs = 1500) {
    this.dispatchEvent(new CustomEvent('look', { detail: { x, y, holdMs } }));
  }

  #compute() {
    if (this.connection === 'offline') return 'offline';
    if (this.asleep) return 'sleep';
    if (this.playing) return 'music';
    if (this.cpu >= BUSY_CPU) return 'busy';
    return 'idle';
  }

  #update(cpuChanged = false) {
    const next = this.#compute();
    if (next === this.mood && !cpuChanged) return;
    this.mood = next;
    this.dispatchEvent(new CustomEvent('change', { detail: { mood: this.mood, cpu: this.cpu } }));
  }
}
