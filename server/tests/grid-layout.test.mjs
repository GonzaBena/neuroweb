/**
 * Elección de la forma de la grilla (columnas × filas) según el espacio disponible.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { PAGE_SIZE, pickGridLayout } from '../../public/js/core/grid-layout.js';

const shape = (layout) => `${layout.cols}x${layout.rows}`;

test('pickGridLayout mantiene 12 pads por página en cualquier forma', () => {
  assert.equal(PAGE_SIZE, 12);
  for (const [w, h] of [[1110, 700], [740, 1080], [320, 740], [770, 290], [500, 500]]) {
    const { cols, rows } = pickGridLayout(w, h);
    assert.equal(cols * rows, PAGE_SIZE);
  }
});

test('pickGridLayout elige la forma con pads más cuadrados según la orientación', () => {
  assert.equal(shape(pickGridLayout(1110, 700)), '4x3');  // iPad horizontal
  assert.equal(shape(pickGridLayout(740, 1080)), '3x4');  // iPad vertical
  assert.equal(shape(pickGridLayout(320, 740)), '2x6');   // celular vertical
  assert.equal(shape(pickGridLayout(770, 290)), '6x2');   // celular horizontal
});

test('pickGridLayout no cambia de forma por diferencias mínimas (histéresis)', () => {
  // Contenedor casi cuadrado: con 4x3 actual no debe saltar a 3x4 por unos píxeles
  const current = { cols: 4, rows: 3 };
  // (en 780x800 el 3x4 es apenas mejor: queda por debajo del umbral)
  assert.equal(shape(pickGridLayout(780, 800)), '3x4');
  assert.equal(shape(pickGridLayout(780, 800, { current })), '4x3');
  // Pero sí cambia ante una rotación real
  assert.equal(shape(pickGridLayout(740, 1080, { current })), '3x4');
});

test('pickGridLayout tolera tamaños inválidos o nulos sin romperse', () => {
  assert.equal(shape(pickGridLayout(0, 0)), '4x3');
  assert.equal(shape(pickGridLayout(Number.NaN, 400)), '4x3');
});
