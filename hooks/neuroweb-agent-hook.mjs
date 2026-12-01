#!/usr/bin/env node
/**
 * Hook de Claude Code para el panel de Agentes de Neuroweb.
 *
 * Claude Code lo ejecuta en cada evento (ver `scripts/agent-hooks.mjs`) con el JSON
 * del evento por stdin. Lo reenvía al servidor local de Neuroweb:
 * - Eventos comunes → POST /api/agents/events (fire-and-forget, 500 ms máx.).
 * - PermissionRequest → POST /api/agents/permission, que espera la decisión del iPad.
 *
 * Regla de oro: si Neuroweb no está o falla algo, salir 0 sin imprimir nada, así
 * Claude Code sigue exactamente como si el hook no existiera.
 */

import { findClaudePid } from './proc.mjs';

const DEFAULT_URL = 'http://127.0.0.1:3434';
const EVENT_TIMEOUT_MS = 500;
const PERMISSION_TIMEOUT_MS = 125_000;

/** JSON que Claude Code espera en stdout para responder un PermissionRequest. */
export function buildPermissionOutput(behavior, updatedInput) {
  const decision = behavior === 'deny'
    ? { behavior: 'deny', message: 'Denegado desde Neuroweb' }
    : { behavior: 'allow', ...(updatedInput ? { updatedInput } : {}) };
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } };
}

/**
 * Procesa un evento y devuelve lo que hay que imprimir en stdout ('' si nada).
 * `ppid` es el pid a reportar como proceso del agente.
 */
export async function main({ stdin, fetchImpl = fetch, baseUrl = DEFAULT_URL, ppid }) {
  try {
    const event = JSON.parse(stdin);
    const isPermission = event.hook_event_name === 'PermissionRequest';
    const endpoint = isPermission ? '/api/agents/permission' : '/api/agents/events';

    const res = await fetchImpl(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...event, pid: ppid }),
      signal: AbortSignal.timeout(isPermission ? PERMISSION_TIMEOUT_MS : EVENT_TIMEOUT_MS)
    });

    if (!isPermission || !res.ok) return '';
    // updatedInput llega cuando el iPad contestó un AskUserQuestion (lleva `answers`)
    const { behavior, updatedInput } = await res.json();
    if (behavior !== 'allow' && behavior !== 'deny') return '';
    return JSON.stringify(buildPermissionOutput(behavior, updatedInput));
  } catch {
    return '';
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await main({
    stdin: await readStdin(),
    baseUrl: process.env.NEUROWEB_URL || DEFAULT_URL,
    ppid: findClaudePid(process.ppid)
  });
  if (out) process.stdout.write(out);
  process.exit(0);
}
