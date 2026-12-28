// Prestazioni: CPU (grafico di 5 minuti, uso per core, frequenza, temperatura, consumo), memoria e scambio,
// una scheda per ogni GPU, dischi (spazio, lettura/scrittura, salute), rete per scheda, batteria, temperature
// e ventole raggruppate per componente, valori non disponibili con il motivo e informazioni di sistema.
// La struttura (quante GPU, dischi, gruppi...) si ricostruisce solo quando cambia; i valori si aggiornano
// in posto con setText. Ogni valore mancante mostra t('na'), mai 0.
import { createLineChart, timeSeries } from '../chart.js';
import { fmtBytes, fmtRate, fmtPct, fmtTemp, fmtCount } from '../format.js';
import { tn } from '../texts.js';
import { h, setText, setStyle, icon } from '../dom.js';
import { showPawnio } from './dialogs.js';

const SPAN_MS = 300_000; // 5 minuti
const CORE_SPAN_MS = 60_000; // per core: l'ultimo minuto (riquadri piccoli: 5 minuti sarebbero illeggibili)
const MAX_GAP_MS = 6500; // a finestra nascosta un campione ogni 5 s (più un po' di ritardo)
// Ordine dei gruppi di sensori; quelli sconosciuti vanno in «Altro».
export const SENSOR_GROUPS = ['cpu', 'gpu', 'storage', 'motherboard', 'battery', 'other'];
const SHOWN_PER_GROUP = 6;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

let S = null; // stato della vista montata

// ---- Formati locali della vista ----

function nf(digits) {
  const key = `${S.ctx.lang}|${digits}`;
  if (!S.nf.has(key)) S.nf.set(key, new Intl.NumberFormat(S.ctx.lang === 'en' ? 'en-US' : 'it-IT', { maximumFractionDigits: digits, minimumFractionDigits: digits }));
  return S.nf.get(key);
}
const na = () => S.ctx.t('na');
const fmtGHz = (v) => (isNum(v) ? `${nf(1).format(v)} GHz` : na());
const fmtMHz = (v) => (isNum(v) ? `${fmtCount(Math.round(v))} MHz` : na());
const fmtW = (v) => (isNum(v) ? `${nf(1).format(v)} W` : na());
const fmtRpm = (v) => (isNum(v) ? S.ctx.t('unit.rpm', { n: fmtCount(Math.round(v)) }) : na());

function fmtUptime(sec) {
  const { t } = S.ctx;
  if (!isNum(sec)) return na();
  const d = Math.floor(sec / 86400);
  const hh = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return t('perf.uptime.d', { d, h: hh });
  if (hh > 0) return t('perf.uptime.h', { h: hh, m });
  return t('perf.uptime.m', { m });
}

// Memoria in uso = totale − disponibile (come la Panoramica e Gestione attività).
export function memUsed(m) {
  if (!m) return null;
  if (isNum(m.total) && isNum(m.available)) return Math.max(0, m.total - m.available);
  return isNum(m.used) ? m.used : null;
}

// Temperature raggruppate per componente, poi le ventole; i gruppi vuoti non compaiono.
export function groupSensors(sensors) {
  const groups = new Map(SENSOR_GROUPS.map((g) => [g, []]));
  for (const x of (sensors && Array.isArray(sensors.temps) ? sensors.temps : [])) {
    if (!x || !isNum(x.c)) continue;
    groups.get(SENSOR_GROUPS.includes(x.group) ? x.group : 'other').push({ label: x.label || '', value: x.c });
  }
  const out = [];
  for (const [id, items] of groups) if (items.length) out.push({ id, kind: 'temp', items });
  const fans = (sensors && Array.isArray(sensors.fans) ? sensors.fans : []).filter((f) => f && isNum(f.rpm));
  if (fans.length) out.push({ id: 'fans', kind: 'fan', items: fans.map((f) => ({ label: f.label || '', value: f.rpm })) });
  return out;
}

// Volumi da mostrare, con un nome comprensibile. Sul Mac i volumi interni di APFS (/System/Volumes/…:
// Preboot, VM, Update, xarts…) non interessano a chi usa il computer: restano il disco di avvio (sistema
// e dati, che condividono lo spazio) e i dischi in /Volumes. L'etichetta tecnica (/dev/disk3s1, //utente@server)
// non si mostra: può contenere il nome utente di una cartella di rete.
export function diskRows(disks, platform) {
  const mac = platform === 'darwin';
  const out = [];
  for (const d of Array.isArray(disks) ? disks : []) {
    if (!d || typeof d.mount !== 'string') continue;
    const m = d.mount;
    let nameKey = null;
    let name = m;
    if (mac) {
      if (m === '/') nameKey = 'perf.disk.mac.system';
      else if (m === '/System/Volumes/Data') nameKey = 'perf.disk.mac.data';
      else if (m.startsWith('/System/Volumes/') || m.startsWith('/private/var/vm')) continue;
      else if (m.startsWith('/Volumes/')) name = m.slice('/Volumes/'.length) || m;
    }
    const label = typeof d.label === 'string' && d.label && !d.label.startsWith('/') && d.label !== m ? d.label : null;
    out.push({ ...d, nameKey, name, label });
  }
  return out;
}

// Nomi dei sensori comprensibili: le etichette dei programmi di supporto sono tecniche («PMU tdie3»,
// «gas gauge battery #2», «System Fan #1»). L'etichetta originale resta come suggerimento (title).
const LABEL_RULES = [
  [/^PMU(2?) tdie(\d+)$/i, (t, m) => t('sensor.cpu', { n: m[1] ? `${m[2]} (2)` : m[2] })],
  [/^PMU(2?) tdev(\d+)$/i, (t, m) => t('sensor.dev', { n: m[1] ? `${m[2]} (2)` : m[2] })],
  [/^gas gauge battery(?: #(\d+))?$/i, (t, m) => (m[1] ? t('sensor.battery.n', { n: m[1] }) : t('sensor.battery'))],
  [/^NAND\b/i, (t) => t('sensor.nand')],
  [/^Pump$/i, (t) => t('sensor.pump')],
  [/^System Fan #(\d+)$/i, (t, m) => t('sensor.sysfan', { n: m[1] })],
  [/^Fan (\d+)$/i, (t, m) => t('sensor.fan', { n: m[1] })],
  [/^GPU Tg(\w+)$/i, (t, m) => t('sensor.gpu', { n: m[1] })],
];

export function sensorLabel(t, raw) {
  const label = String(raw || '').trim();
  for (const [re, fn] of LABEL_RULES) {
    const m = re.exec(label);
    if (m) return fn(t, m);
  }
  return label.replace(/\s+Temperature$/i, '');
}

// Identificativo tecnico del Mac («Mac18,1», «MacBookPro18,3»): non dice nulla a chi usa il computer.
const isMacModelId = (m) => /^[A-Za-z]+\d+,\d+$/.test(String(m || ''));

// Schede di rete interne (loopback): il traffico del computer con se stesso non è rete.
const isLoopback = (name) => /^lo\d*$|loopback/i.test(String(name || ''));

// ---- Mattoni ----

function card(cls, title) {
  const el = h('section', `pf-card ${cls}`);
  const head = h('header', 'pf-head');
  const ttl = h('h2', 'pf-title', title);
  head.append(ttl);
  el.append(head);
  return { el, head, ttl };
}

// Riga «etichetta / valore»: il valore ha data-k per gli aggiornamenti (e per i test).
function kv(parent, label, k, title = null) {
  const row = h('div', 'kv');
  const dt = h('dt', null, label);
  if (title && title !== label) dt.title = title;
  const dd = h('dd', null, '');
  dd.dataset.k = k;
  row.append(dt, dd);
  parent.append(row);
  return dd;
}

function meter() {
  const b = h('div', 'pf-bar');
  const i = h('i');
  b.append(i);
  return { b, i };
}

function setMeter(m, pct) {
  setStyle(m.i, 'width', isNum(pct) ? `${Math.min(100, Math.max(0, pct)).toFixed(1)}%` : '0%');
  m.b.classList.toggle('is-na', !isNum(pct));
}

function setVal(el, text) {
  setText(el, text);
  el.classList.toggle('is-na', text === na());
}

// Motivo di un valore mancante con l'azione: needs_admin → «Sblocca tutto» (se non già sbloccato),
// needs_pawnio → spiegazione e pagina di PawnIO; gli altri solo la spiegazione.
function actionFor(why, elevated) {
  if (why === 'needs_pawnio') return 'pawnio';
  if (why === 'needs_admin' && !elevated) return 'unlock';
  return null;
}

function runAction(kind) {
  if (kind === 'pawnio') showPawnio(S.ctx);
  else if (kind === 'unlock') S.ctx.unlock();
}

const missingList = (state) => (state.sensors && Array.isArray(state.sensors.missing) ? state.sensors.missing : []);
const isElevated = (state) => Boolean(state.elevation && state.elevation.elevated);

// ---- CPU ----

function buildCpu() {
  const { t } = S.ctx;
  const C = card('pf-cpu', t('perf.cpu'));
  C.value = h('b', 'pf-big');
  C.model = h('span', 'pf-sub');
  C.head.append(C.value, C.model);
  // Grafico di 5 minuti con le linee di riferimento a 25/50/75%.
  const box = h('div', 'pf-chart');
  const canvas = h('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', t('perf.cpu.chart'));
  const axis = h('div', 'pf-axis');
  axis.append(h('span', null, t('perf.chart.ago')), h('span', null, t('perf.chart.now')));
  const scale = h('div', 'pf-scale');
  scale.append(h('span', null, '100%'), h('span', null, '50%'), h('span', null, '0%'));
  box.append(canvas, scale);
  C.el.append(box, axis);
  C.chart = createLineChart(canvas, { color: '#C1272D', max: 100, points: SPAN_MS / 1000, lineWidth: 1.6, fill: 'rgba(193, 39, 45, .09)' });
  S.charts.push(C.chart);

  const dl = h('dl', 'pf-kvs pf-kvs-row');
  C.speed = kv(dl, t('perf.freq'), 'speed');
  const tempBox = h('div', 'kv');
  tempBox.append(h('dt', null, t('perf.temp')));
  C.temp = h('dd');
  C.temp.dataset.k = 'temp';
  C.tempWhy = h('div', 'pf-why');
  tempBox.append(C.temp, C.tempWhy);
  dl.append(tempBox);
  C.power = kv(dl, t('perf.power'), 'power');
  C.cores = kv(dl, t('perf.cores.count'), 'cores');
  C.uptime = kv(dl, t('perf.uptime'), 'uptime');
  C.el.append(dl);

  C.el.append(h('h3', 'pf-sub-title', t('perf.cores.minute')));
  C.grid = h('div', 'pf-cores');
  C.el.append(C.grid);
  C.coreCells = [];
  return C;
}

function ensureCores(n) {
  const C = S.cpu;
  if (C.coreCells.length === n) return;
  for (const c of C.coreCells) c.chart.destroy();
  S.charts = S.charts.filter((ch) => !C.coreCells.some((c) => c.chart === ch));
  C.grid.replaceChildren();
  C.coreCells = [];
  for (let i = 0; i < n; i++) {
    const cell = h('div', 'pf-core');
    const top = h('div', 'pf-core-top');
    const label = h('span', 'pf-core-n', String(i + 1));
    label.title = S.ctx.t('perf.core', { n: i + 1 });
    const val = h('span', 'pf-core-v');
    top.append(label, val);
    const canvas = h('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', S.ctx.t('perf.core.chart', { n: i + 1 }));
    cell.append(top, canvas);
    C.grid.append(cell);
    const chart = createLineChart(canvas, { color: '#1C1D1F', max: 100, points: CORE_SPAN_MS / 1000, lineWidth: 1.2, fill: 'rgba(28, 29, 31, .08)' });
    S.charts.push(chart);
    C.coreCells.push({ cell, val, chart });
  }
  C.grid.style.setProperty('--cols', String(n > 12 ? 8 : Math.min(6, Math.max(1, n))));
}

function renderCpu(state) {
  const C = S.cpu;
  const p = state.perf;
  const cpu = p && p.cpu;
  setText(C.value, fmtPct(cpu ? cpu.load : null));
  setText(C.model, (cpu && cpu.model) || (state.system && state.system.cpu) || '');
  setVal(C.speed, fmtGHz(cpu ? cpu.speedGHz : null));
  setVal(C.cores, isNum(state.system && state.system.cores) ? fmtCount(state.system.cores) : (cpu && cpu.perCore.length ? fmtCount(cpu.perCore.length) : na()));
  setVal(C.uptime, fmtUptime(p ? p.uptime : null));
  const per = cpu && Array.isArray(cpu.perCore) ? cpu.perCore : [];
  ensureCores(per.length);
  C.coreCells.forEach((c, i) => setText(c.val, fmtPct(per[i])));
  // A pagina nascosta i grafici non si calcolano: la storia continua in app.js e al ritorno si ridisegna tutto.
  if (document.hidden) return;
  // Storia: dai campioni degli ultimi 5 minuti (state.perfHistory: { t, load, perCore }).
  const hist = Array.isArray(state.perfHistory) ? state.perfHistory : [];
  const end = p && isNum(p.t) ? p.t : (hist.length ? hist[hist.length - 1].t : null);
  const opts = { end, spanMs: SPAN_MS, stepMs: 1000, maxGapMs: MAX_GAP_MS };
  C.chart.set(timeSeries(hist.map((x) => [x.t, x.load]), opts));
  const recent = hist.filter((x) => end === null || x.t >= end - CORE_SPAN_MS - MAX_GAP_MS);
  const coreOpts = { ...opts, spanMs: CORE_SPAN_MS };
  C.coreCells.forEach((c, i) => {
    c.chart.set(timeSeries(recent.map((x) => [x.t, Array.isArray(x.perCore) ? x.perCore[i] : null]), coreOpts));
  });
}

function renderCpuSensors(state) {
  const C = S.cpu;
  const s = state.sensors;
  const tempC = s && s.cpu ? s.cpu.tempC : null;
  const powerW = s && s.cpu ? s.cpu.powerW : null;
  setVal(C.temp, isNum(tempC) ? fmtTemp(tempC) : na());
  setVal(C.power, fmtW(powerW));
  // Frequenza: senza la media di systeminformation, la media dei core letta dal programma di supporto.
  const clocks = s && s.cpu && Array.isArray(s.cpu.clocksMHz) ? s.cpu.clocksMHz.filter(isNum) : [];
  const speed = state.perf && state.perf.cpu ? state.perf.cpu.speedGHz : null;
  if (!isNum(speed) && clocks.length) setVal(C.speed, fmtGHz(clocks.reduce((a, b) => a + b, 0) / clocks.length / 1000));
  // Motivo della temperatura mancante (come la Panoramica), con l'azione.
  const miss = isNum(tempC) ? null : missingList(state).find((m) => m.what === 'cpu.temp' || m.what === 'sensors');
  const why = miss ? miss.why : null;
  const act = actionFor(why, isElevated(state));
  const key = `${why}|${act}`;
  if (C.tempWhyKey === key) return;
  C.tempWhyKey = key;
  C.tempWhy.replaceChildren();
  if (!why) return;
  if (act) {
    const b = h('button', 'link-btn');
    b.type = 'button';
    b.append(h('span', null, S.ctx.t(`why.${why}`)), icon('chevron'));
    b.addEventListener('click', () => runAction(act));
    C.tempWhy.append(b);
  } else {
    C.tempWhy.append(h('span', null, S.ctx.t(`why.${why}`)));
  }
}

// ---- Memoria ----

function buildMem() {
  const { t } = S.ctx;
  const M = card('pf-mem', t('perf.mem'));
  M.value = h('b', 'pf-big');
  M.head.append(M.value);
  M.bar = meter();
  M.el.append(M.bar.b);
  const dl = h('dl', 'pf-kvs');
  M.used = kv(dl, t('perf.mem.used'), 'used');
  M.avail = kv(dl, t('perf.mem.available'), 'available');
  M.total = kv(dl, t('perf.mem.total'), 'total');
  M.el.append(dl);
  M.el.append(h('h3', 'pf-sub-title', t('perf.swap')));
  M.swapBar = meter();
  M.el.append(M.swapBar.b);
  const dl2 = h('dl', 'pf-kvs');
  M.swapUsed = kv(dl2, t('perf.mem.used'), 'swapUsed');
  M.swapTotal = kv(dl2, t('perf.mem.total'), 'swapTotal');
  M.el.append(dl2);
  return M;
}

function renderMem(state) {
  const M = S.mem;
  const m = state.perf && state.perf.mem;
  const used = memUsed(m);
  const total = m && isNum(m.total) && m.total > 0 ? m.total : null;
  setText(M.value, used !== null && total ? fmtPct((used / total) * 100) : na());
  setMeter(M.bar, used !== null && total ? (used / total) * 100 : null);
  setVal(M.used, fmtBytes(used));
  setVal(M.avail, fmtBytes(m ? m.available : null));
  setVal(M.total, fmtBytes(total));
  const su = m && isNum(m.swapUsed) ? m.swapUsed : null;
  const st = m && isNum(m.swapTotal) ? m.swapTotal : null;
  setMeter(M.swapBar, su !== null && st ? (su / st) * 100 : null);
  setVal(M.swapUsed, fmtBytes(su));
  setVal(M.swapTotal, fmtBytes(st));
}

// ---- GPU: una scheda ciascuna ----

// Dai sensori; se il programma di supporto non ne dà, quelle note al sistema (nome e memoria video).
function gpuList(state) {
  const s = state.sensors;
  if (s && Array.isArray(s.gpus) && s.gpus.length) return s.gpus;
  const st = state.system && Array.isArray(state.system.gpusStatic) ? state.system.gpusStatic : [];
  return st.map((g) => ({
    name: g.name, vendor: g.vendor, loadPct: null, tempC: null, memUsed: null,
    memTotal: isNum(g.vramMB) ? g.vramMB * 1024 * 1024 : null, clockMHz: null, fanRpm: null, powerW: null,
  }));
}

function renderGpus(state) {
  const { t } = S.ctx;
  const list = gpuList(state);
  const key = JSON.stringify([S.ctx.lang, list.map((g) => g.name || '')]);
  if (S.gpuKey !== key) {
    S.gpuKey = key;
    for (const g of S.gpus) g.el.remove();
    S.gpus = list.map((g, i) => {
      const G = card('pf-gpu', list.length > 1 ? t('perf.gpu.n', { n: i + 1 }) : t('perf.gpu'));
      G.value = h('b', 'pf-big');
      G.head.append(G.value);
      G.name = h('p', 'pf-name');
      G.bar = meter();
      const dl = h('dl', 'pf-kvs');
      G.temp = kv(dl, t('perf.temp'), 'temp');
      G.memv = kv(dl, t('perf.gpu.mem'), 'mem');
      G.clock = kv(dl, t('perf.freq'), 'clock');
      G.fan = kv(dl, t('perf.gpu.fan'), 'fan');
      G.power = kv(dl, t('perf.power'), 'power');
      G.el.append(G.name, G.bar.b, dl);
      return G;
    });
    // Le schede delle GPU stanno subito dopo la memoria.
    let after = S.mem.el;
    for (const G of S.gpus) { after.after(G.el); after = G.el; }
  }
  list.forEach((g, i) => {
    const G = S.gpus[i];
    setText(G.name, g.name || t('perf.gpu.unknown'));
    setText(G.value, fmtPct(g.loadPct));
    setMeter(G.bar, g.loadPct);
    setVal(G.temp, fmtTemp(g.tempC));
    let mem = na();
    if (isNum(g.memUsed) && isNum(g.memTotal)) mem = t('perf.of', { used: fmtBytes(g.memUsed), total: fmtBytes(g.memTotal) });
    else if (isNum(g.memUsed)) mem = t('perf.gpu.memUsed', { used: fmtBytes(g.memUsed) }); // memoria unificata (Mac)
    else if (isNum(g.memTotal)) mem = fmtBytes(g.memTotal);
    setVal(G.memv, mem);
    setVal(G.clock, fmtMHz(g.clockMHz));
    setVal(G.fan, fmtRpm(g.fanRpm));
    setVal(G.power, fmtW(g.powerW));
  });
}

// ---- Dischi ----

function buildDisks() {
  const D = card('pf-disks', S.ctx.t('perf.disks'));
  D.value = h('b', 'pf-big pf-big-sm');
  D.value.title = `${S.ctx.t('perf.disk.read')} / ${S.ctx.t('perf.disk.write')}`;
  D.head.append(D.value);
  D.list = h('div', 'pf-disk-list');
  D.healthTitle = h('h3', 'pf-sub-title', S.ctx.t('perf.health'));
  D.health = h('dl', 'pf-kvs');
  D.el.append(D.list, D.healthTitle, D.health);
  D.rows = [];
  D.hrows = [];
  return D;
}

function renderDisks(state) {
  const { t } = S.ctx;
  const D = S.disks;
  const disks = diskRows(state.perf && state.perf.disks, S.ctx.platform);
  // Lettura e scrittura di tutto il sistema in alto; per volume solo se il volume è stato abbinato al suo disco.
  const io = state.perf && state.perf.diskIO;
  setText(D.value, io ? `${t('perf.disk.r')} ${fmtRate(io.readSec)}  ${t('perf.disk.w')} ${fmtRate(io.writeSec)}` : '');
  const perRow = disks.some((d) => isNum(d.readSec) || isNum(d.writeSec));
  const key = JSON.stringify([perRow, disks.map((d) => d.mount)]);
  if (D.key !== key) {
    D.key = key;
    D.list.replaceChildren();
    D.rows = disks.map(() => {
      const row = h('div', 'pf-disk');
      const top = h('div', 'pf-disk-top');
      const name = h('b', 'pf-disk-name');
      const space = h('span', 'pf-disk-space');
      top.append(name, space);
      const bar = meter();
      const dl = h('dl', 'pf-kvs pf-kvs-row');
      const read = kv(dl, t('perf.disk.read'), 'read');
      const write = kv(dl, t('perf.disk.write'), 'write');
      dl.hidden = !perRow;
      row.append(top, bar.b, dl);
      D.list.append(row);
      return { name, space, bar, read, write };
    });
    if (!disks.length) D.list.append(h('p', 'pf-empty', t('perf.disks.none')));
  }
  disks.forEach((d, i) => {
    const r = D.rows[i];
    const name = d.nameKey ? t(d.nameKey) : d.name;
    setText(r.name, d.label ? `${name} · ${d.label}` : name);
    r.name.title = d.mount;
    const known = isNum(d.used) && isNum(d.size) && d.size > 0;
    setText(r.space, known ? t('perf.disk.space', { used: fmtBytes(d.used), total: fmtBytes(d.size) }) : na());
    setMeter(r.bar, known ? (d.used / d.size) * 100 : null);
    setVal(r.read, fmtRate(d.readSec));
    setVal(r.write, fmtRate(d.writeSec));
  });
}

function renderHealth(state) {
  const { t } = S.ctx;
  const D = S.disks;
  const list = state.sensors && Array.isArray(state.sensors.disksHealth) ? state.sensors.disksHealth : [];
  const key = JSON.stringify(list.map((d) => d.name));
  if (D.hkey !== key) {
    D.hkey = key;
    D.health.replaceChildren();
    D.hrows = list.map((d) => (d.name ? kv(D.health, sensorLabel(t, d.name), 'health', d.name) : kv(D.health, t('perf.disk.unknown'), 'health')));
  }
  D.healthTitle.hidden = !list.length;
  D.health.hidden = !list.length;
  list.forEach((d, i) => {
    const parts = [isNum(d.healthPct) ? t('perf.health.life', { pct: fmtPct(d.healthPct) }) : null, isNum(d.tempC) ? fmtTemp(d.tempC) : null].filter(Boolean);
    setVal(D.hrows[i], parts.length ? parts.join(' · ') : na());
  });
}

// ---- Rete per scheda ----

function buildNet() {
  const { t } = S.ctx;
  const N = card('pf-net', t('perf.net'));
  N.value = h('b', 'pf-big pf-big-sm');
  N.head.append(N.value);
  N.table = h('div', 'pf-net-list');
  N.idle = h('p', 'pf-note');
  N.el.append(N.table, N.idle);
  N.rows = new Map();
  return N;
}

function renderNet(state) {
  const { t } = S.ctx;
  const N = S.net;
  const net = state.perf && state.perf.net;
  setText(N.value, net ? `↓ ${fmtRate(net.rxSec)}  ↑ ${fmtRate(net.txSec)}` : na());
  const all = net && Array.isArray(net.ifaces) ? net.ifaces : [];
  // Solo le schede con traffico (o con valori sconosciuti); le ferme si contano sotto.
  const active = all.filter((i) => !isLoopback(i.name) && !(i.rxSec === 0 && i.txSec === 0));
  const key = JSON.stringify(active.map((i) => i.name));
  if (N.key !== key) {
    N.key = key;
    N.table.replaceChildren();
    N.rows = new Map();
    if (active.length) {
      const head = h('div', 'pf-net-row pf-net-head');
      head.append(h('span', null, t('perf.net.iface')), h('span', null, t('perf.net.down')), h('span', null, t('perf.net.up')));
      N.table.append(head);
    }
    for (const i of active) {
      const row = h('div', 'pf-net-row');
      const name = h('span', 'pf-net-name', i.name || '');
      name.title = i.name || '';
      const rx = h('span');
      const tx = h('span');
      rx.dataset.k = 'rx';
      tx.dataset.k = 'tx';
      row.append(name, rx, tx);
      N.table.append(row);
      N.rows.set(i.name, { rx, tx });
    }
  }
  for (const i of active) {
    const r = N.rows.get(i.name);
    if (!r) continue;
    setVal(r.rx, fmtRate(i.rxSec));
    setVal(r.tx, fmtRate(i.txSec));
  }
  const idle = all.filter((i) => !isLoopback(i.name)).length - active.length;
  setText(N.idle, !active.length ? t('perf.net.none') : (idle > 0 ? tn(t, 'perf.net.idle', idle, fmtCount) : ''));
  N.idle.hidden = !N.idle.textContent;
}

// ---- Batteria (solo se c'è) ----

function renderBattery(state) {
  const { t } = S.ctx;
  const b = state.perf ? state.perf.battery : null;
  if (!b) {
    if (S.bat) { S.bat.el.remove(); S.bat = null; }
    return;
  }
  if (!S.bat) {
    const B = card('pf-battery', t('perf.battery'));
    B.value = h('b', 'pf-big');
    B.head.append(B.value);
    B.bar = meter();
    const dl = h('dl', 'pf-kvs');
    B.state = kv(dl, t('perf.battery.state'), 'state');
    B.health = kv(dl, t('perf.battery.health'), 'health');
    B.cycles = kv(dl, t('perf.battery.cycles'), 'cycles');
    B.el.append(B.bar.b, dl);
    S.net.el.after(B.el);
    S.bat = B;
  }
  const B = S.bat;
  setText(B.value, fmtPct(b.percent));
  setMeter(B.bar, b.percent);
  setVal(B.state, b.charging === null || b.charging === undefined ? na() : t(b.charging ? 'perf.battery.charging' : 'perf.battery.discharging'));
  setVal(B.health, fmtPct(b.healthPct));
  setVal(B.cycles, isNum(b.cycles) ? fmtCount(b.cycles) : na());
}

// ---- Temperature e ventole ----

function buildSensors() {
  const T = card('pf-sensors', S.ctx.t('perf.sensors'));
  T.body = h('div', 'pf-groups');
  T.msg = h('p', 'pf-empty');
  T.el.append(T.body, T.msg);
  T.vals = [];
  T.open = new Set(); // gruppi con «Mostra tutti» aperto
  return T;
}

function renderSensors(state) {
  const { t } = S.ctx;
  const T = S.sensors;
  const groups = groupSensors(state.sensors);
  const key = JSON.stringify([S.ctx.lang, [...T.open], groups.map((g) => [g.id, g.items.map((i) => i.label)])]);
  if (T.key !== key) {
    T.key = key;
    T.body.replaceChildren();
    T.vals = [];
    for (const g of groups) {
      const box = h('div', 'pf-group');
      box.dataset.group = g.id;
      const gh = h('h3', 'pf-group-title');
      gh.append(h('span', null, t(`group.${g.id}`)));
      // Riassunto del gruppo: la temperatura più alta (le ventole non ne hanno bisogno).
      if (g.kind === 'temp' && g.items.length > 1) { const mx = h('span', 'pf-group-max'); mx.dataset.max = g.id; gh.append(mx); }
      box.append(gh);
      const dl = h('dl', 'pf-kvs');
      const open = T.open.has(g.id);
      const shown = open ? g.items : g.items.slice(0, SHOWN_PER_GROUP);
      for (const it of shown) T.vals.push({ g: g.id, label: it.label, dd: kv(dl, sensorLabel(t, it.label), g.kind, it.label) });
      box.append(dl);
      if (g.items.length > SHOWN_PER_GROUP) {
        const more = h('button', 'link-btn pf-more', open ? t('perf.less') : t('perf.more', { n: fmtCount(g.items.length) }));
        more.type = 'button';
        more.setAttribute('aria-expanded', String(open));
        more.addEventListener('click', () => {
          if (T.open.has(g.id)) T.open.delete(g.id); else T.open.add(g.id);
          renderSensors(S.ctx.state());
        });
        box.append(more);
      }
      T.body.append(box);
    }
  }
  const byGroup = new Map(groups.map((g) => [g.id, g]));
  for (const mx of T.body.querySelectorAll('[data-max]')) {
    const g = byGroup.get(mx.dataset.max);
    if (g) setText(mx, t('perf.max', { value: fmtTemp(Math.max(...g.items.map((i) => i.value))) }));
  }
  const seen = new Map();
  for (const v of T.vals) {
    const g = byGroup.get(v.g);
    const n = seen.get(v.g) || 0;
    seen.set(v.g, n + 1);
    const it = g && g.items[n];
    setVal(v.dd, it ? (g.kind === 'fan' ? fmtRpm(it.value) : fmtTemp(it.value)) : na());
  }
  const waiting = !state.sensors || (state.sensors.source === null && !missingList(state).length);
  T.msg.hidden = groups.length > 0;
  setText(T.msg, waiting ? t('perf.sensors.waiting') : t('perf.sensors.none'));
}

// ---- Valori non disponibili ----

function buildMissing() {
  const X = card('pf-missing', S.ctx.t('perf.missing'));
  X.sub = h('p', 'pf-note', S.ctx.t('perf.missing.sub'));
  X.list = h('ul', 'pf-miss-list');
  X.el.append(X.sub, X.list);
  return X;
}

function renderMissing(state) {
  const { t } = S.ctx;
  const X = S.missing;
  const list = missingList(state).filter((m) => m && typeof m.what === 'string' && typeof m.why === 'string');
  const elevated = isElevated(state);
  const key = JSON.stringify([S.ctx.lang, elevated, list.map((m) => [m.what, m.why])]);
  X.el.hidden = !list.length;
  if (X.key === key) return;
  X.key = key;
  X.list.replaceChildren();
  // Una riga per motivo, con l'elenco di cosa manca: un solo pulsante anche se mancano più valori.
  const byWhy = new Map();
  for (const m of list) {
    if (!byWhy.has(m.why)) byWhy.set(m.why, []);
    byWhy.get(m.why).push(m.what);
  }
  for (const [why, whats] of byWhy) {
    const li = h('li', 'pf-miss');
    li.dataset.why = why;
    const txt = h('div', 'pf-miss-text');
    txt.append(h('b', null, whats.map((w) => t(`what.${w}`)).join(', ')), h('span', null, t(`why.${why}`)));
    li.append(txt);
    const act = actionFor(why, elevated);
    if (act) {
      const b = h('button', `btn ${act === 'unlock' ? 'btn-dark' : 'btn-ghost'}`, act === 'unlock' ? t('unlock.title') : t('perf.pawnio.how'));
      b.type = 'button';
      b.addEventListener('click', () => runAction(act));
      li.append(b);
    }
    X.list.append(li);
  }
}

// ---- Sistema ----

function buildSystem() {
  const { t } = S.ctx;
  const Y = card('pf-system', t('perf.system'));
  const dl = h('dl', 'pf-kvs');
  Y.maker = kv(dl, t('perf.sys.maker'), 'maker');
  Y.model = kv(dl, t('perf.sys.model'), 'model');
  Y.os = kv(dl, t('perf.sys.os'), 'os');
  Y.cpu = kv(dl, t('perf.sys.cpu'), 'cpu');
  Y.board = kv(dl, t('perf.sys.board'), 'board');
  Y.el.append(dl);
  return Y;
}

function renderSystem(state) {
  const Y = S.system;
  const s = state.system || {};
  setVal(Y.maker, s.manufacturer || na());
  setVal(Y.model, s.modelName || s.model || na());
  Y.model.title = s.modelName && s.model ? s.model : '';
  setVal(Y.os, [s.os, s.osVersion].filter(Boolean).join(' ') || na());
  setVal(Y.cpu, s.cpu ? (isNum(s.cores) ? `${s.cpu} · ${tn(S.ctx.t, 'perf.cores.n', s.cores, fmtCount)}` : s.cpu) : na());
  setVal(Y.board, s.board || na());
  // Titolo: produttore e nome commerciale; l'identificativo del Mac solo come suggerimento.
  const model = s.modelName || (isMacModelId(s.model) ? null : s.model);
  setText(S.sum, [s.manufacturer, model].filter(Boolean).join(' '));
  S.sum.title = s.model && s.model !== model ? s.model : '';
}

// ---- Interfaccia della vista ----

export function mount(el, ctx) {
  const { t } = ctx;
  S = { ctx, charts: [], nf: new Map(), gpus: [], gpuKey: '', bat: null };
  const root = h('div', 'perf');
  const head = h('header', 'vhead');
  const titles = h('div', 'vhead-titles');
  titles.append(h('h1', 'vhead-title', t('nav.performance')));
  S.sum = h('span', 'vhead-sum');
  titles.append(S.sum);
  head.append(titles);
  S.cpu = buildCpu();
  S.mem = buildMem();
  S.disks = buildDisks();
  S.net = buildNet();
  S.sensors = buildSensors();
  S.missing = buildMissing();
  S.system = buildSystem();
  // CPU in alto; poi due colonne che si riempiono come una bacheca (ogni scheda alta quanto serve):
  // memoria e GPU, dischi, rete, batteria, sistema; sotto, larghe, temperature e valori non disponibili.
  const cols = h('div', 'pf-cols');
  cols.append(S.mem.el, S.disks.el, S.net.el, S.system.el);
  root.append(head, S.cpu.el, cols, S.sensors.el, S.missing.el);
  el.append(root);
  S.onVisible = () => { if (!document.hidden && S) renderCpu(S.ctx.state()); };
  document.addEventListener('visibilitychange', S.onVisible);
  const state = ctx.state();
  renderAll(state);
}

function renderAll(state) {
  renderCpu(state);
  renderMem(state);
  renderDisks(state);
  renderNet(state);
  renderBattery(state);
  renderGpus(state);
  renderCpuSensors(state);
  renderHealth(state);
  renderSensors(state);
  renderMissing(state);
  renderSystem(state);
}

export function update(data) {
  if (!S) return;
  switch (data.changed) {
    case 'perf':
      renderCpu(data); renderMem(data); renderDisks(data); renderNet(data); renderBattery(data); renderCpuSensors(data);
      break;
    case 'sensors':
      renderGpus(data); renderCpuSensors(data); renderHealth(data); renderSensors(data); renderMissing(data);
      break;
    case 'elevation':
      renderCpuSensors(data); renderMissing(data);
      break;
    case 'system':
      renderSystem(data); renderGpus(data); renderCpu(data);
      break;
    default: break;
  }
}

export function unmount() {
  if (!S) return;
  for (const c of S.charts) c.destroy();
  document.removeEventListener('visibilitychange', S.onVisible);
  S = null;
}
