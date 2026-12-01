#!/usr/bin/env node
/**
 * Instala o quita el hook del panel de Agentes en ~/.claude/settings.json.
 * Uso: node scripts/agent-hooks.mjs install|uninstall
 *
 * Solo toca las entradas cuyo comando incluye `neuroweb-agent-hook.mjs`; deja un
 * backup en settings.json.neuroweb.bak antes de escribir.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Notification',
  'PermissionRequest',
  'Stop',
  'SessionEnd'
];

const MARKER = 'neuroweb-agent-hook.mjs';
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PermissionRequest']);

const isOurs = (handler) => typeof handler?.command === 'string' && handler.command.includes(MARKER);

/** Devuelve una copia de `settings` sin ninguna entrada del hook de Neuroweb. */
export function removeHooks(settings) {
  const next = structuredClone(settings);
  if (!next.hooks) return next;

  for (const [event, groups] of Object.entries(next.hooks)) {
    const kept = groups
      .map((group) => ({ ...group, hooks: (group.hooks || []).filter((h) => !isOurs(h)) }))
      .filter((group) => group.hooks.length > 0);
    if (kept.length > 0) next.hooks[event] = kept;
    else delete next.hooks[event];
  }
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

/** Devuelve una copia de `settings` con el hook registrado en todos los eventos (idempotente). */
export function addHooks(settings, command) {
  const next = removeHooks(settings);
  next.hooks ??= {};
  for (const event of HOOK_EVENTS) {
    const group = {
      hooks: [{ type: 'command', command, timeout: event === 'PermissionRequest' ? 130 : 5 }]
    };
    if (TOOL_EVENTS.has(event)) group.matcher = '*';
    next.hooks[event] = [...(next.hooks[event] || []), group];
  }
  return next;
}

async function run(action) {
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  const hookPath = fileURLToPath(new URL('../hooks/neuroweb-agent-hook.mjs', import.meta.url));
  const command = `node ${hookPath}`;

  let raw = '{}';
  try {
    raw = await fs.readFile(settingsPath, 'utf8');
    await fs.writeFile(`${settingsPath}.neuroweb.bak`, raw);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const settings = JSON.parse(raw);
  const next = action === 'install' ? addHooks(settings, command) : removeHooks(settings);
  await fs.mkdir(path.dirname(settingsPath), { recursive: true });
  await fs.writeFile(settingsPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(action === 'install'
    ? `Hook de Neuroweb instalado en ${settingsPath}`
    : `Hook de Neuroweb quitado de ${settingsPath}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const action = process.argv[2];
  if (action !== 'install' && action !== 'uninstall') {
    console.error('Uso: node scripts/agent-hooks.mjs install|uninstall');
    process.exit(1);
  }
  run(action).catch((error) => {
    console.error('No se pudo actualizar settings.json:', error.message);
    process.exit(1);
  });
}
