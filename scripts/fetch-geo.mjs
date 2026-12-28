// Scarica gli archivi DB-IP Lite (country e ASN) in data/geo/, li decomprime e verifica che si aprano.
// Mese corrente; in caso di 404 (inizio mese, file non ancora pubblicato) il mese precedente (vedi lib/dbip.mjs).
// Licenza CC BY 4.0: «IP Geolocation by DB-IP».
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { downloadDbip } from './lib/dbip.mjs';

const require = createRequire(import.meta.url);
const { Reader } = require('mmdb-lib');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'data', 'geo');
const KINDS = ['country', 'asn'];

fs.mkdirSync(outDir, { recursive: true });
for (const kind of KINDS) {
  const buf = await downloadDbip(kind);
  new Reader(buf).get('8.8.8.8'); // verifica che si apra e si interroghi
  const file = path.join(outDir, `dbip-${kind}-lite.mmdb`);
  fs.writeFileSync(file, buf);
  console.log(`${file} (${(buf.length / 1048576).toFixed(1)} MB)`);
}
