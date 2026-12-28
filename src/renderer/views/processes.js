// Processi: tabella virtuale (icona e nome, CPU, memoria, connessioni, rischio) con ricerca per nome e
// percorso, e un dettaglio laterale (percorso, firma, utente, avvio, connessioni, motivi, chiusura).
// Ogni aggiornamento (ogni 2 s) corregge solo le celle e i valori del dettaglio che cambiano.
import { createVTable } from '../vtable.js';
import { fmtBytes, fmtCount } from '../format.js';
import { h, setText, icon, LEVEL_ICON } from '../dom.js';
import { levelKey, reasonText, reasonHelp, signText, tn, countryName } from '../texts.js';
import { iconSlot, paintIcon } from '../procicon.js';
import { confirmKill } from './dialogs.js';
import { levelCls, riskInit, riskCell, remoteText, countryCell } from './cells.js';

const SORT_KEYS = ['name', 'cpu', 'mem', 'conns', 'risk'];
const DEFAULT_SORT = { key: 'risk', dir: 'desc' };
const MAX_Q = 100;
const MAX_CONNS = 20; // connessioni elencate nel dettaglio

let S = null; // stato della vista montata

export const procKey = (p) => `${p.pid}:${p.startTime ?? ''}`;
const levelOf = (p) => (p && p.risk && Number.isInteger(p.risk.level) ? p.risk.level : 0);
const nameOf = (t, p) => (p && (p.displayName || p.name)) || t('proc.unknown');

// Ricerca: nome comprensibile, nome del file e percorso, senza distinzione di maiuscole.
export function filterProcs(procs, q) {
  const list = Array.isArray(procs) ? procs : [];
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return list;
  return list.filter((p) => [p.displayName, p.name, p.path].some((v) => typeof v === 'string' && v.toLowerCase().includes(needle)));
}

// Percentuale CPU con una cifra decimale (0,4%): sui processi i valori piccoli contano.
let pctFmt = null;
function fmtCpu(v, lang) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  if (!pctFmt || pctFmt.lang !== lang) {
    pctFmt = { lang, nf: new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) };
  }
  return `${pctFmt.nf.format(v)}%`;
}

let dateFmt = null;
function fmtStart(ms, lang) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  if (!dateFmt || dateFmt.lang !== lang) {
    dateFmt = { lang, f: new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) };
  }
  return dateFmt.f.format(new Date(ms));
}

// Filtri ricevuti dalla navigazione o dalla ripresa: solo valori validi.
function cleanFilters(f) {
  const out = { q: '', sort: { ...DEFAULT_SORT } };
  if (!f || typeof f !== 'object') return out;
  if (typeof f.q === 'string' && f.q.length <= MAX_Q) out.q = f.q;
  if (SORT_KEYS.includes(f.sortKey)) out.sort.key = f.sortKey;
  if (f.sortDir === 'asc' || f.sortDir === 'desc') out.sort.dir = f.sortDir;
  return out;
}

function columns(ctx) {
  const { t } = ctx;
  return [
    {
      key: 'name', label: t('col.name'), width: 'minmax(0, 1fr)', firstDir: 'asc',
      sortValue: (p) => nameOf(t, p).toLowerCase(),
      init: (td) => { td.classList.add('pc'); td.append(iconSlot(), h('span', 'pc-name')); },
      cell: (td, p) => {
        paintIcon(td.firstChild, ctx.xm, p.path);
        setText(td.lastChild, nameOf(t, p));
        const tip = p.path || p.name || '';
        if (td.title !== tip) td.title = tip;
      },
    },
    { key: 'cpu', label: t('col.cpu'), width: '64px', align: 'right', sortValue: (p) => p.cpu, cell: (td, p) => setText(td, fmtCpu(p.cpu, ctx.lang)) },
    { key: 'mem', label: t('col.mem'), width: '84px', align: 'right', sortValue: (p) => p.memBytes, cell: (td, p) => setText(td, typeof p.memBytes === 'number' ? fmtBytes(p.memBytes) : '') },
    {
      key: 'conns', label: t('col.conns'), width: '96px', align: 'right', hideBelow: 640, sortValue: (p) => p.conns || 0,
      cell: (td, p) => { setText(td, p.conns ? fmtCount(p.conns) : '–'); td.classList.toggle('is-muted', !p.conns); },
    },
    { key: 'risk', label: t('col.risk'), width: '128px', sortValue: (p) => levelOf(p), init: riskInit, cell: (td, p) => riskCell(td, levelOf(p), t) },
  ];
}

// ---- Dettaglio laterale ----

function fact(dl, label) {
  const dt = h('dt', null, label);
  const dd = h('dd');
  dl.append(dt, dd);
  return dd;
}

function buildPanel(ctx) {
  const { t } = ctx;
  const P = {};
  P.el = h('aside', 'pd');
  P.el.hidden = true;
  P.el.setAttribute('aria-label', t('details.title'));
  P.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(true); } });

  const head = h('header', 'pd-head');
  P.icon = iconSlot('pi pi-lg');
  const titles = h('div', 'pd-titles');
  P.title = h('h2', 'pd-title');
  // Sottotitolo: nome del file, poi il PID in piccolo e in grigio (serve a pochi).
  P.file = h('p', 'pd-file');
  P.fileName = h('span', 'pd-fname');
  P.pid = h('span', 'pd-pid');
  P.file.append(P.fileName, P.pid);
  titles.append(P.title, P.file);
  const close = h('button', 'icon-btn pd-close');
  close.type = 'button';
  close.setAttribute('aria-label', t('details.panel.close'));
  close.title = t('details.panel.close');
  close.append(icon('close'));
  close.addEventListener('click', () => closePanel(true));
  P.close = close;
  head.append(P.icon, titles, close);

  const scroll = h('div', 'pd-scroll');
  P.level = h('p', 'pd-level');
  P.reasonsBox = h('section', 'pd-sec pd-reasons');
  const dl = h('dl', 'pd-facts');
  P.path = fact(dl, t('details.path'));
  P.path.classList.add('pd-path');
  P.sign = fact(dl, t('details.sign'));
  P.user = fact(dl, t('details.user'));
  P.started = fact(dl, t('details.started'));
  P.cpu = fact(dl, t('col.cpu'));
  P.mem = fact(dl, t('col.mem'));
  P.connsBox = h('section', 'pd-sec pd-conns');
  scroll.append(P.level, P.reasonsBox, dl, P.connsBox);

  const foot = h('footer', 'pd-foot');
  P.prot = h('p', 'pd-protected');
  P.prot.id = 'pd-protected';
  P.prot.hidden = true;
  P.kill = h('button', 'btn btn-danger pd-kill', t('alert.kill'));
  P.kill.type = 'button';
  P.kill.addEventListener('click', () => killSelected());
  foot.append(P.prot, P.kill);

  P.el.append(head, scroll, foot);
  return P;
}

function connsOf(state, pid) {
  return (Array.isArray(state.conns) ? state.conns : []).filter((c) => c && c.pid === pid && c.remoteAddr);
}

// Riempie o aggiorna il dettaglio del processo aperto. Le parti che cambiano spesso (CPU, memoria) si
// correggono; motivi e connessioni si ricostruiscono solo se il loro contenuto è cambiato.
function renderPanel(state) {
  const { t, lang } = S.ctx;
  const P = S.P;
  const p = S.open ? S.byKey.get(S.open) : null;
  if (!p) return;
  const lv = levelOf(p);
  paintIcon(P.icon, S.ctx.xm, p.path);
  setText(P.title, nameOf(t, p));
  setText(P.fileName, p.name || '');
  setText(P.pid, t('details.pid', { pid: p.pid }));
  const lvKey = `${lv}|${lang}`;
  if (P.levelKey !== lvKey) {
    P.levelKey = lvKey;
    P.level.className = `pd-level ${levelCls(lv)}`;
    P.level.replaceChildren(icon(LEVEL_ICON[lv] || 'ok'), h('span', null, t(levelKey(lv))));
  }
  setText(P.path, p.path || t('na'));
  setText(P.sign, signText(t, p.sign));
  setText(P.user, p.user || t('na'));
  setText(P.started, fmtStart(p.startTime, lang) || t('na'));
  setText(P.cpu, fmtCpu(p.cpu, lang) || t('na'));
  setText(P.mem, typeof p.memBytes === 'number' ? fmtBytes(p.memBytes) : t('na'));

  // Motivi (con il consiglio)
  const conns = connsOf(state, p.pid);
  const country = mainCountry(conns, lang);
  const reasons = [];
  const seen = new Set();
  for (const r of (p.risk && p.risk.reasons) || []) {
    if (!r || seen.has(r.code)) continue;
    seen.add(r.code);
    reasons.push([reasonText(t, r, { lang, country }), reasonHelp(t, r, { sign: p.sign })]);
  }
  const rKey = JSON.stringify([lang, reasons]);
  if (P.reasonsKey !== rKey) {
    P.reasonsKey = rKey;
    P.reasonsBox.replaceChildren();
    P.reasonsBox.hidden = !reasons.length;
    if (reasons.length) {
      P.reasonsBox.append(h('h3', 'pd-sub', t('details.why')));
      const ul = h('ul', 'pd-reason-list');
      for (const [text, help] of reasons) {
        const li = h('li');
        li.append(h('b', null, text), h('span', null, help));
        ul.append(li);
      }
      P.reasonsBox.append(ul);
    }
  }

  // Connessioni: indirizzo, paese (sigla + nome), proprietario
  const shown = [...conns].sort((a, b) => (b.risk ? b.risk.level : 0) - (a.risk ? a.risk.level : 0)).slice(0, MAX_CONNS);
  const cKey = JSON.stringify([lang, conns.length, shown.map((c) => [remoteText(c), c.ip && c.ip.countryCode, c.ip && (c.ip.org || c.ip.host), c.risk && c.risk.level])]);
  if (P.connsKey !== cKey) {
    P.connsKey = cKey;
    P.connsBox.replaceChildren();
    const sub = h('h3', 'pd-sub', t('details.conns'));
    if (conns.length) sub.append(h('span', 'pd-count', fmtCount(conns.length)));
    P.connsBox.append(sub);
    if (!conns.length) {
      P.connsBox.append(h('p', 'pd-none', t('details.noconns')));
    } else {
      const ul = h('ul', 'pd-conn-list');
      for (const c of shown) {
        const li = h('li', c.risk && c.risk.level ? levelCls(c.risk.level) : '');
        const top = h('div', 'pdc-top');
        top.append(h('span', 'pdc-ip', remoteText(c)));
        const cc = h('span', 'pdc-country');
        countryCell(cc, c, S.ctx);
        top.append(cc);
        li.append(top, h('span', 'pdc-org', (c.ip && (c.ip.host || c.ip.org)) || ''));
        ul.append(li);
      }
      P.connsBox.append(ul);
      if (conns.length > shown.length) P.connsBox.append(h('p', 'pd-none', t('details.more', { n: fmtCount(conns.length - shown.length) })));
    }
  }

  // Chiusura: disattivata (con il motivo) per i protetti; «in corso» dopo una chiusura riuscita.
  const closing = S.closing.has(S.open);
  P.prot.hidden = !p.protected;
  if (p.protected) {
    if (!P.prot.firstChild) P.prot.append(icon('lock'), h('span', null, t('kill.protected')));
    P.kill.setAttribute('aria-describedby', P.prot.id);
  } else {
    P.kill.removeAttribute('aria-describedby');
  }
  P.kill.disabled = Boolean(p.protected) || closing || S.killing;
  setText(P.kill, closing ? t('kill.closing') : t('alert.kill'));
}

function mainCountry(conns, lang) {
  const count = new Map();
  for (const c of conns) if (c.ip && c.ip.scope === 'public' && c.ip.countryCode) count.set(c.ip.countryCode, (count.get(c.ip.countryCode) || 0) + 1);
  let best = null;
  let n = 0;
  for (const [code, k] of count) if (k > n) { best = code; n = k; }
  return best ? countryName(best, lang) : null;
}

function openPanel(key, { focus = false } = {}) {
  if (!S.byKey.has(key)) return;
  const changed = S.open !== key;
  S.open = key;
  if (changed) { S.P.reasonsKey = ''; S.P.connsKey = ''; S.P.levelKey = ''; S.P.prot.replaceChildren(); }
  S.P.el.hidden = false;
  S.root.classList.add('has-detail');
  renderPanel(S.ctx.state());
  if (focus) S.P.close.focus();
}

function closePanel(refocus = false) {
  // Il fuoco era nel dettaglio (o perso sul corpo della pagina): passa alla tabella, così la tastiera continua.
  const active = document.activeElement;
  if (!refocus && (S.P.el.contains(active) || !active || active === document.body)) refocus = true;
  S.open = null;
  S.P.el.hidden = true;
  S.root.classList.remove('has-detail');
  if (refocus) S.table.focus();
}

async function killSelected() {
  const p = S.open ? S.byKey.get(S.open) : null;
  if (!p || p.protected || S.killing) return;
  const key = S.open;
  const ctx = S.ctx;
  S.killing = true;
  renderPanel(ctx.state());
  let r;
  try { r = await confirmKill(ctx, p); } finally { if (S && S.ctx === ctx) S.killing = false; }
  if (!S || S.ctx !== ctx) return; // vista cambiata nel frattempo
  // Riuscita: la riga sparisce col prossimo elenco; nel frattempo il pulsante dice «Chiusura in corso…».
  if (r && r.ok) S.closing.add(key);
  // changed / gone: il messaggio l'ha già dato confirmKill; si ridisegna con l'ultimo elenco.
  refresh(ctx.state());
  // La finestra di dialogo è chiusa: il fuoco torna nel dettaglio (pulsante, o la X se è disattivato).
  if (S.open) (S.P.kill.disabled ? S.P.close : S.P.kill).focus();
  else S.table.focus();
}

// ---- Dati ----

function indexProcs(state) {
  S.byKey = new Map();
  for (const p of Array.isArray(state.procs) ? state.procs : []) if (p && Number.isInteger(p.pid)) S.byKey.set(procKey(p), p);
}

function renderSummary(state) {
  const { t } = S.ctx;
  if (!Array.isArray(state.procs)) { setText(S.sum, t('procs.waiting')); return; }
  const alerts = state.procs.filter((p) => levelOf(p) > 0).length;
  const parts = [tn(t, 'count.procs', state.procs.length, fmtCount)];
  if (alerts) parts.push(tn(t, 'count.alerts', alerts, fmtCount));
  setText(S.sum, parts.join(' · '));
}

function refresh(state) {
  indexProcs(state);
  for (const k of S.closing) if (!S.byKey.has(k)) S.closing.delete(k);
  S.table.refresh();
  renderSummary(state);
  if (S.open && !S.byKey.has(S.open)) closePanel(false); // processo chiuso: il dettaglio si chiude
  else if (S.open) renderPanel(state);
}

// Navigazione: { pid, startTime?, kill?, filters? } → processo selezionato e dettaglio aperto.
function applyParams(params) {
  const p = params && typeof params === 'object' ? params : {};
  if (p.filters) {
    const f = cleanFilters(p.filters);
    S.q = f.q;
    S.search.value = f.q;
    S.table.setSort(f.sort.key, f.sort.dir);
  }
  if (!Number.isInteger(p.pid)) return;
  let proc = null;
  for (const x of S.byKey.values()) {
    if (x.pid === p.pid && (p.startTime === undefined || p.startTime === null || x.startTime === p.startTime)) { proc = x; break; }
  }
  if (!proc) return;
  const key = procKey(proc);
  // Se la ricerca lo nasconde, si svuota: il processo chiesto deve vedersi.
  if (S.q && !filterProcs([proc], S.q).length) { S.q = ''; S.search.value = ''; S.table.refresh(); }
  S.table.select(key, { scroll: true });
  openPanel(key);
  if (p.kill === true && !proc.protected) setTimeout(() => { if (S && S.open === key) killSelected(); }, 0);
}

// ---- Interfaccia della vista ----

export function mount(el, ctx) {
  const { t } = ctx;
  const init = cleanFilters(ctx.params && ctx.params.filters);
  S = { ctx, q: init.q, byKey: new Map(), open: null, closing: new Set(), killing: false };
  const root = h('section', 'list-view pv');
  S.root = root;

  const head = h('header', 'vhead');
  const titles = h('div', 'vhead-titles');
  titles.append(h('h1', 'vhead-title', t('nav.processes')));
  S.sum = h('span', 'vhead-sum');
  titles.append(S.sum);
  const search = h('label', 'search');
  search.append(icon('search'));
  S.search = h('input', 'pv-search');
  S.search.type = 'search';
  S.search.placeholder = t('procs.search');
  S.search.setAttribute('aria-label', t('procs.search'));
  S.search.maxLength = MAX_Q;
  S.search.spellcheck = false;
  S.search.value = S.q;
  S.search.addEventListener('input', () => { S.q = S.search.value; S.table.refresh(); });
  S.search.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); S.table.focus(); } });
  search.append(S.search);
  head.append(titles, search);

  const bodyEl = h('div', 'lv-body');
  const card = h('div', 'lv-card');
  bodyEl.append(card);
  S.P = buildPanel(ctx);
  bodyEl.append(S.P.el);
  root.append(head, bodyEl);
  el.append(root);

  indexProcs(ctx.state());
  S.table = createVTable({
    el: card,
    rowHeight: 34,
    columns: columns(ctx),
    label: t('procs.grid'),
    rowKey: procKey,
    rowClass: (p) => levelCls(levelOf(p)),
    sort: init.sort,
    getRows: () => filterProcs([...S.byKey.values()], S.q),
    empty: () => (Array.isArray(ctx.state().procs) ? t('procs.empty') : t('procs.waiting')),
    onRow: (p) => openPanel(procKey(p)),
    // Con il dettaglio aperto, le frecce lo fanno seguire alla riga selezionata.
    onSelect: (p) => { if (p && S.open) openPanel(procKey(p)); },
  });
  renderSummary(ctx.state());
  applyParams(ctx.params);
}

export function update(data) {
  if (!S) return;
  if (data.changed === 'procs') refresh(data);
  else if (data.changed === 'conns' && S.open) renderPanel(data);
}

export function setParams(params) {
  if (S) applyParams(params);
}

export function getFilters() {
  if (!S) return null;
  const s = S.table.getSort() || DEFAULT_SORT;
  return { q: S.q, sortKey: s.key, sortDir: s.dir };
}

export function unmount() {
  if (!S) return;
  S.table.destroy();
  S = null;
}
