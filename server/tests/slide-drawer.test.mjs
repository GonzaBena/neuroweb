/**
 * Decisiones puras del drawer deslizable (Centro de Control a la derecha, Agentes a la izquierda).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { drawerOpenness, settleAction, shouldCloseOnRelease } from '../../public/js/core/slide-drawer.js';

test('drawerOpenness espeja según el lado', () => {
  assert.equal(drawerOpenness(300, 1000, 'right'), 300);
  assert.equal(drawerOpenness(300, 1000, 'left'), 700);
  assert.equal(drawerOpenness(1000, 1000, 'left'), 0);
});

test('settleAction conserva los umbrales del Centro de Control', () => {
  assert.equal(settleAction(1, 1000), 'close');
  assert.equal(settleAction(999, 1000), 'open');
  assert.equal(settleAction(400, 1000), 'close');
  assert.equal(settleAction(600, 1000), 'complete');
});

test('un swipe hacia el borde cierra aunque la hoja no llegue a la mitad', () => {
  const release = (side, dx, passes, openness) =>
    shouldCloseOnRelease({ swipe: { dx, passes }, side, openness, max: 1000 });
  assert.equal(release('left', -200, true, 800), true);
  assert.equal(release('right', 200, true, 800), true);
  // Hacia el otro lado o sin recorrido suficiente: sigue abierta
  assert.equal(release('left', 200, true, 1000), false);
  assert.equal(release('right', -200, true, 1000), false);
  assert.equal(release('left', -20, false, 980), false);
  // Pasó la mitad: cierra aunque no cuente como swipe
  assert.equal(release('left', -20, false, 400), true);
});
