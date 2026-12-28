// Genera data/world-dots.json: i puntini delle terre per la mappa della Panoramica.
// Fonte: world-atlas land-110m (Natural Earth, pubblico dominio). Si esegue una volta e il file si salva nel repository:
//   node scripts/make-dots.mjs
// Griglia della bozza (docs/grafica/bozza.html): passo 2,2° = 6,111 unità, proiezione equirettangolare in un
// riquadro 1000×470 (1000 unità per 360°, stessa scala in latitudine, equatore a y = 265,6). Si salvano solo i
// puntini nella fascia visibile (viewBox 0 30 1000 380, più mezzo passo di margine).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { geoContains } from 'd3-geo';
import { feature } from 'topojson-client';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const topo = require('world-atlas/land-110m.json');
const land = feature(topo, topo.objects.land);

const WIDTH = 1000;
const HEIGHT = 470;
const STEP_DEG = 2.2;
const K = WIDTH / 360;
const Y0 = 265.6;
const STEP = STEP_DEG * K;
const TOP = 30 - STEP / 2;
const BOTTOM = 30 + 380 + STEP / 2;

const dots = [];
for (let row = 0; row * STEP <= HEIGHT; row++) {
  const y = row * STEP;
  if (y < TOP || y > BOTTOM) continue;
  const lat = (Y0 - y) / K;
  for (let col = 0; col * STEP < WIDTH; col++) {
    const x = col * STEP;
    const lon = x / K - 180;
    if (geoContains(land, [lon, lat])) dots.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
  }
}

const out = {
  source: 'world-atlas land-110m (Natural Earth)',
  width: WIDTH, height: HEIGHT, stepDeg: STEP_DEG, k: K, y0: Y0, viewBox: [0, 30, 1000, 380],
  // Coppie x,y in fila: [x0, y0, x1, y1, ...]
  dots,
};
fs.writeFileSync(path.join(ROOT, 'data', 'world-dots.json'), `${JSON.stringify(out)}\n`);
console.log(`world-dots.json: ${dots.length / 2} puntini`);
