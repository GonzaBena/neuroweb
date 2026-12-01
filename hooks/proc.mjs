/**
 * Lectura mínima del árbol de procesos de Linux vía /proc.
 * La usan el hook (para reportar el pid real de `claude`) y el servidor
 * (para encontrar la ventana de la terminal que contiene a un agente).
 */

import fs from 'node:fs';

/** PID del padre de `pid`, o null si el proceso ya no existe. */
export function readParentPid(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    // El nombre del comando (campo 2) va entre paréntesis y puede contener espacios:
    // los campos siguientes empiezan después del último ')'.
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(rest[1]);
    return Number.isInteger(ppid) && ppid > 0 ? ppid : null;
  } catch {
    return null;
  }
}

/** Nombre corto del ejecutable de `pid` (p. ej. 'claude', 'sh'), o null. */
export function readComm(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
  } catch {
    return null;
  }
}

/**
 * Sube desde `startPid` hasta el primer proceso llamado `claude`.
 * Claude Code lanza los hooks con `sh -c`, y ese shell muere enseguida: si
 * reportáramos su pid, el servidor daría la sesión por terminada.
 */
export function findClaudePid(startPid, { getParent = readParentPid, getComm = readComm } = {}) {
  let pid = startPid;
  for (let hop = 0; hop < 8 && pid && pid > 1; hop++) {
    if (getComm(pid) === 'claude') return pid;
    pid = getParent(pid);
  }
  return startPid;
}
