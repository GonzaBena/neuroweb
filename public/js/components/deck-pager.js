/**
 * Rueda de páginas de la Botonera: una columna de rayitas que se comporta como una
 * perilla vista de canto (un cilindro). Al arrastrarla, las rayitas giran —se
 * comprimen y se apagan hacia los bordes— y cada PAGE_DEG grados es una página,
 * con "clic" al cruzar y asentamiento con inercia al soltar.
 * - Solo se muestra (con fade) cuando hay más de una página.
 * - Rueda del mouse y flechas del teclado también cambian de página.
 */

const TICK_DEG = 9;           // separación angular entre rayitas
const TICKS_PER_PAGE = 4;
const PAGE_DEG = TICK_DEG * TICKS_PER_PAGE;
const VISIBLE_TICKS = 23;     // rayitas reutilizadas (cubren -90°..90° con margen)
const RUBBER = 0.3;           // resistencia al pasarse de la primera/última página
const SETTLE_MS = 320;
const WHEEL_STEP = 60;        // deltaY acumulado por página con la rueda del mouse

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const easeOutCubic = (t) => 1 - (1 - t) ** 3;

export class DeckPager {
  /**
   * @param {object} opts
   * @param {HTMLElement} opts.el
   * @param {(page: number) => void} opts.onChange  Se llama al cruzar a otra página.
   */
  constructor({ el, onChange }) {
    this.el = el;
    this.onChange = onChange;
    this.pageCount = 1;
    this.page = 0;
    this.angle = 0;           // rotación actual en grados (0 = página 1)
    this.drag = null;
    this.anim = null;
    this.wheelAccum = 0;
    this.wheelCooldown = 0;
  }

  init() {
    this.drum = document.createElement('div');
    this.drum.className = 'pager-drum';
    this.ticks = Array.from({ length: VISIBLE_TICKS }, () => {
      const tick = document.createElement('span');
      tick.className = 'pager-tick';
      this.drum.appendChild(tick);
      return tick;
    });

    const notch = document.createElement('span');
    notch.className = 'pager-notch';

    this.label = document.createElement('span');
    this.label.className = 'pager-label';

    this.el.replaceChildren(this.drum, notch, this.label);
    this.el.setAttribute('role', 'slider');
    this.el.setAttribute('aria-orientation', 'vertical');
    this.el.setAttribute('aria-label', 'Página de la botonera');

    this.el.addEventListener('pointerdown', (e) => this.#onDown(e));
    this.el.addEventListener('pointermove', (e) => this.#onMove(e));
    this.el.addEventListener('pointerup', (e) => this.#onUp(e));
    this.el.addEventListener('pointercancel', (e) => this.#onUp(e));
    this.el.addEventListener('wheel', (e) => this.#onWheel(e), { passive: false });
    this.el.addEventListener('keydown', (e) => this.#onKey(e));

    new ResizeObserver(() => this.#draw()).observe(this.el);
    this.update(1, 0);
  }

  /** Sincroniza con la grilla (cantidad de páginas y página actual) */
  update(pageCount, page) {
    this.pageCount = Math.max(1, pageCount);
    const visible = this.pageCount > 1;
    this.el.classList.toggle('is-visible', visible);
    this.el.setAttribute('aria-hidden', String(!visible));
    this.el.tabIndex = visible ? 0 : -1;
    this.el.setAttribute('aria-valuemin', '1');
    this.el.setAttribute('aria-valuemax', String(this.pageCount));

    const target = clamp(page, 0, this.pageCount - 1);
    this.page = target;
    this.#syncLabel();
    if (!this.drag) this.#settleTo(target, !visible);
  }

  /** Paso de una página (arrastrando un pad sobre la rueda, teclado, rueda del mouse) */
  step(direction) {
    const next = clamp(this.page + direction, 0, this.pageCount - 1);
    if (next === this.page) return false;
    this.#commit(next);
    this.#settleTo(next);
    return true;
  }

  // ==================== Arrastre ====================

  #onDown(event) {
    if (this.pageCount < 2 || (event.pointerType === 'mouse' && event.button !== 0)) return;
    this.#stopAnim();
    this.el.setPointerCapture(event.pointerId);
    this.el.classList.add('is-turning');
    this.drag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startAngle: this.angle,
      samples: [{ angle: this.angle, t: performance.now() }]
    };
  }

  #onMove(event) {
    const d = this.drag;
    if (!d || event.pointerId !== d.pointerId) return;
    const radius = this.#radius();
    // La superficie del cilindro sigue al dedo: subir el dedo avanza de página
    let angle = d.startAngle + ((d.startY - event.clientY) / radius) * (180 / Math.PI);
    const max = (this.pageCount - 1) * PAGE_DEG;
    if (angle < 0) angle *= RUBBER;
    else if (angle > max) angle = max + (angle - max) * RUBBER;
    this.angle = angle;

    d.samples.push({ angle, t: performance.now() });
    if (d.samples.length > 6) d.samples.shift();

    const nearest = clamp(Math.round(angle / PAGE_DEG), 0, this.pageCount - 1);
    if (nearest !== this.page) this.#commit(nearest);
    this.#draw();
  }

  #onUp(event) {
    const d = this.drag;
    if (!d || event.pointerId !== d.pointerId) return;
    this.drag = null;
    this.el.classList.remove('is-turning');

    // Inercia: proyectamos la velocidad angular de los últimos cuadros
    const first = d.samples[0];
    const last = d.samples[d.samples.length - 1];
    const velocity = (last.angle - first.angle) / Math.max(1, last.t - first.t); // °/ms
    const projected = this.angle + velocity * 140;
    const target = clamp(Math.round(projected / PAGE_DEG), 0, this.pageCount - 1);
    if (target !== this.page) this.#commit(target);
    this.#settleTo(target);
  }

  #onWheel(event) {
    if (this.pageCount < 2) return;
    event.preventDefault();
    const now = performance.now();
    if (now < this.wheelCooldown) return;
    this.wheelAccum += event.deltaY;
    if (Math.abs(this.wheelAccum) >= WHEEL_STEP) {
      this.step(Math.sign(this.wheelAccum));
      this.wheelAccum = 0;
      this.wheelCooldown = now + 220;
    }
  }

  #onKey(event) {
    const dir = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[event.key];
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : this.pageCount - 1;
      if (target !== this.page) this.#commit(target);
      this.#settleTo(target);
    } else if (dir) {
      event.preventDefault();
      this.step(dir);
    }
  }

  // ==================== Estado y animación ====================

  #commit(page) {
    this.page = page;
    this.#syncLabel();
    navigator.vibrate?.(8);
    this.el.classList.remove('is-clicking');
    void this.el.offsetWidth; // reinicia la animación del "clic"
    this.el.classList.add('is-clicking');
    this.onChange(page);
  }

  #syncLabel() {
    const pad = (n) => String(n).padStart(2, '0');
    this.label.textContent = `${pad(this.page + 1)}/${pad(this.pageCount)}`;
    this.el.setAttribute('aria-valuenow', String(this.page + 1));
    this.el.setAttribute('aria-valuetext', `Página ${this.page + 1} de ${this.pageCount}`);
  }

  #settleTo(page, instant = false) {
    this.#stopAnim();
    const from = this.angle;
    const to = page * PAGE_DEG;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (instant || reduced || Math.abs(to - from) < 0.01) {
      this.angle = to;
      this.#draw();
      return;
    }
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / SETTLE_MS);
      this.angle = from + (to - from) * easeOutCubic(t);
      this.#draw();
      this.anim = t < 1 ? requestAnimationFrame(tick) : null;
    };
    this.anim = requestAnimationFrame(tick);
  }

  #stopAnim() {
    if (this.anim) cancelAnimationFrame(this.anim);
    this.anim = null;
  }

  #radius() {
    return Math.max(40, this.drum.clientHeight / 2);
  }

  /** Proyecta cada rayita sobre el cilindro según el ángulo actual */
  #draw() {
    if (!this.ticks) return;
    const radius = this.#radius();
    const base = Math.floor(this.angle / TICK_DEG) - Math.floor(VISIBLE_TICKS / 2);
    const lastPageTick = (this.pageCount - 1) * TICKS_PER_PAGE;

    this.ticks.forEach((tick, k) => {
      const index = base + k;
      const deg = index * TICK_DEG - this.angle;
      if (Math.abs(deg) >= 88) {
        tick.style.opacity = '0';
        return;
      }
      const rad = (deg * Math.PI) / 180;
      const depth = Math.cos(rad); // 1 al frente, 0 en los bordes del cilindro
      const isPage = index % TICKS_PER_PAGE === 0 && index >= 0 && index <= lastPageTick;
      const outside = index < 0 || index > lastPageTick;

      tick.style.translate = `0 ${(Math.sin(rad) * radius).toFixed(2)}px`;
      tick.style.scale = `${(0.55 + 0.45 * depth).toFixed(3)} ${depth.toFixed(3)}`;
      tick.style.opacity = ((outside ? 0.35 : 1) * depth ** 1.6).toFixed(3);
      tick.classList.toggle('is-page', isPage);
      tick.classList.toggle('is-current', isPage && index / TICKS_PER_PAGE === this.page);
    });
  }
}
