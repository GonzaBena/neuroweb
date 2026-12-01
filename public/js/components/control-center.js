/**
 * Centro de Control a pantalla completa (OLED + lima).
 * Workspaces de Hyprland + ventana activa, conectividad, reproductor MPRIS,
 * sonido (volumen, fuentes por aplicación y salida) y ajustes rápidos (brillo, micrófono, captura,
 * no molestar, pantalla completa). Los sliders son `<input type="range">` nativos.
 */

import { getPadIconSvg } from '../core/icons.js';

const SEND_INTERVAL_MS = 85;

function formatSeconds(sec) {
  const safe = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function connTile({ action, ref, icon, name, sub, label }) {
  const actionAttr = action ? `data-cc-action="${action}"` : '';
  const labelAttr = label ? `aria-label="${label}"` : '';
  return `
    <button type="button" class="cc-conn-tile" ${actionAttr} ${labelAttr} data-ref="${ref}-tile">
      <span class="cc-conn-circle" aria-hidden="true">${getPadIconSvg(icon)}</span>
      <span class="cc-conn-text">
        <span class="cc-conn-name">${name}</span>
        <span class="cc-conn-sub" data-ref="${ref}-sub">${sub}</span>
      </span>
      <span class="cc-conn-led" aria-hidden="true"></span>
    </button>`;
}

function rangeControl({ key, icon, label, min, muteAction, muteTitle }) {
  const title = muteAction
    ? `<button type="button" class="cc-range-title" data-cc-action="${muteAction}" title="${muteTitle}">${getPadIconSvg(icon)}<span>${label}</span></button>`
    : `<span class="cc-range-title">${getPadIconSvg(icon)}<span>${label}</span></span>`;
  return `
    <div class="cc-range">
      <div class="cc-range-head">
        ${title}
        <output class="cc-range-val" for="cc-range-${key}" data-ref="${key}-val">--</output>
      </div>
      <input type="range" class="cc-range-input" id="cc-range-${key}" data-range="${key}"
        min="${min}" max="100" step="1" value="50" aria-label="${label}">
    </div>`;
}

export class ControlCenter {
  constructor({ store, api, containerEl, toast }) {
    this.store = store;
    this.api = api;
    this.container = containerEl;
    this.toast = toast;

    this.refs = null;
    this.dragging = { volume: false, brightness: false, mic: false };
    this.lastSentAt = { volume: 0, brightness: 0, mic: 0 };
    /** Filas de fuentes por aplicación, indexadas por clave de app */
    this.streamRows = new Map();
  }

  init() {
    this.#buildDom();
    this.store.addEventListener('system-change', () => {
      this.#renderStatus(this.store.systemStatus);
    });
    this.#renderStatus(this.store.systemStatus);
  }

  #buildDom() {
    this.container.innerHTML = `
      <!-- 1. Escritorios de Hyprland -->
      <section class="cc-panel cc-ws-bar" aria-label="Escritorios">
        <span class="cc-ws-label">Escritorios</span>
        <div class="cc-ws-pills" data-ref="ws-pills"></div>
        <div class="cc-active-win" data-ref="active-win">Escritorio</div>
      </section>

      <!-- 2. Bloques principales -->
      <div class="cc-main-grid">
        <section class="cc-panel cc-panel--connectivity" aria-labelledby="cc-conn-title">
          <div class="cc-panel-head">
            <h2 class="cc-panel-title" id="cc-conn-title">${getPadIconSvg('pulse')} Conectividad</h2>
          </div>
          <div class="cc-conn-grid">
            ${connTile({ action: 'wifi-toggle', ref: 'wifi', icon: 'wifi', name: 'Wi-Fi', sub: '…' })}
            ${connTile({ action: 'bluetooth-toggle', ref: 'bt', icon: 'bluetooth', name: 'Bluetooth', sub: '…' })}
            ${connTile({ ref: 'vpn', icon: 'globe', name: 'VPN', sub: 'Inactiva', label: 'Estado de VPN' })}
            ${connTile({ action: 'airplane-toggle', ref: 'airplane', icon: 'plane', name: 'Modo avión', sub: 'Desactivado' })}
            ${connTile({ action: 'mic-toggle', ref: 'mic', icon: 'mic', name: 'Micrófono', sub: 'Activo' })}
            ${connTile({ action: 'nightlight-toggle', ref: 'night', icon: 'moon', name: 'Luz nocturna', sub: 'Desactivada' })}
          </div>
        </section>

        <section class="cc-panel cc-media-panel" data-ref="media-panel" aria-label="Reproductor multimedia">
          <img class="cc-media-bg" data-ref="media-bg" alt="" hidden>

          <div class="cc-panel-head cc-media-layer">
            <span class="cc-mono-badge" data-ref="media-state"><span class="cc-status-led" aria-hidden="true"></span><span>Sin reproductor</span></span>
          </div>

          <div class="cc-media-body cc-media-layer">
            <button type="button" class="cc-media-art" data-ref="media-art" aria-label="Ir al escritorio del reproductor" title="Ir al reproductor">${getPadIconSvg('music')}</button>
            <div class="cc-media-title" data-ref="media-title">Sin reproducción</div>
            <div class="cc-media-artist" data-ref="media-artist">Abre un reproductor</div>
          </div>

          <div class="cc-media-progress-wrap cc-media-layer">
            <input type="range" class="cc-media-seek" data-ref="media-bar" min="0" max="0" step="1" value="0" aria-label="Posición de la canción" disabled>
            <div class="cc-media-times">
              <span data-ref="media-pos">00:00</span>
              <span data-ref="media-len">--:--</span>
            </div>
          </div>

          <div class="cc-media-controls cc-media-layer">
            <button type="button" class="icon cc-media-skip cc-media-skip--prev" data-cc-action="media-previous" aria-label="Anterior"></button>
            <button type="button" class="icon cc-media-play" data-cc-action="media-play-pause" data-ref="media-play-btn" aria-label="Reproducir o pausar"></button>
            <button type="button" class="icon cc-media-skip cc-media-skip--next" data-cc-action="media-next" aria-label="Siguiente"></button>
          </div>
        </section>

        <section class="cc-panel cc-audio-panel" aria-labelledby="cc-audio-title">
          <div class="cc-panel-head">
            <h2 class="cc-panel-title" id="cc-audio-title">${getPadIconSvg('wave')} Sonido</h2>
            <button type="button" class="cc-sink-switch" data-ref="sink-switch" title="Cambiar salida de audio">
              <span class="cc-sink-switch-name" data-ref="sink-switch-name">Salida</span>
              ${getPadIconSvg('chevron-right')}
            </button>
          </div>
          ${rangeControl({ key: 'volume', icon: 'volume', label: 'Volumen', min: 0, muteAction: 'volume-mute', muteTitle: 'Silenciar o activar el sonido' })}
          <h3 class="cc-subhead">Fuentes</h3>
          <div class="cc-streams-list" data-ref="streams-list"></div>
        </section>
      </div>

      <!-- 3. Ajustes rápidos -->
      <section class="cc-panel cc-quick-panel" aria-labelledby="cc-quick-title">
        <div class="cc-panel-head">
          <h2 class="cc-panel-title" id="cc-quick-title">${getPadIconSvg('sliders')} Ajustes rápidos</h2>
        </div>
        <div class="cc-quick-grid">
          ${rangeControl({ key: 'brightness', icon: 'sun', label: 'Brillo', min: 5 })}
          ${rangeControl({ key: 'mic', icon: 'mic', label: 'Micrófono', min: 0, muteAction: 'mic-toggle', muteTitle: 'Silenciar o activar el micrófono' })}
          <div class="cc-quick-actions">
            <button type="button" class="cc-mini-action" data-cc-action="screenshot">
              ${getPadIconSvg('camera')}<span>Captura</span>
            </button>
            <button type="button" class="cc-mini-action" data-cc-action="dnd-toggle" data-ref="dnd-btn" aria-pressed="false">
              ${getPadIconSvg('bell-off')}<span>No molestar</span>
            </button>
            <button type="button" class="cc-mini-action" data-cc-action="hyprland-fullscreen">
              ${getPadIconSvg('maximize')}<span>Pantalla completa</span>
            </button>
          </div>
        </div>
      </section>
    `;

    const $ = (sel) => this.container.querySelector(sel);
    const ref = (name) => $(`[data-ref="${name}"]`);
    this.refs = {
      wsPills: ref('ws-pills'),
      activeWin: ref('active-win'),
      wifiTile: ref('wifi-tile'),
      wifiSub: ref('wifi-sub'),
      btTile: ref('bt-tile'),
      btSub: ref('bt-sub'),
      vpnTile: ref('vpn-tile'),
      vpnSub: ref('vpn-sub'),
      airplaneTile: ref('airplane-tile'),
      airplaneSub: ref('airplane-sub'),
      micTile: ref('mic-tile'),
      micSub: ref('mic-sub'),
      nightTile: ref('night-tile'),
      nightSub: ref('night-sub'),
      mediaPanel: ref('media-panel'),
      mediaState: ref('media-state'),
      mediaBg: ref('media-bg'),
      mediaArt: ref('media-art'),
      mediaTitle: ref('media-title'),
      mediaArtist: ref('media-artist'),
      mediaBar: ref('media-bar'),
      mediaPos: ref('media-pos'),
      mediaLen: ref('media-len'),
      mediaPlayBtn: ref('media-play-btn'),
      sinkSwitch: ref('sink-switch'),
      sinkSwitchName: ref('sink-switch-name'),
      streamsList: ref('streams-list'),
      dndBtn: ref('dnd-btn'),
      ranges: {
        volume: { input: $('[data-range="volume"]'), val: ref('volume-val') },
        brightness: { input: $('[data-range="brightness"]'), val: ref('brightness-val') },
        mic: { input: $('[data-range="mic"]'), val: ref('mic-val') }
      }
    };

    // Botones de acción directa
    for (const btn of this.container.querySelectorAll('[data-cc-action]')) {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.ccAction;
        try {
          const res = await this.api.sendSystemAction(action);
          if (res.message) this.toast.show(res.message, 1500);
        } catch (error) {
          this.toast.show(error.message);
        }
      });
    }

    this.#bindMediaSeek();

    // Salida: un solo botón que rota entre los dispositivos disponibles
    this.refs.sinkSwitch.addEventListener('click', async () => {
      try {
        const res = await this.api.sendSystemAction('audio-sink-next');
        this.toast.show(res.status?.audio?.sinkLabel || res.message, 1500);
      } catch (error) {
        this.toast.show(error.message);
      }
    });

    // Portada: enfoca la ventana del reproductor (cambia a su escritorio)
    this.refs.mediaArt.addEventListener('click', async () => {
      try {
        const res = await this.api.sendSystemAction('media-focus-player');
        if (res?.message) this.toast.show(res.message, 1200);
      } catch (error) {
        this.toast.show(error.message);
      }
    });

    this.#bindRange('volume', 'volume-set');
    this.#bindRange('brightness', 'brightness-set');
    this.#bindRange('mic', 'mic-volume-set');
  }

  /** Refleja un valor en el input nativo y en la etiqueta visible */
  #setRange(key, value, text = `${value}%`) {
    const { input, val } = this.refs.ranges[key];
    input.value = String(value);
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    input.style.setProperty('--p', String((Number(input.value) - min) / (max - min)));
    val.textContent = text;
  }

  #bindRange(key, actionName) {
    const { input } = this.refs.ranges[key];

    const send = (force) => {
      const now = performance.now();
      if (!force && now - this.lastSentAt[key] < SEND_INTERVAL_MS) return;
      this.lastSentAt[key] = now;
      this.api.sendSystemAction(actionName, Number(input.value)).catch(() => {});
    };

    // Mientras se arrastra, el estado que llega del servidor no pisa el valor local
    input.addEventListener('pointerdown', () => { this.dragging[key] = true; });
    input.addEventListener('input', () => {
      this.#setRange(key, Number(input.value));
      send(false);
    });
    input.addEventListener('change', () => {
      this.dragging[key] = false;
      send(true);
    });
    input.addEventListener('pointercancel', () => { this.dragging[key] = false; });
  }

  /** Barra de progreso (input range nativo): clic o arrastre para adelantar/retroceder */
  #bindMediaSeek() {
    const bar = this.refs.mediaBar;
    this.mediaSeek = { dragging: false, holdUntil: 0 };

    const release = () => { this.mediaSeek.dragging = false; };
    bar.addEventListener('pointerdown', () => { this.mediaSeek.dragging = true; });
    bar.addEventListener('pointercancel', release);
    bar.addEventListener('lostpointercapture', release);

    // Mientras se arrastra solo se actualiza la vista local
    bar.addEventListener('input', () => {
      this.#paintMediaProgress(Number(bar.value), Number(bar.max));
    });

    // Al soltar (o con flechas del teclado) se envía la nueva posición
    bar.addEventListener('change', async () => {
      release();
      const sec = Number(bar.value);
      this.#paintMediaProgress(sec, Number(bar.max));
      // Evita que el siguiente estado (con la posición vieja) haga saltar la barra
      this.mediaSeek.holdUntil = performance.now() + 2500;
      try {
        await this.api.sendSystemAction('media-seek', sec);
      } catch (error) {
        this.toast.show(error.message);
      }
    });
  }

  #paintMediaProgress(sec, lengthSec) {
    const ratio = lengthSec > 0 ? Math.min(1, Math.max(0, sec / lengthSec)) : 0;
    this.refs.mediaBar.style.setProperty('--p', String(ratio));
    this.refs.mediaPos.textContent = formatSeconds(sec);
  }

  #renderStatus(status) {
    if (!status || !this.refs) return;

    // 1. Escritorios 1..9 y ventana activa
    const hypr = status.hyprland || {};
    const occupiedSet = new Set(hypr.occupied || []);
    const wsKey = `${hypr.activeId}:${(hypr.occupied || []).join(',')}`;
    if (this.refs.wsPills.dataset.key !== wsKey) {
      this.refs.wsPills.dataset.key = wsKey;
      this.refs.wsPills.innerHTML = '';
      for (const wsId of (hypr.workspaces || [1, 2, 3, 4, 5, 6, 7, 8, 9])) {
        const wsBtn = document.createElement('button');
        wsBtn.type = 'button';
        wsBtn.className = 'cc-ws-btn';
        const isActive = wsId === hypr.activeId;
        if (isActive) wsBtn.classList.add('is-active');
        if (occupiedSet.has(wsId)) wsBtn.classList.add('is-occupied');
        wsBtn.setAttribute('aria-label', `Escritorio ${wsId}${occupiedSet.has(wsId) ? ', con ventanas' : ''}`);
        if (isActive) wsBtn.setAttribute('aria-current', 'true');
        wsBtn.innerHTML = `<span>${wsId}</span><span class="cc-ws-dot" aria-hidden="true"></span>`;
        wsBtn.addEventListener('click', async () => {
          try {
            const res = await this.api.sendSystemAction('hyprland-workspace', wsId);
            if (res?.message) this.toast.show(res.message, 1200);
          } catch (error) {
            this.toast.show(error.message);
          }
        });
        this.refs.wsPills.appendChild(wsBtn);
      }
    }

    const win = hypr.activeWindow;
    this.refs.activeWin.textContent = win
      ? `${win.className ? `${win.className} · ` : ''}${win.title}`
      : 'Sin ventana activa';
    this.refs.activeWin.title = this.refs.activeWin.textContent;

    // 2. Conectividad
    const setTile = (tile, on) => {
      tile.classList.toggle('is-on', on);
      tile.setAttribute('aria-pressed', String(on));
    };

    setTile(this.refs.wifiTile, Boolean(status.wifi?.enabled));
    this.refs.wifiSub.textContent = status.wifi?.enabled ? (status.wifi.ssid || 'Conectado') : 'Desactivado';

    setTile(this.refs.btTile, Boolean(status.bluetooth?.enabled));
    this.refs.btSub.textContent = !status.bluetooth?.available
      ? 'No disponible'
      : status.bluetooth.enabled ? (status.bluetooth.device || 'Activo') : 'Desactivado';

    this.refs.vpnTile.classList.toggle('is-on', Boolean(status.vpn?.enabled));
    this.refs.vpnSub.textContent = status.vpn?.enabled ? (status.vpn.name || 'Conectada') : 'Inactiva';

    setTile(this.refs.airplaneTile, Boolean(status.airplane?.enabled));
    this.refs.airplaneSub.textContent = status.airplane?.enabled ? 'Activado' : 'Desactivado';

    const micAvail = Boolean(status.mic?.available);
    const micOn = micAvail && !status.mic?.muted;
    setTile(this.refs.micTile, micOn);
    this.refs.micSub.textContent = !micAvail ? 'Sin entrada' : status.mic.muted ? 'Silenciado' : 'Activo';

    setTile(this.refs.nightTile, Boolean(status.nightlight?.enabled));
    this.refs.nightSub.textContent = !status.nightlight?.available
      ? 'No disponible'
      : status.nightlight.enabled ? `Activa · ${status.nightlight.temperature || 4000}K` : 'Desactivada';

    // 3. Reproductor MPRIS
    const media = status.media || {};
    this.refs.mediaState.lastElementChild.textContent = !media.available
      ? 'Sin reproductor'
      : media.playing ? 'Reproduciendo' : 'En pausa';
    this.refs.mediaState.classList.toggle('is-idle', !media.playing);
    this.refs.mediaTitle.textContent = media.title || 'Sin reproducción';
    this.refs.mediaArtist.textContent = media.artist || (media.available ? 'Listo' : 'Abre un reproductor');
    this.refs.mediaPlayBtn.classList.toggle('is-playing', Boolean(media.playing));
    this.refs.mediaPlayBtn.setAttribute('aria-label', media.playing ? 'Pausar' : 'Reproducir');

    const seekable = Boolean(media.available && media.lengthSec > 0 && media.canSeek !== false);
    this.refs.mediaArt.disabled = !media.available;

    // No pisa la barra mientras se arrastra o justo después de soltar
    if (!this.mediaSeek.dragging && performance.now() >= this.mediaSeek.holdUntil) {
      const bar = this.refs.mediaBar;
      bar.disabled = !seekable;
      bar.max = String(media.lengthSec || 0);
      bar.value = String(media.positionSec || 0);
      this.#paintMediaProgress(media.available ? (media.positionSec || 0) : 0, media.lengthSec || 0);
    }
    this.refs.mediaLen.textContent = media.lengthSec > 0 ? formatSeconds(media.lengthSec) : '--:--';

    if (media.artPath) {
      this.refs.mediaPanel.classList.add('has-cover');
      if (this.refs.mediaBg.dataset.art !== media.artPath) {
        this.refs.mediaBg.dataset.art = media.artPath;
        this.refs.mediaBg.src = media.artPath;
        this.refs.mediaBg.hidden = false;
      }
      if (this.refs.mediaArt.dataset.art !== media.artPath) {
        this.refs.mediaArt.dataset.art = media.artPath;
        const img = document.createElement('img');
        img.src = media.artPath;
        img.alt = '';
        this.refs.mediaArt.replaceChildren(img);
      }
    } else {
      this.refs.mediaPanel.classList.remove('has-cover');
      if (this.refs.mediaBg.dataset.art) {
        delete this.refs.mediaBg.dataset.art;
        this.refs.mediaBg.removeAttribute('src');
        this.refs.mediaBg.hidden = true;
      }
      if (this.refs.mediaArt.dataset.art) {
        delete this.refs.mediaArt.dataset.art;
        this.refs.mediaArt.innerHTML = getPadIconSvg('music');
      }
    }

    // 4. Salida (botón único) y fuentes por aplicación
    const sinks = status.audio?.sinks || [];
    this.refs.sinkSwitchName.textContent = sinks.length ? (status.audio?.sinkLabel || 'Salida') : 'Sin salida';
    this.refs.sinkSwitch.title = sinks.length > 1
      ? `Salida: ${status.audio?.sinkLabel} · tocar para cambiar`
      : `Salida: ${status.audio?.sinkLabel || 'ninguna'}`;
    this.refs.sinkSwitch.disabled = sinks.length < 2;
    this.#renderStreams(status.audio?.streams || []);

    const dndOn = Boolean(status.dnd?.enabled);
    this.refs.dndBtn.classList.toggle('is-active', dndOn);
    this.refs.dndBtn.setAttribute('aria-pressed', String(dndOn));

    // 5. Sliders
    const { volume, brightness, mic } = this.refs.ranges;
    const muted = Boolean(status.audio?.muted);
    volume.input.classList.toggle('is-muted', muted);
    if (!this.dragging.volume) {
      const vol = status.audio?.volume ?? 50;
      this.#setRange('volume', vol, muted ? `Silenciado · ${vol}%` : `${vol}%`);
    }

    const brightAvail = Boolean(status.brightness?.available);
    brightness.input.disabled = !brightAvail;
    if (!this.dragging.brightness) {
      this.#setRange('brightness', brightAvail ? status.brightness.value : 5, brightAvail ? `${status.brightness.value}%` : 'No disponible');
    }

    mic.input.disabled = !micAvail;
    mic.input.classList.toggle('is-muted', micAvail && Boolean(status.mic?.muted));
    if (!this.dragging.mic) {
      const mv = micAvail ? (status.mic.volume ?? 0) : 0;
      this.#setRange('mic', mv, !micAvail ? 'No disponible' : status.mic.muted ? `Silenciado · ${mv}%` : `${mv}%`);
    }
  }

  /** Sincroniza las filas de fuentes (una por aplicación que reproduce audio) */
  #renderStreams(streams) {
    const list = this.refs.streamsList;
    const seen = new Set();

    for (const stream of streams) {
      seen.add(stream.key);
      let row = this.streamRows.get(stream.key);
      if (!row) {
        row = this.#createStreamRow(stream);
        this.streamRows.set(stream.key, row);
      }
      row.stream = stream;
      row.title.setAttribute('aria-pressed', String(stream.muted));
      row.el.classList.toggle('is-idle', !stream.playing);
      row.input.classList.toggle('is-muted', stream.muted);
      if (!row.dragging) this.#setStreamValue(row, stream.volume);
    }

    for (const [key, row] of this.streamRows) {
      if (!seen.has(key)) {
        row.el.remove();
        this.streamRows.delete(key);
      }
    }

    // Respeta el orden alfabético del servidor
    const ordered = streams.map((s) => this.streamRows.get(s.key).el);
    if (ordered.some((el, i) => list.children[i] !== el)) list.replaceChildren(...ordered);

    if (streams.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'cc-stream-empty';
      empty.textContent = 'Ninguna aplicación está reproduciendo sonido';
      list.replaceChildren(empty);
    }
  }

  #setStreamValue(row, value) {
    row.input.value = String(value);
    row.input.style.setProperty('--p', String(Number(row.input.value) / 100));
    row.val.textContent = row.stream?.muted ? `Silenciado · ${value}%` : `${value}%`;
  }

  #createStreamRow(stream) {
    const el = document.createElement('div');
    el.className = 'cc-range cc-stream';
    el.innerHTML = `
      <div class="cc-range-head">
        <button type="button" class="cc-range-title" title="Silenciar o activar esta fuente">${getPadIconSvg('volume')}<span></span></button>
        <output class="cc-range-val">--</output>
      </div>
      <input type="range" class="cc-range-input" min="0" max="100" step="1" value="0">`;
    const row = {
      el,
      stream,
      dragging: false,
      lastSentAt: 0,
      title: el.querySelector('.cc-range-title'),
      val: el.querySelector('.cc-range-val'),
      input: el.querySelector('.cc-range-input')
    };
    row.title.querySelector('span').textContent = stream.name;
    row.input.setAttribute('aria-label', `Volumen de ${stream.name}`);

    row.title.addEventListener('click', async () => {
      try {
        await this.api.sendSystemAction('audio-stream-mute', { ids: row.stream.ids, mute: !row.stream.muted });
      } catch (error) {
        this.toast.show(error.message);
      }
    });

    const send = (force) => {
      const now = performance.now();
      if (!force && now - row.lastSentAt < SEND_INTERVAL_MS) return;
      row.lastSentAt = now;
      this.api.sendSystemAction('audio-stream-volume', { ids: row.stream.ids, volume: Number(row.input.value) }).catch(() => {});
    };
    row.input.addEventListener('pointerdown', () => { row.dragging = true; });
    row.input.addEventListener('input', () => {
      this.#setStreamValue(row, Number(row.input.value));
      send(false);
    });
    row.input.addEventListener('change', () => {
      row.dragging = false;
      send(true);
    });
    row.input.addEventListener('pointercancel', () => { row.dragging = false; });
    return row;
  }
}
