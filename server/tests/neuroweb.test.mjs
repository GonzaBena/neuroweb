/**
 * Pruebas unitarias e integración para Neuroweb PC Deck (Rediseño Stitch AI / OLED Lima).
 * Ejecución: `pnpm test` (node --test server/tests/*.test.mjs)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ConfigStore } from '../services/config-store.mjs';
import {
  parseBluetoothStatus,
  parseBrightnessOutput,
  parseHyprlandWorkspaces,
  parseMemInfo,
  parseMprisProperties,
  parseNightlightStatus,
  parsePactlSinkInputs,
  parsePactlSinks,
  parseVpnStatus,
  parseWifiStatus,
  parseWpctlVolume
} from '../services/system-control.mjs';
import { parseDesktopEntry } from '../services/app-discovery.mjs';
import { buildWtypeArgs } from '../services/action-runner.mjs';
import { startServer } from '../index.mjs';

test('ConfigStore inicializa íconos vectoriales, cambia presets y gestiona botones', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'neuroweb-test-'));
  const configPath = path.join(tmpDir, 'config.json');

  try {
    const store = new ConfigStore(configPath);
    const initial = await store.init();
    assert.equal(initial.hero, '3d');
    assert.equal(initial.grid.preset, '4x3');
    assert.equal(initial.buttons[0].image.type, 'icon');

    const updatedLayout = await store.updateLayout({ hero: 'mascot', gridPreset: '3x2' });
    assert.equal(updatedLayout.hero, 'mascot');
    assert.deepEqual(updatedLayout.grid, { preset: '3x2', cols: 3, rows: 2 });

    const created = await store.upsertButton({
      slot: 5,
      title: 'Mi Foto',
      image: { type: 'url', value: 'https://example.com/cover.jpg' },
      action: { type: 'command', value: 'echo ok' }
    });
    assert.equal(created.slot, 5);
    assert.equal(created.image.type, 'url');

    const legacyEmojiBtn = await store.upsertButton({
      slot: 6,
      title: 'Terminal Legacy',
      image: { type: 'emoji', value: '⌨️' },
      action: { type: 'command', value: 'kitty' }
    });
    assert.equal(legacyEmojiBtn.image.type, 'icon');
    assert.equal(legacyEmojiBtn.image.value, 'terminal');

    const removed = await store.deleteButton(created.id);
    assert.equal(removed, true);
    assert.equal(store.getButtonById(created.id), null);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Parsers de system-control interpretan telemetría y dispositivos Linux/Hyprland', () => {
  assert.deepEqual(parseWpctlVolume('Volume: 0.78'), { volume: 78, muted: false });
  assert.deepEqual(parseWpctlVolume('Volume: 0.65 [MUTED]'), { volume: 65, muted: true });

  const sinks = parsePactlSinks(JSON.stringify([
    { name: 'usb_sink', description: 'WH-1000XM5 LDAC', ports: [{ availability: 'available' }] },
    { name: 'hdmi_sink', description: 'HDMI', ports: [{ availability: 'not available' }] }
  ]), 'usb_sink');
  assert.equal(sinks.length, 1);
  assert.equal(sinks[0].active, true);

  assert.deepEqual(parseBrightnessOutput('intel_backlight,backlight,120,63%,250'), {
    available: true,
    value: 63
  });

  assert.deepEqual(parseWifiStatus('enabled', 'no:Otro\nyes:Arch-Matrix 5G\n'), {
    enabled: true,
    ssid: 'Arch-Matrix 5G'
  });

  assert.deepEqual(parseVpnStatus('802-11-wireless:WiFi\nwireguard:wg0\n'), {
    enabled: true,
    name: 'wg0'
  });

  assert.deepEqual(
    parseBluetoothStatus('Controller AA:BB\n\tPowered: yes\n', 'Device 11:22:33:44:55:66 WH-1000XM5\n'),
    { available: true, enabled: true, device: 'WH-1000XM5' }
  );

  assert.deepEqual(parseNightlightStatus('{"enabled":true,"temperature":4000}'), {
    available: true,
    enabled: true,
    temperature: 4000
  });

  const mpris = parseMprisProperties(
    "({'PlaybackStatus': <'Playing'>, 'Position': <int64 134000000>, 'Metadata': <{'mpris:artUrl': <'file:///tmp/art.jpg'>, 'mpris:length': <int64 225000000>, 'xesam:artist': <['HOME']>, 'xesam:title': <'Resonance'>}>},)"
  );
  assert.equal(mpris.playing, true);
  assert.equal(mpris.title, 'Resonance');
  assert.equal(mpris.positionSec, 134);
  assert.equal(mpris.lengthSec, 225);

  const hypr = parseHyprlandWorkspaces(
    '[{"id":1,"windows":2},{"id":3,"windows":1}]',
    '{"id":1}',
    '{"class":"kitty","title":"Neovim"}'
  );
  assert.equal(hypr.activeId, 1);
  assert.deepEqual(hypr.occupied, [1, 3]);
  assert.deepEqual(hypr.activeWindow, { className: 'kitty', title: 'Neovim' });

  const ram = parseMemInfo('MemTotal:       16777216 kB\nMemAvailable:    8388608 kB\n');
  assert.deepEqual(ram, { usedGb: 8, totalGb: 16, percent: 50 });
});

test('parseDesktopEntry y buildWtypeArgs procesan aplicaciones y atajos correctamente', () => {
  const app = parseDesktopEntry(
    '[Desktop Entry]\nType=Application\nName=Firefox\nExec=firefox %u\n',
    'firefox.desktop'
  );
  assert.deepEqual(app, {
    id: 'firefox',
    name: 'Firefox',
    exec: 'firefox',
    wmClass: '',
    terminal: false
  });

  assert.deepEqual(buildWtypeArgs('Ctrl+Shift+c'), ['-M', 'ctrl', '-M', 'shift', '-k', 'c', '-m', 'shift', '-m', 'ctrl']);
  assert.deepEqual(buildWtypeArgs('Super+Alt+F'), ['-M', 'logo', '-M', 'alt', '-k', 'f', '-m', 'alt', '-m', 'logo']);
});

test('Servidor HTTP responde API, QR SVG, HTML principal y Three.js local', async () => {
  const { server, wss, pollTimer } = await startServer(0, '127.0.0.1');
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Neuroweb/);

    const threeRes = await fetch(`${base}/vendor/three/three.module.js`);
    assert.equal(threeRes.status, 200);

    const stateRes = await fetch(`${base}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.ok(state.grid);

    const moveRes = await fetch(`${base}/api/buttons/no-existe/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentId: null })
    });
    assert.equal(moveRes.status, 404);

    const qrRes = await fetch(`${base}/api/connect-qr`);
    assert.equal(qrRes.status, 200);
    const qrData = await qrRes.json();
    assert.match(qrData.svg, /<svg/);
    assert.ok(qrData.lanUrl.startsWith('http://'));
  } finally {
    clearInterval(pollTimer);
    wss.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('parseMprisProperties extrae trackId y CanSeek para poder adelantar', () => {
  const out = `({'CanSeek': <true>, 'Metadata': <{'mpris:trackid': <objectpath '/org/chromium/MediaPlayer2/TrackList/TrackABC'>, 'mpris:length': <int64 200000000>, 'xesam:title': <'Canción'>}>, 'PlaybackStatus': <'Playing'>, 'Position': <int64 30000000>},)`;
  const info = parseMprisProperties(out);
  assert.equal(info.trackId, '/org/chromium/MediaPlayer2/TrackList/TrackABC');
  assert.equal(info.canSeek, true);
  assert.equal(info.positionSec, 30);
  assert.equal(info.lengthSec, 200);
});

test('ConfigStore gestiona carpetas anidadas: slots por carpeta, mover, intercambiar y borrar', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'neuroweb-folders-'));
  const configPath = path.join(tmpDir, 'config.json');

  try {
    const store = new ConfigStore(configPath);
    await store.init();

    const folder = await store.upsertButton({ slot: 4, title: 'Juegos', action: { type: 'folder' } });
    assert.equal(folder.action.type, 'folder');
    assert.equal(folder.action.value, '');
    assert.equal(folder.image.value, 'folder');
    assert.equal(folder.parentId, null);

    // Slot 0 dentro de la carpeta no pisa el slot 0 de la raíz
    const inner = await store.upsertButton({
      parentId: folder.id,
      slot: 0,
      title: 'Steam',
      action: { type: 'command', value: 'steam' }
    });
    assert.equal(inner.parentId, folder.id);
    assert.ok(store.getButtonById('btn-terminal'), 'el botón raíz del slot 0 sigue existiendo');

    // Editar sin parentId conserva la carpeta
    const edited = await store.upsertButton({ title: 'Steam 2', action: { type: 'command', value: 'steam' } }, inner.id);
    assert.equal(edited.parentId, folder.id);
    assert.equal(edited.slot, 0);

    // Subcarpeta y prevención de ciclos
    const sub = await store.upsertButton({ parentId: folder.id, title: 'Retro', action: { type: 'folder' } });
    assert.equal(sub.slot, 1);
    await assert.rejects(store.moveButton(folder.id, { parentId: sub.id }), /dentro de sí misma/);
    await assert.rejects(store.moveButton(folder.id, { parentId: folder.id }), /dentro de sí misma/);
    await assert.rejects(store.moveButton('btn-mic', { parentId: 'btn-terminal' }), /no existe/);

    // Mover de la raíz a la carpeta (primer hueco libre)
    const movedIn = await store.moveButton('btn-mic', { parentId: folder.id });
    assert.equal(movedIn.parentId, folder.id);
    assert.equal(movedIn.slot, 2);

    // Intercambio de slots dentro de la carpeta
    await store.moveButton('btn-mic', { parentId: folder.id, slot: 0 });
    assert.equal(store.getButtonById('btn-mic').slot, 0);
    assert.equal(store.getButtonById(inner.id).slot, 2);

    // Volver a la raíz en un slot concreto
    const movedOut = await store.moveButton('btn-mic', { parentId: null, slot: 9 });
    assert.equal(movedOut.parentId, null);
    assert.equal(movedOut.slot, 9);

    // Borrar carpeta elimina todo su contenido recursivamente
    await store.upsertButton({ parentId: sub.id, title: 'Emu', action: { type: 'command', value: 'retroarch' } });
    assert.equal(await store.deleteButton(folder.id), true);
    const remaining = store.getState().buttons;
    assert.ok(remaining.every((b) => b.parentId === null));
    assert.equal(store.getButtonById(sub.id), null);
    assert.equal(store.getButtonById(inner.id), null);

    // parentId huérfano en disco se repara al cargar
    await fs.writeFile(configPath, JSON.stringify({
      buttons: [{ id: 'x', slot: 0, parentId: 'no-existe', title: 'X', action: { type: 'command', value: 'x' } }]
    }));
    const reloaded = new ConfigStore(configPath);
    const state = await reloaded.init();
    assert.equal(state.buttons[0].parentId, null);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('ConfigStore restaura botones borrados (deshacer) sin pisar huecos ocupados', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'neuroweb-test-'));
  const configPath = path.join(tmpDir, 'config.json');

  try {
    const store = new ConfigStore(configPath);
    await store.init();
    for (const b of store.getState().buttons) await store.deleteButton(b.id);

    const folder = await store.upsertButton({ slot: 2, title: 'Juegos', action: { type: 'folder' } });
    const sub = await store.upsertButton({ parentId: folder.id, slot: 0, title: 'Sub', action: { type: 'folder' } });
    const inner = await store.upsertButton({ parentId: sub.id, slot: 1, title: 'Emu', action: { type: 'command', value: 'retroarch' } });

    // Instantánea como la toma el frontend antes de borrar: hijos primero a propósito
    const snapshot = [inner, sub, folder].map((b) => structuredClone(b));
    await store.deleteButton(folder.id);

    // Mientras tanto, otro dispositivo ocupa el hueco 2 de la raíz
    const intruder = await store.upsertButton({ slot: 2, title: 'Nuevo', action: { type: 'command', value: 'x' } });

    const restored = await store.restoreButtons(snapshot);
    assert.equal(restored.length, 3);

    // El intruso sigue en su lugar y la carpeta va al primer hueco libre
    assert.equal(store.getButtonById(intruder.id).slot, 2);
    const back = store.getButtonById(folder.id);
    assert.notEqual(back.slot, 2);
    assert.equal(back.parentId, null);

    // La jerarquía y los slots internos se conservan
    assert.equal(store.getButtonById(sub.id).parentId, folder.id);
    assert.equal(store.getButtonById(inner.id).parentId, sub.id);
    assert.equal(store.getButtonById(inner.id).slot, 1);

    // Restaurar de nuevo no duplica nada (ids existentes se ignoran)
    assert.equal((await store.restoreButtons(snapshot)).length, 0);
    assert.equal(store.getState().buttons.length, 4);

    // Basura o ids inválidos se descartan
    assert.equal((await store.restoreButtons([null, { id: '../x' }, 'hola'])).length, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('parsePactlSinkInputs agrupa flujos por aplicación y descarta monitores', () => {
  const pct = (p) => ({ 'front-left': { value_percent: `${p}%` }, 'front-right': { value_percent: `${p}%` } });
  const streams = parsePactlSinkInputs(JSON.stringify([
    { index: 10, mute: false, corked: false, volume: pct(80), properties: { 'application.name': 'Chromium', 'media.class': 'Stream/Output/Audio' } },
    { index: 11, mute: false, corked: true, volume: { mono: { value_percent: '40%' } }, properties: { 'application.name': 'Chromium', 'media.class': 'Stream/Output/Audio' } },
    { index: 12, mute: true, corked: false, volume: pct(30), properties: { 'application.name': 'Spotify' } },
    { index: 13, mute: false, corked: false, volume: pct(100), properties: { 'application.name': 'Monitor', 'stream.monitor': 'true' } }
  ]));
  assert.equal(streams.length, 2);
  assert.deepEqual(streams[0], { key: 'chromium', name: 'Chromium', ids: [10, 11], volume: 80, muted: false, playing: true });
  assert.equal(streams[1].muted, true);
  assert.deepEqual(parsePactlSinkInputs('no json'), []);
});
