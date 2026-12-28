// Scarica gli archivi DB-IP Lite (country e ASN) in data/geo/, li decomprime e verifica che si aprano.
// Mese corrente; in caso di 404 (inizio mese, file non ancora pubblicato) il mese precedente (vedi lib/dbip.mjs).
// Se un archivio c'è già, si apre ed è del mese corrente (data/geo/dbip-month.json) non si riscarica:
// in locale e con la cache di GitHub Actions si scarica una volta al mese. --force riscarica sempre.
// Licenza CC BY 4.0: «IP Geolocation by DB-IP».
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { downloadDbip, needsDownload } from './lib/dbip.mjs';

const require = createRequire(import.meta.url);
const { Reader } = require('mmdb-lib');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'data', 'geo');
const stampFile = path.join(outDir, 'dbip-month.json');
const KINDS = ['country', 'asn'];
const force = process.argv.includes('--force');

const opens = (file) => {
  try { new Reader(fs.readFileSync(file)).get('8.8.8.8'); return true; } catch { return false; }
};
let stamp = {};
try { stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8')); } catch { stamp = {}; }

fs.mkdirSync(outDir, { recursive: true });
for (const kind of KINDS) {
  const file = path.join(outDir, `dbip-${kind}-lite.mmdb`);
  if (!force && !needsDownload({ fileOk: opens(file), month: stamp[kind], now: new Date() })) {
    console.log(`${file}: già presente (${stamp[kind]}), nessun download`);
    continue;
  }
  const { buf, month } = await downloadDbip(kind);
  new Reader(buf).get('8.8.8.8'); // verifica che si apra e si interroghi
  fs.writeFileSync(file, buf);
  stamp[kind] = month;
  fs.writeFileSync(stampFile, JSON.stringify(stamp, null, 2) + '\n');
  console.log(`${file} (${(buf.length / 1048576).toFixed(1)} MB, ${month})`);
}
