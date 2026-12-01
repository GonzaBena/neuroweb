/**
 * Búsqueda de la ventana de Hyprland que contiene el proceso de un agente.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { findWindowAddress, focusAgentWindow } from '../services/agent-window.mjs';

test('findWindowAddress sube por los ancestros hasta la ventana', () => {
  const parents = { 300: 200, 200: 100, 100: 1 };
  const getParent = (p) => parents[p] ?? null;
  const clients = [{ pid: 999, address: '0xa' }, { pid: 100, address: '0xkitty' }];
  assert.equal(findWindowAddress(300, clients, getParent), '0xkitty');
  assert.equal(findWindowAddress(300, [{ pid: 5, address: '0xz' }], getParent), null);
  assert.equal(findWindowAddress(7, clients, () => 7), null); // ciclo: no se cuelga
  assert.equal(findWindowAddress(null, clients, getParent), null);
});

test('focusAgentWindow usa la sintaxis Lua de Hyprland ≥ 0.55 y cae a la clásica', async () => {
  const clients = JSON.stringify([{ pid: 100, address: '0xkitty' }]);
  const getParent = (p) => ({ 300: 100 })[p] ?? null;
  const calls = [];
  // Hyprland nuevo: la forma clásica falla con exit ≠ 0, la Lua funciona
  const modern = async (args) => {
    calls.push(args);
    if (args[0] === 'clients') return { ok: true, stdout: clients };
    if (args[1] === 'focuswindow') return { ok: false, stdout: 'Error: syntax' };
    return { ok: true, stdout: 'ok' };
  };
  assert.equal(await focusAgentWindow(300, { run: modern, getParent }), true);
  assert.deepEqual(calls[1], ['dispatch', 'hl.dsp.focus({ window = "address:0xkitty" })']);

  // Hyprland viejo: la forma Lua imprime error, la clásica funciona
  const legacy = async (args) => {
    if (args[0] === 'clients') return { ok: true, stdout: clients };
    if (args[1] === 'focuswindow') return { ok: true, stdout: 'ok' };
    return { ok: true, stdout: 'error: unknown dispatcher' };
  };
  assert.equal(await focusAgentWindow(300, { run: legacy, getParent }), true);

  const broken = async (args) => (args[0] === 'clients' ? { ok: true, stdout: clients } : { ok: false, stdout: '' });
  assert.equal(await focusAgentWindow(300, { run: broken, getParent }), false);
});
