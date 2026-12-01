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

/** Enfoca la terminal del agente. true si encontró y enfocó la ventana. */
export async function focusAgentWindow(pid) {
  try {
    const { stdout } = await execFileAsync('hyprctl', ['clients', '-j'], { timeout: 2000 });
    const address = findWindowAddress(pid, JSON.parse(stdout));
    if (!address) return false;
    await execFileAsync('hyprctl', ['dispatch', 'focuswindow', `address:${address}`], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}
