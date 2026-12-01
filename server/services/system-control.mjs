/**
 * Servicio de control e inspección del sistema Linux (PipeWire, MPRIS, NetworkManager,
 * Bluetooth, brillo, luz nocturna, perfiles de energía, telemetría e Hyprland).
 * Todas las funciones de parseo se exportan para pruebas unitarias limpias.
 */

import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);

/** Ejecuta un comando con timeout corto y devuelve stdout sin lanzar excepción si falla */
async function runSafe(cmd, args = [], timeout = 2500) {
  try {
    const { stdout } = await execFileAsync(cmd, args, {
      timeout,
      env: { ...process.env, LC_ALL: 'C' }
    });
    return { ok: true, stdout: stdout.trim() };
  } catch (error) {
    return { ok: false, stdout: (error.stdout || '').trim(), error };
  }
}

/** Verifica si existe un binario ejecutable en el PATH */
async function hasCommand(cmd) {
  const res = await runSafe('which', [cmd], 1000);
  return res.ok && Boolean(res.stdout);
}

/**
 * Parsea la salida de `wpctl get-volume @DEFAULT_AUDIO_SINK@` (o SOURCE).
 */
export function parseWpctlVolume(output) {
  if (!output) return null;
  const match = output.match(/Volume:\s*([0-9.]+)/i);
  if (!match) return null;
  const volume = Math.max(0, Math.min(100, Math.round(Number(match[1]) * 100)));
  const muted = /\[MUTED\]/i.test(output);
  return { volume, muted };
}

/** Promedia los canales de un volumen de `pactl -f json` (p. ej. { 'front-left': { value_percent: '80%' } }) */
function averageChannelPercent(volume) {
  const values = Object.values(volume || {})
    .map((ch) => Number.parseInt(String(ch?.value_percent ?? ''), 10))
    .filter((n) => Number.isFinite(n));
  if (values.length === 0) return 0;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/**
 * Parsea `pactl -f json list sink-inputs` y agrupa los flujos por aplicación
 * (un navegador abre varios flujos a la vez). Cada fuente lleva los índices de
 * sus flujos para poder ajustar volumen y silencio de todos juntos.
 */
export function parsePactlSinkInputs(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const groups = new Map();
  for (const input of parsed) {
    const props = input?.properties || {};
    if (!Number.isInteger(input?.index)) continue;
    if (props['media.class'] && props['media.class'] !== 'Stream/Output/Audio') continue;
    // Monitores de pico (pavucontrol, visualizadores) no son fuentes reales
    if (props['stream.monitor'] === 'true' || props['application.id'] === 'org.PulseAudio.pavucontrol') continue;

    const name = props['application.name'] || props['node.name'] || props['media.name'] || 'Aplicación';
    const key = name.toLowerCase();
    const volume = Math.max(0, Math.min(150, averageChannelPercent(input.volume)));
    const group = groups.get(key) || { key, name, ids: [], volume: 0, muted: true, playing: false };
    group.ids.push(input.index);
    group.volume = Math.max(group.volume, volume);
    group.muted = group.muted && Boolean(input.mute);
    group.playing = group.playing || !input.corked;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Valida los índices de flujo que llegan del cliente */
function sanitizeStreamIds(ids) {
  if (!Array.isArray(ids)) return [];
  return ids.filter((id) => Number.isInteger(id) && id >= 0).slice(0, 32);
}

/**
 * Parsea la salida JSON de `pactl -f json list sinks` para listar salidas reales.
 */
export function parsePactlSinks(jsonText, defaultSinkName = '') {
  try {
    const parsed = JSON.parse(jsonText);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((sink) => {
        const ports = sink?.ports;
        if (!Array.isArray(ports) || ports.length === 0) return true;
        return ports.some((p) => p?.availability !== 'not available');
      })
      .map((sink) => ({
        name: sink.name,
        description: sink.description || sink.properties?.['device.description'] || sink.name,
        active: sink.name === defaultSinkName
      }));
  } catch {
    return [];
  }
}

/**
 * Parsea la salida de `brightnessctl -l -c backlight -m`.
 */
export function parseBrightnessOutput(output) {
  if (!output) return { available: false, value: 100 };
  const firstLine = output.split('\n')[0] || '';
  const match = firstLine.match(/,(\d+)%/);
  if (!match) return { available: false, value: 100 };
  return {
    available: true,
    value: Math.max(0, Math.min(100, Number(match[1])))
  };
}

/**
 * Parsea el estado de `nmcli radio wifi` y `nmcli -t -f ACTIVE,SSID dev wifi`.
 */
export function parseWifiStatus(radioOut, activeListOut) {
  const enabled = /^enabled$/i.test((radioOut || '').trim());
  let ssid = '';
  if (enabled && activeListOut) {
    for (const line of activeListOut.split('\n')) {
      if (line.startsWith('yes:')) {
        ssid = line.slice(4).trim();
        break;
      }
    }
  }
  return { enabled, ssid };
}

/**
 * Parsea conexiones activas de `nmcli -t -f TYPE,NAME con show --active` para detectar VPN/WireGuard.
 */
export function parseVpnStatus(activeConOut) {
  if (!activeConOut) return { enabled: false, name: '' };
  for (const line of activeConOut.split('\n')) {
    const [type, name] = line.split(':');
    if (type === 'vpn' || type === 'wireguard') {
      return { enabled: true, name: name || 'VPN activa' };
    }
  }
  return { enabled: false, name: '' };
}

/**
 * Parsea la salida de `bluetoothctl show` y `bluetoothctl devices Connected`.
 */
export function parseBluetoothStatus(showOut, connectedOut = '') {
  if (!showOut) return { available: false, enabled: false, device: '' };
  const poweredMatch = showOut.match(/Powered:\s*(yes|no)/i);
  if (!poweredMatch) return { available: false, enabled: false, device: '' };

  let device = '';
  if (connectedOut) {
    const first = connectedOut.split('\n').find((l) => l.startsWith('Device '));
    if (first) {
      device = first.replace(/^Device\s+[0-9A-F:]+\s+/i, '').trim();
    }
  }

  return {
    available: true,
    enabled: poweredMatch[1].toLowerCase() === 'yes',
    device
  };
}

/**
 * Parsea la salida de `omarchy-toggle-nightlight --status` (JSON).
 */
export function parseNightlightStatus(jsonText) {
  try {
    const parsed = JSON.parse(jsonText);
    return {
      available: true,
      enabled: Boolean(parsed.enabled),
      temperature: Number(parsed.temperature) || null
    };
  } catch {
    return { available: false, enabled: false, temperature: null };
  }
}

/**
 * Parsea la salida de `gdbus call ... Properties.GetAll org.mpris.MediaPlayer2.Player`,
 * incluyendo posición y duración en segundos cuando el reproductor las expone.
 */
export function parseMprisProperties(output) {
  if (!output) return null;

  const extractString = (key) => {
    const dbl = output.match(new RegExp(`'${key}':\\s*<"((?:\\\\"|[^"])*)">`));
    if (dbl) return dbl[1].replace(/\\"/g, '"');
    const sgl = output.match(new RegExp(`'${key}':\\s*<'((?:\\\\'|[^'])*)'>`));
    if (sgl) return sgl[1].replace(/\\'/g, "'");
    return '';
  };

  const extractFirstArrayString = (key) => {
    const dbl = output.match(new RegExp(`'${key}':\\s*<\\["((?:\\\\"|[^"])*)"`));
    if (dbl) return dbl[1].replace(/\\"/g, '"');
    const sgl = output.match(new RegExp(`'${key}':\\s*<\\['((?:\\\\'|[^'])*)'`));
    if (sgl) return sgl[1].replace(/\\'/g, "'");
    return '';
  };

  const status = extractString('PlaybackStatus') || 'Stopped';
  const title = extractString('xesam:title') || 'Sin título';
  const artist = extractFirstArrayString('xesam:artist');
  const album = extractString('xesam:album');
  const artUrl = extractString('mpris:artUrl');
  const posMatch = output.match(/'Position':\s*<(?:int64\s+)?(\d+)>/);
  const lenMatch = output.match(/'mpris:length':\s*<(?:int64\s+|uint64\s+)?(\d+)>/);
  const trackMatch = output.match(/'mpris:trackid':\s*<(?:objectpath\s+)?['"]([^'"]+)['"]>/);
  const canSeekMatch = output.match(/'CanSeek':\s*<(true|false)>/);

  const rawPosSec = posMatch ? Math.floor(Number(posMatch[1]) / 1_000_000) : 0;
  const rawLenSec = lenMatch ? Math.floor(Number(lenMatch[1]) / 1_000_000) : 0;
  // Descarta duraciones irreales (ej. streams en vivo con INT64_MAX)
  const validLen = rawLenSec > 0 && rawLenSec < 86_400 ? rawLenSec : 0;
  const validPos = validLen > 0 ? Math.min(rawPosSec, validLen) : Math.max(0, rawPosSec);

  return {
    available: true,
    playing: status === 'Playing',
    status,
    title,
    artist,
    album,
    artUrl,
    positionSec: validPos,
    lengthSec: validLen,
    trackId: trackMatch ? trackMatch[1] : '',
    canSeek: canSeekMatch ? canSeekMatch[1] === 'true' : validLen > 0
  };
}

/**
 * Parsea workspaces activos y ventanas abiertas en `hyprctl`.
 */
export function parseHyprlandWorkspaces(workspacesJson, activeJson, activeWindowJson = '') {
  try {
    const list = JSON.parse(workspacesJson || '[]');
    const active = JSON.parse(activeJson || '{}');
    let activeWindow = null;
    try {
      const win = JSON.parse(activeWindowJson || '{}');
      if (win?.title || win?.class) {
        activeWindow = {
          className: win.class || '',
          title: win.title || win.class || ''
        };
      }
    } catch {
      // Sin ventana activa
    }

    const occupied = list
      .filter((w) => Number.isInteger(w.id) && w.id > 0 && (w.windows ?? 1) > 0)
      .map((w) => w.id);

    return {
      available: true,
      activeId: active?.id ?? 1,
      workspaces: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      occupied,
      activeWindow
    };
  } catch {
    return {
      available: false,
      activeId: 1,
      workspaces: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      occupied: [],
      activeWindow: null
    };
  }
}

/**
 * Parsea `/proc/meminfo` para reportar RAM usada real (MemTotal - MemAvailable) en GB.
 */
export function parseMemInfo(content) {
  const totalMatch = content.match(/MemTotal:\s+(\d+)\s+kB/);
  const availMatch = content.match(/MemAvailable:\s+(\d+)\s+kB/);
  if (!totalMatch || !availMatch) return null;
  const totalKb = Number(totalMatch[1]);
  const availKb = Number(availMatch[1]);
  const usedKb = Math.max(0, totalKb - availKb);
  return {
    usedGb: Number((usedKb / 1_048_576).toFixed(1)),
    totalGb: Number((totalKb / 1_048_576).toFixed(1)),
    percent: Math.round((usedKb / totalKb) * 100)
  };
}

/**
 * Controlador principal del sistema Linux.
 */
export class SystemControlService {
  constructor() {
    this.lastArtUrl = '';
    this.prevCpuTimes = this.#snapshotCpuTimes();
    this.cachedHyprVersion = null;
    this.dndEstimated = false;
  }

  /**
   * Recopila estado completo del sistema, telemetría y dispositivos.
   */
  async getStatus() {
    const [
      sinkRes,
      sourceRes,
      defaultSinkRes,
      sinksListRes,
      sinkInputsRes,
      brightRes,
      wifiRadioRes,
      wifiActiveRes,
      nmConRes,
      btShowRes,
      btConnRes,
      nightlightRes,
      powerProfileRes,
      mediaInfo,
      hyprWsRes,
      hyprActiveRes,
      hyprWinRes,
      telemetry
    ] = await Promise.all([
      runSafe('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@']),
      runSafe('wpctl', ['get-volume', '@DEFAULT_AUDIO_SOURCE@']),
      runSafe('pactl', ['get-default-sink']),
      runSafe('pactl', ['-f', 'json', 'list', 'sinks']),
      runSafe('pactl', ['-f', 'json', 'list', 'sink-inputs']),
      runSafe('brightnessctl', ['-l', '-c', 'backlight', '-m']),
      runSafe('nmcli', ['radio', 'wifi']),
      runSafe('nmcli', ['-t', '-f', 'ACTIVE,SSID', 'dev', 'wifi']),
      runSafe('nmcli', ['-t', '-f', 'TYPE,NAME', 'con', 'show', '--active']),
      runSafe('bluetoothctl', ['show']),
      runSafe('bluetoothctl', ['devices', 'Connected']),
      runSafe('omarchy-toggle-nightlight', ['--status']),
      runSafe('powerprofilesctl', ['get']),
      this.getMediaStatus(),
      runSafe('hyprctl', ['workspaces', '-j']),
      runSafe('hyprctl', ['activeworkspace', '-j']),
      runSafe('hyprctl', ['activewindow', '-j']),
      this.#getTelemetry()
    ]);

    const audioOut = parseWpctlVolume(sinkRes.stdout) || { volume: 50, muted: false };
    const micParsed = parseWpctlVolume(sourceRes.stdout);
    const sinks = parsePactlSinks(sinksListRes.stdout, defaultSinkRes.stdout);
    const activeSink = sinks.find((s) => s.active) || sinks[0] || null;
    const brightness = brightRes.ok ? parseBrightnessOutput(brightRes.stdout) : { available: false, value: 100 };
    const wifi = parseWifiStatus(wifiRadioRes.stdout, wifiActiveRes.stdout);
    const bluetooth = parseBluetoothStatus(btShowRes.stdout, btConnRes.stdout);
    const vpn = parseVpnStatus(nmConRes.stdout);
    const nightlight = nightlightRes.ok
      ? parseNightlightStatus(nightlightRes.stdout)
      : { available: false, enabled: false, temperature: null };

    const powerProfile = ['performance', 'balanced', 'power-saver'].includes(powerProfileRes.stdout)
      ? powerProfileRes.stdout
      : 'balanced';

    return {
      telemetry: {
        ...telemetry,
        powerProfile
      },
      audio: {
        volume: audioOut.volume,
        muted: audioOut.muted,
        sinkName: activeSink?.name || '',
        sinkLabel: activeSink?.description || 'Salida predeterminada',
        sinks,
        streams: parsePactlSinkInputs(sinkInputsRes.stdout)
      },
      mic: {
        available: Boolean(micParsed),
        volume: micParsed ? micParsed.volume : 0,
        muted: micParsed ? micParsed.muted : false
      },
      brightness,
      wifi,
      bluetooth,
      vpn,
      airplane: {
        enabled: !wifi.enabled && !bluetooth.enabled
      },
      nightlight,
      dnd: {
        enabled: this.dndEstimated
      },
      media: mediaInfo,
      hyprland: hyprWsRes.ok
        ? parseHyprlandWorkspaces(hyprWsRes.stdout, hyprActiveRes.stdout, hyprWinRes.stdout)
        : { available: false, activeId: 1, workspaces: [1, 2, 3, 4, 5, 6, 7, 8, 9], occupied: [], activeWindow: null }
    };
  }

  /** Consulta el reproductor MPRIS activo vía gdbus */
  async getMediaStatus() {
    const namesRes = await runSafe('gdbus', [
      'call', '--session',
      '--dest', 'org.freedesktop.DBus',
      '--object-path', '/org/freedesktop/DBus',
      '--method', 'org.freedesktop.DBus.ListNames'
    ]);

    if (!namesRes.ok) {
      return { available: false, playing: false, title: 'Sin reproducción', artist: '', artPath: '', positionSec: 0, lengthSec: 0 };
    }

    const buses = Array.from(namesRes.stdout.matchAll(/'(org\.mpris\.MediaPlayer2\.[^']+)'/g)).map((m) => m[1]);
    if (buses.length === 0) {
      this.lastArtUrl = '';
      return { available: false, playing: false, title: 'Sin reproducción', artist: '', artPath: '', positionSec: 0, lengthSec: 0 };
    }

    let fallbackInfo = null;
    for (const bus of buses) {
      const propsRes = await runSafe('gdbus', [
        'call', '--session',
        '--dest', bus,
        '--object-path', '/org/mpris/MediaPlayer2',
        '--method', 'org.freedesktop.DBus.Properties.GetAll',
        'org.mpris.MediaPlayer2.Player'
      ]);
      const parsed = parseMprisProperties(propsRes.stdout);
      if (!parsed) continue;
      parsed.bus = bus;
      if (parsed.playing) {
        this.lastArtUrl = parsed.artUrl || '';
        return {
          ...parsed,
          artPath: parsed.artUrl ? `/api/system/media-art?v=${encodeURIComponent(parsed.artUrl)}` : ''
        };
      }
      if (!fallbackInfo) fallbackInfo = parsed;
    }

    if (fallbackInfo) {
      this.lastArtUrl = fallbackInfo.artUrl || '';
      return {
        ...fallbackInfo,
        artPath: fallbackInfo.artUrl ? `/api/system/media-art?v=${encodeURIComponent(fallbackInfo.artUrl)}` : ''
      };
    }

    return { available: false, playing: false, title: 'Sin reproducción', artist: '', artPath: '', positionSec: 0, lengthSec: 0 };
  }

  /** Lee de forma segura la carátula local de MPRIS */
  async readCurrentMediaArt() {
    if (!this.lastArtUrl || !this.lastArtUrl.startsWith('file://')) return null;
    const filePath = decodeURIComponent(this.lastArtUrl.slice('file://'.length));
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith('/tmp/') && !resolved.includes('/.cache/')) return null;
    try {
      return await fs.readFile(resolved);
    } catch {
      return null;
    }
  }

  /** Ejecuta una acción del Panel de Control */
  async performAction(action, value) {
    switch (action) {
      case 'volume-set': {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        await runSafe('wpctl', ['set-volume', '@DEFAULT_AUDIO_SINK@', `${(clamped / 100).toFixed(2)}`]);
        return { message: `Volumen ${clamped}%` };
      }

      case 'volume-step': {
        const delta = Number(value) || 5;
        const sign = delta >= 0 ? `${Math.abs(delta)}%+` : `${Math.abs(delta)}%-`;
        await runSafe('wpctl', ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', sign]);
        return { message: 'Volumen ajustado' };
      }

      case 'volume-mute': {
        await runSafe('wpctl', ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle']);
        return { message: 'Audio silenciado / reactivado' };
      }

      case 'mic-volume-set': {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        await runSafe('wpctl', ['set-volume', '@DEFAULT_AUDIO_SOURCE@', `${(clamped / 100).toFixed(2)}`]);
        return { message: `Micrófono ${clamped}%` };
      }

      case 'mic-toggle': {
        if (await hasCommand('omarchy-audio-input-mute')) {
          await runSafe('omarchy-audio-input-mute', []);
        } else {
          await runSafe('wpctl', ['set-mute', '@DEFAULT_AUDIO_SOURCE@', 'toggle']);
        }
        return { message: 'Micrófono alternado' };
      }

      case 'audio-sink-set': {
        const sinkName = String(value || '').trim();
        if (!sinkName) throw new Error('Dispositivo de audio inválido.');
        await runSafe('pactl', ['set-default-sink', sinkName]);
        return { message: 'Salida de audio seleccionada' };
      }

      case 'audio-stream-volume': {
        const ids = sanitizeStreamIds(value?.ids);
        if (ids.length === 0) throw new Error('Fuente de audio inválida.');
        const clamped = Math.max(0, Math.min(100, Math.round(Number(value?.volume) || 0)));
        await Promise.all(ids.map((id) => runSafe('pactl', ['set-sink-input-volume', String(id), `${clamped}%`])));
        return { message: `Fuente ${clamped}%` };
      }

      case 'audio-stream-mute': {
        const ids = sanitizeStreamIds(value?.ids);
        if (ids.length === 0) throw new Error('Fuente de audio inválida.');
        const mute = value?.mute ? '1' : '0';
        await Promise.all(ids.map((id) => runSafe('pactl', ['set-sink-input-mute', String(id), mute])));
        return { message: value?.mute ? 'Fuente silenciada' : 'Fuente activada' };
      }

      case 'audio-sink-next': {
        if (await hasCommand('omarchy-audio-output-switch')) {
          await runSafe('omarchy-audio-output-switch', [], 3500);
        } else {
          const defaultRes = await runSafe('pactl', ['get-default-sink']);
          const listRes = await runSafe('pactl', ['-f', 'json', 'list', 'sinks']);
          const sinks = parsePactlSinks(listRes.stdout, defaultRes.stdout);
          if (sinks.length > 1) {
            const idx = sinks.findIndex((s) => s.active);
            const next = sinks[(idx + 1) % sinks.length];
            await runSafe('pactl', ['set-default-sink', next.name]);
          }
        }
        return { message: 'Salida de audio cambiada' };
      }

      case 'brightness-set': {
        const clamped = Math.max(5, Math.min(100, Math.round(Number(value) || 50)));
        await runSafe('brightnessctl', ['-c', 'backlight', 'set', `${clamped}%`]);
        return { message: `Brillo ${clamped}%` };
      }

      case 'wifi-toggle': {
        const current = await runSafe('nmcli', ['radio', 'wifi']);
        const isEnabled = /^enabled$/i.test(current.stdout);
        await runSafe('nmcli', ['radio', 'wifi', isEnabled ? 'off' : 'on']);
        return { message: isEnabled ? 'Wi-Fi desactivado' : 'Wi-Fi activado' };
      }

      case 'bluetooth-toggle': {
        const bt = parseBluetoothStatus((await runSafe('bluetoothctl', ['show'])).stdout);
        const nextState = bt.enabled ? 'off' : 'on';
        await runSafe('bluetoothctl', ['power', nextState], 4000);
        return { message: bt.enabled ? 'Bluetooth desactivado' : 'Bluetooth activado' };
      }

      case 'airplane-toggle': {
        const wifiRes = await runSafe('nmcli', ['radio', 'wifi']);
        const btRes = await runSafe('bluetoothctl', ['show']);
        const anyOn = /^enabled$/i.test(wifiRes.stdout) || parseBluetoothStatus(btRes.stdout).enabled;
        const target = anyOn ? 'off' : 'on';
        await Promise.all([
          runSafe('nmcli', ['radio', 'wifi', target]),
          runSafe('bluetoothctl', ['power', target], 3000)
        ]);
        return { message: anyOn ? 'Modo avión activado' : 'Modo avión desactivado' };
      }

      case 'nightlight-toggle': {
        if (await hasCommand('omarchy-toggle-nightlight')) {
          await runSafe('omarchy-toggle-nightlight', [], 3000);
          return { message: 'Luz nocturna alternada' };
        }
        return { message: 'Luz nocturna no disponible' };
      }

      case 'dnd-toggle': {
        if (await hasCommand('omarchy-toggle-notification-silencing')) {
          await runSafe('omarchy-toggle-notification-silencing', [], 3000);
          this.dndEstimated = !this.dndEstimated;
          return { message: this.dndEstimated ? 'No molestar activado' : 'No molestar desactivado' };
        }
        return { message: 'No molestar no disponible' };
      }

      case 'power-profile-set': {
        const profile = String(value || 'balanced');
        if (!['performance', 'balanced', 'power-saver'].includes(profile)) {
          throw new Error('Perfil de energía no válido.');
        }
        if (await hasCommand('omarchy-powerprofiles-set')) {
          await runSafe('omarchy-powerprofiles-set', [profile], 3000);
        } else {
          await runSafe('powerprofilesctl', ['set', profile], 3000);
        }
        const labels = { performance: 'PERF', balanced: 'BAL', 'power-saver': 'ECO' };
        return { message: `Perfil ${labels[profile]}` };
      }

      case 'media-play-pause':
      case 'media-next':
      case 'media-previous': {
        const media = await this.getMediaStatus();
        if (!media.bus) return { message: 'No hay reproductor activo' };
        const methodMap = {
          'media-play-pause': 'PlayPause',
          'media-next': 'Next',
          'media-previous': 'Previous'
        };
        await runSafe('gdbus', [
          'call', '--session',
          '--dest', media.bus,
          '--object-path', '/org/mpris/MediaPlayer2',
          '--method', `org.mpris.MediaPlayer2.Player.${methodMap[action]}`
        ]);
        return { message: 'Control multimedia enviado' };
      }

      case 'media-seek': {
        const media = await this.getMediaStatus();
        if (!media.bus) return { message: 'No hay reproductor activo' };
        if (!media.canSeek || !(media.lengthSec > 0)) return { message: 'Este reproductor no permite adelantar' };
        const targetSec = Math.max(0, Math.min(media.lengthSec - 1, Number(value) || 0));
        const targetUs = String(Math.round(targetSec * 1_000_000));
        let res = { ok: false };
        if (media.trackId) {
          res = await runSafe('gdbus', [
            'call', '--session',
            '--dest', media.bus,
            '--object-path', '/org/mpris/MediaPlayer2',
            '--method', 'org.mpris.MediaPlayer2.Player.SetPosition',
            media.trackId, targetUs
          ]);
        }
        if (!res.ok) {
          // Fallback: desplazamiento relativo desde la posición actual
          const offsetUs = String(Math.round((targetSec - media.positionSec) * 1_000_000));
          await runSafe('gdbus', [
            'call', '--session',
            '--dest', media.bus,
            '--object-path', '/org/mpris/MediaPlayer2',
            '--method', 'org.mpris.MediaPlayer2.Player.Seek',
            '--', offsetUs
          ]);
        }
        return { message: `Posición ${Math.floor(targetSec / 60)}:${String(Math.floor(targetSec % 60)).padStart(2, '0')}` };
      }

      case 'media-focus-player': {
        const media = await this.getMediaStatus();
        if (!media.bus) return { message: 'No hay reproductor activo' };
        const client = await this.#findPlayerWindow(media);
        if (!client) return { message: 'No se encontró la ventana del reproductor' };
        const focusRes = await runSafe('hyprctl', ['dispatch', `hl.dsp.focus({ window = "address:${client.address}" })`]);
        if (!focusRes.ok || /^error:/i.test(focusRes.stdout)) {
          await runSafe('hyprctl', ['dispatch', 'focuswindow', `address:${client.address}`]);
        }
        return { message: `Escritorio ${client.workspace?.id ?? ''}`.trim() };
      }

      case 'screenshot': {
        if (await hasCommand('omarchy-capture-screenshot')) {
          this.#spawnDetached('omarchy-capture-screenshot', ['fullscreen']);
        } else {
          this.#spawnDetached('grim', []);
        }
        return { message: 'Captura de pantalla tomada' };
      }

      case 'lock': {
        if (await hasCommand('omarchy-system-lock')) {
          this.#spawnDetached('omarchy-system-lock', []);
        } else {
          await runSafe('loginctl', ['lock-session']);
        }
        return { message: 'Pantalla bloqueada' };
      }

      case 'suspend': {
        this.#spawnDetached('systemctl', ['suspend']);
        return { message: 'Suspendiendo equipo...' };
      }

      case 'hyprland-workspace': {
        const ws = Math.max(1, Math.min(10, Number(value) || 1));
        await this.executeHyprlandDispatch(`workspace ${ws}`);
        return { message: `Espacio ${ws}` };
      }

      case 'hyprland-fullscreen': {
        await this.executeHyprlandDispatch('fullscreen 1');
        return { message: 'Pantalla completa alternada' };
      }

      default:
        throw new Error(`Acción de sistema no reconocida: ${action}`);
    }
  }

  /**
   * Localiza la ventana Hyprland del reproductor MPRIS: primero por PID del bus
   * D-Bus (desempatando por título de la pista), luego por nombre de clase.
   */
  async #findPlayerWindow(media) {
    const clientsRes = await runSafe('hyprctl', ['clients', '-j']);
    if (!clientsRes.ok) return null;
    let clients;
    try {
      clients = JSON.parse(clientsRes.stdout || '[]').filter((c) => c.mapped !== false && c.workspace?.id > 0);
    } catch {
      return null;
    }
    if (clients.length === 0) return null;

    const title = String(media.title || '').toLowerCase();
    const byTitle = (list) => (title ? list.find((c) => String(c.title || '').toLowerCase().includes(title)) : null);

    const pidRes = await runSafe('gdbus', [
      'call', '--session',
      '--dest', 'org.freedesktop.DBus',
      '--object-path', '/org/freedesktop/DBus',
      '--method', 'org.freedesktop.DBus.GetConnectionUnixProcessID',
      media.bus
    ]);
    const pid = Number(pidRes.stdout.match(/(\d+)/)?.[1]) || 0;
    const samePid = pid ? clients.filter((c) => c.pid === pid) : [];
    if (samePid.length > 0) return byTitle(samePid) || samePid[0];

    const titled = byTitle(clients);
    if (titled) return titled;

    // org.mpris.MediaPlayer2.spotify / firefox.instance_1_23 → "spotify" / "firefox"
    const name = media.bus.replace('org.mpris.MediaPlayer2.', '').split('.')[0].toLowerCase();
    return clients.find((c) => String(c.class || '').toLowerCase().includes(name)) || null;
  }

  /**
   * Ejecuta un comando de ventana/escritorio en Hyprland compatible tanto con
   * Hyprland 0.56+ (Lua `hl.dsp` + `o.workspaces` de Omarchy) como con versiones clásicas.
   */
  /**
   * Busca una ventana abierta cuya clase coincida (sin distinguir mayúsculas) con
   * alguno de los candidatos y la enfoca, cambiando de workspace si hace falta.
   * Devuelve el cliente enfocado o null si no había ninguna ventana.
   */
  async focusWindowByClass(candidates = []) {
    const wanted = candidates.map((c) => String(c || '').toLowerCase()).filter(Boolean);
    if (wanted.length === 0) return null;
    const clientsRes = await runSafe('hyprctl', ['clients', '-j']);
    if (!clientsRes.ok) return null;
    let clients;
    try {
      clients = JSON.parse(clientsRes.stdout);
    } catch {
      return null;
    }
    const client = clients.find((c) => {
      const cls = String(c.class || c.initialClass || '').toLowerCase();
      return cls && wanted.some((w) => cls === w || cls.endsWith(`.${w}`));
    });
    if (!client) return null;
    const focusRes = await runSafe('hyprctl', ['dispatch', `hl.dsp.focus({ window = "address:${client.address}" })`]);
    if (!focusRes.ok || /^error:/i.test(focusRes.stdout)) {
      await runSafe('hyprctl', ['dispatch', 'focuswindow', `address:${client.address}`]);
    }
    return client;
  }

  async executeHyprlandDispatch(rawCommand) {
    const cmd = String(rawCommand || '').trim();
    if (!cmd) throw new Error('Comando Hyprland vacío.');

    const wsMatch = cmd.match(/^workspace\s+(\d+)$/i);
    if (wsMatch) {
      const ws = Math.max(1, Math.min(10, Number(wsMatch[1]) || 1));
      const luaExpr = `if o and o.workspaces and o.workspaces.focus then o.workspaces.focus(${ws})() else hl.dispatch(hl.dsp.focus({ workspace = "${ws}" })) end`;
      const evalRes = await runSafe('hyprctl', ['eval', luaExpr]);
      if (!evalRes.ok || /^error:/i.test(evalRes.stdout)) {
        await runSafe('hyprctl', ['dispatch', 'workspace', String(ws)]);
      }
      return;
    }

    // Mover la ventana activa a un workspace (respeta los workspaces por monitor de Omarchy).
    // "movetoworkspacesilent N" la mueve sin seguirla.
    const moveMatch = cmd.match(/^movetoworkspace(silent)?\s+(\d+)$/i);
    if (moveMatch) {
      const ws = Math.max(1, Math.min(10, Number(moveMatch[2]) || 1));
      const follow = !moveMatch[1];
      const luaExpr = `if o and o.workspaces and o.workspaces.move_window then o.workspaces.move_window(${ws}${follow ? '' : ', false'})() else hl.dispatch(hl.dsp.window.move({ workspace = "${ws}", follow = ${follow} })) end`;
      const evalRes = await runSafe('hyprctl', ['eval', luaExpr]);
      if (!evalRes.ok || /^error:/i.test(evalRes.stdout)) {
        await runSafe('hyprctl', ['dispatch', follow ? 'movetoworkspace' : 'movetoworkspacesilent', String(ws)]);
      }
      return;
    }

    if (/^fullscreen(\s+\d+)?$/i.test(cmd)) {
      const evalRes = await runSafe('hyprctl', ['dispatch', 'hl.dsp.window.fullscreen({ mode = "fullscreen" })']);
      if (!evalRes.ok || /^error:/i.test(evalRes.stdout)) {
        await runSafe('hyprctl', ['dispatch', 'fullscreen', '1']);
      }
      return;
    }

    if (/^(fullwidth|maximize)$/i.test(cmd)) {
      const evalRes = await runSafe('hyprctl', ['dispatch', 'hl.dsp.window.fullscreen({ mode = "maximized" })']);
      if (!evalRes.ok || /^error:/i.test(evalRes.stdout)) {
        await runSafe('hyprctl', ['dispatch', 'fullscreen', '1']);
      }
      return;
    }

    if (/^togglefloating$/i.test(cmd)) {
      const evalRes = await runSafe('hyprctl', ['dispatch', 'hl.dsp.window.float({ action = "toggle" })']);
      if (!evalRes.ok || /^error:/i.test(evalRes.stdout)) {
        await runSafe('hyprctl', ['dispatch', 'togglefloating']);
      }
      return;
    }

    if (/^killactive$/i.test(cmd)) {
      const evalRes = await runSafe('hyprctl', ['dispatch', 'hl.dsp.window.close()']);
      if (!evalRes.ok || /^error:/i.test(evalRes.stdout)) {
        await runSafe('hyprctl', ['dispatch', 'killactive']);
      }
      return;
    }

    const evalRes = await runSafe('hyprctl', ['dispatch', cmd]);
    if (!evalRes.ok || /^error:/i.test(evalRes.stdout)) {
      await runSafe('hyprctl', ['dispatch', ...cmd.split(/\s+/)]);
    }
  }

  /**
   * Parsea un atajo como "Super+Alt+F" o "Ctrl+Shift+T" en su máscara de
   * modificadores de Hyprland (SHIFT=1, CTRL=4, ALT=8, SUPER=64) y tecla normalizada.
   */
  static parseShortcutChord(shortcutText) {
    const parts = String(shortcutText || '')
      .split('+')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;

    const modBitMap = {
      shift: 1,
      ctrl: 4,
      control: 4,
      alt: 8,
      super: 64,
      meta: 64,
      win: 64,
      logo: 64
    };

    const modNameMap = {
      shift: 'SHIFT',
      ctrl: 'CTRL',
      control: 'CTRL',
      alt: 'ALT',
      super: 'SUPER',
      meta: 'SUPER',
      win: 'SUPER',
      logo: 'SUPER'
    };

    let modmask = 0;
    const modNames = [];
    let rawKey = '';

    for (let i = 0; i < parts.length; i += 1) {
      const lower = parts[i].toLowerCase();
      if (i < parts.length - 1 && modBitMap[lower]) {
        modmask |= modBitMap[lower];
        if (!modNames.includes(modNameMap[lower])) {
          modNames.push(modNameMap[lower]);
        }
      } else {
        rawKey = parts[i];
      }
    }

    if (!rawKey) return null;

    const keyAliases = {
      enter: 'RETURN',
      return: 'RETURN',
      esc: 'ESCAPE',
      escape: 'ESCAPE',
      space: 'SPACE',
      tab: 'TAB',
      backspace: 'BACKSPACE',
      del: 'DELETE',
      delete: 'DELETE',
      home: 'HOME',
      end: 'END',
      pgup: 'PRIOR',
      pageup: 'PRIOR',
      pgdn: 'NEXT',
      pagedown: 'NEXT',
      up: 'UP',
      down: 'DOWN',
      left: 'LEFT',
      right: 'RIGHT',
      print: 'PRINT',
       slash: 'SLASH',
      '/': 'SLASH',
      period: 'PERIOD',
      '.': 'PERIOD',
      comma: 'COMMA',
      ',': 'COMMA',
      minus: 'MINUS',
      '-': 'MINUS',
      equal: 'EQUAL',
      '=': 'EQUAL',
      grave: 'GRAVE',
      '`': 'GRAVE',
      '~': 'GRAVE'
    };

    // En `hyprctl binds`, los números 1..9 y 0 suelen registrarse como code:10..code:19
    const digitCodeMap = {
      '1': 'code:10',
      '2': 'code:11',
      '3': 'code:12',
      '4': 'code:13',
      '5': 'code:14',
      '6': 'code:15',
      '7': 'code:16',
      '8': 'code:17',
      '9': 'code:18',
      '0': 'code:19',
      '-': 'code:20',
      '=': 'code:21'
    };

    const lowerKey = rawKey.toLowerCase();
    const canonicalKey = keyAliases[lowerKey] || rawKey.toUpperCase();
    const altCodeKey = digitCodeMap[lowerKey] || null;

    return {
      modmask,
      modsText: modNames.join(' '),
      rawKey,
      canonicalKey,
      altCodeKey
    };
  }

  /**
   * Busca en `hyprctl binds` si la combinación de teclas coincide con un atajo
   * global de Hyprland (como Super+Alt+F o Alt+Tab) y, de ser así, lo ejecuta
   * directamente en el motor de Hyprland (incluyendo callbacks Lua `__lua`).
   * Si no es un bind global de Hyprland, envía la pulsación a la ventana activa
   * mediante `hl.dsp.send_key_state` (con fallback a `false` para que use `wtype`).
   */
  async executeShortcut(shortcutText) {
    const parsed = SystemControlService.parseShortcutChord(shortcutText);
    if (!parsed) return false;

    const bindsRes = await runSafe('hyprctl', ['binds']);
    if (bindsRes.ok && bindsRes.stdout) {
      const matchedBinds = [];
      for (const block of bindsRes.stdout.trim().split(/\n\n+/)) {
        const lines = block.split('\n');
        const head = (lines[0] || '').trim();
        // Ignorar binds de sólo liberación (bindr...)
        if (head.includes('r')) continue;

        const entry = {};
        for (const line of lines.slice(1)) {
          const m = line.match(/^\t([a-z_]+):\s*(.*)$/);
          if (m) entry[m[1]] = m[2].trim();
        }

        if (entry.submap) continue;
        if (Number(entry.modmask) !== parsed.modmask) continue;

        const rawBindKey = (entry.key || '').split(' + ').pop().trim();
        const bindKeyUpper = rawBindKey.toUpperCase();
        const bindKeycode = entry.keycode && entry.keycode !== '0' ? `code:${entry.keycode}` : '';

        const keyMatches =
          bindKeyUpper === parsed.canonicalKey ||
          (parsed.altCodeKey && (rawBindKey === parsed.altCodeKey || bindKeycode === parsed.altCodeKey));

        if (keyMatches) {
          matchedBinds.push(entry);
        }
      }

      if (matchedBinds.length > 0) {
        for (const bind of matchedBinds) {
          if (bind.dispatcher === '__lua' && /^\d+$/.test(bind.arg)) {
            await runSafe('hyprctl', [
              'eval',
              `local fn = debug.getregistry()[${bind.arg}]; if type(fn) == "function" then fn() end`
            ]);
          } else if (bind.dispatcher) {
            const args = bind.arg ? ['dispatch', bind.dispatcher, bind.arg] : ['dispatch', bind.dispatcher];
            await runSafe('hyprctl', args);
          }
        }
        return true;
      }
    }

    // Si no es un bind global de Hyprland, intentamos enviarlo a la superficie activa
    // vía Hyprland (`hl.dsp.send_key_state`) para evitar problemas de layout/mayúsculas de wtype
    const keyForSend = parsed.rawKey.length === 1 ? parsed.rawKey.toLowerCase() : parsed.rawKey;
    const downExpr = `hl.dsp.send_key_state({ mods = ${JSON.stringify(parsed.modsText)}, key = ${JSON.stringify(keyForSend)}, state = "down" })`;
    const upExpr = `hl.dsp.send_key_state({ mods = ${JSON.stringify(parsed.modsText)}, key = ${JSON.stringify(keyForSend)}, state = "up" })`;
    const downRes = await runSafe('hyprctl', ['dispatch', downExpr]);
    if (downRes.ok && (!downRes.stdout || downRes.stdout === 'ok')) {
      await new Promise((r) => setTimeout(r, 40));
      await runSafe('hyprctl', ['dispatch', upExpr]);
      return true;
    }

    return false;
  }

  /** Recopila CPU %, RAM GB, kernel y versión de Hyprland */
  async #getTelemetry() {
    const cpuPercent = this.#measureCpuPercent();
    let ram = {
      usedGb: Number(((os.totalmem() - os.freemem()) / 1_073_741_824).toFixed(1)),
      totalGb: Number((os.totalmem() / 1_073_741_824).toFixed(1)),
      percent: Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100)
    };

    try {
      const meminfo = await fs.readFile('/proc/meminfo', 'utf8');
      const parsed = parseMemInfo(meminfo);
      if (parsed) ram = parsed;
    } catch {
      // Mantiene fallback de os.freemem()
    }

    if (this.cachedHyprVersion === null) {
      const verRes = await runSafe('hyprctl', ['version']);
      const verMatch = verRes.stdout.match(/Hyprland\s+([0-9.]+)/i);
      this.cachedHyprVersion = verMatch ? verMatch[1] : '';
    }

    return {
      distro: 'ARCH',
      hyprlandVersion: this.cachedHyprVersion,
      kernel: os.release(),
      cpuPercent,
      ram
    };
  }

  #snapshotCpuTimes() {
    let idle = 0;
    let total = 0;
    for (const cpu of os.cpus()) {
      idle += cpu.times.idle;
      total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
    }
    return { idle, total };
  }

  #measureCpuPercent() {
    const next = this.#snapshotCpuTimes();
    const idleDiff = next.idle - this.prevCpuTimes.idle;
    const totalDiff = next.total - this.prevCpuTimes.total;
    this.prevCpuTimes = next;
    if (totalDiff <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)));
  }

  #spawnDetached(cmd, args = []) {
    const child = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
      env: process.env
    });
    child.unref();
  }
}
