// Controllo di build: fallisce se mancano gli archivi geografici (npm run fetch-geo).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'geo');
const missing = ['dbip-country-lite.mmdb', 'dbip-asn-lite.mmdb'].filter((f) => !fs.existsSync(path.join(dir, f)));
if (missing.length) {
  console.error(`Archivi mancanti in data/geo: ${missing.join(', ')}. Esegui: npm run fetch-geo`);
  process.exit(1);
}
