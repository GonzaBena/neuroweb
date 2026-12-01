/**
 * Componente Botonera — Tactile Pad Matrix uniforme a pantalla completa.
 * - Renderiza pads numerados (01..NN) con LED verde lima e ícono SVG técnico.
 * - Si el botón tiene imagen (subida o URL), la muestra a fondo completo con degradado a negro abajo.
 * - Las celdas vacías permiten asignar una nueva función tocándolas directamente.
 * - Los pads de tipo carpeta abren su propia grilla (anidable) con migas de pan para volver.
 * - Mantener presionado un pad permite arrastrarlo a otro hueco, a una carpeta o a una miga.
 */

import { runScopedTransition } from '../core/transitions.js';
import { getPadIconSvg } from '../core/icons.js';
import { DeckDrag } from './deck-drag.js';
import { DeckPager } from './deck-pager.js';
import { PAGE_SIZE, pickGridLayout } from '../core/grid-layout.js';
import { readSwipe, swallowNextClick } from '../core/gestures.js';


/** Tiempo que el aviso de borrado ofrece "Deshacer" */
const UNDO_WINDOW_MS = 6000;

const ACTION_TYPE_TAG = {
  app: 'APP',
  system: 'SYS',
  hyprland: 'HYPR',
  shortcut: 'KEY',
  url: 'WEB',
  command: 'CMD',
  folder: 'DIR'
};

export class ButtonGrid {
  constructor({ store, api, gridEl, breadcrumbEl, scrollEl, trashEl, pagerEl, onOpenEditor, onActionExecuted, toast }) {
    this.store = store;
    this.api = api;
    this.gridEl = gridEl;
    this.breadcrumbEl = breadcrumbEl;
    this.scrollEl = scrollEl;
    this.trashEl = trashEl;
    this.pagerEl = pagerEl;
    this.onOpenEditor = onOpenEditor;
    this.onActionExecuted = onActionExecuted;
    this.toast = toast;
    this.tileCache = new Map();
    this.currentFolderId = null;
    this.currentPage = 0;
    this.pageCount = 1;
    // Forma de cada página de 12: 4×3 en horizontal, 3×4 en vertical, etc.
    this.layout = { cols: 4, rows: 3 };
  }

  init() {
    this.store.addEventListener('deck-change', () => {
      this.render();
    });

    this.drag = new DeckDrag({
      gridEl: this.gridEl,
      breadcrumbEl: this.breadcrumbEl,
      scrollEl: this.scrollEl,
      trashEl: this.trashEl,
      resolveTarget: (el) => this.#resolveDropTarget(el),
      canDrop: (source, target) => this.#canDrop(source, target),
      onDrop: (source, target) => this.#handleDrop(source, target),
      pagerEl: this.pagerEl,
      // Pad quieto sobre la rueda mientras se arrastra: pasa de página
      onPagerDwell: (direction) => this.pager?.step(direction)
    });
    this.drag.init();

    if (this.pagerEl) {
      this.pager = new DeckPager({ el: this.pagerEl, onChange: (page) => this.goToPage(page) });
      this.pager.init();
    }
    this.#setupFolderBackSwipe();
    this.#setupAdaptiveLayout();

    this.render();
  }

  /**
   * Adapta la forma de la página al espacio del marco (rotar el iPad, redimensionar).
   * Solo cambian columnas y filas: los pads siguen en el mismo orden y la misma página.
   */
  #setupAdaptiveLayout() {
    const frame = this.scrollEl ?? this.gridEl;
    const apply = () => {
      const gap = parseFloat(getComputedStyle(this.gridEl).columnGap) || 12;
      const next = pickGridLayout(frame.clientWidth - this.#horizontalPadding(frame), frame.clientHeight - this.#verticalPadding(frame), {
        gap,
        current: this.layout
      });
      if (next.cols === this.layout.cols && next.rows === this.layout.rows) return;
      this.layout = next;
      this.#applyLayoutVars();
    };
    new ResizeObserver(apply).observe(frame);
    apply();
  }

  #horizontalPadding(el) {
    const cs = getComputedStyle(el);
    return parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  }

  #verticalPadding(el) {
    const cs = getComputedStyle(el);
    return parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  }

  #applyLayoutVars() {
    this.gridEl.style.setProperty('--grid-cols', String(this.layout.cols));
    this.gridEl.style.setProperty('--grid-rows', String(this.layout.rows));
    this.gridEl.dataset.shape = `${this.layout.cols}x${this.layout.rows}`;
  }

  /** Swipe hacia la derecha dentro de una carpeta: sube un nivel (como "atrás" en iOS) */
  #setupFolderBackSwipe() {
    const surface = this.gridEl.closest('.deck-screen') ?? this.gridEl;
    let start = null;

    surface.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' || !this.currentFolderId) return;
      start = { x: event.clientX, y: event.clientY, time: performance.now() };
    });
    surface.addEventListener('pointercancel', () => { start = null; });
    surface.addEventListener('pointerup', (event) => {
      if (!start) return;
      const swipe = readSwipe(start, event);
      start = null;
      // Un arrastre de pad termina en este mismo pointerup: no es navegación
      if (this.drag.isDragging) return;
      if (swipe.isHorizontal && swipe.dx > 0 && swipe.passes) {
        swallowNextClick();
        const path = this.#folderPath();
        this.openFolder(path.length > 1 ? path[path.length - 2].id : null);
      }
    });
  }

  /** Entra a una carpeta (o vuelve a la raíz con `null`) */
  openFolder(folderId) {
    if (this.currentFolderId === folderId) return;
    this.currentFolderId = folderId;
    this.currentPage = 0;
    this.render();
  }

  /** Cambia de página (lo llama la rueda); anima la grilla en la dirección del giro */
  goToPage(page) {
    const next = Math.max(0, Math.min(this.pageCount - 1, page));
    if (next === this.currentPage) return;
    const direction = Math.sign(next - this.currentPage);
    this.currentPage = next;
    this.render({ pageDirection: direction });
  }

  /** Ruta desde la raíz hasta la carpeta actual: [{ id, title }] */
  #folderPath() {
    const byId = new Map(this.store.state.buttons.map((b) => [b.id, b]));
    const path = [];
    const seen = new Set();
    let cursor = this.currentFolderId;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const folder = byId.get(cursor);
      if (!folder) break;
      path.unshift({ id: folder.id, title: folder.title });
      cursor = folder.parentId ?? null;
    }
    return path;
  }

  #renderBreadcrumb() {
    if (!this.breadcrumbEl) return;
    const path = this.#folderPath();
    this.breadcrumbEl.hidden = path.length === 0;
    if (path.length === 0) {
      this.breadcrumbEl.replaceChildren();
      return;
    }

    const crumbs = [{ id: null, title: 'Inicio' }, ...path];
    const nodes = [];
    crumbs.forEach((crumb, index) => {
      if (index > 0) {
        const sep = document.createElement('span');
        sep.className = 'deck-crumb-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '›';
        nodes.push(sep);
      }
      const isCurrent = index === crumbs.length - 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'deck-crumb';
      btn.dataset.crumb = '';
      btn.dataset.folderId = crumb.id ?? '';
      btn.textContent = crumb.title;
      if (isCurrent) btn.setAttribute('aria-current', 'page');
      btn.addEventListener('click', () => this.openFolder(crumb.id));
      nodes.push(btn);
    });
    this.breadcrumbEl.replaceChildren(...nodes);
    // La carpeta actual (al final) siempre visible aunque la ruta no entre
    this.breadcrumbEl.scrollLeft = this.breadcrumbEl.scrollWidth;
  }

  /** Traduce un tile o una miga de pan a un descriptor de origen/destino del arrastre */
  #resolveDropTarget(el) {
    if (el === this.trashEl) return { kind: 'trash' };
    if (el.matches('[data-crumb]')) {
      return { kind: 'crumb', folderId: el.dataset.folderId || null, title: el.textContent };
    }
    const { kind, buttonId, slot } = el.dataset;
    if (!kind) return null;
    return {
      kind,
      id: buttonId || null,
      slot: Number(slot),
      parentId: this.currentFolderId,
      title: el.dataset.title || ''
    };
  }

  #canDrop(source, target) {
    if (target.kind === 'trash') return true;
    if (target.kind === 'crumb') {
      return target.folderId !== this.currentFolderId;
    }
    return target.id !== source.id;
  }

  async #handleDrop(source, target) {
    if (target.kind === 'trash') {
      await this.#deleteFromDrop(source);
      return;
    }

    let move;
    let message;

    if (target.kind === 'crumb') {
      move = { parentId: target.folderId };
      message = `Movido a ${target.title}`;
    } else if (target.kind === 'folder') {
      move = { parentId: target.id };
      message = `Movido a ${target.title}`;
    } else {
      // Hueco vacío o intercambio con otro pad dentro de la carpeta actual
      move = { parentId: this.currentFolderId, slot: target.slot };
      message = target.kind === 'empty' ? 'Pad movido' : 'Pads intercambiados';
    }

    try {
      await this.api.moveButton(source.id, move);
      this.toast.show(message, 1500);
    } catch (error) {
      this.toast.show(error.message);
    }
  }

  /**
   * Soltar sobre el tacho: elimina el pad (una carpeta se lleva todo su contenido).
   * Antes de borrar guarda una instantánea para poder deshacerlo desde el aviso.
   */
  async #deleteFromDrop(source) {
    const all = this.store.state.buttons;
    const snapshot = this.#collectWithDescendants(source.id).map((b) => structuredClone(b));
    const children = snapshot.length - 1;
    const name = all.find((b) => b.id === source.id)?.title || source.title || 'Pad';

    try {
      await this.api.deleteButton(source.id);
    } catch (error) {
      this.toast.show(error.message);
      return;
    }

    navigator.vibrate?.(20);
    const message = source.kind === 'folder' && children > 0
      ? `Carpeta «${name}» eliminada con ${children} ${children === 1 ? 'elemento' : 'elementos'}`
      : `«${name}» eliminado`;

    this.toast.show(message, UNDO_WINDOW_MS, {
      action: {
        label: 'Deshacer',
        onClick: async () => {
          try {
            await this.api.restoreButtons(snapshot);
            this.toast.show(`«${name}» restaurado`, 1500);
          } catch (error) {
            this.toast.show(error.message);
          }
        }
      }
    });
  }

  /** El botón y todo lo que contiene (a cualquier nivel), padres antes que hijos */
  #collectWithDescendants(rootId) {
    const all = this.store.state.buttons;
    const root = all.find((b) => b.id === rootId);
    if (!root) return [];
    const result = [root];
    for (let i = 0; i < result.length; i += 1) {
      for (const b of all) {
        if (b.parentId === result[i].id) result.push(b);
      }
    }
    return result;
  }

  render({ pageDirection = 0 } = {}) {
    const allButtons = this.store.state.buttons;

    // Si la carpeta abierta ya no existe (p. ej. se borró desde otro dispositivo), vuelve a Inicio
    if (this.currentFolderId) {
      const folder = allButtons.find((b) => b.id === this.currentFolderId);
      if (!folder || folder.action?.type !== 'folder') this.currentFolderId = null;
    }

    const folderId = this.currentFolderId;
    const buttons = allButtons.filter((b) => (b.parentId ?? null) === folderId);
    const childCounts = new Map();
    for (const b of allButtons) {
      if (b.parentId) childCounts.set(b.parentId, (childCounts.get(b.parentId) || 0) + 1);
    }
    this.childCounts = childCounts;

    // Páginas de 12: tantas como hagan falta para el slot más alto, y una más vacía
    // cuando todas están llenas para que siempre haya dónde asignar un botón nuevo
    const bySlot = new Map(buttons.map((b) => [b.slot, b]));
    const highestSlot = buttons.reduce((max, b) => Math.max(max, b.slot), -1);
    let pageCount = Math.max(1, Math.ceil((highestSlot + 1) / PAGE_SIZE));
    const allPagesFull = buttons.length >= pageCount * PAGE_SIZE &&
      Array.from({ length: pageCount * PAGE_SIZE }, (_, i) => bySlot.has(i)).every(Boolean);
    if (allPagesFull) pageCount += 1;
    this.pageCount = pageCount;
    this.currentPage = Math.min(this.currentPage, pageCount - 1);
    const firstSlot = this.currentPage * PAGE_SIZE;

    const update = () => {
      this.#renderBreadcrumb();
      this.#applyLayoutVars();

      const nextNodes = [];
      const nextCache = new Map();

      for (let slot = firstSlot; slot < firstSlot + PAGE_SIZE; slot += 1) {
        const buttonData = bySlot.get(slot) || null;
        const cacheKey = buttonData ? `btn:${buttonData.id}` : `empty:${folderId ?? ''}:${slot}`;
        let tileEl = this.tileCache.get(cacheKey);

        if (!tileEl) {
          tileEl = this.#createTileElement(slot, buttonData);
        } else {
          this.#updateTileElement(tileEl, slot, buttonData);
        }

        nextCache.set(cacheKey, tileEl);
        nextNodes.push(tileEl);
      }

      this.tileCache = nextCache;
      this.gridEl.replaceChildren(...nextNodes);

      // Si se pasa de página arrastrando un pad, su origen sigue atenuado al volver
      const draggedId = this.drag?.dragSourceId;
      if (draggedId) {
        this.gridEl.querySelector(`.deck-tile[data-button-id="${CSS.escape(draggedId)}"]`)
          ?.classList.add('is-drag-source');
      }
    };

    if (pageDirection) {
      // Cambio de página: la grilla nueva entra desde el lado hacia el que giró la rueda
      update();
      this.#animatePageIn(pageDirection);
    } else {
      runScopedTransition(this.gridEl, update);
    }
    this.pager?.update(pageCount, this.currentPage);
  }

  #animatePageIn(direction) {
    if (!this.gridEl.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.pageAnim?.cancel();
    this.pageAnim = this.gridEl.animate(
      [
        { translate: `0 ${direction * 36}px`, opacity: 0, filter: 'blur(3px)' },
        { translate: '0 0', opacity: 1, filter: 'blur(0)' }
      ],
      { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }

  #createTileElement(slot, buttonData) {
    const tile = document.createElement('div');
    tile.className = 'deck-tile';
    this.#updateTileElement(tile, slot, buttonData);
    return tile;
  }

  #updateTileElement(tile, slot, buttonData) {
    const isFolder = buttonData?.action?.type === 'folder';
    const childCount = isFolder ? this.childCounts.get(buttonData.id) || 0 : 0;
    const signature = JSON.stringify({ slot, data: buttonData, childCount, folder: this.currentFolderId });
    if (tile.dataset.signature === signature) return;
    tile.dataset.signature = signature;

    // Metadatos para arrastrar y soltar
    tile.dataset.slot = String(slot);
    tile.dataset.kind = !buttonData ? 'empty' : isFolder ? 'folder' : 'button';
    tile.dataset.buttonId = buttonData?.id || '';
    tile.dataset.title = buttonData?.title || '';

    const slotCode = String(slot + 1).padStart(2, '0');

    // Pad vacío interactivo (+ ASIGNAR)
    if (!buttonData) {
      const emptyBtn = document.createElement('button');
      emptyBtn.type = 'button';
      emptyBtn.className = 'deck-btn deck-btn--empty';
      emptyBtn.setAttribute('aria-label', `Asignar botón en espacio ${slotCode}`);
      emptyBtn.innerHTML = `
        <div class="pad-top">
          <span class="pad-index">${slotCode}</span>
          <span class="pad-index">SLOT</span>
        </div>
        <div class="pad-center">
          <span class="icon deck-empty-plus" aria-hidden="true"></span>
          <span class="deck-empty-label">Asignar</span>
        </div>
        <div class="pad-bottom">
          <span>VACÍO</span>
          <span>--</span>
        </div>
      `;
      emptyBtn.addEventListener('click', () => {
        this.onOpenEditor({ slot, parentId: this.currentFolderId, button: null });
      });

      tile.replaceChildren(emptyBtn);
      return;
    }

    const hasPhoto = buttonData.image?.type === 'upload' || buttonData.image?.type === 'url';
    const typeTag = ACTION_TYPE_TAG[buttonData.action?.type] || 'CMD';
    const statusText = isFolder ? `${childCount} ${childCount === 1 ? 'ITEM' : 'ITEMS'}` : 'RDY';

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = hasPhoto ? 'deck-btn deck-btn--has-image' : 'deck-btn';
    if (isFolder) {
      actionBtn.classList.add('deck-btn--folder');
      actionBtn.setAttribute('aria-label', `Abrir carpeta ${buttonData.title} (${childCount} elementos)`);
    }

    // Cabecera común: índice + LED de estado
    const topRow = document.createElement('div');
    topRow.className = 'pad-top';
    topRow.innerHTML = `
      <span class="pad-index">${slotCode}</span>
      <span class="pad-led" aria-hidden="true"></span>
    `;

    if (hasPhoto) {
      // Modo imagen a fondo completo con degradado negro inferior para legibilidad
      const bgImg = document.createElement('img');
      bgImg.className = 'deck-btn-bg-img';
      bgImg.src = buttonData.image.value;
      bgImg.alt = '';
      bgImg.loading = 'lazy';

      const footer = document.createElement('div');
      footer.className = 'pad-image-footer';

      const title = document.createElement('span');
      title.className = 'pad-title';
      title.textContent = buttonData.title;

      const bottomRow = document.createElement('div');
      bottomRow.className = 'pad-bottom';
      bottomRow.innerHTML = `<span>${typeTag}</span><span class="pad-status-tag">${statusText}</span>`;

      footer.append(title, bottomRow);
      actionBtn.append(bgImg, topRow, footer);
    } else {
      // Modo pad táctil con ícono SVG vectorial Lucide (mapea automáticamente emojis heredados)
      const center = document.createElement('div');
      center.className = 'pad-center';

      const iconWrap = document.createElement('span');
      iconWrap.className = 'pad-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.innerHTML = getPadIconSvg(buttonData.image?.value);
      center.appendChild(iconWrap);

      const title = document.createElement('span');
      title.className = 'pad-title';
      title.textContent = buttonData.title;
      center.appendChild(title);

      const bottomRow = document.createElement('div');
      bottomRow.className = 'pad-bottom';
      bottomRow.innerHTML = `<span>${typeTag}</span><span class="pad-status-tag">${statusText}</span>`;

      actionBtn.append(topRow, center, bottomRow);
    }

    actionBtn.addEventListener('click', async () => {
      if (isFolder) {
        this.openFolder(buttonData.id);
        return;
      }

      actionBtn.classList.add('is-triggered');
      const statusTag = actionBtn.querySelector('.pad-status-tag');
      if (statusTag) statusTag.textContent = 'RUN';

      setTimeout(() => {
        actionBtn.classList.remove('is-triggered');
        if (statusTag) statusTag.textContent = 'RDY';
      }, 360);

      try {
        const res = await this.api.executeButton(buttonData.id);
        this.onActionExecuted?.();
        if (res.message) {
          this.toast.show(res.message, 1500);
        }
      } catch (error) {
        this.toast.show(error.message);
      }
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'icon deck-edit-btn';
    editBtn.setAttribute('aria-label', `Editar ${buttonData.title}`);
    editBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      this.onOpenEditor({ slot, parentId: this.currentFolderId, button: buttonData });
    });

    tile.replaceChildren(actionBtn, editBtn);
  }
}
