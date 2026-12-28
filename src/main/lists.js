// Liste pubbliche di IP malevoli, confrontate solo in locale: nessun IP dell'utente esce dal computer.
// Ogni lista è un insieme di intervalli ordinati e fusi (v4 come numeri, v6 come BigInt): ricerca binaria.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { parseV6 } = require('./ipinfo');

const REFRESH_MS = 12 * 3600 * 1000;
const FETCH_TIMEOUT_MS = 15000;
const META = 'meta.json';

// Fonti libere e senza chiave (verificate il 2026-12-28, vedi README «Dati di terze parti»).
// bundle: la copia inclusa nel pacchetto è ammessa solo dove le condizioni lo permettono.
const DEFAULT_SOURCES = [
  // Feodo Tracker: dal 2026 i dataset risultano vuoti (home abuse.ch); solo download a runtime, nessuna copia inclusa.
  { name: 'feodo', urls: ['https://feodotracker.abuse.ch/downloads/ipblocklist.txt'], file: 'feodo.txt', bundle: false },
  // IPsum livello 5: IP presenti in almeno 5 blacklist pubbliche (Unlicense), scelta prudente contro i falsi positivi.
  { name: 'ipsum-5', urls: ['https://raw.githubusercontent.com/stamparm/ipsum/master/levels/5.txt'], file: 'ipsum-5.txt', bundle: true },
  { name: 'spamhaus-drop', urls: ['https://www.spamhaus.org/drop/drop_v4.json', 'https://www.spamhaus.org/drop/drop_v6.json'], file: 'spamhaus-drop.txt', bundle: false },
  { name: 'tor-exit', urls: ['https://check.torproject.org/torbulkexitlist'], file: 'tor-exit.txt', bundle: false },
];

function v4ToInt(text) {
  const p = text.split('.');
  return ((+p[0] * 16777216) + (+p[1] << 16) + (+p[2] << 8) + +p[3]);
}

function v6ToBig(groups) {
  let n = 0n;
  for (const g of groups) n = (n << 16n) | BigInt(g);
  return n;
}

// Una voce (IP o CIDR) -> { v6, range:[a,b] } oppure null se non valida.
function parseEntry(token) {
  const slash = token.indexOf('/');
  const addr = slash < 0 ? token : token.slice(0, slash);
  const lenText = slash < 0 ? null : token.slice(slash + 1);
  if (lenText !== null && !/^\d{1,3}$/.test(lenText)) return null;
  const kind = net.isIP(addr);
  if (kind === 4) {
    const len = lenText === null ? 32 : Number(lenText);
    if (len > 32) return null;
    const size = 2 ** (32 - len);
    const start = Math.floor(v4ToInt(addr) / size) * size; // azzera i bit dell'host
    return { v6: false, range: [start, start + size - 1] };
  }
  if (kind === 6) {
    const len = lenText === null ? 128 : Number(lenText);
    if (len > 128) return null;
    const g = parseV6(addr);
    if (!g) return null;
    const host = (1n << BigInt(128 - len)) - 1n;
    const start = v6ToBig(g) & ~host;
    return { v6: true, range: [start, start | host] };
  }
  return null;
}

function mergeRanges(ranges) {
  ranges.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out = [];
  const one = typeof ranges[0]?.[0] === 'bigint' ? 1n : 1;
  for (const r of ranges) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + one) {
      if (r[1] > last[1]) last[1] = r[1];
    } else {
      out.push([r[0], r[1]]);
    }
  }
  return out;
}

// Come parseList, ma conta anche le righe scartate (serve a rifiutare risposte che non sono una lista).
function parseDetailed(text) {
  const v4 = [];
  const v6 = [];
  let bad = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#' || line[0] === ';') continue;
    let token;
    if (line[0] === '{') {
      let obj;
      try { obj = JSON.parse(line); } catch { bad++; continue; }
      if (obj && obj.type === 'metadata') continue; // ultima riga di Spamhaus DROP
      token = obj && typeof obj.cidr === 'string' ? obj.cidr : '';
    } else {
      token = line.split(/[\s;#]/)[0]; // «1.2.3.0/24 ; SBL123»: il resto è commento
    }
    const e = token ? parseEntry(token) : null;
    if (!e) { bad++; continue; }
    (e.v6 ? v6 : v4).push(e.range);
  }
  return { v4: mergeRanges(v4), v6: mergeRanges(v6), bad };
}

// name serve solo a chi legge i log: il formato si riconosce dalle righe.
// eslint-disable-next-line no-unused-vars
function parseList(name, text) {
  const { v4, v6 } = parseDetailed(text);
  return { v4, v6 };
}

function contains(ranges, x) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (x < r[0]) hi = mid - 1;
    else if (x > r[1]) lo = mid + 1;
    else return true;
  }
  return false;
}

// IP testuale -> { v6, value } (IPv4 mappato in IPv6 = IPv4) oppure null.
function toKey(ip) {
  if (typeof ip !== 'string') return null;
  const addr = ip.split('%')[0];
  const kind = net.isIP(addr);
  if (kind === 4) return { v6: false, value: v4ToInt(addr) };
  if (kind !== 6) return null;
  const g = parseV6(addr);
  if (!g) return null;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return { v6: false, value: g[6] * 65536 + g[7] };
  return { v6: true, value: v6ToBig(g) };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// fetch: come il fetch globale di Node; dir: cartella dati (cache); bundledDir: copia inclusa nel pacchetto.
function createLists({ fetch, dir, bundledDir, now = Date.now, sources = DEFAULT_SOURCES, userAgent = 'XtremeMonitor' }) {
  const state = new Map(); // name -> { v4, v6, count, updatedAt, from }

  function load(src) {
    for (const [from, base] of [['cache', dir], ['bundled', bundledDir]]) {
      if (!base) continue;
      const text = readText(path.join(base, src.file));
      if (text === null) continue;
      const parsed = parseList(src.name, text);
      const updatedAt = readJson(path.join(base, META))[src.file];
      state.set(src.name, {
        ...parsed, count: parsed.v4.length + parsed.v6.length, updatedAt: Number.isFinite(updatedAt) ? updatedAt : null, from,
      });
      return;
    }
    state.set(src.name, { v4: [], v6: [], count: 0, updatedAt: null, from: null });
  }
  for (const src of sources) load(src);

  async function download(src) {
    const texts = [];
    for (const url of src.urls) {
      const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res || !res.ok) throw new Error(`${url}: HTTP ${res && res.status}`);
      texts.push(await res.text());
    }
    return texts.join('\n');
  }

  async function refreshOne(src) {
    const cur = state.get(src.name);
    if (cur.checkedAt !== undefined && now() - cur.checkedAt < REFRESH_MS) return; // tentativo recente (anche se scartato)
    if (cur.from && cur.from !== 'bundled' && cur.updatedAt !== null && now() - cur.updatedAt < REFRESH_MS) return;
    try {
      const text = await download(src);
      const parsed = parseDetailed(text);
      const count = parsed.v4.length + parsed.v6.length;
      if (count === 0 && parsed.bad > 0) throw new Error('risposta non valida'); // es. pagina HTML di errore
      const at = now();
      // Una risposta vuota non cancella una lista buona (la fonte potrebbe essere davvero vuota):
      // si tengono i dati vecchi e si ricorda il tentativo per non riscaricare di continuo.
      if (count === 0 && cur.count > 0) { cur.checkedAt = at; return; }
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, src.file), text);
        const meta = readJson(path.join(dir, META));
        meta[src.file] = at;
        fs.writeFileSync(path.join(dir, META), JSON.stringify(meta));
      } catch { /* cache non scrivibile: i dati restano comunque in memoria */ }
      state.set(src.name, { v4: parsed.v4, v6: parsed.v6, count, updatedAt: at, from: 'download' });
    } catch { /* download fallito: restano cache o copia inclusa */ }
  }

  return {
    async refresh() {
      await Promise.all(sources.map(refreshOne));
    },
    match(ip) {
      const key = toKey(ip);
      if (!key) return [];
      const hits = [];
      for (const src of sources) {
        const s = state.get(src.name);
        if (contains(key.v6 ? s.v6 : s.v4, key.value)) hits.push(src.name);
      }
      return hits;
    },
    info() {
      return sources.map((src) => {
        const s = state.get(src.name);
        return { name: src.name, updatedAt: s.updatedAt, count: s.count, from: s.from };
      });
    },
  };
}

module.exports = { parseList, createLists, DEFAULT_SOURCES, REFRESH_MS };
