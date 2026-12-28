// Panoramica: 4 riquadri (CPU con grafico, memoria, temperatura, rete; GPU se dedicata), la mappa delle
// connessioni nello schermo scuro e i 2 avvisi più gravi. Ogni aggiornamento tocca solo ciò che cambia.
import { createMapView, aggregateByCountry, project, destLevel } from '../map.js';
import { createLineChart } from '../chart.js';
import { fmtPct, fmtTemp, fmtRate, fmtBytesParts, fmtCount } from '../format.js';
import { countryName, centroidOf, alertSummary, levelKey, tn, LEVELS } from '../texts.js';
import { h, setText, setStyle, icon, LEVEL_ICON } from '../dom.js';
import { showPawnio } from './dialogs.js';
import worldDots from '../../../data/world-dots.json';

// GPU dedicata: NVIDIA, AMD Radeon RX/Pro, Intel Arc. Le integrate (Intel UHD/Iris, Radeon Graphics, Apple) no.
export function isDedicatedGpu(g) {
  if (!g) return false;
  const s = `${g.vendor || ''} ${g.name || ''}`;
  if (/apple|intel.*(uhd|iris|hd graphics)/i.test(s)) return false;
  return /nvidia|geforce|quadro|tesla|rtx|radeon\s*(rx|pro|vii)|\barc\s*a\d/i.test(s);
}

let S = null; // stato della vista montata (una sola Panoramica alla volta)

const levelCls = (lv) => `lv-${LEVELS[lv] || 'ok'}`;

function tile(cls, label) {
  const el = h('section', `tile ${cls}`);
  el.append(h('span', 'tile-label', label));
  return el;
}

function bar() {
  const b = h('div', 'bar');
  const i = h('i');
  b.append(i);
  return { b, i };
}

function buildTiles(ctx) {
  const { t } = ctx;
  const T = {};
  const wrap = h('div', 'tiles');

  // CPU: valore e grafico degli ultimi 60 s
  T.cpu = tile('tile-cpu', t('tile.cpu'));
  T.cpuVal = h('b', 'tile-value');
  T.cpuCanvas = h('canvas', 'tile-chart');
  T.cpuCanvas.setAttribute('role', 'img');
  T.cpuCanvas.setAttribute('aria-label', t('tile.cpu.chart'));
  T.cpu.append(T.cpuVal, T.cpuCanvas);

  // Memoria: «9,8 di 16 GB» e barra
  T.mem = tile('tile-mem', t('tile.mem'));
  T.memVal = h('b', 'tile-value');
  T.memNum = h('span');
  T.memOf = h('i');
  T.memVal.append(T.memNum, document.createTextNode(' '), T.memOf);
  T.memBar = bar();
  T.mem.append(T.memVal, T.memBar.b);

  // Temperatura CPU: valore e barra, oppure «non disponibile» con il motivo e l'azione
  T.temp = tile('tile-temp', t('tile.temp'));
  T.tempVal = h('b', 'tile-value');
  T.tempBar = bar();
  T.tempWhy = h('div', 'tile-why');
  T.temp.append(T.tempVal, T.tempBar.b, T.tempWhy);

  // Rete: ricezione grande, invio piccolo
  T.net = tile('tile-net', t('tile.net'));
  T.netVal = h('b', 'tile-value');
  T.netDown = h('span');
  T.netDownUnit = h('i');
  const down = h('span', 'arrow', '↓');
  down.setAttribute('aria-label', t('tile.net.down'));
  T.netVal.append(down, T.netDown, document.createTextNode(' '), T.netDownUnit);
  T.netUp = h('small', 'tile-small');
  T.net.append(T.netVal, T.netUp);

  // GPU dedicata (nascosta se non c'è)
  T.gpu = tile('tile-gpu', t('tile.gpu'));
  T.gpuVal = h('b', 'tile-value');
  T.gpuTemp = h('small', 'tile-small');
  T.gpuBar = bar();
  T.gpu.append(T.gpuVal, T.gpuTemp, T.gpuBar.b);
  T.gpu.hidden = true;

  wrap.append(T.cpu, T.mem, T.temp, T.net, T.gpu);
  T.wrap = wrap;
  T.chart = createLineChart(T.cpuCanvas, { color: '#C1272D', max: 'auto', points: 60, lineWidth: 2 });
  return T;
}

function renderPerf(state) {
  const T = S.T;
  const p = state.perf;
  const load = p && p.cpu ? p.cpu.load : null;
  setText(T.cpuVal, fmtPct(load));
  T.chart.set(state.cpuHistory || []);

  const m = p && p.mem;
  // Memoria in uso = totale − disponibile (come Gestione attività e Monitoraggio Attività): «used» di
  // systeminformation sul Mac conta anche la cache dei file e sembrerebbe sempre piena.
  const usedBytes = m && typeof m.total === 'number' && typeof m.available === 'number' ? m.total - m.available : m && m.used;
  if (m && typeof usedBytes === 'number' && typeof m.total === 'number' && m.total > 0) {
    const total = fmtBytesParts(m.total);
    // Usata nella stessa unità del totale: «9,8 di 16 GB».
    const pow = ['B', 'KB', 'MB', 'GB', 'TB'].indexOf(total.unit);
    const used = new Intl.NumberFormat(S.ctx.lang === 'en' ? 'en-US' : 'it-IT', { maximumFractionDigits: 1 }).format(usedBytes / 1024 ** pow);
    setText(T.memNum, used);
    setText(T.memOf, S.ctx.t('tile.mem.of', { total: `${total.num} ${total.unit}` }));
    setStyle(T.memBar.i, 'width', `${Math.min(100, (usedBytes / m.total) * 100).toFixed(1)}%`);
  } else {
    setText(T.memNum, S.ctx.t('na'));
    setText(T.memOf, '');
    setStyle(T.memBar.i, 'width', '0%');
  }

  const rx = p && p.net ? fmtBytesParts(p.net.rxSec) : null;
  setText(T.netDown, rx ? rx.num : S.ctx.t('na'));
  setText(T.netDownUnit, rx ? `${rx.unit}/s` : '');
  const tx = p && p.net ? p.net.txSec : null;
  setText(T.netUp, typeof tx === 'number' ? `↑ ${fmtRate(tx)}` : '');
  T.netUp.setAttribute('aria-label', `${S.ctx.t('tile.net.up')} ${fmtRate(tx)}`);
}

function renderSensors(state) {
  const { t } = S.ctx;
  const T = S.T;
  const s = state.sensors;
  const temp = s && s.cpu ? s.cpu.tempC : null;
  const na = typeof temp !== 'number';
  T.temp.classList.toggle('is-na', na);
  setText(T.tempVal, na ? t('na') : fmtTemp(temp));
  setStyle(T.tempBar.i, 'width', na ? '0%' : `${Math.min(100, Math.max(0, temp)).toFixed(0)}%`);
  T.tempBar.b.hidden = na;
  // Motivo e azione (needs_admin → Sblocca tutto, needs_pawnio → pagina di PawnIO).
  const miss = s && Array.isArray(s.missing) ? s.missing.find((x) => x.what === 'cpu.temp' || x.what === 'sensors') : null;
  const why = na && miss ? miss.why : null;
  const elevated = Boolean(state.elevation && state.elevation.elevated);
  const key = `${why}|${elevated}|${S.ctx.lang}`;
  if (T.tempWhyKey !== key) {
    T.tempWhyKey = key;
    T.tempWhy.replaceChildren();
    if (why === 'needs_pawnio' || (why === 'needs_admin' && !elevated)) {
      const b = h('button', 'link-btn');
      b.type = 'button';
      b.append(h('span', null, t(`why.${why}`)), icon('chevron'));
      b.addEventListener('click', () => (why === 'needs_pawnio' ? showPawnio(S.ctx) : S.ctx.unlock()));
      T.tempWhy.append(b);
    } else if (why) {
      T.tempWhy.append(h('span', null, t(`why.${why}`)));
    }
  }

  const gpu = s && Array.isArray(s.gpus) ? s.gpus.find(isDedicatedGpu) : null;
  const showGpu = Boolean(gpu);
  if (T.gpu.hidden === showGpu) {
    T.gpu.hidden = !showGpu;
    T.wrap.classList.toggle('has-gpu', showGpu);
  }
  if (gpu) {
    setText(T.gpuVal, fmtPct(gpu.loadPct));
    setText(T.gpuTemp, typeof gpu.tempC === 'number' ? fmtTemp(gpu.tempC) : '');
    setStyle(T.gpuBar.i, 'width', `${typeof gpu.loadPct === 'number' ? Math.min(100, gpu.loadPct).toFixed(0) : 0}%`);
    T.gpu.title = gpu.name || '';
  }
}

// ---- Mappa ----

function procMap(state) {
  const m = new Map();
  if (Array.isArray(state.procs)) for (const p of state.procs) m.set(p.pid, p);
  return m;
}

const procName = (t, p, pid) => (p ? p.displayName || p.name : t('proc.pid', { pid }));

function buildScreen(ctx) {
  const { t } = ctx;
  const M = {};
  const screen = h('section', 'screen');
  const head = h('header', 'screen-head');
  head.append(h('h2', 'screen-title', t('map.title')));
  M.sum = h('span', 'screen-sum');
  head.append(M.sum);
  const wrap = h('div', 'map-wrap');
  M.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  M.svg.setAttribute('class', 'map');
  M.svg.setAttribute('role', 'group');
  M.svg.setAttribute('aria-label', t('map.title'));
  M.msg = h('p', 'map-msg');
  M.panel = h('aside', 'panel');
  M.panel.hidden = true;
  M.panel.setAttribute('aria-live', 'polite');
  wrap.append(M.svg, M.msg, M.panel);
  const legend = h('div', 'legend');
  legend.setAttribute('role', 'list');
  legend.setAttribute('aria-label', t('map.legend'));
  for (const lv of [0, 1, 2]) {
    const s = h('span', `legend-item ${levelCls(lv)}`, t(levelKey(lv)));
    s.setAttribute('role', 'listitem');
    legend.append(s);
  }
  screen.append(head, wrap, legend);
  M.el = screen;

  M.map = createMapView(M.svg, {
    dots: worldDots.dots,
    homeLabel: t('map.home'),
    onSelect: (code) => openPanel(code),
    label: (pt) => mapLabel(pt),
    aria: (pt) => t('map.point', {
      country: countryName(pt.countryCode, ctx.lang),
      conns: tn(t, 'count.conns', pt.count, fmtCount),
      level: t(levelKey(pt.level)),
    }),
  });
  const home = ctx.home ? centroidOf(ctx.home) : null;
  M.map.setHome(home ? project(home.lon, home.lat) : null);
  M.panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(true); } });
  return M;
}

// Etichetta dei punti da controllare o sospetti: «programma · paese».
function mapLabel(pt) {
  const procs = S.procs;
  let best = null;
  let bestLv = -1;
  for (const pid of pt.pids) {
    const p = procs.get(pid);
    const lv = p && p.risk ? p.risk.level : 0;
    if (p && lv > bestLv) { best = p; bestLv = lv; }
  }
  const country = countryName(pt.countryCode, S.ctx.lang);
  return best ? `${best.displayName || best.name} · ${country}` : country;
}

function renderMap(state) {
  const { t } = S.ctx;
  const M = S.M;
  S.procs = procMap(state);
  if (!Array.isArray(state.conns)) {
    setText(M.msg, t('map.waiting'));
    M.msg.hidden = false;
    setText(M.sum, '');
    return;
  }
  const pts = aggregateByCountry(state.conns, state.procs);
  S.points = new Map(pts.map((p) => [p.countryCode, p]));
  M.map.update(pts);
  let n = 0;
  const pids = new Set();
  for (const c of state.conns) {
    if (c && c.ip && c.ip.scope === 'public') { n++; if (c.pid !== null && c.pid !== undefined) pids.add(c.pid); }
  }
  setText(M.sum, [tn(t, 'count.conns', n, fmtCount), tn(t, 'count.procs', pids.size, fmtCount), tn(t, 'count.countries', pts.length, fmtCount)].join(' · '));
  M.msg.hidden = pts.length > 0;
  if (!pts.length) setText(M.msg, t('map.empty'));
  if (S.selected) renderPanel(state);
}

function openPanel(code) {
  S.selected = code;
  // L'elenco si apre dalla parte opposta al punto, così il punto resta visibile.
  const pt = S.points.get(code);
  const x = pt ? project(pt.lon, pt.lat)[0] : 0;
  S.M.panel.classList.toggle('is-left', x > 560);
  S.M.map.select(code);
  S.panelKey = '';
  renderPanel(S.ctx.state());
  S.M.panel.hidden = false;
  const close = S.M.panel.querySelector('.panel-close');
  if (close) close.focus();
}

function closePanel(refocus = false) {
  const code = S.selected;
  S.selected = null;
  S.M.map.select(null);
  S.M.panel.hidden = true;
  S.M.panel.replaceChildren();
  if (refocus && code) S.M.map.focusPoint(code);
}

// Elenco delle connessioni e dei programmi verso il paese scelto.
function renderPanel(state) {
  const { t, lang } = S.ctx;
  const code = S.selected;
  const conns = (state.conns || []).filter((c) => c && c.ip && c.ip.scope === 'public' && c.ip.countryCode === code);
  const pt = S.points ? S.points.get(code) : null;
  // Una riga per programma (per nome: le tante copie di Chrome o di svchost diventano una).
  const procs = S.procs;
  const byName = new Map();
  for (const c of conns) {
    const p = procs.get(c.pid);
    const name = procName(t, p, c.pid);
    let r = byName.get(name);
    if (!r) { r = { name, n: 0, lv: 0, pids: new Set() }; byName.set(name, r); }
    r.n++;
    r.pids.add(c.pid);
    r.lv = Math.max(r.lv, destLevel(c, p && p.risk)); // come la mappa: i dubbi sul programma al massimo «da controllare»
  }
  const rows = [...byName.values()].sort((a, b) => b.lv - a.lv || b.n - a.n || a.name.localeCompare(b.name));
  const key = JSON.stringify([code, lang, rows.map((r) => [r.name, r.lv, r.n]),
    conns.slice(0, 40).map((c) => `${c.remoteAddr}:${c.remotePort}|${c.ip.host || c.ip.org || ''}`)]);
  if (key === S.panelKey) return;
  S.panelKey = key;

  const P = S.M.panel;
  // Il contenuto si ricostruisce, ma chi lo sta leggendo non deve accorgersene: si tengono fuoco e scorrimento.
  const hadFocus = P.contains(document.activeElement);
  const scroll = P.scrollTop;
  P.replaceChildren();
  try {
    fillPanel(P, { t, lang, code, conns, pt, rows, procs });
  } finally {
    P.scrollTop = scroll;
    if (hadFocus) { const c = P.querySelector('.panel-close'); if (c) c.focus(); }
  }
}

function fillPanel(P, { t, lang, code, conns, pt, rows, procs }) {
  const head = h('div', 'panel-head');
  const title = h('h3', 'panel-title', countryName(code, lang));
  const close = h('button', 'panel-close icon-btn');
  close.type = 'button';
  close.setAttribute('aria-label', t('panel.close'));
  close.title = t('panel.close');
  close.append(icon('close'));
  close.addEventListener('click', () => closePanel(true));
  head.append(title, close);
  P.append(head);
  if (pt) {
    const lv = h('p', `panel-level ${levelCls(pt.level)}`);
    lv.append(icon(LEVEL_ICON[pt.level]), h('span', null, `${t(levelKey(pt.level))} · ${tn(t, 'count.conns', conns.length, fmtCount)}`));
    P.append(lv);
  }
  if (!conns.length) {
    P.append(h('p', 'panel-empty', t('panel.none')));
    return;
  }
  P.append(h('h4', 'panel-sub', t('panel.programs')));
  const ul = h('ul', 'panel-list');
  for (const r of rows) {
    const li = h('li', `panel-proc ${levelCls(r.lv)}`);
    const name = h('span', 'pp-name', r.name);
    const meta = h('span', 'pp-meta', fmtCount(r.n));
    meta.title = tn(t, 'count.conns', r.n, fmtCount);
    li.append(name, meta);
    if (r.lv > 0) {
      const tag = h('span', `tag ${levelCls(r.lv)}`);
      tag.append(icon(LEVEL_ICON[r.lv]), h('span', null, t(levelKey(r.lv))));
      li.append(tag);
    }
    ul.append(li);
  }
  P.append(ul);
  P.append(h('h4', 'panel-sub', t('panel.conns')));
  const cl = h('ul', 'panel-conns');
  const MAX = 40;
  for (const c of conns.slice(0, MAX)) {
    const li = h('li', c.risk && c.risk.level ? levelCls(c.risk.level) : '');
    const ip = c.family === 6 ? `[${c.remoteAddr}]:${c.remotePort}` : `${c.remoteAddr}:${c.remotePort}`;
    li.append(h('span', 'pc-ip', ip), h('span', 'pc-org', c.ip.host || c.ip.org || procName(t, procs.get(c.pid), c.pid)));
    cl.append(li);
  }
  P.append(cl);
  if (conns.length > MAX) P.append(h('p', 'panel-more', t('panel.more', { n: fmtCount(conns.length - MAX) })));
}

// ---- Avvisi ----

// Paese delle connessioni internet di un processo (il più frequente), per la frase del controllo remoto.
function countryOfPid(state, pid) {
  const count = new Map();
  for (const c of state.conns || []) {
    if (c && c.pid === pid && c.ip && c.ip.scope === 'public' && c.ip.countryCode) count.set(c.ip.countryCode, (count.get(c.ip.countryCode) || 0) + 1);
  }
  let best = null;
  let n = 0;
  for (const [code, k] of count) if (k > n) { best = code; n = k; }
  return best ? countryName(best, S.ctx.lang) : null;
}

// Parametri per aprire un processo nella vista Processi (pid + ora di avvio, se nota).
function procParams(pid, p) {
  return p && p.startTime !== undefined && p.startTime !== null ? { pid, startTime: p.startTime } : { pid };
}

function renderAlerts(state) {
  const { t, lang } = S.ctx;
  const A = S.A;
  const list = Array.isArray(state.alerts) ? state.alerts.filter((a) => a && a.level >= 1) : [];
  const top = [...list].sort((a, b) => b.level - a.level).slice(0, 2);
  const procs = S.procs || procMap(state);
  const items = top.map((a) => {
    const p = procs.get(a.pid) || null;
    const country = countryOfPid(state, a.pid);
    return { a, p, country, text: alertSummary(t, a, { lang, country }), name: procName(t, p, a.pid) };
  });
  const more = list.length - items.length;
  const key = JSON.stringify([lang, more, items.map((i) => [i.a.pid, i.a.level, i.text, i.name, Boolean(i.p && i.p.protected)])]);
  if (key === S.alertsKey) return;
  S.alertsKey = key;
  A.replaceChildren();
  A.classList.toggle('is-single', items.length < 2);
  if (!items.length) {
    const ok = h('div', 'alert alert-none lv-ok');
    ok.setAttribute('role', 'status');
    const body = h('div', 'alert-body');
    const title = h('b', 'alert-title');
    title.append(icon('ok'), h('span', null, t('alerts.none')));
    body.append(title, h('p', 'alert-text', t('alerts.none.sub')));
    ok.append(body);
    A.append(ok);
    return;
  }
  for (const it of items) {
    const card = h('article', `alert ${levelCls(it.a.level)}`);
    const body = h('div', 'alert-body');
    const title = h('b', 'alert-title');
    const ic = icon(LEVEL_ICON[it.a.level]);
    ic.setAttribute('role', 'img');
    ic.setAttribute('aria-label', t(levelKey(it.a.level)));
    title.append(ic, h('span', 'alert-name', it.name));
    body.append(title, h('p', 'alert-text', it.text));
    const canKill = it.a.level === 2 && it.p && !it.p.protected;
    const btn = h('button', `btn ${canKill ? 'btn-danger' : 'btn-dark'}`, canKill ? t('alert.kill') : t('alert.details'));
    btn.type = 'button';
    // Entrambi aprono Processi con il programma scelto e il suo dettaglio; «Chiudi» apre anche la conferma.
    btn.addEventListener('click', () => S.ctx.navigate('processes', canKill ? { ...procParams(it.a.pid, it.p), kill: true } : procParams(it.a.pid, it.p)));
    // Anche per i sospetti i motivi completi sono a un clic: sul nome.
    if (canKill) {
      title.classList.add('is-link');
      title.tabIndex = 0;
      title.setAttribute('role', 'button');
      title.title = t('alert.details');
      const open = () => S.ctx.navigate('processes', procParams(it.a.pid, it.p));
      title.addEventListener('click', open);
      title.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    }
    card.append(body, btn);
    A.append(card);
  }
  // Altri avvisi oltre i 2 mostrati: Processi ordinati per rischio, con il primo avviso non mostrato aperto.
  if (more > 0) {
    const shown = new Set(items.map((i) => i.a.pid));
    const next = [...list].sort((a, b) => b.level - a.level).find((a) => !shown.has(a.pid));
    const link = h('button', 'alerts-more');
    link.type = 'button';
    link.append(h('span', null, t('alerts.more', { n: fmtCount(more) })), icon('chevron'));
    link.addEventListener('click', () => S.ctx.navigate('processes', {
      ...(next ? procParams(next.pid, procs.get(next.pid)) : {}),
      filters: { sortKey: 'risk', sortDir: 'desc' },
    }));
    A.append(link);
  }
}

// ---- Interfaccia della vista ----

export function mount(el, ctx) {
  const root = h('div', 'overview');
  S = { ctx, procs: new Map(), points: new Map(), selected: null, panelKey: '', alertsKey: '' };
  S.T = buildTiles(ctx);
  S.M = buildScreen(ctx);
  S.A = h('section', 'alerts');
  S.A.setAttribute('aria-label', ctx.t('alerts.label'));
  root.append(S.T.wrap, S.M.el, S.A);
  el.append(root);
  const state = ctx.state();
  renderPerf(state);
  renderSensors(state);
  renderMap(state);
  renderAlerts(state);
}

export function update(data) {
  if (!S) return;
  switch (data.changed) {
    case 'perf': renderPerf(data); break;
    case 'sensors': case 'elevation': renderSensors(data); break;
    case 'conns': renderMap(data); renderAlerts(data); break;
    case 'procs': renderMap(data); renderAlerts(data); break;
    case 'alerts': renderAlerts(data); break;
    default: break;
  }
}

export function unmount() {
  if (!S) return;
  S.T.chart.destroy();
  S = null;
}
