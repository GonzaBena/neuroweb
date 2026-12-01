/**
 * Ejecutor unificado de acciones asignadas a los botones de la botonera.
 * Traduce los tipos simples del editor (app, shortcut, hyprland, system, url, command)
 * a ejecuciones reales en el sistema Linux/Hyprland.
 */

import { spawn } from 'node:child_process';

/**
 * Lanza un comando en shell de forma desacoplada para no bloquear la API.
 */
function spawnShellDetached(command) {
  const child = spawn('bash', ['-lc', command], {
    detached: true,
    stdio: 'ignore',
    env: process.env
  });
  child.unref();
}

/**
 * Convierte un atajo legible (ej: "Ctrl+Shift+C" o "Super+Return") en argumentos para `wtype`.
 */
export function buildWtypeArgs(shortcutText) {
  const parts = String(shortcutText || '')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return [];

  const modifierMap = {
    ctrl: 'ctrl',
    control: 'ctrl',
    alt: 'alt',
    shift: 'shift',
    super: 'logo',
    meta: 'logo',
    win: 'logo'
  };

  const modifiers = [];
  let key = '';

  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i].toLowerCase();
    if (i < parts.length - 1 && modifierMap[token]) {
      modifiers.push(modifierMap[token]);
    } else {
      key = parts[i];
    }
  }

  const args = [];
  for (const mod of modifiers) {
    args.push('-M', mod);
  }
  if (key) {
    // Si es una sola letra (ej: "F" en "Super+Alt+F"), se pasa en minúscula
    // para que XKB/wtype no inyecte un Shift implícito ni falle con modificadores.
    const normalizedKey = /^[A-Z]$/.test(key) ? key.toLowerCase() : key;
    args.push('-k', normalizedKey);
  }
  for (const mod of [...modifiers].reverse()) {
    args.push('-m', mod);
  }
  return args;
}

/**
 * Ejecuta la acción de un botón según su tipo.
 */
export class ActionRunner {
  constructor(systemControl, appDiscovery = null) {
    this.systemControl = systemControl;
    this.appDiscovery = appDiscovery;
  }

  /**
   * Si la app ya tiene una ventana abierta, la trae al frente. Muchas apps
   * (Electron, navegadores) son de instancia única: relanzarlas solo avisa a la
   * instancia existente y Hyprland no le da foco, así que el botón "no hacía nada".
   */
  async #focusIfRunning(cmd) {
    if (!this.systemControl?.focusWindowByClass) return null;
    const candidates = [];
    try {
      const apps = this.appDiscovery ? await this.appDiscovery.listApps() : [];
      const app = apps.find((a) => a.exec === cmd);
      if (app) candidates.push(app.wmClass, app.id);
    } catch {
      // Sin catálogo: seguimos con el nombre del binario
    }
    const bin = cmd.split(/\s+/)[0].split('/').pop();
    if (bin && bin !== 'env' && bin !== 'flatpak') candidates.push(bin);
    return this.systemControl.focusWindowByClass(candidates);
  }

  async execute(action) {
    if (!action || !action.type) {
      throw new Error('El botón no tiene una acción configurada.');
    }

    switch (action.type) {
      case 'folder':
        return { message: '' };

      case 'system': {
        const [sysAction, sysValue] = String(action.value || '').split(':');
        return this.systemControl.performAction(sysAction, sysValue);
      }

      case 'hyprland': {
        const dispatchCmd = String(action.value || '').trim();
        if (!dispatchCmd) throw new Error('Comando Hyprland vacío.');
        await this.systemControl.executeHyprlandDispatch(dispatchCmd);
        return { message: `Hyprland: ${dispatchCmd}` };
      }

      case 'shortcut': {
        const args = buildWtypeArgs(action.value);
        if (args.length === 0) throw new Error('Atajo de teclado vacío.');
        if (this.systemControl?.executeShortcut) {
          const handled = await this.systemControl.executeShortcut(action.value);
          if (handled) {
            return { message: `Atajo enviado: ${action.value}` };
          }
        }
        const child = spawn('wtype', args, { detached: true, stdio: 'ignore' });
        child.unref();
        return { message: `Atajo enviado: ${action.value}` };
      }

      case 'url': {
        const targetUrl = String(action.value || '').trim();
        if (!/^https?:\/\//i.test(targetUrl)) {
          throw new Error('La URL debe comenzar con http:// o https://');
        }
        const child = spawn('xdg-open', [targetUrl], { detached: true, stdio: 'ignore' });
        child.unref();
        return { message: 'Abriendo enlace en el navegador' };
      }

      case 'app': {
        const cmd = String(action.value || '').trim();
        if (!cmd) throw new Error('Comando vacío.');
        const focused = await this.#focusIfRunning(cmd);
        if (focused) {
          return { message: `Mostrando ${focused.title || focused.class}`.slice(0, 60) };
        }
        spawnShellDetached(cmd);
        return { message: 'Abriendo aplicación' };
      }

      case 'command': {
        const cmd = String(action.value || '').trim();
        if (!cmd) throw new Error('Comando vacío.');
        spawnShellDetached(cmd);
        return { message: 'Ejecutado en la PC' };
      }

      default:
        throw new Error(`Tipo de acción no soportado: ${action.type}`);
    }
  }
}
