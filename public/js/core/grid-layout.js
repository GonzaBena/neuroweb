/**
 * Forma adaptativa de la grilla de la Botonera.
 * Cada página tiene siempre PAGE_SIZE pads; lo que cambia con la orientación es cómo
 * se acomodan (6×2, 4×3, 3×4, 2×6). Así, al rotar, cada página conserva los mismos
 * pads en el mismo orden y nada salta de página.
 */

export const PAGE_SIZE = 12;

/** Formas posibles de una página, de más ancha a más alta */
const SHAPES = [
  { cols: 6, rows: 2 },
  { cols: 4, rows: 3 },
  { cols: 3, rows: 4 },
  { cols: 2, rows: 6 }
];

const DEFAULT_SHAPE = SHAPES[1];

/** Ventaja mínima (en log de proporción) para abandonar la forma actual */
const HYSTERESIS = 0.08;

/**
 * Elige la forma cuyos pads quedan más cuadrados en el espacio dado.
 * @param {number} width   Ancho útil de la grilla (sin padding), en px.
 * @param {number} height  Alto útil de la grilla, en px.
 * @param {{ gap?: number, current?: { cols: number, rows: number } }} [opts]
 * @returns {{ cols: number, rows: number }}
 */
export function pickGridLayout(width, height, { gap = 12, current } = {}) {
  if (!(width > 0) || !(height > 0)) return { ...DEFAULT_SHAPE };

  // 0 = pad perfectamente cuadrado; crece cuanto más estirado queda
  const squareness = ({ cols, rows }) => {
    const cellW = (width - (cols - 1) * gap) / cols;
    const cellH = (height - (rows - 1) * gap) / rows;
    if (cellW <= 0 || cellH <= 0) return Infinity;
    return Math.abs(Math.log(cellW / cellH));
  };

  let best = DEFAULT_SHAPE;
  let bestScore = squareness(DEFAULT_SHAPE);
  for (const shape of SHAPES) {
    const score = squareness(shape);
    if (score < bestScore) {
      best = shape;
      bestScore = score;
    }
  }

  // Histéresis: solo cambiamos si la nueva forma es claramente mejor que la actual
  const currentShape = current && SHAPES.find((s) => s.cols === current.cols && s.rows === current.rows);
  if (currentShape && currentShape !== best && squareness(currentShape) - bestScore < HYSTERESIS) {
    return { ...currentShape };
  }
  return { ...best };
}
