/**
 * Búsqueda de la ventana de Hyprland que contiene el proceso de un agente.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { findWindowAddress } from '../services/agent-window.mjs';

test('findWindowAddress sube por los ancestros hasta la ventana', () => {
  const parents = { 300: 200, 200: 100, 100: 1 };
  const getParent = (p) => parents[p] ?? null;
  const clients = [{ pid: 999, address: '0xa' }, { pid: 100, address: '0xkitty' }];
  assert.equal(findWindowAddress(300, clients, getParent), '0xkitty');
  assert.equal(findWindowAddress(300, [{ pid: 5, address: '0xz' }], getParent), null);
  assert.equal(findWindowAddress(7, clients, () => 7), null); // ciclo: no se cuelga
  assert.equal(findWindowAddress(null, clients, getParent), null);
});
