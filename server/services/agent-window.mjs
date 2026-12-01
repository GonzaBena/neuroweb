/**
 * Pone al frente, en Hyprland, la ventana de terminal donde corre un agente.
 * Sube por los procesos padre del agente hasta dar con el pid de una ventana.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { readParentPid } from '../../hooks/proc.mjs';

const execFileAsync = promisify(execFile);
const MAX_HOPS = 32;

/** `address` de la ventana cuyo pid es `pid` o uno de sus ancestros; null si no hay. */
export function findWindowAddress(pid, clients, getParent = readParentPid) {
  const byPid = new Map(clients.map((c) => [c.pid, c.address]));
  const seen = new Set();
  let current = pid;
  for (let hop = 0; hop < MAX_HOPS && current && current > 1 && !seen.has(current); hop++) {
    if (byPid.has(current)) return byPid.get(current);
    seen.add(current);
    current = getParent(current);
  }
  return null;
}

/** Ejecuta hyprctl sin lanzar excepciones: { ok, stdout }. */
async function runHyprctl(args) {
  try {
    const { stdout } = await execFileAsync('hyprctl', args, { timeout: 2000 });
    return { ok: true, stdout: stdout.trim() };
  } catch (error) {
    return { ok: false, stdout: (error.stdout || '').trim() };
  }
}

const dispatchWorked = (res) => res.ok && !/^error/i.test(res.stdout);

/**
 * Enfoca la terminal del agente. true si encontró y enfocó la ventana.
 * Hyprland ≥ 0.55 usa dispatch en Lua y rechaza `focuswindow`; los viejos al revés,
 * así que se prueba la forma nueva y se cae a la clásica (como system-control.mjs).
 */
export async function focusAgentWindow(pid, { run = runHyprctl, getParent = readParentPid } = {}) {
  const list = await run(['clients', '-j']);
  if (!list.ok) return false;
  let clients;
  try {
    clients = JSON.parse(list.stdout);
  } catch {
    return false;
  }
  const address = findWindowAddress(pid, clients, getParent);
  if (!address) return false;

  if (dispatchWorked(await run(['dispatch', `hl.dsp.focus({ window = "address:${address}" })`]))) return true;
  return dispatchWorked(await run(['dispatch', 'focuswindow', `address:${address}`]));
}
