/**
 * Almacén de estado reactivo ligero basado en EventTarget.
 * Mantiene sincronizados el Hero activo, la grilla de botones y el estado del sistema PC.
 */

export class AppStore extends EventTarget {
  constructor() {
    super();
    this.state = {
      hero: '3d',
      grid: { preset: '4x3', cols: 4, rows: 3 },
      buttons: []
    };
    this.systemStatus = {
      telemetry: { distro: 'ARCH', hyprlandVersion: '', kernel: '', cpuPercent: 0, ram: { usedGb: 0, totalGb: 0, percent: 0 }, powerProfile: 'balanced' },
      audio: { volume: 50, muted: false, sinkName: '', sinkLabel: 'Audio', sinks: [] },
      mic: { available: false, volume: 0, muted: false },
      brightness: { available: false, value: 100 },
      wifi: { enabled: false, ssid: '' },
      bluetooth: { available: false, enabled: false, device: '' },
      vpn: { enabled: false, name: '' },
      airplane: { enabled: false },
      nightlight: { available: false, enabled: false, temperature: null },
      dnd: { enabled: false },
      media: { available: false, playing: false, title: 'Sin reproducción', artist: '', artPath: '', positionSec: 0, lengthSec: 0 },
      hyprland: { available: false, activeId: 1, workspaces: [1, 2, 3, 4, 5, 6, 7, 8, 9], occupied: [], activeWindow: null }
    };
    this.connection = 'connecting';
    /** Sesiones de Claude Code reportadas por los hooks (panel de Agentes) */
    this.agents = [];
  }

  setDeckState(nextState) {
    if (!nextState) return;
    this.state = nextState;
    this.dispatchEvent(new CustomEvent('deck-change', { detail: this.state }));
  }

  setSystemStatus(nextStatus) {
    if (!nextStatus) return;
    this.systemStatus = nextStatus;
    this.dispatchEvent(new CustomEvent('system-change', { detail: this.systemStatus }));
  }

  setAgents(list) {
    if (!Array.isArray(list)) return;
    this.agents = list;
    this.dispatchEvent(new CustomEvent('agents-change', { detail: this.agents }));
  }

  setConnection(status) {
    if (this.connection === status) return;
    this.connection = status;
    this.dispatchEvent(new CustomEvent('connection-change', { detail: status }));
  }
}
