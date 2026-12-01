/**
 * Bichito pixel-art de cada agente, pariente de la Mascota: mismos ojos verticales
 * sobre un cuerpo redondo con antenas. El color sale del proyecto (ver projectHue).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

// 9×8 celdas: A antena, B cuerpo, E ojo, L pata, . vacío
const PIXELS = [
  '..A...A..',
  '...B.B...',
  '.BBBBBBB.',
  'BBEBBBEBB',
  'BBEBBBEBB',
  'BBBBBBBBB',
  '.BBBBBBB.',
  '.L.L.L.L.'
];

export function renderAgentSprite(hue) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${PIXELS[0].length} ${PIXELS.length}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('agent-sprite');
  svg.style.setProperty('--agent-hue', String(hue));

  const body = document.createElementNS(SVG_NS, 'g');
  body.classList.add('agent-sprite-body');
  const eyes = document.createElementNS(SVG_NS, 'g');
  eyes.classList.add('agent-sprite-eyes');

  PIXELS.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === '.') return;
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', '1');
      rect.setAttribute('height', '1');
      rect.dataset.part = cell;
      (cell === 'E' ? eyes : body).append(rect);
    });
  });

  body.append(eyes);
  svg.append(body);
  return svg;
}
