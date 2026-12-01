/**
 * Editor visual simple para configurar botones de la matriz táctil.
 * Permite elegir íconos vectoriales técnicos, subir imagen (con vista previa del
 * degradado negro inferior) o asignar fácilmente apps, sistema, Hyprland, atajos o comandos.
 */

import { getPadIconSvg, PAD_ICON_KEYS, resolveLucideKey } from '../core/icons.js';

const SYSTEM_PRESETS = [
  { label: 'Captura de pantalla', title: 'Captura', icon: 'camera', value: 'screenshot' },
  { label: 'Silenciar Micrófono', title: 'Silenciar Mic', icon: 'mic', value: 'mic-toggle' },
  { label: 'Silenciar Audio', title: 'Silenciar', icon: 'volume', value: 'volume-mute' },
  { label: 'Subir Volumen (+5%)', title: 'Vol +', icon: 'volume', value: 'volume-step:5' },
  { label: 'Bajar Volumen (-5%)', title: 'Vol -', icon: 'volume', value: 'volume-step:-5' },
  { label: 'Cambiar Salida Audio', title: 'Salida Audio', icon: 'sliders', value: 'audio-sink-next' },
  { label: 'Play / Pause Música', title: 'Play / Pause', icon: 'play', value: 'media-play-pause' },
  { label: 'Siguiente Canción', title: 'Siguiente', icon: 'music', value: 'media-next' },
  { label: 'Luz Nocturna', title: 'Luz Nocturna', icon: 'wave', value: 'nightlight-toggle' },
  { label: 'Bloquear Pantalla', title: 'Bloquear', icon: 'lock', value: 'lock' },
  { label: 'Suspender PC', title: 'Suspender', icon: 'power', value: 'suspend' }
];

const HYPRLAND_PRESETS = [
  { label: 'Ir a Espacio N...', title: 'Espacio 1', icon: 'layers', value: 'workspace 1', kind: 'workspace-goto' },
  { label: 'Mover ventana a Espacio N...', title: 'Mover al 1', icon: 'layers', value: 'movetoworkspace 1', kind: 'workspace-move' },
  { label: 'Pantalla Completa', title: 'Fullscreen', icon: 'gate', value: 'fullscreen 1' },
  { label: 'Ancho Completo (Max)', title: 'Ancho Completo', icon: 'gate', value: 'fullwidth' },
  { label: 'Modo Flotante', title: 'Flotante', icon: 'pulse', value: 'togglefloating' },
  { label: 'Cerrar Ventana', title: 'Cerrar Win', icon: 'power', value: 'killactive' }
];

const SHORTCUT_PRESETS = [
  { label: 'Copiar (Ctrl+C)', title: 'Copiar', icon: 'code', value: 'Ctrl+c' },
  { label: 'Pegar (Ctrl+V)', title: 'Pegar', icon: 'folder', value: 'Ctrl+v' },
  { label: 'Deshacer (Ctrl+Z)', title: 'Deshacer', icon: 'wave', value: 'Ctrl+z' },
  { label: 'Cambiar Ventana (Alt+Tab)', title: 'Alt+Tab', icon: 'layers', value: 'Alt+Tab' },
  { label: 'Nueva Pestaña (Ctrl+T)', title: 'Nueva Tab', icon: 'globe', value: 'Ctrl+t' },
  { label: 'Silenciar Meet (Ctrl+D)', title: 'Mute Meet', icon: 'mic', value: 'Ctrl+d' }
];

export class ActionEditorDialog {
  constructor({ dialogEl, formEl, titleEl, bodyEl, deleteBtn, api, toast }) {
    this.dialog = dialogEl;
    this.form = formEl;
    this.titleEl = titleEl;
    this.body = bodyEl;
    this.deleteBtn = deleteBtn;
    this.api = api;
    this.toast = toast;

    this.appsCache = null;
    this.draft = null;
  }

  init() {
    for (const closeBtn of this.dialog.querySelectorAll('[data-close-editor]')) {
      closeBtn.addEventListener('click', () => this.close());
    }

    this.dialog.addEventListener('click', (event) => {
      if (event.target === this.dialog) this.close();
    });

    this.deleteBtn.addEventListener('click', async () => {
      if (!this.draft?.buttonId) return;
      const wasFolder = this.draft.originalType === 'folder';
      try {
        await this.api.deleteButton(this.draft.buttonId);
        this.close();
        this.toast.show(wasFolder ? 'Carpeta eliminada con su contenido' : 'Botón vaciado');
      } catch (error) {
        this.toast.show(error.message);
      }
    });

    this.form.addEventListener('submit', async (event) => {
      event.preventDefault();
      await this.#save();
    });
  }

  async open({ slot, parentId = null, button }) {
    const rawImg = button?.image;
    const normalizedImage =
      rawImg?.type === 'url' || rawImg?.type === 'upload'
        ? { ...rawImg }
        : { type: 'icon', value: resolveLucideKey(rawImg?.value) };

    this.draft = {
      buttonId: button?.id || null,
      originalType: button?.action?.type || null,
      parentId: button ? button.parentId ?? null : parentId,
      slot,
      title: button?.title || '',
      image: normalizedImage,
      action: button?.action ? { ...button.action } : { type: 'app', value: '' },
      appFilter: ''
    };

    const slotLabel = String(slot + 1).padStart(2, '0');
    const isFolder = button?.action?.type === 'folder';
    this.titleEl.textContent = isFolder
      ? `Editar carpeta ${slotLabel}`
      : button ? `Editar Pad ${slotLabel}` : `Asignar Pad ${slotLabel}`;
    this.deleteBtn.hidden = !button;
    this.deleteBtn.textContent = isFolder ? 'Eliminar carpeta' : 'Vaciar botón';

    this.#render();
    this.dialog.showModal();

    if (!this.appsCache) {
      try {
        this.appsCache = await this.api.listApps();
        if (this.dialog.open && this.draft.action.type === 'app') {
          this.#renderCategoryContent();
        }
      } catch {
        this.appsCache = [];
      }
    }
  }

  close() {
    if (this.dialog.open) {
      this.dialog.close();
    }
  }

  #render() {
    this.body.innerHTML = '';

    // 1. Título del botón
    const titleGroup = document.createElement('div');
    titleGroup.className = 'field-group';
    titleGroup.innerHTML = `<label class="field-label" for="editor-title-input">Título</label>`;
    const titleInput = document.createElement('input');
    titleInput.id = 'editor-title-input';
    titleInput.className = 'field-input';
    titleInput.placeholder = 'Ej: Spotify, Captura, Terminal...';
    titleInput.value = this.draft.title;
    titleInput.required = true;
    titleInput.addEventListener('input', (e) => {
      this.draft.title = e.target.value;
      const previewLabel = this.body.querySelector('.editor-preview-label');
      if (previewLabel) previewLabel.textContent = this.draft.title || 'Vista previa';
    });
    titleGroup.appendChild(titleInput);

    // 2. Apariencia: Íconos SVG vectoriales o Imagen con degradado negro
    const imgGroup = document.createElement('div');
    imgGroup.className = 'field-group';
    imgGroup.innerHTML = `<span class="field-label">Ícono vectorial o Imagen (con degradado negro)</span>`;

    const iconPalette = document.createElement('div');
    iconPalette.className = 'icon-palette';
    for (const key of PAD_ICON_KEYS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-choice';
      btn.setAttribute('aria-label', `Ícono ${key}`);
      if (this.draft.image.type === 'icon' && this.draft.image.value === key) {
        btn.classList.add('is-selected');
      }
      btn.innerHTML = getPadIconSvg(key);
      btn.querySelector('svg').style.width = '18px';
      btn.querySelector('svg').style.height = '18px';
      btn.addEventListener('click', () => {
        this.draft.image = { type: 'icon', value: key };
        this.#render();
      });
      iconPalette.appendChild(btn);
    }

    const uploadRow = document.createElement('div');
    uploadRow.className = 'image-picker-row';

    const fileLabel = document.createElement('label');
    fileLabel.className = 'tab-chip';
    fileLabel.textContent = 'Subir imagen';
    fileLabel.style.cursor = 'pointer';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
    fileInput.hidden = true;
    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const uploaded = await this.api.uploadImage(reader.result);
          this.draft.image = { type: 'upload', value: uploaded.url };
          this.toast.show('Imagen cargada');
          this.#render();
        } catch (err) {
          this.toast.show(err.message);
        }
      };
      reader.readAsDataURL(file);
    });
    fileLabel.appendChild(fileInput);

    const urlInput = document.createElement('input');
    urlInput.className = 'field-input';
    urlInput.style.flex = '1';
    urlInput.placeholder = 'O pega una URL de imagen...';
    urlInput.value =
      this.draft.image.type === 'url' || this.draft.image.type === 'upload'
        ? this.draft.image.value
        : '';
    urlInput.addEventListener('input', (e) => {
      const val = e.target.value.trim();
      if (val) {
        this.draft.image = { type: val.startsWith('/uploads/') ? 'upload' : 'url', value: val };
        this.#renderPreview(previewSlot);
      }
    });

    uploadRow.append(fileLabel, urlInput);

    const previewSlot = document.createElement('div');
    this.#renderPreview(previewSlot);

    imgGroup.append(iconPalette, uploadRow, previewSlot);

    // 3. Función de la PC
    const fnGroup = document.createElement('div');
    fnGroup.className = 'field-group';
    fnGroup.innerHTML = `<span class="field-label">Función en tu PC</span>`;

    const tabs = document.createElement('div');
    tabs.className = 'tabs-row';
    const categories = [
      { id: 'app', label: 'Apps' },
      { id: 'system', label: 'Sistema' },
      { id: 'hyprland', label: 'Hyprland' },
      { id: 'shortcut', label: 'Atajo' },
      { id: 'url', label: 'Web' },
      { id: 'command', label: 'Comando' },
      { id: 'folder', label: 'Carpeta' }
    ];

    for (const cat of categories) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tab-chip';
      if (this.draft.action.type === cat.id) chip.classList.add('is-active');
      chip.textContent = cat.label;
      chip.addEventListener('click', () => {
        this.draft.action.type = cat.id;
        this.draft.action.value = '';
        if (cat.id === 'folder' && this.draft.image.type === 'icon' && this.draft.image.value === 'bolt') {
          this.draft.image = { type: 'icon', value: 'folder' };
        }
        this.#render();
      });
      tabs.appendChild(chip);
    }

    fnGroup.append(tabs);

    // Columna 1: Título, íconos/imagen y botones de selección de función
    const leftCol = document.createElement('div');
    leftCol.className = 'editor-col editor-col--config';
    leftCol.append(titleGroup, imgGroup, fnGroup);

    // Columna 2: Listado o controles según la función seleccionada
    const rightCol = document.createElement('div');
    rightCol.className = 'editor-col editor-col--list';

    this.categoryHeader = document.createElement('span');
    this.categoryHeader.className = 'field-label';

    this.categoryContainer = document.createElement('div');
    this.categoryContainer.className = 'editor-category-content';

    rightCol.append(this.categoryHeader, this.categoryContainer);

    this.body.append(leftCol, rightCol);
    this.#renderCategoryContent();
  }

  #renderPreview(slotEl) {
    slotEl.innerHTML = '';
    if (this.draft.image.type !== 'upload' && this.draft.image.type !== 'url') return;
    const box = document.createElement('div');
    box.className = 'editor-preview-box';

    const img = document.createElement('img');
    img.src = this.draft.image.value;
    img.alt = '';

    const label = document.createElement('span');
    label.className = 'editor-preview-label';
    label.textContent = this.draft.title || 'Vista previa con degradado';

    box.append(img, label);
    slotEl.appendChild(box);
  }

  #renderCategoryContent() {
    if (!this.categoryContainer) return;
    this.categoryContainer.innerHTML = '';
    const { type, value } = this.draft.action;

    const categoryTitles = {
      app: 'Aplicaciones instaladas',
      system: 'Acciones del sistema',
      hyprland: 'Control de Hyprland',
      shortcut: 'Atajos de teclado',
      url: 'Dirección web (URL)',
      command: 'Comando personalizado',
      folder: 'Carpeta'
    };
    if (this.categoryHeader) {
      this.categoryHeader.textContent = categoryTitles[type] || 'Opciones de función';
    }

    if (type === 'folder') {
      const hint = document.createElement('p');
      hint.className = 'editor-folder-hint';
      hint.textContent =
        'Este pad abrirá una carpeta con su propia grilla de botones. ' +
        'Para mover botones dentro, mantén presionado un pad y suéltalo sobre la carpeta.';
      this.categoryContainer.appendChild(hint);
      return;
    }

    if (this.draft.buttonId && this.draft.originalType === 'folder') {
      const warn = document.createElement('p');
      warn.className = 'editor-folder-hint editor-folder-hint--warn';
      warn.textContent = 'Al dejar de ser carpeta, su contenido pasará a la carpeta que la contiene.';
      this.categoryContainer.appendChild(warn);
    }

    if (type === 'app') {
      const search = document.createElement('input');
      search.className = 'field-input';
      search.placeholder = 'Buscar aplicación instalada...';
      search.value = this.draft.appFilter;
      search.addEventListener('input', (e) => {
        this.draft.appFilter = e.target.value;
        this.#renderAppList(listEl);
      });

      const listEl = document.createElement('div');
      listEl.className = 'presets-grid';
      this.#renderAppList(listEl);
      this.categoryContainer.append(search, listEl);
      return;
    }

    if (type === 'system' || type === 'hyprland' || type === 'shortcut') {
      const presets =
        type === 'system' ? SYSTEM_PRESETS :
        type === 'hyprland' ? HYPRLAND_PRESETS : SHORTCUT_PRESETS;

      const wsGotoMatch = type === 'hyprland' ? String(value || '').match(/^workspace\s+(\d+)$/i) : null;
      const wsMoveMatch = type === 'hyprland' ? String(value || '').match(/^movetoworkspace(silent)?\s+(\d+)$/i) : null;
      const activeWsNum = wsGotoMatch ? Number(wsGotoMatch[1]) : wsMoveMatch ? Number(wsMoveMatch[2]) : null;
      const activeWsMode = wsGotoMatch ? 'workspace-goto' : wsMoveMatch ? 'workspace-move' : null;

      const grid = document.createElement('div');
      grid.className = 'presets-grid';
      for (const preset of presets) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'preset-option';
        const isPresetSelected =
          preset.kind === 'workspace-goto'
            ? activeWsMode === 'workspace-goto'
            : preset.kind === 'workspace-move'
              ? activeWsMode === 'workspace-move'
              : value === preset.value;
        if (isPresetSelected) btn.classList.add('is-selected');
        btn.textContent =
          preset.kind === 'workspace-goto' && activeWsMode === 'workspace-goto'
            ? `Ir a Espacio ${activeWsNum}`
            : preset.kind === 'workspace-move' && activeWsMode === 'workspace-move'
              ? `Mover ventana a Espacio ${activeWsNum}`
              : preset.label;
        btn.addEventListener('click', () => {
          const n = activeWsNum || 1;
          const nextValue =
            preset.kind === 'workspace-goto'
              ? `workspace ${n}`
              : preset.kind === 'workspace-move'
                ? `movetoworkspace ${n}`
                : preset.value;
          const nextAutoTitle =
            preset.kind === 'workspace-goto'
              ? `Espacio ${n}`
              : preset.kind === 'workspace-move'
                ? `Mover al ${n}`
                : preset.title;

          this.draft.action.value = nextValue;
          if (!this.draft.title || /^(Espacio|Mover al)\s+\d+$/i.test(this.draft.title.trim())) {
            this.draft.title = nextAutoTitle;
            const titleInput = this.body.querySelector('#editor-title-input');
            if (titleInput) titleInput.value = nextAutoTitle;
          }
          if (this.draft.image.type === 'icon' && this.draft.image.value === 'bolt') {
            this.draft.image = { type: 'icon', value: preset.icon };
          }
          this.#render();
        });
        grid.appendChild(btn);
      }
      this.categoryContainer.appendChild(grid);

      if (type === 'hyprland') {
        const wsPickerGroup = document.createElement('div');
        wsPickerGroup.className = 'ws-picker-group';

        const wsPickerLabel = document.createElement('span');
        wsPickerLabel.className = 'field-label';
        wsPickerLabel.textContent =
          activeWsMode === 'workspace-move'
            ? 'Elegir escritorio (N) al que mover la ventana:'
            : 'Elegir escritorio (Espacio N):';

        const wsRow = document.createElement('div');
        wsRow.className = 'ws-picker-row';
        const modeForDigits = activeWsMode || 'workspace-goto';

        for (let n = 1; n <= 10; n += 1) {
          const numBtn = document.createElement('button');
          numBtn.type = 'button';
          numBtn.className = 'ws-num-btn';
          if (activeWsNum === n) numBtn.classList.add('is-selected');
          numBtn.textContent = String(n);
          numBtn.title = modeForDigits === 'workspace-move' ? `Mover ventana al Espacio ${n}` : `Ir al Espacio ${n}`;
          numBtn.addEventListener('click', () => {
            this.draft.action.value =
              modeForDigits === 'workspace-move' ? `movetoworkspace ${n}` : `workspace ${n}`;
            const autoTitle = modeForDigits === 'workspace-move' ? `Mover al ${n}` : `Espacio ${n}`;
            if (!this.draft.title || /^(Espacio|Mover al)\s+\d+$/i.test(this.draft.title.trim())) {
              this.draft.title = autoTitle;
            }
            if (this.draft.image.type === 'icon' && this.draft.image.value === 'bolt') {
              this.draft.image = { type: 'icon', value: 'layers' };
            }
            this.#render();
          });
          wsRow.appendChild(numBtn);
        }

        const customHyprInput = document.createElement('input');
        customHyprInput.className = 'field-input';
        customHyprInput.placeholder = 'O comando Hyprland (ej: workspace 5, movetoworkspace 3, togglesplit)';
        customHyprInput.value = value;
        customHyprInput.addEventListener('input', (e) => {
          this.draft.action.value = e.target.value;
        });

        wsPickerGroup.append(wsPickerLabel, wsRow);
        this.categoryContainer.append(wsPickerGroup, customHyprInput);
      }

      if (type === 'shortcut') {
        const customInput = document.createElement('input');
        customInput.className = 'field-input';
        customInput.placeholder = 'O escribe un atajo (ej: Ctrl+Shift+T, Super+Return)';
        customInput.value = value;
        customInput.addEventListener('input', (e) => {
          this.draft.action.value = e.target.value;
        });
        this.categoryContainer.appendChild(customInput);
      }
      return;
    }

    const input = document.createElement('input');
    input.className = 'field-input';
    input.placeholder = type === 'url' ? 'https://...' : 'Comando bash (ej: kitty)';
    input.value = value;
    input.addEventListener('input', (e) => {
      this.draft.action.value = e.target.value;
    });
    this.categoryContainer.appendChild(input);
  }

  #renderAppList(listEl) {
    listEl.innerHTML = '';
    if (!this.appsCache) {
      listEl.textContent = 'Escaneando aplicaciones...';
      return;
    }
    const q = this.draft.appFilter.trim().toLowerCase();
    const filtered = this.appsCache
      .filter((app) => !q || app.name.toLowerCase().includes(q));

    for (const app of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-option';
      if (this.draft.action.value === app.exec) btn.classList.add('is-selected');
      btn.textContent = app.name;
      btn.addEventListener('click', () => {
        this.draft.action.value = app.exec;
        if (!this.draft.title) {
          this.draft.title = app.name.slice(0, 24);
          const titleInput = this.body.querySelector('#editor-title-input');
          if (titleInput) titleInput.value = this.draft.title;
        }
        this.#render();
      });
      listEl.appendChild(btn);
    }
  }

  async #save() {
    if (!this.draft.title.trim()) {
      this.toast.show('Escribe un título para el botón');
      return;
    }
    if (this.draft.action.type !== 'folder' && !this.draft.action.value.trim()) {
      this.toast.show('Selecciona o escribe una función');
      return;
    }

    const payload = {
      parentId: this.draft.parentId,
      slot: this.draft.slot,
      title: this.draft.title.trim(),
      image: this.draft.image,
      action: this.draft.action
    };

    try {
      if (this.draft.buttonId) {
        await this.api.updateButton(this.draft.buttonId, payload);
        this.toast.show('Pad actualizado');
      } else {
        await this.api.createButton(payload);
        this.toast.show(this.draft.action.type === 'folder' ? 'Carpeta creada' : 'Pad guardado');
      }
      this.close();
    } catch (error) {
      this.toast.show(error.message);
    }
  }
}
