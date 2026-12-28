// Controllo prima dei pacchetti: fallisce (exit 1) se manca qualcosa che il pacchetto deve contenere.
// Uso: node scripts/check-dist.mjs mac|win
//   - archivi DB-IP in data/geo che si aprono (npm run fetch-geo);
//   - copia inclusa delle liste in data/lists non vuota (npm run fetch-lists);
//   - data/centroids.json e data/world-dots.json;
//   - programma di supporto in helpers/bin (npm run build-helpers): Mac universale arm64 + x86_64,
//     Windows xm-sensors.exe con LibreHardwareMonitorLib.dll e il .config accanto.
// Meglio una build ferma che un pacchetto che parte senza mappa, liste o sensori.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Reader } = require('mmdb-lib');
const { DEFAULT_SOURCES, parseList } = require('../src/main/lists.js');

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2];
if (target !== 'mac' && target !== 'win') {
  console.error('uso: node scripts/check-dist.mjs mac|win');
  process.exit(2);
}

const problems = [];
const rel = (...p) => path.join(root, ...p);
const nonEmpty = (file) => fs.existsSync(file) && fs.statSync(file).size > 0;

for (const f of ['dbip-country-lite.mmdb', 'dbip-asn-lite.mmdb']) {
  const file = rel('data', 'geo', f);
  if (!nonEmpty(file)) { problems.push(`manca data/geo/${f}: npm run fetch-geo`); continue; }
  try { new Reader(fs.readFileSync(file)).get('8.8.8.8'); } catch (e) { problems.push(`data/geo/${f} non si apre (${e.message}): npm run fetch-geo`); }
}

for (const src of DEFAULT_SOURCES.filter((s) => s.bundle)) {
  const file = rel('data', 'lists', src.file);
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const { v4, v6 } = parseList(src.name, text);
  if (v4.length + v6.length === 0) problems.push(`lista inclusa vuota o mancante: data/lists/${src.file}: npm run fetch-lists`);
}

for (const f of ['centroids.json', 'world-dots.json']) {
  try { JSON.parse(fs.readFileSync(rel('data', f), 'utf8')); } catch { problems.push(`manca o non valido data/${f}`); }
}

if (target === 'mac') {
  const helper = rel('helpers', 'bin', 'xm-sensors');
  if (!nonEmpty(helper)) {
    problems.push('manca helpers/bin/xm-sensors: npm run build-helpers');
  } else {
    let archs = '';
    try { archs = execFileSync('lipo', ['-archs', helper], { encoding: 'utf8' }).trim(); } catch { /* sotto */ }
    if (!/\barm64\b/.test(archs) || !/\bx86_64\b/.test(archs)) {
      problems.push(`helpers/bin/xm-sensors non è universale (${archs || 'lipo fallito'}): npm run build-helpers`);
    }
  }
} else {
  for (const f of ['xm-sensors.exe', 'xm-sensors.exe.config', 'LibreHardwareMonitorLib.dll']) {
    if (!nonEmpty(rel('helpers', 'bin', f))) problems.push(`manca helpers/bin/${f}: npm run build-helpers (su Windows)`);
  }
  for (const f of ['LICENSE-LibreHardwareMonitorLib.txt', 'LICENSE-HidSharp.txt']) {
    if (!nonEmpty(rel('helpers', 'win', 'licenses', f))) problems.push(`manca helpers/win/licenses/${f}`);
  }
}

for (const f of ['LICENZA.txt', 'THIRD-PARTY-NOTICES.txt']) {
  if (!nonEmpty(rel(f))) problems.push(`manca ${f}`);
}

if (problems.length) {
  console.error(`Pacchetto ${target} fermato, mancano dei file:\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
console.log(`controllo ${target}: dati, liste e programma di supporto presenti`);
