// Scarica gli archivi DB-IP Lite (country e ASN) in data/geo/, li decomprime e verifica che si aprano.
// Mese corrente; in caso di 404 prova il mese precedente. Licenza CC BY 4.0: «IP Geolocation by DB-IP».
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Reader } = require('mmdb-lib');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'data', 'geo');
const KINDS = ['country', 'asn'];

function ym(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function download(kind) {
  const now = new Date();
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  for (const month of [ym(now), ym(prev)]) {
    const url = `https://download.db-ip.com/free/dbip-${kind}-lite-${month}.mmdb.gz`;
    const res = await fetch(url);
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    console.log(`scaricato ${url}`);
    return zlib.gunzipSync(Buffer.from(await res.arrayBuffer()));
  }
  throw new Error(`archivio ${kind} non trovato (mese corrente e precedente)`);
}

fs.mkdirSync(outDir, { recursive: true });
for (const kind of KINDS) {
  const buf = await download(kind);
  new Reader(buf).get('8.8.8.8'); // verifica che si apra e si interroghi
  const file = path.join(outDir, `dbip-${kind}-lite.mmdb`);
  fs.writeFileSync(file, buf);
  console.log(`${file} (${(buf.length / 1048576).toFixed(1)} MB)`);
}
