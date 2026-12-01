/**
 * Almacén persistente de configuración de usuario (Hero activo, grilla y botones).
 * Utiliza escritura atómica para evitar archivos corruptos ante cierres inesperados.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG_FILE, DATA_DIR, GRID_PRESETS, UPLOADS_DIR } from '../config.mjs';

const LEGACY_EMOJI_TO_LUCIDE = {
  '⌨️': 'terminal',
  '⌨': 'terminal',
  '💻': 'terminal',
  '📸': 'camera',
  '📷': 'camera',
  '🎙️': 'mic',
  '🎙': 'mic',
  '🎤': 'mic',
  '🖥️': 'monitor',
  '🖥': 'monitor',
  '🪟': 'layers',
  '🌐': 'globe',
  '🎵': 'music',
  '🎶': 'music',
  '🔊': 'volume',
  '🔉': 'volume',
  '🔇': 'volume',
  '⚡': 'bolt',
  '🔒': 'lock',
  '🔐': 'lock',
  '📁': 'folder',
  '📂': 'folder',
  '▶️': 'play',
  '▶': 'play',
  '⏸️': 'pause',
  '⏸': 'pause',
  '🌙': 'wave',
  '🔌': 'power',
  '⏻': 'power'
};

/**
 * Genera la configuración inicial por defecto cuando aún no existe config.json.
 * Incluye ejemplos útiles listos para probar en Linux/Hyprland.
 */
export function createDefaultConfig() {
  return {
    hero: '3d',
    grid: {
      preset: '4x3',
      cols: 4,
      rows: 3
    },
    buttons: [
      {
        id: 'btn-terminal',
        parentId: null,
        slot: 0,
        title: 'Terminal',
        image: { type: 'icon', value: 'terminal' },
        action: { type: 'command', value: 'xdg-terminal-exec || kitty || alacritty || foot' }
      },
      {
        id: 'btn-screenshot',
        parentId: null,
        slot: 1,
        title: 'Captura',
        image: { type: 'icon', value: 'camera' },
        action: { type: 'system', value: 'screenshot' }
      },
      {
        id: 'btn-mic',
        parentId: null,
        slot: 2,
        title: 'Silenciar Mic',
        image: { type: 'icon', value: 'mic' },
        action: { type: 'system', value: 'mic-toggle' }
      },
      {
        id: 'btn-ws2',
        parentId: null,
        slot: 3,
        title: 'Espacio 2',
        image: { type: 'icon', value: 'layers' },
        action: { type: 'hyprland', value: 'workspace 2' }
      }
    ]
  };
}

/**
 * Clase encargada de cargar, validar y guardar la configuración en disco.
 */
export class ConfigStore {
  constructor(filePath = CONFIG_FILE) {
    this.filePath = filePath;
    this.state = null;
  }

  /**
   * Inicializa directorios de datos y carga el archivo JSON existente o crea uno nuevo.
   */
  async init() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    if (this.filePath === CONFIG_FILE) {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.mkdir(UPLOADS_DIR, { recursive: true });
    }

    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      this.state = this.#sanitizeState(parsed);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn('[ConfigStore] Configuración corrupta o ilegible, restaurando valores por defecto.');
      }
      this.state = createDefaultConfig();
      await this.#persist();
    }

    return this.getState();
  }

  /** Devuelve una copia segura del estado actual */
  getState() {
    return structuredClone(this.state);
  }

  /**
   * Actualiza el Hero activo ('3d' o 'mascot') y/o el tamaño global de la grilla.
   */
  async updateLayout({ hero, gridPreset }) {
    if (hero === '3d' || hero === 'mascot') {
      this.state.hero = hero;
    }

    if (gridPreset && Object.hasOwn(GRID_PRESETS, gridPreset)) {
      const dims = GRID_PRESETS[gridPreset];
      this.state.grid = {
        preset: gridPreset,
        cols: dims.cols,
        rows: dims.rows
      };
    }

    await this.#persist();
    return this.getState();
  }

  /**
   * Crea un botón nuevo en el slot indicado (o en el primer hueco libre de su carpeta).
   * Los slots son únicos por carpeta (`parentId` + `slot`).
   */
  async upsertButton(payload, id = null) {
    const existing = id ? this.state.buttons.find((b) => b.id === id) : null;
    if (id && !existing) {
      return null;
    }

    // Conserva la carpeta previa al editar si no se especificó otra
    const parentId = payload?.parentId === undefined && existing
      ? existing.parentId
      : this.#resolveParentId(payload?.parentId);

    const clean = this.#sanitizeButton({ ...payload, parentId }, id);

    if (existing) {
      // Mantiene el slot previo si no se especificó otro
      if (payload.slot === undefined) {
        clean.slot = existing.slot;
      }
      // Una carpeta no puede quedar dentro de sí misma ni de un descendiente
      if (clean.parentId && this.#isSelfOrDescendant(existing.id, clean.parentId)) {
        clean.parentId = existing.parentId;
      }
      // Una carpeta que deja de serlo libera su contenido a su carpeta padre
      if (existing.action.type === 'folder' && clean.action.type !== 'folder') {
        this.#releaseChildren(existing.id, clean.parentId);
      }
      const index = this.state.buttons.indexOf(existing);
      this.state.buttons[index] = clean;
    } else {
      // Si el slot ya estaba ocupado en esa carpeta, lo reemplaza de forma limpia
      const occupiedIndex = this.state.buttons.findIndex(
        (b) => b.slot === clean.slot && b.parentId === clean.parentId
      );
      if (occupiedIndex !== -1) {
        const replaced = this.state.buttons[occupiedIndex];
        this.state.buttons.splice(occupiedIndex, 1);
        this.#removeDescendants(replaced.id);
      }
      this.state.buttons.push(clean);
    }

    this.#sortButtons();
    await this.#persist();
    return structuredClone(clean);
  }

  /**
   * Mueve un botón a otra carpeta (`parentId`, null = raíz) y/o slot.
   * Si el slot de destino está ocupado, intercambia posiciones con ese botón.
   */
  async moveButton(id, { parentId = null, slot } = {}) {
    const button = this.state.buttons.find((b) => b.id === id);
    if (!button) return null;

    const targetParent = parentId ?? null;
    if (targetParent !== null) {
      const folder = this.state.buttons.find((b) => b.id === targetParent);
      if (!folder || folder.action.type !== 'folder') {
        throw Object.assign(new Error('La carpeta de destino no existe.'), { statusCode: 400 });
      }
      if (this.#isSelfOrDescendant(button.id, targetParent)) {
        throw Object.assign(new Error('No puedes mover una carpeta dentro de sí misma.'), { statusCode: 400 });
      }
    }

    const hasSlot = Number.isInteger(slot) && slot >= 0;
    if (!hasSlot) {
      if (button.parentId !== targetParent) {
        button.slot = this.#findNextFreeSlot(targetParent);
        button.parentId = targetParent;
      }
    } else {
      const occupant = this.state.buttons.find(
        (b) => b.id !== button.id && b.parentId === targetParent && b.slot === slot
      );
      if (occupant) {
        // Si el ocupante es una carpeta que contiene al botón, el intercambio crearía un ciclo
        if (button.parentId && this.#isSelfOrDescendant(occupant.id, button.parentId)) {
          throw Object.assign(new Error('Movimiento no válido.'), { statusCode: 400 });
        }
        occupant.parentId = button.parentId;
        occupant.slot = button.slot;
      }
      button.parentId = targetParent;
      button.slot = slot;
    }

    this.#sortButtons();
    await this.#persist();
    return structuredClone(button);
  }

  /**
   * Elimina un botón por su identificador. Si es una carpeta, elimina todo su contenido.
   */
  /**
   * Deshacer un borrado: vuelve a crear los botones de una instantánea (con sus ids,
   * carpetas y slots). A diferencia de upsertButton, nunca reemplaza nada: un id que ya
   * existe se ignora y un slot ocupado se cambia por el primer hueco libre.
   * Los padres se restauran antes que sus hijos sin importar el orden recibido; si la
   * carpeta padre ya no existe, el botón vuelve a la raíz.
   */
  async restoreButtons(snapshot) {
    if (!Array.isArray(snapshot)) return [];
    const existingIds = new Set(this.state.buttons.map((b) => b.id));
    const pending = snapshot
      .filter((b) => b && typeof b === 'object' && typeof b.id === 'string' && /^[\w-]{1,80}$/.test(b.id))
      .filter((b) => !existingIds.has(b.id))
      .slice(0, 500);

    const isFolder = (id) => this.state.buttons.some((b) => b.id === id && b.action.type === 'folder');
    const restored = [];
    const restoreOne = (raw, parentId) => {
      const slotTaken = this.state.buttons.some((b) => b.parentId === parentId && b.slot === raw.slot);
      const clean = this.#sanitizeButton({ ...raw, parentId, slot: slotTaken ? undefined : raw.slot }, raw.id);
      this.state.buttons.push(clean);
      restored.push(clean);
    };

    // Pasadas sucesivas: en cada una entra todo lo que ya tiene a su padre disponible
    let progress = true;
    while (pending.length && progress) {
      progress = false;
      for (let i = 0; i < pending.length; i += 1) {
        const raw = pending[i];
        const parentId = typeof raw.parentId === 'string' && raw.parentId ? raw.parentId : null;
        if (parentId && !isFolder(parentId)) continue;
        pending.splice(i, 1);
        i -= 1;
        restoreOne(raw, parentId);
        progress = true;
      }
    }
    // Lo que quedó apuntaba a una carpeta que ya no existe: a la raíz
    for (const raw of pending) restoreOne(raw, null);

    if (restored.length) {
      this.#sortButtons();
      await this.#persist();
    }
    return structuredClone(restored);
  }

  async deleteButton(id) {
    if (!this.state.buttons.some((b) => b.id === id)) {
      return false;
    }
    this.#removeDescendants(id);
    this.state.buttons = this.state.buttons.filter((b) => b.id !== id);
    await this.#persist();
    return true;
  }

  /** Busca un botón por ID */
  getButtonById(id) {
    const found = this.state.buttons.find((b) => b.id === id);
    return found ? structuredClone(found) : null;
  }

  /** Normaliza la estructura completa de configuración leída desde disco */
  #sanitizeState(raw) {
    const defaults = createDefaultConfig();
    const hero = raw?.hero === 'mascot' ? 'mascot' : '3d';
    const presetKey = Object.hasOwn(GRID_PRESETS, raw?.grid?.preset) ? raw.grid.preset : defaults.grid.preset;
    const dims = GRID_PRESETS[presetKey];

    const buttons = Array.isArray(raw?.buttons)
      ? raw.buttons.map((b, idx) => this.#sanitizeButton({ ...b, slot: b.slot ?? idx }, b.id || `btn-${idx}`))
      : defaults.buttons.map((b) => ({ ...b, parentId: null }));

    // Repara referencias a carpetas inexistentes (o ciclos) enviando el botón a la raíz
    const folderIds = new Set(buttons.filter((b) => b.action.type === 'folder').map((b) => b.id));
    const byId = new Map(buttons.map((b) => [b.id, b]));
    for (const b of buttons) {
      if (b.parentId && !folderIds.has(b.parentId)) b.parentId = null;
    }
    for (const b of buttons) {
      const seen = new Set([b.id]);
      let cursor = b.parentId;
      while (cursor) {
        if (seen.has(cursor)) {
          b.parentId = null;
          break;
        }
        seen.add(cursor);
        cursor = byId.get(cursor)?.parentId ?? null;
      }
    }

    return {
      hero,
      grid: { preset: presetKey, cols: dims.cols, rows: dims.rows },
      buttons
    };
  }

  /** Valida y limpia los campos de un botón individual */
  #sanitizeButton(payload, forcedId = null) {
    const parentId = typeof payload?.parentId === 'string' && payload.parentId
      ? payload.parentId.slice(0, 80)
      : null;
    const slot = Number.isInteger(payload?.slot) && payload.slot >= 0
      ? payload.slot
      : this.#findNextFreeSlot(parentId);

    const rawImageType = payload?.image?.type;
    const rawImageValue = String(payload?.image?.value || '').trim().slice(0, 500);

    let imageType = ['icon', 'url', 'upload'].includes(rawImageType) ? rawImageType : 'icon';
    let imageValue = rawImageValue || 'bolt';

    if (rawImageType === 'emoji' || LEGACY_EMOJI_TO_LUCIDE[rawImageValue]) {
      imageType = 'icon';
      imageValue = LEGACY_EMOJI_TO_LUCIDE[rawImageValue] || 'bolt';
    }

    const actionType = ['app', 'shortcut', 'hyprland', 'system', 'url', 'command', 'folder'].includes(payload?.action?.type)
      ? payload.action.type
      : 'command';

    if (actionType === 'folder' && !rawImageValue) {
      imageValue = 'folder';
    }

    return {
      id: forcedId || payload?.id || `btn-${crypto.randomUUID().slice(0, 8)}`,
      parentId,
      slot,
      title: String(payload?.title || (actionType === 'folder' ? 'Carpeta' : 'Acción')).trim().slice(0, 40),
      image: {
        type: imageType,
        value: imageValue
      },
      action: {
        type: actionType,
        value: actionType === 'folder' ? '' : String(payload?.action?.value || '').trim().slice(0, 1000)
      }
    };
  }

  /** Encuentra el índice de celda libre más bajo dentro de una carpeta */
  #findNextFreeSlot(parentId = null) {
    const used = new Set(
      (this.state?.buttons || []).filter((b) => b.parentId === parentId).map((b) => b.slot)
    );
    let slot = 0;
    while (used.has(slot)) slot += 1;
    return slot;
  }

  /** Devuelve el id si corresponde a una carpeta existente, o null (raíz) */
  #resolveParentId(parentId) {
    if (typeof parentId !== 'string' || !parentId) return null;
    const folder = this.state.buttons.find((b) => b.id === parentId);
    return folder?.action.type === 'folder' ? parentId : null;
  }

  /** ¿`candidateId` es la carpeta `folderId` o está contenida (a cualquier nivel) en ella? */
  #isSelfOrDescendant(folderId, candidateId) {
    const byId = new Map(this.state.buttons.map((b) => [b.id, b]));
    const seen = new Set();
    let cursor = candidateId;
    while (cursor && !seen.has(cursor)) {
      if (cursor === folderId) return true;
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    return false;
  }

  /** Elimina recursivamente todo el contenido de una carpeta */
  #removeDescendants(folderId) {
    const doomed = new Set();
    const stack = [folderId];
    while (stack.length) {
      const current = stack.pop();
      for (const b of this.state.buttons) {
        if (b.parentId === current && !doomed.has(b.id)) {
          doomed.add(b.id);
          stack.push(b.id);
        }
      }
    }
    if (doomed.size) {
      this.state.buttons = this.state.buttons.filter((b) => !doomed.has(b.id));
    }
  }

  /** Mueve los hijos directos de una carpeta a otra, en huecos libres */
  #releaseChildren(folderId, newParentId) {
    for (const child of this.state.buttons.filter((b) => b.parentId === folderId)) {
      child.slot = this.#findNextFreeSlot(newParentId);
      child.parentId = newParentId;
    }
  }

  #sortButtons() {
    this.state.buttons.sort((a, b) => a.slot - b.slot);
  }

  /** Escribe primero en un archivo temporal y luego renombra atómicamente */
  async #persist() {
    const tempFile = `${this.filePath}.tmp`;
    await fs.writeFile(tempFile, JSON.stringify(this.state, null, 2), 'utf8');
    await fs.rename(tempFile, this.filePath);
  }
}
