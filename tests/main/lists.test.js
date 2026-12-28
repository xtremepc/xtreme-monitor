import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { parseList, createLists } = require('../../src/main/lists.js');

const H12 = 12 * 3600 * 1000;
let tmp;
let dir;
let bundledDir;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-lists-'));
  dir = path.join(tmp, 'cache');
  bundledDir = path.join(tmp, 'bundled');
  fs.mkdirSync(dir);
  fs.mkdirSync(bundledDir);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ok = (text) => ({ ok: true, status: 200, text: async () => text });
const sources = [
  { name: 'feodo', urls: ['https://x.test/feodo.txt'], file: 'feodo.txt' },
  { name: 'drop', urls: ['https://x.test/v4.json', 'https://x.test/v6.json'], file: 'drop.txt' },
];
const respond = (map) => vi.fn(async (url) => {
  if (!(url in map)) throw new Error('rete assente');
  return ok(map[url]);
});

describe('parseList', () => {
  it('CIDR v4 e v6 e IP singoli', () => {
    const r = parseList('t', '1.2.3.4\n10.0.0.0/8\n2001:db8::/32\n2a00:1::5\n');
    expect(r.v4).toEqual([[0x01020304, 0x01020304], [0x0a000000, 0x0affffff]]);
    expect(r.v6).toEqual([
      [0x20010db8n << 96n, (0x20010db8n << 96n) | ((1n << 96n) - 1n)],
      [(0x2a0000010000n << 80n) | 5n, (0x2a0000010000n << 80n) | 5n],
    ]);
  });
  it('commenti # e ; e righe vuote', () => {
    const r = parseList('t', '# intestazione\n; altro\n\n5.5.5.5 ; SBL1\n6.6.6.6 # note\n');
    expect(r.v4).toEqual([[0x05050505, 0x05050505], [0x06060606, 0x06060606]]);
  });
  it('formato JSON a righe di Spamhaus DROP, metadati ignorati', () => {
    const t = '{"cidr":"1.10.16.0/20","sblid":"SBL1","rir":"apnic"}\n{"cidr":"2001:678:254::/48","sblid":"SBL2"}\n{"type":"metadata","records":2}\n';
    const r = parseList('drop', t);
    expect(r.v4).toEqual([[0x010a1000, 0x010a1fff]]);
    expect(r.v6.length).toBe(1);
  });
  it('riga malformata ignorata', () => {
    const r = parseList('t', 'ciao\n1.2.3\n300.1.1.1\n1.2.3.4/33\n2001:::1\n{rotto\n9.9.9.9\n');
    expect(r.v4).toEqual([[0x09090909, 0x09090909]]);
    expect(r.v6).toEqual([]);
  });
  it('ordina e fonde intervalli sovrapposti o adiacenti', () => {
    const r = parseList('t', '10.0.0.0/25\n10.0.0.128/25\n10.0.0.5\n8.0.0.0/8\n');
    expect(r.v4).toEqual([[0x08000000, 0x08ffffff], [0x0a000000, 0x0a0000ff]]);
  });
});

describe('createLists', () => {
  it('match restituisce i nomi delle liste che contengono l\'IP', async () => {
    const fetch = respond({
      'https://x.test/feodo.txt': '1.2.3.4\n10.0.0.0/8\n',
      'https://x.test/v4.json': '{"cidr":"10.1.0.0/16"}\n',
      'https://x.test/v6.json': '{"cidr":"2001:db8::/32"}\n',
    });
    const l = createLists({ fetch, dir, bundledDir, now: () => 1000, sources });
    await l.refresh();
    expect(l.match('1.2.3.4')).toEqual(['feodo']);
    expect(l.match('10.1.2.3').sort()).toEqual(['drop', 'feodo']);
    expect(l.match('2001:db8::9')).toEqual(['drop']);
    expect(l.match('::ffff:1.2.3.4')).toEqual(['feodo']);
    expect(l.match('8.8.8.8')).toEqual([]);
    expect(l.match('non-un-ip')).toEqual([]);
    expect(l.match(null)).toEqual([]);
    expect(l.info().map((i) => [i.name, i.from, i.count, i.updatedAt])).toEqual([['feodo', 'download', 2, 1000], ['drop', 'download', 2, 1000]]);
  });

  it('download fallito → cache, cache assente → copia inclusa', async () => {
    fs.writeFileSync(path.join(bundledDir, 'feodo.txt'), '1.1.1.1\n');
    fs.writeFileSync(path.join(bundledDir, 'drop.txt'), '2.2.2.2\n');
    fs.writeFileSync(path.join(bundledDir, 'meta.json'), JSON.stringify({ 'feodo.txt': 500, 'drop.txt': 600 }));
    fs.writeFileSync(path.join(dir, 'feodo.txt'), '3.3.3.3\n');
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ 'feodo.txt': 700 }));
    const fetch = vi.fn(async () => { throw new Error('rete assente'); });
    const l = createLists({ fetch, dir, bundledDir, now: () => 700 + H12 + 1, sources });
    expect(l.match('3.3.3.3')).toEqual(['feodo']); // disponibile subito, prima del refresh
    await expect(l.refresh()).resolves.toBeUndefined(); // non lancia
    expect(l.match('3.3.3.3')).toEqual(['feodo']);
    expect(l.match('1.1.1.1')).toEqual([]); // la cache vince sulla copia inclusa
    expect(l.match('2.2.2.2')).toEqual(['drop']);
    expect(l.info().map((i) => [i.name, i.from, i.updatedAt])).toEqual([['feodo', 'cache', 700], ['drop', 'bundled', 600]]);
  });

  it('senza cache né copia inclusa: lista vuota, nessun errore', async () => {
    const l = createLists({ fetch: vi.fn(async () => { throw new Error('x'); }), dir, bundledDir, now: () => 1, sources });
    await l.refresh();
    expect(l.match('1.2.3.4')).toEqual([]);
    expect(l.info().map((i) => [i.count, i.updatedAt, i.from])).toEqual([[0, null, null], [0, null, null]]);
  });

  it('risposta non valida (HTTP errore o solo righe malformate) non sostituisce i dati', async () => {
    fs.writeFileSync(path.join(dir, 'feodo.txt'), '3.3.3.3\n');
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ 'feodo.txt': 0 }));
    const fetch = vi.fn(async (url) => (url.endsWith('feodo.txt') ? ok('<html>errore</html>') : { ok: false, status: 503, text: async () => '' }));
    const l = createLists({ fetch, dir, bundledDir, now: () => H12 * 5, sources });
    await l.refresh();
    expect(l.match('3.3.3.3')).toEqual(['feodo']);
    expect(l.info()[0].from).toBe('cache');
  });

  it('risposta vuota (200) non cancella una lista buona e non si riscarica subito', async () => {
    fs.writeFileSync(path.join(dir, 'feodo.txt'), '3.3.3.3\n');
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ 'feodo.txt': 0 }));
    const fetch = vi.fn(async () => ok('  \n# solo commenti\n'));
    let t = H12 * 3;
    const l = createLists({ fetch, dir, bundledDir, now: () => t, sources: [sources[0]] });
    await l.refresh();
    expect(l.match('3.3.3.3')).toEqual(['feodo']);
    expect(fs.readFileSync(path.join(dir, 'feodo.txt'), 'utf8')).toBe('3.3.3.3\n');
    expect(l.info()[0].from).toBe('cache');
    await l.refresh();
    expect(fetch).toHaveBeenCalledTimes(1); // tentativo ricordato
    t += H12 + 1;
    await l.refresh();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('refresh solo se più vecchia di 12 ore; il download finisce in cache su disco', async () => {
    let t = 10_000;
    const fetch = respond({
      'https://x.test/feodo.txt': '1.2.3.4\n',
      'https://x.test/v4.json': '{"cidr":"10.0.0.0/8"}\n',
      'https://x.test/v6.json': '',
    });
    const l = createLists({ fetch, dir, bundledDir, now: () => t, sources });
    await l.refresh();
    expect(fetch).toHaveBeenCalledTimes(3);
    t += H12 - 1;
    await l.refresh();
    expect(fetch).toHaveBeenCalledTimes(3); // ancora fresca
    t += 2;
    await l.refresh();
    expect(fetch).toHaveBeenCalledTimes(6);
    // un nuovo avvio con la cache fresca non scarica
    const l2 = createLists({ fetch, dir, bundledDir, now: () => t + 10, sources });
    expect(l2.match('1.2.3.4')).toEqual(['feodo']);
    await l2.refresh();
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(l2.info()[0].from).toBe('cache');
  });

  it('invia User-Agent e usa un timeout', async () => {
    const fetch = vi.fn(async () => ok('1.2.3.4\n'));
    const l = createLists({ fetch, dir, bundledDir, now: () => 1, sources: [sources[0]], userAgent: 'XtremeMonitor/9.9.9' });
    await l.refresh();
    const [, opts] = fetch.mock.calls[0];
    expect(opts.headers['User-Agent']).toBe('XtremeMonitor/9.9.9');
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('prestazioni', () => {
  it('ricerca su 50 000 intervalli in meno di 1 ms per IP', () => {
    let seed = 12345;
    const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0; };
    const lines = [];
    for (let i = 0; i < 40000; i++) lines.push(`${rnd() % 223}.${rnd() % 256}.${rnd() % 256}.0/24`);
    for (let i = 0; i < 10000; i++) lines.push(`2a0${rnd() % 10}:${(rnd() % 65536).toString(16)}:${(rnd() % 65536).toString(16)}::/48`);
    const text = lines.join('\n');
    fs.writeFileSync(path.join(bundledDir, 'big.txt'), text);
    const l = createLists({ fetch: async () => { throw new Error('x'); }, dir, bundledDir, now: () => 1, sources: [{ name: 'big', urls: ['https://x.test/big'], file: 'big.txt' }] });
    expect(l.info()[0].count).toBeGreaterThan(45000);
    const probes = [];
    for (let i = 0; i < 2000; i++) probes.push(i % 2 ? `${rnd() % 223}.${rnd() % 256}.1.1` : `2a0${rnd() % 10}:${(rnd() % 65536).toString(16)}::1`);
    const t0 = performance.now();
    for (const p of probes) l.match(p);
    const per = (performance.now() - t0) / probes.length;
    expect(per).toBeLessThan(1);
  });
});
