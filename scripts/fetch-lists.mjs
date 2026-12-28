// Aggiorna la copia inclusa delle liste di IP in data/lists/ (solo le fonti con bundle: true,
// cioè quelle le cui condizioni permettono la ridistribuzione). Le altre si scaricano solo a runtime.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DEFAULT_SOURCES, parseList } = require('../src/main/lists.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'data', 'lists');
fs.mkdirSync(outDir, { recursive: true });

const metaFile = path.join(outDir, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
let failed = false;
for (const src of DEFAULT_SOURCES.filter((s) => s.bundle)) {
  try {
    const texts = [];
    for (const url of src.urls) {
      const res = await fetch(url, { headers: { 'User-Agent': 'XtremeMonitor-build' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      texts.push(await res.text());
    }
    const text = texts.join('\n');
    const { v4, v6 } = parseList(src.name, text);
    if (v4.length + v6.length === 0 && /^[^#;\s]/m.test(text)) throw new Error('risposta non valida');
    fs.writeFileSync(path.join(outDir, src.file), text);
    meta[src.file] = Date.now();
    console.log(`${src.name}: ${v4.length + v6.length} intervalli -> data/lists/${src.file}`);
  } catch (e) {
    failed = true;
    console.error(`${src.name}: ${e.message}`);
  }
}
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + '\n');
if (failed) process.exit(1);
