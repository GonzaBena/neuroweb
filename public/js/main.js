/**
 * Punto de entrada del frontend modular de Neuroweb.
 * Inicializa el almacén de estado, cliente API/WS, gestos, Heroes, Botonera,
 * Editor de funciones, Panel de Control iOS y Modal QR de conexión LAN.
 */

import { AppStore } from './core/store.js';
import { ApiClient } from './core/api-client.js';
import { GestureNavigator } from './core/gestures.js';
import { SlideDrawer } from './core/slide-drawer.js';
import { setupGestureDebug } from './core/debug-gestures.js';
import { Hero3D } from './heroes/hero-3d.js';
import { HeroMascot } from './heroes/hero-mascot.js';
import { HeroManager } from './heroes/hero-manager.js';
import { MoodEngine } from './core/mood.js';
import { ButtonGrid } from './components/button-grid.js';
import { ActionEditorDialog } from './components/action-editor.js';
import { ControlCenter } from './components/control-center.js';
import { ToastManager } from './components/toast.js';
import { AgentsPanel } from './components/agents-panel.js';
import { PermissionSheet } from './components/permission-sheet.js';

async function bootstrap() {
  setupGestureDebug(); // solo actúa con ?debug=1
  const store = new AppStore();
  const api = new ApiClient(store);
  const toast = new ToastManager(document.getElementById('toast-region'));

  // Indicador de estado de conexión WebSocket
  const connectionPill = document.getElementById('connection-pill');
  const connectionLabel = connectionPill?.querySelector('.connection-label');
  store.addEventListener('connection-change', (event) => {
    const state = event.detail;
    if (!connectionPill || !connectionLabel) return;
    connectionPill.dataset.state = state;
    connectionLabel.textContent =
      state === 'online' ? 'En línea' :
      state === 'offline' ? 'Reconectando' : 'Conectando';
  });

  // Navegación gestual completa
  setupTouchSurfaceLock();
  const gestures = new GestureNavigator({
    stageVertical: document.getElementById('stage-vertical'),
    heroScreen: document.getElementById('hero-screen'),
    deckScreen: document.getElementById('deck-screen'),
    openDeckBtn: document.getElementById('open-deck-btn'),
    closeDeckBtn: document.getElementById('close-deck-btn'),
    ccDrawer: new SlideDrawer({
      side: 'right',
      drawer: document.getElementById('cc-drawer'),
      scroller: document.getElementById('cc-scroller'),
      sheet: document.getElementById('cc-sheet'),
      openBtn: document.getElementById('open-cc-btn'),
      closeBtn: document.getElementById('cc-close-btn')
    }),
    agentsDrawer: new SlideDrawer({
      side: 'left',
      drawer: document.getElementById('agents-drawer'),
      scroller: document.getElementById('agents-scroller'),
      sheet: document.getElementById('agents-sheet'),
      openBtn: document.getElementById('open-agents-btn'),
      closeBtn: document.getElementById('agents-close-btn')
    })
  });
  gestures.init();

  // Estado de ánimo compartido: CPU, música, conexión e inactividad → Heroes
  const mood = new MoodEngine({ store });
  mood.init();
  setupHeroGaze(mood);

  // Heroes intercambiables (Núcleo y Mascota)
  const hero3d = new Hero3D({
    canvasHost: document.getElementById('hero-3d-canvas'),
    dragZone: document.getElementById('hero-3d-container'),
    mood
  });
  const heroMascot = new HeroMascot({ faceEl: document.getElementById('mascot-face'), mood });
  const heroManager = new HeroManager({
    store,
    api,
    mood,
    screenEl: document.getElementById('hero-screen'),
    layers: {
      '3d': document.getElementById('hero-layer-3d'),
      mascot: document.getElementById('hero-layer-mascot')
    },
    switchButtons: document.querySelectorAll('[data-hero-switch]'),
    pauseBtn: document.getElementById('hero-motion-toggle'),
    hero3d,
    heroMascot
  });
  heroManager.init();

  // Editor visual de botones y funciones
  const editor = new ActionEditorDialog({
    dialogEl: document.getElementById('action-editor-dialog'),
    formEl: document.getElementById('action-editor-form'),
    titleEl: document.getElementById('editor-dialog-title'),
    bodyEl: document.getElementById('editor-dialog-body'),
    deleteBtn: document.getElementById('editor-delete-btn'),
    api,
    toast
  });
  editor.init();

  // Botonera uniforme fija en 4x3
  const buttonGrid = new ButtonGrid({
    store,
    api,
    gridEl: document.getElementById('deck-grid'),
    breadcrumbEl: document.getElementById('deck-breadcrumb'),
    scrollEl: document.getElementById('deck-grid-wrapper'),
    trashEl: document.getElementById('deck-trash'),
    pagerEl: document.getElementById('deck-pager'),
    onOpenEditor: (target) => editor.open(target),
    onActionExecuted: () => heroManager.pulseReaction(),
    toast
  });
  buttonGrid.init();

  // Panel de Control estilo iOS
  const controlCenter = new ControlCenter({
    store,
    api,
    containerEl: document.getElementById('cc-content'),
    toast
  });
  controlCenter.init();

  // Panel de Agentes de Claude Code (drawer izquierdo) y su hoja de permisos
  const permissionSheet = new PermissionSheet({
    dialog: document.getElementById('permission-dialog'),
    api,
    store,
    toast
  }).init();
  const agentsPanel = new AgentsPanel({
    store,
    api,
    container: document.getElementById('agents-content'),
    summaryEl: document.getElementById('agents-summary'),
    drawerEl: document.getElementById('agents-drawer'),
    onPermission: (agent) => permissionSheet.show(agent),
    toast
  });
  agentsPanel.init();

  // Modal de código QR para abrir desde el celular en la misma red Wi-Fi
  setupQrDialog(api);

  // Carga inicial y conexión WebSocket
  await api.connect();
}

/**
 * La mascota mira hacia donde va el usuario: abajo al subir la botonera,
 * a la derecha al abrir el Centro de Control, y de vuelta al frente al regresar.
 */
function setupHeroGaze(mood) {
  const stage = document.getElementById('stage-vertical');
  const drawer = document.getElementById('cc-drawer');
  const agentsDrawer = document.getElementById('agents-drawer');

  let lookingAtDeck = false;
  stage?.addEventListener('scroll', () => {
    const ratio = stage.scrollTop / Math.max(1, stage.clientHeight);
    if (ratio > 0.15 && !lookingAtDeck) {
      lookingAtDeck = true;
      mood.look(0, 0.6, 2000);
    } else if (ratio < 0.05 && lookingAtDeck) {
      lookingAtDeck = false;
      mood.look(0, 0.25, 900);
    }
  }, { passive: true });

  if (drawer) {
    new MutationObserver(() => {
      if (drawer.open) mood.look(0.6, 0, 2000);
      else mood.look(0.2, 0, 900);
    }).observe(drawer, { attributes: true, attributeFilter: ['open'] });
  }

  // Al abrir Agentes (a la izquierda) mira hacia allá
  if (agentsDrawer) {
    new MutationObserver(() => {
      if (agentsDrawer.open) mood.look(-0.6, 0, 2000);
      else mood.look(0.2, 0, 900);
    }).observe(agentsDrawer, { attributes: true, attributeFilter: ['open'] });
  }
}

function setupTouchSurfaceLock() {
  // Evita zoom por doble toque en navegadores móviles
  document.addEventListener('dblclick', (event) => {
    if (event.target.closest('input, textarea, select')) return;
    event.preventDefault();
  });

  // Evita que los botones se queden enfocados o seleccionados tras hacerles tap o clic
  document.addEventListener('pointerup', (event) => {
    const btn = event.target.closest('button, [role="button"]');
    if (btn) {
      requestAnimationFrame(() => btn.blur());
    }
  });
}

function setupQrDialog(api) {
  const qrDialog = document.getElementById('qr-dialog');
  const openQrBtn = document.getElementById('open-qr-btn');
  const closeQrBtn = document.getElementById('qr-close-btn');
  const qrBox = document.getElementById('qr-box');
  const qrUrl = document.getElementById('qr-url');

  openQrBtn?.addEventListener('click', async () => {
    qrDialog.showModal();
    try {
      const info = await api.getConnectQr();
      qrBox.innerHTML = info.svg;
      qrUrl.textContent = info.lanUrl;
    } catch {
      qrBox.textContent = 'No se pudo generar el código QR.';
    }
  });

  closeQrBtn?.addEventListener('click', () => qrDialog.close());
  qrDialog?.addEventListener('click', (event) => {
    if (event.target === qrDialog) qrDialog.close();
  });
}

bootstrap();
